import "server-only";
import {
  BUILTIN_TOKENS, EVM_NATIVE, EVM_STABLES, NATIVE_SYMBOL, isValidAddress, makeIdentity, parseDexScreenerTokens, parseHeliusAssets, resolveTokenIdentities,
  decodeAbiString, safeLogoUrl, verifiedOnChain, WRAPPED_NATIVE, type EvmChain, type TokenIdentity, type TokenIdentitySource,
} from "@smia/shared";
import { getEvmMarket, publicBatch } from "./evm-market";
import { getEvmMetadata } from "./evm-read";
import { GECKO_BATCH, geckoTokens } from "./geckoterminal";
import { logger } from "./logger";
import { getMarketSwitches } from "./market-switches";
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

const geckoterminal: TokenIdentitySource = {
  id: "geckoterminal",
  batchSize: GECKO_BATCH,
  async fetch(mints) {
    const now = new Date().toISOString();
    return [...await geckoTokens("solana", mints)].filter(([, t]) => t.symbol || t.name).map(([mint, t]) => makeIdentity(mint, t, "geckoterminal", now));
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
    const on = cfg.mode === "demo" ? { dexscreener: false, geckoterminal: false } : await getMarketSwitches();
    const sources = cfg.mode === "demo" ? [registry, demo]
      : [registry, ...(cfg.tokenMetadataProvider === "none" ? [] : [...(on.dexscreener ? [dexscreener] : []), ...(on.geckoterminal ? [geckoterminal] : []), ...(cfg.heliusKey ? [helius(cfg.heliusKey)] : [])])];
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
const NAMED_TTL = 7 * 24 * 3_600_000;
const UNNAMED_TTL = 24 * 3_600_000;

/** symbol() / name() from the token contract through the public RPC, ten calls at a time (public endpoints cap batches). */
async function contractNames(chain: EvmChain, addresses: readonly string[]): Promise<Map<string, { symbol: string; name: string | null }>> {
  const out = new Map<string, { symbol: string; name: string | null }>();
  for (let i = 0; i < addresses.length; i += 5) {
    const group = addresses.slice(i, i + 5);
    try {
      const answers = await publicBatch(chain, group.flatMap((to) => [["eth_call", [{ to, data: "0x95d89b41" }, "latest"]], ["eth_call", [{ to, data: "0x06fdde03" }, "latest"]]] as [string, unknown[]][]));
      group.forEach((address, j) => {
        const symbol = decodeAbiString(answers[j * 2], 16);
        if (symbol) out.set(address, { symbol, name: decodeAbiString(answers[j * 2 + 1]) });
      });
    } catch (e) {
      logger.warn("evm contract names unavailable", { error: e instanceof Error ? e.name : "error" });
      break;
    }
  }
  return out;
}

/**
 * EVM token names and icons: stored answers first, then DexScreener (deepest listing), then Alchemy's token metadata, then
 * the token contract itself. Answers are kept in the shared identity cache under "<chain>:<address>", because the same
 * address can be a different token on another chain. A token that answers nowhere keeps its address.
 */
export async function getEvmTokenNames(chain: EvmChain, addresses: readonly string[]): Promise<Map<string, TokenIdentity>> {
  const now = new Date().toISOString();
  const wrapped = WRAPPED_NATIVE[chain];
  const out = new Map<string, TokenIdentity>([[EVM_NATIVE, makeIdentity(EVM_NATIVE, { symbol: NATIVE_SYMBOL[chain], name: "Native coin" }, "registry", now)]]);
  // Listed and verified coins keep their own symbol whatever a listing calls them.
  const verified = verifiedOnChain(chain);
  const fixed = new Map([...Object.entries(EVM_STABLES[chain]), ...verified.map((c) => [c.address, c.symbol] as const)]);
  for (const [address, symbol] of fixed) out.set(address, makeIdentity(address, { symbol, name: verified.find((c) => c.address === address)?.name }, "registry", now));
  const cfg = getConfig();
  if (cfg.mode !== "live" || cfg.tokenMetadataProvider === "none") return out;
  const asked = [...new Set(addresses.map((a) => a.toLowerCase()))];
  // The coin's icon is its wrapped token's icon.
  const wanted = [...new Set([...(asked.includes(EVM_NATIVE) ? [wrapped] : []), ...asked.filter((a) => isValidAddress(chain, a))])].slice(0, 150);
  const found = new Map<string, TokenIdentity>();
  const stale = new Map<string, TokenIdentity>();
  const take = (address: string, t: TokenIdentity) => {
    const age = Date.parse(now) - Date.parse(t.fetchedAt);
    if (age < (t.symbol ? NAMED_TTL : UNNAMED_TTL)) found.set(address, t);
    else if (t.symbol) stale.set(address, t);
  };
  for (const a of wanted) {
    const hit = evmNames.get(`${chain}:${a}`);
    if (hit) take(a, hit);
  }
  let store: Awaited<ReturnType<typeof getTokenIdentityRepository>> | null = null;
  try {
    store = await getTokenIdentityRepository();
    for (const t of await store.getMany(wanted.filter((a) => !found.has(a)).map((a) => `${chain}:${a}`))) {
      const address = t.mint.slice(chain.length + 1);
      take(address, { ...t, mint: address });
    }
  } catch (e) {
    logger.warn("stored evm names unavailable", { error: e instanceof Error ? e.name : "error" });
  }
  const missing = wanted.filter((a) => !found.has(a)).slice(0, 120);
  if (missing.length) {
    const draft = new Map<string, { symbol: string | null; name: string | null; logoUrl: string | null }>();
    const add = (a: string, v: { symbol?: string | null; name?: string | null; logoUrl?: string | null }) => {
      const cur = draft.get(a) ?? { symbol: null, name: null, logoUrl: null };
      draft.set(a, { symbol: cur.symbol || v.symbol || null, name: cur.name || v.name || null, logoUrl: cur.logoUrl || safeLogoUrl(v.logoUrl) });
    };
    for (const [a, m] of await getEvmMarket(chain, missing)) add(a, m);
    const short = missing.filter((a) => !draft.get(a)?.symbol || !draft.get(a)?.logoUrl).slice(0, 50);
    const meta = short.length ? await getEvmMetadata(chain, short) : null;
    for (const [a, m] of meta ?? []) add(a, m);
    for (const [a, v] of await contractNames(chain, missing.filter((a) => !draft.get(a)?.symbol).slice(0, 40))) add(a, v);
    const fresh: TokenIdentity[] = [];
    for (const a of missing) {
      const d = draft.get(a);
      // "Nothing known" is only remembered when the metadata source really answered; a failure is asked again.
      if (!d?.symbol && !d?.logoUrl && !meta) continue;
      const t = makeIdentity(a, { symbol: fixed.get(a) ?? d?.symbol, name: d?.name, logoUrl: d?.logoUrl }, d ? "evm" : "none", now);
      found.set(a, t);
      fresh.push(t);
    }
    if (evmNames.size > 5000) evmNames.clear();
    for (const t of fresh) evmNames.set(`${chain}:${t.mint}`, t);
    if (store && fresh.length) await store.upsertMany(fresh.map((t) => ({ ...t, mint: `${chain}:${t.mint}` }))).catch((e) => logger.warn("evm names not stored", { error: e instanceof Error ? e.name : "error" }));
  }
  for (const a of wanted) {
    const t = found.get(a)?.symbol ? found.get(a)! : stale.get(a) ?? found.get(a);
    if (!t) continue;
    const symbol = fixed.get(a);
    if (symbol) out.set(a, { ...t, symbol });
    else if (t.symbol || t.name || t.logoUrl) out.set(a, t);
  }
  const coin = out.get(wrapped)?.logoUrl;
  if (coin) out.set(EVM_NATIVE, { ...out.get(EVM_NATIVE)!, logoUrl: coin });
  return out;
}
