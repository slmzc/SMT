import "server-only";
import { WRAPPED_NATIVE, leaseBudget, safeLogoUrl, utcDay, type EvmChain, type MarketSource } from "@smia/shared";
import { AlchemyProvider } from "./alchemy";
import { PUBLIC_RPC, MIN_LIQUIDITY_USD, getEvmMarket, type EvmMarket } from "./evm-market";
import { logger } from "./logger";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

/** Tokens listed per wallet. Unsolicited spam tokens are common, so a long list is not value. */
const MAX_TOKENS = 30;
const PAGES = 2;
export { MIN_LIQUIDITY_USD };
export interface EvmToken { address: string; symbol: string | null; name: string | null; amount: number; priceUsd: number | null; valueUsd: number | null; logoUrl: string | null; priceSource?: MarketSource }
export interface EvmBalances { native: number; nativeUsd: number | null; sent: number; tokens: EvmToken[]; tokenCount: number | null; /** More tokens exist than were checked. */ more: boolean }
export interface EvmSupply { supply: number; decimals: number }

const cache = new Map<string, { at: number; value: unknown }>();
const hex = (v: unknown) => (typeof v === "string" && /^0x[0-9a-fA-F]+$/.test(v) ? BigInt(v) : null);
const units = (raw: bigint, decimals: number) => Number(raw) / 10 ** decimals;
// Alchemy gives no liquidity figure; such a price is labelled and left out of totals.
const priceOf = (m: EvmMarket | undefined) => (m?.priceUsd && (m.source === "alchemy" || (m.liquidityUsd ?? 0) >= MIN_LIQUIDITY_USD) ? m.priceUsd : null);

export async function readBalances(
  rpc: AlchemyProvider["rpc"],
  address: string,
  opts: { batch: AlchemyProvider["batch"]; market: (addresses: string[]) => Promise<Map<string, EvmMarket>>; wrapped: string },
): Promise<EvmBalances | null> {
  const native = hex(await rpc("eth_getBalance", [address, "latest"]));
  const sent = hex(await rpc("eth_getTransactionCount", [address, "latest"]));
  if (native === null || sent === null) return null;
  let tokens: EvmToken[] = [];
  let tokenCount: number | null = null;
  let more = false;
  let nativeUsd: number | null = null;
  try {
    const held: { contractAddress: string; raw: bigint }[] = [];
    let pageKey: string | undefined;
    for (let page = 0; page < PAGES; page++) {
      const r = (await rpc("alchemy_getTokenBalances", [address, "erc20", ...(pageKey ? [{ pageKey }] : [])])) as { tokenBalances?: { contractAddress?: string; tokenBalance?: string }[]; pageKey?: string };
      for (const b of r?.tokenBalances ?? []) {
        const raw = hex(b.tokenBalance) ?? 0n;
        if (b.contractAddress && raw > 0n) held.push({ contractAddress: b.contractAddress.toLowerCase(), raw });
      }
      pageKey = r?.pageKey;
      if (!pageKey) break;
    }
    more = Boolean(pageKey);
    tokenCount = held.length;
    const market = await opts.market([opts.wrapped, ...held.map((h) => h.contractAddress)]);
    const coin = priceOf(market.get(opts.wrapped));
    nativeUsd = coin === null ? null : units(native, 18) * coin;
    // Tokens a real market prices come first, so spam does not push them off the list.
    const chosen = [...held].sort((a, b) => Number(priceOf(market.get(b.contractAddress)) !== null) - Number(priceOf(market.get(a.contractAddress)) !== null)).slice(0, MAX_TOKENS);
    const metadata = await opts.batch(chosen.map((h) => ["alchemy_getTokenMetadata", [h.contractAddress]]));
    tokens = chosen.flatMap((h, i) => {
      const meta = metadata[i] as { decimals?: number | null; symbol?: string | null; name?: string | null; logo?: string | null } | null;
      if (typeof meta?.decimals !== "number") return [];
      const listed = market.get(h.contractAddress);
      const amount = units(h.raw, meta.decimals);
      const priceUsd = priceOf(listed);
      return [{
        address: h.contractAddress,
        symbol: (listed?.symbol || meta.symbol)?.slice(0, 24) || null,
        name: (listed?.name || meta.name)?.slice(0, 48) || null,
        amount, priceUsd, valueUsd: priceUsd === null ? null : amount * priceUsd,
        logoUrl: listed?.logoUrl ?? safeLogoUrl(meta.logo),
        ...(priceUsd === null || !listed ? {} : { priceSource: listed.source }),
      }];
    }).sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  } catch (e) {
    logger.warn("evm token balances unavailable", { error: e instanceof Error ? e.name : "error" });
  }
  return { native: units(native, 18), nativeUsd, sent: Number(sent), tokens, tokenCount, more };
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
export async function budgeted<T>(chain: EvmChain, name: string, calls: number, run: (rpc: AlchemyProvider["rpc"], batch: AlchemyProvider["batch"]) => Promise<T | null>): Promise<T | null> {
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
      const value = await run(provider.rpc.bind(provider), provider.batch.bind(provider));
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

export const getEvmBalances = (chain: EvmChain, address: string) =>
  budgeted(chain, `bal:${address}`, 2 + PAGES + Math.ceil(MAX_TOKENS / 10), (rpc, batch) =>
    readBalances(rpc, address, { batch, wrapped: WRAPPED_NATIVE[chain], market: (list) => getEvmMarket(chain, list) }));
/** Single reads through the keyless public endpoint, used for token constants when Alchemy cannot answer. */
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

/** Alchemy's token metadata (symbol, name, icon) for up to 50 tokens, within the daily cap. null = it did not answer. */
export const getEvmMetadata = (chain: EvmChain, addresses: readonly string[]) =>
  budgeted(chain, `meta:${addresses.join(",")}`, Math.ceil(addresses.length / 10), async (_rpc, batch) => {
    const answers = await batch(addresses.map((a) => ["alchemy_getTokenMetadata", [a]]));
    return new Map(addresses.flatMap((a, i) => {
      const m = answers[i] as { symbol?: string | null; name?: string | null; logo?: string | null } | null;
      return m ? [[a, { symbol: m.symbol || null, name: m.name || null, logoUrl: m.logo || null }] as const] : [];
    }));
  });

/** Estimated USD of a wallet's listed holdings. Prices with unknown liquidity are not added: spam could inflate the sum. */
export const countedUsd = (b: EvmBalances) => (b.nativeUsd ?? 0) + b.tokens.reduce((n, t) => n + (t.priceSource === "alchemy" ? 0 : t.valueUsd ?? 0), 0);
