import {
  ProviderError,
  type LabelProvider,
  type MarketLiquidityProvider,
  type TokenMetadataProvider,
  type WalletBalanceProvider,
  type WalletLabel,
} from "./providers";
import type { EntityIndex } from "./known-entities";
import type { Chain } from "./types";

/**
 * SMR-M1 provider runtime: caching, request accounting, request limits, timeouts and health.
 * Pure TypeScript (no I/O, no env access) so it is unit-testable; the web app injects configuration.
 * Nothing here ever stores or returns a secret: error text is redacted before it is recorded.
 */

export interface ProviderGuardOptions {
  /** Cache entry lifetime (seconds). */
  ttlSeconds: number;
  /** Max cached entries across all providers (oldest evicted first). */
  maxEntries: number;
  /** Per-call timeout (ms). A timed-out call is recorded as an error and surfaces as ProviderError. */
  timeoutMs: number;
  /** Max provider calls per rolling minute, per provider id. Calls above it are refused, not queued. */
  maxRequestsPerMinute: number;
  now?: () => number;
}

export const DEFAULT_GUARD_OPTIONS: ProviderGuardOptions = { ttlSeconds: 900, maxEntries: 5000, timeoutMs: 10_000, maxRequestsPerMinute: 120 };

/** Removes API keys / bearer tokens / long opaque tokens from text before it is stored or shown. */
export function redactSecrets(text: string): string {
  return text
    .replace(/(api[-_]?key|apikey|token|secret|authorization)=([^&\s"']+)/gi, "$1=[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "Bearer [redacted]")
    .replace(/https?:\/\/[^\s"']*\?[^\s"']*/g, (u) => u.split("?")[0] + "?[redacted]")
    .slice(0, 200);
}

export class TtlCache<V> {
  private store = new Map<string, { value: V; expires: number }>();
  constructor(
    private ttlMs: number,
    private maxEntries: number,
    private now: () => number = Date.now,
  ) {}
  get(key: string): V | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.expires <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key: string, value: V): void {
    this.store.delete(key);
    this.store.set(key, { value, expires: this.now() + this.ttlMs });
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }
  get size() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
}

export interface ProviderStats {
  provider: string;
  requests: number;
  successes: number;
  errors: number;
  /** HTTP 429 / quota-style failures, including calls refused by the local request limit. */
  rateLimited: number;
  /** Calls refused locally because the per-minute request limit was reached. */
  limitDenied: number;
  cacheHits: number;
  avgLatencyMs: number | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  /** Redacted, truncated. Never contains a URL query string or key. */
  lastError: string | null;
}

/** In-memory request accounting (per process). Durable daily usage lives in `provider_usage` (budget.ts). */
export class ProviderStatsRecorder {
  private stats = new Map<string, ProviderStats & { latencySum: number }>();
  constructor(private now: () => number = Date.now) {}

  private row(provider: string) {
    let r = this.stats.get(provider);
    if (!r) {
      r = { provider, requests: 0, successes: 0, errors: 0, rateLimited: 0, limitDenied: 0, cacheHits: 0, avgLatencyMs: null, lastSuccessAt: null, lastErrorAt: null, lastError: null, latencySum: 0 };
      this.stats.set(provider, r);
    }
    return r;
  }
  private iso() {
    return new Date(this.now()).toISOString();
  }
  cacheHit(provider: string) {
    this.row(provider).cacheHits += 1;
  }
  success(provider: string, latencyMs: number) {
    const r = this.row(provider);
    r.requests += 1;
    r.successes += 1;
    r.latencySum += latencyMs;
    r.avgLatencyMs = Math.round(r.latencySum / r.successes);
    r.lastSuccessAt = this.iso();
  }
  failure(provider: string, error: unknown, opts: { limitDenied?: boolean } = {}) {
    const r = this.row(provider);
    const status = error instanceof ProviderError ? error.status : undefined;
    if (opts.limitDenied) r.limitDenied += 1;
    else r.requests += 1;
    r.errors += 1;
    if (status === 429 || opts.limitDenied) r.rateLimited += 1;
    r.lastErrorAt = this.iso();
    r.lastError = redactSecrets(error instanceof Error ? error.message : String(error));
  }
  snapshot(): ProviderStats[] {
    return [...this.stats.values()].map(({ latencySum: _l, ...s }) => ({ ...s }));
  }
  reset() {
    this.stats.clear();
  }
}

/** Rolling-minute request limiter, one window per provider id. */
export class RequestLimiter {
  private windows = new Map<string, number[]>();
  constructor(
    private perMinute: number,
    private now: () => number = Date.now,
  ) {}
  /** True (and counted) when the call may proceed. */
  tryAcquire(provider: string): boolean {
    const t = this.now();
    const w = (this.windows.get(provider) ?? []).filter((x) => t - x < 60_000);
    if (w.length >= this.perMinute) {
      this.windows.set(provider, w);
      return false;
    }
    w.push(t);
    this.windows.set(provider, w);
    return true;
  }
}

/** Shared runtime handed to every guarded provider. One per process. */
export class ProviderRuntime {
  readonly recorder: ProviderStatsRecorder;
  readonly cache: TtlCache<unknown>;
  private limiter: RequestLimiter;
  readonly options: ProviderGuardOptions;
  private now: () => number;

  constructor(options: Partial<ProviderGuardOptions> = {}, recorder?: ProviderStatsRecorder) {
    this.options = { ...DEFAULT_GUARD_OPTIONS, ...options };
    this.now = this.options.now ?? Date.now;
    this.recorder = recorder ?? new ProviderStatsRecorder(this.now);
    this.cache = new TtlCache<unknown>(this.options.ttlSeconds * 1000, this.options.maxEntries, this.now);
    this.limiter = new RequestLimiter(this.options.maxRequestsPerMinute, this.now);
  }

  /**
   * Runs `fn` with cache lookup, request-limit check, timeout and accounting. Failures are recorded and rethrown
   * as ProviderError (never a raw fetch error that might embed a URL with a key).
   * `null` results are cached too (a "not found" is a valid answer) but only for a short time via the same TTL.
   */
  async call<T>(provider: string, cacheKey: string | null, fn: () => Promise<T>): Promise<T> {
    const key = cacheKey === null ? null : `${provider}|${cacheKey}`;
    if (key !== null) {
      const hit = this.cache.get(key);
      if (hit !== undefined) {
        this.recorder.cacheHit(provider);
        return hit as T;
      }
    }
    if (!this.limiter.tryAcquire(provider)) {
      const err = new ProviderError(`Request limit reached for ${provider} (${this.options.maxRequestsPerMinute}/min).`, 429);
      this.recorder.failure(provider, err, { limitDenied: true });
      throw err;
    }
    const started = this.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ProviderError(`${provider} timed out after ${this.options.timeoutMs} ms.`)), this.options.timeoutMs);
        }),
      ]);
      this.recorder.success(provider, this.now() - started);
      if (key !== null) this.cache.set(key, result);
      return result;
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError(redactSecrets(e instanceof Error ? e.message : "provider call failed"));
      this.recorder.failure(provider, err);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

