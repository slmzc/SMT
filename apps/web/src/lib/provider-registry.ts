import "server-only";
import {
  KnownEntityLabelProvider,
  ProviderRuntime,
  buildEntityIndex,
  buildProviderHealth,
  guardBalanceProvider,
  guardLabelProvider,
  guardMarketProvider,
  guardMetadataProvider,
  utcDay,
  type CapabilityInput,
  type LabelProvider,
  type MarketLiquidityProvider,
  type ProviderHealthReport,
  type TokenMetadataProvider,
  type WalletBalanceProvider,
} from "@smia/shared";
import type { AppConfig } from "./env";
import { CompositeMetadataProvider, DexScreenerMetadataProvider, SolanaOnChainMetadataProvider } from "./dexscreener-market";
import { FallbackMarketProvider } from "./market-fallback";
import { HeliusBalanceProvider } from "./helius-balance";

/**
 * SMR-M1 provider registry: the ONLY place that turns configuration into concrete adapters.
 * Scoring, discovery and research services receive the capability interfaces, so swapping a vendor means editing
 * this file (and adding an adapter), never the services. Every adapter is wrapped by ProviderRuntime
 * (cache, per-minute request limit, timeout, accounting). Server only.
 */
export interface ProviderSet {
  tokenMetadata: TokenMetadataProvider | null;
  market: MarketLiquidityProvider | null;
  walletBalance: WalletBalanceProvider | null;
  labels: LabelProvider | null;
  runtime: ProviderRuntime;
  capabilities: CapabilityInput[];
}

const live = (cfg: AppConfig) => cfg.mode === "live";

export function buildProviders(cfg: AppConfig, runtime: ProviderRuntime, opts: { extraEntities?: Parameters<typeof buildEntityIndex>[0] } = {}): ProviderSet {
  // Market data: DexScreener (keyless). Needs live mode so demo data never calls outside services.
  const market = live(cfg) && cfg.marketProvider !== "none" ? new FallbackMarketProvider() : null;

  // Token metadata: on-chain (RPC / Helius DAS) first, DexScreener as fallback identity. Selection "helius" = on-chain only.
  const metaAdapters: TokenMetadataProvider[] = [];
  if (live(cfg) && cfg.tokenMetadataProvider !== "none") {
    metaAdapters.push(new SolanaOnChainMetadataProvider(cfg.heliusKey));
    if (cfg.tokenMetadataProvider === "auto" && market) metaAdapters.push(new DexScreenerMetadataProvider(market));
  }
  const guardedMeta = metaAdapters.map((p) => guardMetadataProvider(p, runtime));
  const tokenMetadata = guardedMeta.length === 0 ? null : guardedMeta.length === 1 ? guardedMeta[0]! : new CompositeMetadataProvider(guardedMeta);

  const walletBalance = live(cfg) && cfg.walletBalanceProvider !== "none" && cfg.heliusKey ? guardBalanceProvider(new HeliusBalanceProvider(cfg.heliusKey), runtime) : null;

  const labels = cfg.labelProvider !== "none" ? guardLabelProvider(new KnownEntityLabelProvider(buildEntityIndex(opts.extraEntities ?? [])), runtime) : null;

  const reason = (needsLive: boolean, needsKey: boolean) => (needsLive && !live(cfg) ? "Demo/unconfigured mode: external providers are not called." : needsKey && !cfg.heliusKey ? "HELIUS_API_KEY is not set." : undefined);
  const capabilities: CapabilityInput[] = [
    { key: "tokenMetadata", label: "Token metadata", selected: cfg.tokenMetadataProvider, adapters: metaAdapters.map((p) => p.id), unavailableReason: reason(true, false) },
    { key: "marketLiquidity", label: "Market & liquidity", selected: cfg.marketProvider, adapters: market ? [market.id] : [], unavailableReason: reason(true, false) },
    { key: "walletBalance", label: "Wallet balances", selected: cfg.walletBalanceProvider, adapters: walletBalance ? [walletBalance.id] : [], unavailableReason: reason(true, true) },
    { key: "labels", label: "Labels", selected: cfg.labelProvider, adapters: labels ? [labels.id] : [] },
  ];
  return { tokenMetadata, market: market ? guardMarketProvider(market, runtime) : null, walletBalance, labels, runtime, capabilities };
}

const g = globalThis as unknown as { __smrProviderRuntime?: ProviderRuntime; __smrProviderRuntimeKey?: string };

/** One runtime per process so accounting and cache survive across requests; rebuilt when limits change. */
export function getProviderRuntime(cfg: AppConfig): ProviderRuntime {
  const key = [cfg.cacheTtlSeconds, cfg.cacheMaxEntries, cfg.providerTimeoutMs, cfg.providerMaxRequestsPerMinute].join("|");
  if (!g.__smrProviderRuntime || g.__smrProviderRuntimeKey !== key) {
    g.__smrProviderRuntime = new ProviderRuntime({ ttlSeconds: cfg.cacheTtlSeconds, maxEntries: cfg.cacheMaxEntries, timeoutMs: cfg.providerTimeoutMs, maxRequestsPerMinute: cfg.providerMaxRequestsPerMinute });
    g.__smrProviderRuntimeKey = key;
  }
  return g.__smrProviderRuntime;
}

export function getProviders(cfg: AppConfig, opts: Parameters<typeof buildProviders>[2] = {}): ProviderSet {
  return buildProviders(cfg, getProviderRuntime(cfg), opts);
}

/** Health report: configuration + in-process accounting + durable daily usage. `usedToday` is null when it could not be read. */
export function providerHealthReport(cfg: AppConfig, usedToday: number | null): ProviderHealthReport {
  const set = getProviders(cfg);
  return buildProviderHealth({
    capabilities: set.capabilities,
    stats: set.runtime.recorder.snapshot(),
    budget: { dailyCap: cfg.dailyApiCap, usedToday, automationShare: cfg.automationShare },
    limits: { timeoutMs: cfg.providerTimeoutMs, maxRequestsPerMinute: cfg.providerMaxRequestsPerMinute, cacheTtlSeconds: cfg.cacheTtlSeconds, cacheMaxEntries: cfg.cacheMaxEntries },
    cacheEntries: set.runtime.cache.size,
  });
}

export const todayUtc = () => utcDay(new Date());
