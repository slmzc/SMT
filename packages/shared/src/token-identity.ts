import { SOL_MINT } from "./analytics";
import { EVM_NATIVE, EVM_STABLES, WRAPPED_NATIVE } from "./evm";
import { VERIFIED_COINS, verifiedOnChain } from "./verified-coins";

/**
 * Display identity of a token (symbol, name, logo). Names come from third parties and from whoever created the token:
 * they are NOT verified, anyone can name a token "USDC". The UI always shows the address next to the name.
 */
export interface TokenIdentity {
  mint: string;
  symbol: string | null;
  name: string | null;
  logoUrl: string | null;
  source: string;
  fetchedAt: string;
}

const known = (mint: string, symbol: string, name: string): TokenIdentity => ({ mint, symbol, name, logoUrl: null, source: "builtin", fetchedAt: "1970-01-01T00:00:00.000Z" });
/** Solana names that never need a look-up. The wrapped SOL mint stands for SOL itself. */
export const BUILTIN_TOKENS: ReadonlyMap<string, TokenIdentity> = new Map(
  [known(SOL_MINT, "SOL", "Solana"), ...verifiedOnChain("solana").filter((c) => c.address !== SOL_MINT).map((c) => known(c.address, c.symbol, c.name))].map((t) => [t.mint, t]),
);

const RESERVED = new Set(["SOL", "WSOL", "USDC", "USDT", "PYUSD", "EURC"]);
const EVM_RESERVED = new Set(["ETH", "WETH", "BNB", "WBNB", "USDC", "USDT", "USDG", "DAI", "PYUSD", "EURC", "USDBC"]);
const EVM_REAL = new Set([
  ...Object.values(WRAPPED_NATIVE), ...Object.values(EVM_STABLES).flatMap((s) => Object.keys(s)),
  ...VERIFIED_COINS.filter((c) => c.chain !== "solana").map((c) => c.address),
]);
/** A token that uses a well-known coin's symbol but is not one of the app's known contracts for it. */
export function isLookAlike(t: Pick<TokenIdentity, "mint" | "symbol">): boolean {
  const symbol = t.symbol?.toUpperCase();
  if (!symbol) return false;
  if (t.mint === EVM_NATIVE) return false;
  if (t.mint.startsWith("0x")) return EVM_RESERVED.has(symbol) && !EVM_REAL.has(t.mint.toLowerCase());
  return RESERVED.has(symbol) && !BUILTIN_TOKENS.has(t.mint);
}

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  // Control, zero-width and bidirectional-override characters can disguise a name.
  const s = v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim();
  return s ? s.slice(0, max) : null;
};

