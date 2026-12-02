import "server-only";
import { leaseBudget, utcDay, type EvmChain } from "@smia/shared";
import { AlchemyProvider } from "./alchemy";
import { logger } from "./logger";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

/** Tokens listed per wallet; each costs one metadata request. Unsolicited spam tokens are common, so the list is not value. */
const MAX_TOKENS = 8;
export interface EvmBalances { native: number; sent: number; tokens: { address: string; symbol: string | null; amount: number }[]; tokenCount: number | null }
export interface EvmSupply { supply: number; decimals: number }

const cache = new Map<string, { at: number; value: unknown }>();
const hex = (v: unknown) => (typeof v === "string" && /^0x[0-9a-fA-F]+$/.test(v) ? BigInt(v) : null);
const units = (raw: bigint, decimals: number) => Number(raw) / 10 ** decimals;

export async function readBalances(rpc: AlchemyProvider["rpc"], address: string): Promise<EvmBalances | null> {
  const native = hex(await rpc("eth_getBalance", [address, "latest"]));
  const sent = hex(await rpc("eth_getTransactionCount", [address, "latest"]));
  if (native === null || sent === null) return null;
  let tokens: EvmBalances["tokens"] = [];
  let tokenCount: number | null = null;
  try {
    const r = (await rpc("alchemy_getTokenBalances", [address, "erc20"])) as { tokenBalances?: { contractAddress?: string; tokenBalance?: string }[] };
    const held = (r?.tokenBalances ?? []).filter((b) => b.contractAddress && (hex(b.tokenBalance) ?? 0n) > 0n);
    tokenCount = held.length;
    for (const b of held.slice(0, MAX_TOKENS)) {
      const m = (await rpc("alchemy_getTokenMetadata", [b.contractAddress])) as { decimals?: number | null; symbol?: string | null };
      if (typeof m?.decimals === "number") tokens = [...tokens, { address: b.contractAddress!.toLowerCase(), symbol: m.symbol?.slice(0, 24) || null, amount: units(hex(b.tokenBalance)!, m.decimals) }];
    }
  } catch (e) {
    logger.warn("evm token balances unavailable", { error: e instanceof Error ? e.name : "error" });
  }
  return { native: units(native, 18), sent: Number(sent), tokens, tokenCount };
}

/** ERC-20 totalSupply() and decimals(). null when the address does not answer like a token. */
export async function readSupply(rpc: AlchemyProvider["rpc"], address: string): Promise<EvmSupply | null> {
  const call = async (data: string) => hex(await rpc("eth_call", [{ to: address, data }, "latest"]));
  const supply = await call("0x18160ddd");
  const decimals = await call("0x313ce567");
  if (supply === null || decimals === null || decimals > 36n) return null;
  return { supply: units(supply, Number(decimals)), decimals: Number(decimals) };
}

/** Runs one read within the chain's daily cap, cached for 5 minutes. A failure only leaves the figure out. */
export async function budgeted<T>(chain: EvmChain, name: string, calls: number, run: (rpc: AlchemyProvider["rpc"]) => Promise<T | null>): Promise<T | null> {
  const cfg = await getRuntimeConfig();
  const key = cfg.alchemyKeys[chain];
  if (cfg.mode !== "live" || !key) return null;
  const id = `${chain}:${name}`;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.value as T;
  try {
    const repo = await getRepository();
    const day = utcDay(new Date());
    const lease = await leaseBudget(repo, { provider: `alchemy:${chain}`, day, calls, dailyCap: cfg.dailyApiCap });
    const provider = new AlchemyProvider(chain, key, { maxCalls: lease.granted });
    try {
      if (lease.granted < calls) return null;
      const value = await run(provider.rpc.bind(provider));
      if (value !== null) {
        if (cache.size > 500) cache.clear();
        cache.set(id, { at: Date.now(), value });
      }
      return value;
    } finally {
      await lease.wallets(repo).addProviderUsage(`alchemy:${chain}`, day, provider.calls);
      await lease.release();
    }
  } catch (e) {
    // Messages never contain the URL, which carries the key.
    logger.warn("evm read failed", { chain, error: e instanceof Error ? e.message : "error" });
    return null;
  }
}

export const getEvmBalances = (chain: EvmChain, address: string) => budgeted(chain, `bal:${address}`, 3 + MAX_TOKENS, (rpc) => readBalances(rpc, address));
/** Keyless public endpoints, used only for the two token constants when Alchemy cannot answer. */
const PUBLIC_RPC: Record<EvmChain, string> = { ethereum: "https://ethereum-rpc.publicnode.com", base: "https://mainnet.base.org", bnb: "https://bsc-dataseed.bnbchain.org" };

export const publicRpc = (chain: EvmChain): AlchemyProvider["rpc"] => async (method, params) => {
  const res = await fetch(PUBLIC_RPC[chain], {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const body = (await res.json()) as { result?: unknown; error?: unknown };
  if (body.error) throw new Error("RPC error");
  return body.result;
};

export async function getEvmSupply(chain: EvmChain, address: string): Promise<EvmSupply | null> {
  const first = await budgeted(chain, `supply:${address}`, 2, (rpc) => readSupply(rpc, address));
  if (first) return first;
  if ((await getRuntimeConfig()).mode !== "live") return null;
  return readSupply(publicRpc(chain), address).catch(() => null);
}