const norm = (chain: string, address: string) => `${chain}|${chain === "solana" ? address : address.toLowerCase()}`;

/** Wrappers: same interfaces, so callers (scoring, discovery) never know a guard exists. */
export function guardMetadataProvider(p: TokenMetadataProvider, rt: ProviderRuntime): TokenMetadataProvider {
  return { id: p.id, fetchTokenMetadata: (c, a) => rt.call(p.id, `meta|${norm(c, a)}`, () => p.fetchTokenMetadata(c, a)) };
}
export function guardMarketProvider(p: MarketLiquidityProvider, rt: ProviderRuntime): MarketLiquidityProvider {
  // Market data moves fast: use the cache only for the configured TTL (default 15 min) — callers store snapshots anyway.
  return { id: p.id, fetchMarketLiquidity: (c, a) => rt.call(p.id, `market|${norm(c, a)}`, () => p.fetchMarketLiquidity(c, a)) };
}
export function guardBalanceProvider(p: WalletBalanceProvider, rt: ProviderRuntime): WalletBalanceProvider {
  return { id: p.id, fetchBalances: (c, a) => rt.call(p.id, `bal|${norm(c, a)}`, () => p.fetchBalances(c, a)) };
}
export function guardLabelProvider(p: LabelProvider, rt: ProviderRuntime): LabelProvider {
  return { id: p.id, fetchLabel: (c, a) => rt.call(p.id, `label|${norm(c, a)}`, () => p.fetchLabel(c, a)) };
}

/**
 * Label adapter over the known-entity registry (built-in protocol constants + user/DB entries).
 * A label is an evidence-backed hypothesis, not a verified identity: built-in public program addresses are
 * confidence 1, anything else (manual/import) is 0.6.
 */
