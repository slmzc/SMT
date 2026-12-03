import "server-only";
import {
  BUILTIN_TOKENS, EVM_NATIVE, EVM_STABLES, NATIVE_SYMBOL, isValidAddress, makeIdentity, parseDexScreenerTokens, parseHeliusAssets, resolveTokenIdentities,
  decodeAbiString, type EvmChain, type TokenIdentity, type TokenIdentitySource,
} from "@smia/shared";
import { getEvmMarket, publicBatch } from "./evm-market";
import { logger } from "./logger";
import { leaseHelius } from "./provider-budget";
import { getConfig, getTokenIdentityRepository, getTokenRepository } from "./repository";

const TIMEOUT_MS = 4_000;

const dexscreener: TokenIdentitySource = {
  id: "dexscreener",
  batchSize: 30,
  async fetch(mints) {
    const res = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${mints.map(encodeURIComponent).join(",")}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`DexScreener ${res.status}`);
    return parseDexScreenerTokens(await res.json(), mints, new Date().toISOString());
  },
};

/** One batched DAS request, counted against the automation share of the daily budget. Errors never include the URL. */
const helius = (key: string): TokenIdentitySource => ({
  id: "helius",
  batchSize: 100,
  async fetch(mints) {
    const lease = await leaseHelius(1, "tick");
    if (lease.granted < 1) throw new Error("budget used up");
    const res = await fetch(`https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(key)}`, {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({ jsonrpc: "2.0", id: "smr-names", method: "getAssetBatch", params: { ids: mints } }),
    });
    if (!res.ok) throw new Error(`Helius ${res.status}`);
    const body = (await res.json()) as { result?: unknown; error?: unknown };
    if (body.error) throw new Error("Helius getAssetBatch failed");
    return parseHeliusAssets(body.result, mints, new Date().toISOString());
  },
});

/** Demo mints are invented, so their names are visibly invented too. */
const demo: TokenIdentitySource = {
  id: "synthetic",
  batchSize: 100,
  async fetch(mints) {
    const now = new Date().toISOString();
    return mints.map((m) => makeIdentity(m, { symbol: `DEMO-${m.slice(0, 3).toUpperCase()}`, name: "Synthetic demo token" }, "synthetic", now));
  },
};

/** Names already stored in the token registry (no request needed). */
const registry: TokenIdentitySource = {
  id: "registry",
  batchSize: 100,
  async fetch(mints) {
    const wanted = new Set(mints);
    const page = await (await getTokenRepository()).listTokens({ chain: "solana", status: "all", pageSize: 100 });
    const now = new Date().toISOString();
    return page.items.filter((t) => wanted.has(t.address) && (t.symbol || t.name)).map((t) => makeIdentity(t.address, { symbol: t.symbol, name: t.name, logoUrl: t.logoUrl }, "registry", now));
  },
};

/**
 * Names for the tokens on a page, looked up automatically. Naming is a convenience: any failure leaves addresses visible
 * and never breaks the page.
 */
export async function getTokenNames(mints: readonly string[]): Promise<Map<string, TokenIdentity>> {
  try {
    const cfg = getConfig();
    const valid = mints.filter((m) => BUILTIN_TOKENS.has(m) || isValidAddress("solana", m));
    const sources = cfg.mode === "demo" ? [registry, demo]
      : [registry, ...(cfg.tokenMetadataProvider === "none" ? [] : [dexscreener, ...(cfg.heliusKey ? [helius(cfg.heliusKey)] : [])])];
    return await resolveTokenIdentities(valid, { repo: await getTokenIdentityRepository(), sources });
  } catch (e) {
    logger.warn("token names unavailable", { error: e instanceof Error ? e.message : String(e) });
    return new Map(mints.flatMap((m) => (BUILTIN_TOKENS.has(m) ? [[m, BUILTIN_TOKENS.get(m)!] as const] : [])));
  }
}

/** Fills in a missing label with the token's looked-up symbol, for lists that show a label. */
export async function withTokenNames<T extends { mint: string; label?: string | null }>(items: readonly T[]): Promise<T[]> {
  const names = await getTokenNames(items.map((i) => i.mint));
  return items.map((i) => ({ ...i, label: i.label ?? names.get(i.mint)?.symbol ?? null }));
}

const evmNames = new Map<string, TokenIdentity>();

/**
 * EVM token names: DexScreener first (deepest listing), then symbol() / name() read from the token contract through the
 * public RPC for tokens no market lists. Kept in memory only. A token that answers neither keeps its address.
 */
export async function getEvmTokenNames(chain: EvmChain, addresses: readonly string[]): Promise<Map<string, TokenIdentity>> {
  const now = new Date().toISOString();
  const out = new Map<string, TokenIdentity>([[EVM_NATIVE, makeIdentity(EVM_NATIVE, { symbol: NATIVE_SYMBOL[chain], name: "Native coin" }, "registry", now)]]);
  for (const [address, symbol] of Object.entries(EVM_STABLES[chain])) out.set(address, makeIdentity(address, { symbol }, "registry", now));
  const cfg = getConfig();
  if (cfg.mode !== "live" || cfg.tokenMetadataProvider === "none") return out;
  let wanted = [...new Set(addresses.map((a) => a.toLowerCase()))].filter((a) => !out.has(a) && isValidAddress(chain, a));
  for (const a of wanted) {
    const hit = evmNames.get(`${chain}:${a}`);
    if (hit) out.set(a, hit);
  }
  wanted = wanted.filter((a) => !out.has(a)).slice(0, 120);
  const keep = (address: string, identity: TokenIdentity) => {
    if (evmNames.size > 5000) evmNames.clear();
    evmNames.set(`${chain}:${address}`, identity);
    out.set(address, identity);
  };
  for (const [address, m] of await getEvmMarket(chain, wanted)) {
    if (m.symbol) keep(address, makeIdentity(address, { symbol: m.symbol, name: m.name, logoUrl: m.logoUrl }, "dexscreener", now));
  }
  const unnamed = wanted.filter((a) => !out.has(a)).slice(0, 40);
  try {
    const answers = await publicBatch(chain, unnamed.flatMap((to) => [["eth_call", [{ to, data: "0x95d89b41" }, "latest"]], ["eth_call", [{ to, data: "0x06fdde03" }, "latest"]]] as [string, unknown[]][]));
    unnamed.forEach((address, i) => {
      const symbol = decodeAbiString(answers[i * 2], 16);
      if (symbol) keep(address, makeIdentity(address, { symbol, name: decodeAbiString(answers[i * 2 + 1]) }, "contract", now));
    });
  } catch (e) {
    logger.warn("evm contract names unavailable", { error: e instanceof Error ? e.name : "error" });
  }
  return out;
}
