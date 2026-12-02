import "server-only";
import { isValidAddress } from "@smia/shared";
import { logger } from "./logger";
import { leaseHelius } from "./provider-budget";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

export interface TokenSupply { supply: number; decimals: number }

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: TokenSupply | null }>();

/** Pure: `getMultipleAccounts` (jsonParsed) values, in the order the mints were asked. */
export function parseSupplies(values: unknown, mints: readonly string[]): Map<string, TokenSupply> {
  const out = new Map<string, TokenSupply>();
  (Array.isArray(values) ? values : []).forEach((v, i) => {
    const parsed = (v as { data?: { parsed?: { type?: string; info?: { supply?: unknown; decimals?: unknown } } } } | null)?.data?.parsed;
    const info = parsed?.type === "mint" ? parsed.info : null;
    if (!info || typeof info.supply !== "string" || !/^\d+$/.test(info.supply) || typeof info.decimals !== "number" || !mints[i]) return;
    out.set(mints[i]!, { supply: Number(info.supply) / 10 ** info.decimals, decimals: info.decimals });
  });
  return out;
}

/**
 * Total supply read from the mint accounts: one request per 100 mints, kept for 10 minutes. A failure only leaves the
 * figure out; it is never guessed.
 */
export async function getTokenSupplies(mints: readonly string[], opts: { fresh?: boolean } = {}): Promise<Map<string, TokenSupply>> {
  const cfg = await getRuntimeConfig();
  const wanted = [...new Set(mints)].filter((m) => isValidAddress("solana", m));
  const out = new Map<string, TokenSupply>();
  if (cfg.mode === "demo") {
    for (const m of wanted) out.set(m, { supply: 1_000_000_000, decimals: 6 });
    return out;
  }
  const missing: string[] = [];
  for (const m of wanted) {
    const hit = opts.fresh ? undefined : cache.get(m);
    if (hit && Date.now() - hit.at < TTL_MS) {
      if (hit.value) out.set(m, hit.value);
    } else missing.push(m);
  }
  // Without a Helius key, or once the budget is used up or Helius fails, the public RPC is asked instead.
  const publicUrl = "https://api.mainnet-beta.solana.com";
  for (let i = 0; i < Math.min(missing.length, 300); i += 100) {
    const batch = missing.slice(i, i + 100);
    try {
      let url = publicUrl;
      if (cfg.heliusKey) {
        const lease = await leaseHelius(1, "tick");
        try {
          if (lease.granted >= 1) {
            await lease.wallets(await getRepository()).addProviderUsage("helius", new Date().toISOString().slice(0, 10), 1);
            url = `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(cfg.heliusKey)}`;
          }
        } finally {
          await lease.release();
        }
      }
      const ask = (to: string) => fetch(to, {
        method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5_000),
        body: JSON.stringify({ jsonrpc: "2.0", id: "smr-supply", method: "getMultipleAccounts", params: [batch, { encoding: "jsonParsed" }] }),
      });
      let res = await ask(url).catch((e) => { if (url === publicUrl) throw e; return null; });
      if (url !== publicUrl && !res?.ok) res = await ask(publicUrl);
      if (!res?.ok) throw new Error(`RPC ${res?.status}`);
      const body = (await res.json()) as { result?: { value?: unknown } };
      if (!body.result) throw new Error("RPC error");
      const found = parseSupplies(body.result.value, batch);
      if (cache.size > 2000) cache.clear();
      for (const m of batch) {
        cache.set(m, { at: Date.now(), value: found.get(m) ?? null });
        const v = found.get(m);
        if (v) out.set(m, v);
      }
    } catch (e) {
      // The message never contains the URL, which carries the API key.
      logger.warn("token supply unavailable", { error: e instanceof Error ? e.name : "error" });
    }
  }
  return out;
}