export class KnownEntityLabelProvider implements LabelProvider {
  readonly id = "builtin-labels";
  constructor(private index: EntityIndex) {}
  async fetchLabel(chain: string, address: string): Promise<WalletLabel | null> {
    const e = this.index.get(chain as Chain, address);
    if (!e) return null;
    return { chain, address, label: e.label, category: e.kind, confidence: e.source === "builtin" ? 1 : 0.6, source: `${this.id}:${e.source}`, fetchedAt: new Date().toISOString() };
  }
}

export type CapabilityKey = "tokenMetadata" | "marketLiquidity" | "walletBalance" | "labels";

export interface CapabilityInput {
  key: CapabilityKey;
  label: string;
  /** Raw setting: auto | helius | dexscreener | builtin | none. */
  selected: string;
  /** Adapter ids actually wired for this capability (empty when disabled or no key/mode). */
  adapters: string[];
  /** Why nothing is wired, when adapters is empty and selected !== "none". */
  unavailableReason?: string;
}

export type HealthStatus = "ok" | "degraded" | "down" | "idle" | "disabled" | "unavailable";

export interface CapabilityHealth {
  key: CapabilityKey;
  label: string;
  selected: string;
  adapters: string[];
  status: HealthStatus;
  detail: string;
  stats: ProviderStats[];
}

export interface ProviderHealthReport {
  generatedAt: string;
  overall: "ok" | "degraded";
  capabilities: CapabilityHealth[];
  budget: { dailyCap: number; usedToday: number | null; remaining: number | null; automationShare: number };
  limits: { timeoutMs: number; maxRequestsPerMinute: number; cacheTtlSeconds: number; cacheMaxEntries: number; cacheEntries: number };
}

/**
 * Pure health derivation. `ok` = recent successes and the last call did not fail; `degraded` = errors exist but the last
 * success is newer than the last error or error rate < 50%; `down` = last call failed and error rate >= 50%;
 * `idle` = wired but never called in this process (health unknown, NOT assumed ok).
 */
export function buildProviderHealth(args: {
  capabilities: CapabilityInput[];
  stats: ProviderStats[];
  budget: { dailyCap: number; usedToday: number | null; automationShare: number };
  limits: Omit<ProviderHealthReport["limits"], "cacheEntries">;
  cacheEntries: number;
  now?: Date;
}): ProviderHealthReport {
  const byId = new Map(args.stats.map((s) => [s.provider, s]));
  const capabilities: CapabilityHealth[] = args.capabilities.map((c) => {
    const base = { key: c.key, label: c.label, selected: c.selected, adapters: c.adapters };
    if (c.selected === "none") return { ...base, status: "disabled", detail: "Disabled by configuration.", stats: [] };
    if (c.adapters.length === 0) return { ...base, status: "unavailable", detail: c.unavailableReason ?? "No adapter is available for this setting.", stats: [] };
    // Composite adapters ("a+b") report per member; stats are recorded under the guarded id.
    const ids = new Set(c.adapters.flatMap((a) => [a, ...a.split("+")]));
    const stats = [...ids].flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
    const total = stats.reduce((n, s) => n + s.requests, 0);
    const errors = stats.reduce((n, s) => n + s.errors, 0);
    if (total === 0 && stats.every((s) => s.cacheHits === 0)) return { ...base, status: "idle", detail: "Configured; not called since the server started, so health is unknown.", stats };
    const last = (k: "lastSuccessAt" | "lastErrorAt") => stats.map((s) => s[k]).filter((x): x is string => Boolean(x)).sort().pop() ?? null;
    const lastOk = last("lastSuccessAt");
    const lastErr = last("lastErrorAt");
    const rate = total > 0 ? errors / total : 0;
    if (errors === 0) return { ...base, status: "ok", detail: `${total} call(s), no errors.`, stats };
    const failingNow = lastErr !== null && (lastOk === null || lastErr >= lastOk);
    if (failingNow && rate >= 0.5) return { ...base, status: "down", detail: `Last call failed; ${errors}/${total} calls errored.`, stats };
    return { ...base, status: "degraded", detail: `${errors}/${total} calls errored; last call ${failingNow ? "failed" : "succeeded"}.`, stats };
  });
  const remaining = args.budget.usedToday === null ? null : Math.max(0, args.budget.dailyCap - args.budget.usedToday);
  const bad = capabilities.some((c) => c.status === "down" || c.status === "degraded") || (remaining !== null && remaining === 0);
  return {
    generatedAt: (args.now ?? new Date()).toISOString(),
    overall: bad ? "degraded" : "ok",
    capabilities,
    budget: { dailyCap: args.budget.dailyCap, usedToday: args.budget.usedToday, remaining, automationShare: args.budget.automationShare },
    limits: { ...args.limits, cacheEntries: args.cacheEntries },
  };
}