/** Only the data providers' own image hosts: an arbitrary logo URL would let a token creator see who views it. */
const LOGO_HOSTS = new Set(["dd.dexscreener.com", "cdn.dexscreener.com", "static.alchemyapi.io", "assets.geckoterminal.com", "coin-images.coingecko.com"]);
export function safeLogoUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && LOGO_HOSTS.has(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

export function makeIdentity(mint: string, raw: { symbol?: unknown; name?: unknown; logoUrl?: unknown }, source: string, now: string): TokenIdentity {
  return { mint, symbol: clean(raw.symbol, 16), name: clean(raw.name, 48), logoUrl: safeLogoUrl(raw.logoUrl), source, fetchedAt: now };
}

const named = (t: TokenIdentity) => Boolean(t.symbol || t.name);

/** DexScreener `/tokens/v1/solana/{addresses}`: an array of pairs. Identity is taken from the deepest pair where the mint is the base. */
export function parseDexScreenerTokens(body: unknown, mints: readonly string[], now: string): TokenIdentity[] {
  type Pair = { baseToken?: { address?: string; name?: string; symbol?: string }; liquidity?: { usd?: number }; info?: { imageUrl?: string } };
  const wanted = new Set(mints);
  const best = new Map<string, Pair>();
  for (const p of Array.isArray(body) ? (body as Pair[]) : []) {
    const mint = p?.baseToken?.address;
    if (!mint || !wanted.has(mint)) continue;
    const prev = best.get(mint);
    if (!prev || (p.liquidity?.usd ?? 0) > (prev.liquidity?.usd ?? 0)) best.set(mint, p);
  }
  return [...best].map(([mint, p]) => makeIdentity(mint, { symbol: p.baseToken?.symbol, name: p.baseToken?.name, logoUrl: p.info?.imageUrl }, "dexscreener", now)).filter(named);
}

/** Helius DAS `getAssetBatch` result array. */
export function parseHeliusAssets(result: unknown, mints: readonly string[], now: string): TokenIdentity[] {
  type Asset = { id?: string; content?: { metadata?: { name?: string; symbol?: string } }; token_info?: { symbol?: string } };
  const wanted = new Set(mints);
  return (Array.isArray(result) ? (result as Array<Asset | null>) : [])
    .filter((a): a is Asset => Boolean(a?.id && wanted.has(a.id)))
    .map((a) => makeIdentity(a.id!, { symbol: a.content?.metadata?.symbol || a.token_info?.symbol, name: a.content?.metadata?.name }, "helius", now))
    .filter(named);
}

export interface TokenIdentityRepository {
  getMany(mints: readonly string[]): Promise<TokenIdentity[]>;
  upsertMany(items: readonly TokenIdentity[]): Promise<void>;
  /** Cached tokens whose symbol or name contains the text. */
  search(text: string, limit?: number): Promise<TokenIdentity[]>;
}

export interface TokenIdentitySource {
  id: string;
  batchSize: number;
  fetch(mints: readonly string[]): Promise<TokenIdentity[]>;
}

const FOUND_TTL_MS = 7 * 24 * 3_600_000;
const MISSING_TTL_MS = 24 * 3_600_000;

/**
 * Cache first, then each source in order for what is still unknown. Bounded by `maxFetch` mints per call.
 * A source failure never throws and never caches "unknown", so it is retried next time.
 */
export async function resolveTokenIdentities(
  mints: readonly string[],
  deps: { repo: TokenIdentityRepository; sources: readonly TokenIdentitySource[]; now?: Date; maxFetch?: number },
): Promise<Map<string, TokenIdentity>> {
  const now = deps.now ?? new Date();
  const unique = [...new Set(mints.filter(Boolean))];
  const out = new Map<string, TokenIdentity>();
  for (const m of unique) {
    const b = BUILTIN_TOKENS.get(m);
    if (b) out.set(m, b);
  }
  const rest = unique.filter((m) => !out.has(m));
  const cached = new Map((await deps.repo.getMany(rest)).map((t) => [t.mint, t]));
  let missing: string[] = [];
  for (const m of rest) {
    const c = cached.get(m);
    if (c && named(c)) out.set(m, c); // a stale name is better than none while it is refreshed
    if (!c || now.getTime() - Date.parse(c.fetchedAt) > (named(c) ? FOUND_TTL_MS : MISSING_TTL_MS)) missing.push(m);
  }
  missing = missing.slice(0, deps.maxFetch ?? 90);
  const asked = [...missing];
  const found: TokenIdentity[] = [];
  let complete = deps.sources.length > 0;
  for (const source of deps.sources) {
    for (let i = 0; i < missing.length; i += source.batchSize) {
      try {
        found.push(...(await source.fetch(missing.slice(i, i + source.batchSize))));
      } catch {
        complete = false;
      }
    }
    const have = new Set(found.map((t) => t.mint));
    missing = missing.filter((m) => !have.has(m));
    if (!missing.length) break;
  }
  for (const t of found) out.set(t.mint, t);
  const unknown = complete ? missing.filter((m) => asked.includes(m) && !cached.get(m)?.symbol).map((m) => makeIdentity(m, {}, "none", now.toISOString())) : [];
  if (found.length || unknown.length) await deps.repo.upsertMany([...found, ...unknown]);
  return out;
}

export class MemoryTokenIdentityRepository implements TokenIdentityRepository {
  private items = new Map<string, TokenIdentity>();
  async getMany(mints: readonly string[]) {
    return mints.flatMap((m) => this.items.get(m) ?? []);
  }
  async upsertMany(items: readonly TokenIdentity[]) {
    for (const t of items) this.items.set(t.mint, { ...t });
  }
  async search(text: string, limit = 20) {
    const q = text.toLowerCase();
    return [...this.items.values()].filter((t) => t.symbol?.toLowerCase().includes(q) || t.name?.toLowerCase().includes(q)).slice(0, limit);
  }
}
