import { z } from "zod";

/**
 * Server-side environment. NEVER import this from a client component.
 * Secrets are read from process.env at runtime and are never prefixed NEXT_PUBLIC_.
 */
const schema = z.object({
  SMIA_ENV: z.enum(["development", "staging", "production"]).default("development"),
  SMIA_DEMO_MODE: z.enum(["true", "false"]).optional(),
  SMIA_ACCESS_PASSWORD: z.string().min(8, "SMIA_ACCESS_PASSWORD must be at least 8 characters").optional(),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  HELIUS_API_KEY: z.string().min(8).optional(),
  /** One Alchemy key per EVM chain. ALCHEMY_API_KEY is used for a chain that has none of its own. */
  ALCHEMY_API_KEY: z.string().min(8).optional(),
  ALCHEMY_API_KEY_ETH: z.string().min(8).optional(),
  ALCHEMY_API_KEY_BASE: z.string().min(8).optional(),
  ALCHEMY_API_KEY_BNB: z.string().min(8).optional(),
  ALCHEMY_API_KEY_ROBINHOOD: z.string().min(8).optional(),
  HELIUS_MAX_PAGES: z.coerce.number().int().min(1).max(20).default(5),
  SMIA_DAILY_API_CAP: z.coerce.number().int().min(1).max(1_000_000).default(500),
  /** M4.7: history pages fetched per candidate investigation. 1-10, default 2. */
  SMIA_CANDIDATE_MAX_PAGES: z.coerce.number().int().min(1).max(10).default(2),
  /** M4.8: share (%) of SMIA_DAILY_API_CAP that automation (the tick) may use; the rest is left for manual use. 10-100, default 70. */
  SMIA_AUTOMATION_SHARE: z.coerce.number().int().min(10).max(100).default(70),
  /** M4.8: shared secret for POST /api/discovery/tick (>= 24 chars). Unset => the endpoint answers 404. */
  SMIA_CRON_SECRET: z.string().min(24, "SMIA_CRON_SECRET must be at least 24 characters").optional(),
  SMIA_WEBHOOK_SECRET: z.string().min(24, "SMIA_WEBHOOK_SECRET must be at least 24 characters").optional(),
  /** Helius webhook ID — stored after first creation so the app can manage addresses via the API. */
  HELIUS_WEBHOOK_ID: z.string().min(1).optional(),
  /** Telegram alerts. Both are needed; alerts also have to be switched ON in the app. A wrong value only disables alerts. */
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  SNS_PROXY_URL: z.union([z.literal("none"), z.string().url().startsWith("https://")]).default("https://sdk-proxy-v2.sns.id"),
  /** SMR-M1: provider selection. `auto` lets the app choose an available adapter; `none` disables the capability. */
  SMR_TOKEN_METADATA_PROVIDER: z.enum(["auto", "helius", "none"]).default("auto"),
  SMR_MARKET_PROVIDER: z.enum(["auto", "dexscreener", "none"]).default("auto"),
  SMR_WALLET_BALANCE_PROVIDER: z.enum(["auto", "helius", "none"]).default("auto"),
  SMR_LABEL_PROVIDER: z.enum(["auto", "builtin", "none"]).default("auto"),
  SMR_TOKEN_DISCOVERY_PROVIDER: z.enum(["auto", "dexscreener", "none"]).default("auto"),
  SMR_TOKEN_DISCOVERY_LIMIT: z.coerce.number().int().min(1).max(50).default(20),
  /** SMR-M1: cache settings. TTL is seconds; max entries bounds memory use. */
  SMR_CACHE_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
  SMR_CACHE_MAX_ENTRIES: z.coerce.number().int().min(100).max(100_000).default(5_000),
  /** SMR-M1: per-call provider timeout (ms) and per-provider request limit per rolling minute. Enforced in ProviderRuntime. */
  SMR_PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
  SMR_PROVIDER_MAX_RPM: z.coerce.number().int().min(1).max(6_000).default(120),
});

export type DataMode = "live" | "demo" | "unconfigured";

export interface AppConfig {
  env: "development" | "staging" | "production";
  mode: DataMode;
  hasAccessPassword: boolean;
  supabaseUrl?: string;
  supabaseKey?: string;
  heliusKey?: string;
  alchemyKeys: Partial<Record<"ethereum" | "base" | "bnb" | "robinhood", string>>;
  heliusMaxPages: number;
  /** Hard daily cap on provider API calls (UTC day). Enforced server-side before every provider request batch. */
  dailyApiCap: number;
  /** History pages (100 swaps each) fetched per candidate investigation (M4.7). */
  candidateMaxPages: number;
  /** Percent of the daily API cap automation may use (M4.8). */
  automationShare: number;
  /** Server-only secret for the tick endpoint (M4.8). Never logged or returned. */
  cronSecret?: string;
  /** Value Helius sends in the Authorization header of pushed transactions. Server only. */
  webhookSecret?: string;
  /** Helius webhook ID for managing addresses via the API. */
  heliusWebhookId?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  /** Base URL of the SNS name proxy, or "none". */
  snsProxyUrl: string;
  /** SMR-M1 provider selection and cache limits. */
  tokenMetadataProvider: "auto" | "helius" | "none";
  marketProvider: "auto" | "dexscreener" | "none";
  walletBalanceProvider: "auto" | "helius" | "none";
  labelProvider: "auto" | "builtin" | "none";
  tokenDiscoveryProvider: "auto" | "dexscreener" | "none";
  tokenDiscoveryLimit: number;
  cacheTtlSeconds: number;
  cacheMaxEntries: number;
  providerTimeoutMs: number;
  providerMaxRequestsPerMinute: number;
}

export function loadConfig(source: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = schema.safeParse({
    SMIA_ENV: source.SMIA_ENV || (source.NODE_ENV === "production" ? "production" : "development"),
    SMIA_DEMO_MODE: source.SMIA_DEMO_MODE || undefined,
    SMIA_ACCESS_PASSWORD: source.SMIA_ACCESS_PASSWORD || undefined,
    SUPABASE_URL: source.SUPABASE_URL || undefined,
    SUPABASE_SERVICE_ROLE_KEY: source.SUPABASE_SERVICE_ROLE_KEY || undefined,
    HELIUS_API_KEY: source.HELIUS_API_KEY || undefined,
    ALCHEMY_API_KEY: source.ALCHEMY_API_KEY?.trim() || undefined,
    ALCHEMY_API_KEY_ETH: source.ALCHEMY_API_KEY_ETH?.trim() || undefined,
    ALCHEMY_API_KEY_BASE: source.ALCHEMY_API_KEY_BASE?.trim() || undefined,
    ALCHEMY_API_KEY_BNB: source.ALCHEMY_API_KEY_BNB?.trim() || undefined,
    ALCHEMY_API_KEY_ROBINHOOD: source.ALCHEMY_API_KEY_ROBINHOOD?.trim() || undefined,
    HELIUS_MAX_PAGES: source.HELIUS_MAX_PAGES || undefined,
    SMIA_DAILY_API_CAP: source.SMIA_DAILY_API_CAP || undefined,
    SMIA_CANDIDATE_MAX_PAGES: source.SMIA_CANDIDATE_MAX_PAGES || undefined,
    SMIA_AUTOMATION_SHARE: source.SMIA_AUTOMATION_SHARE || undefined,
    SMIA_CRON_SECRET: source.SMIA_CRON_SECRET || undefined,
    SMIA_WEBHOOK_SECRET: source.SMIA_WEBHOOK_SECRET || undefined,
    HELIUS_WEBHOOK_ID: source.HELIUS_WEBHOOK_ID || undefined,
    TELEGRAM_BOT_TOKEN: source.TELEGRAM_BOT_TOKEN?.trim() || undefined,
    TELEGRAM_CHAT_ID: source.TELEGRAM_CHAT_ID?.trim() || undefined,
    SNS_PROXY_URL: source.SNS_PROXY_URL || undefined,
    SMR_TOKEN_METADATA_PROVIDER: source.SMR_TOKEN_METADATA_PROVIDER || undefined,
    SMR_MARKET_PROVIDER: source.SMR_MARKET_PROVIDER || undefined,
    SMR_WALLET_BALANCE_PROVIDER: source.SMR_WALLET_BALANCE_PROVIDER || undefined,
    SMR_LABEL_PROVIDER: source.SMR_LABEL_PROVIDER || undefined,
    SMR_TOKEN_DISCOVERY_PROVIDER: source.SMR_TOKEN_DISCOVERY_PROVIDER || undefined,
    SMR_TOKEN_DISCOVERY_LIMIT: source.SMR_TOKEN_DISCOVERY_LIMIT || undefined,
    SMR_CACHE_TTL_SECONDS: source.SMR_CACHE_TTL_SECONDS || undefined,
    SMR_CACHE_MAX_ENTRIES: source.SMR_CACHE_MAX_ENTRIES || undefined,
    SMR_PROVIDER_TIMEOUT_MS: source.SMR_PROVIDER_TIMEOUT_MS || undefined,
    SMR_PROVIDER_MAX_RPM: source.SMR_PROVIDER_MAX_RPM || undefined,
  });
  if (!parsed.success) {
    // Messages name the variable only — never echo values.
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const e = parsed.data;
  const configured = Boolean(e.SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY);
  let mode: DataMode;
  if (e.SMIA_DEMO_MODE === "true") mode = "demo";
  else if (configured) mode = "live";
  else mode = e.SMIA_ENV === "development" ? "demo" : "unconfigured";
  return {
    env: e.SMIA_ENV,
    mode,
    hasAccessPassword: Boolean(e.SMIA_ACCESS_PASSWORD),
    supabaseUrl: e.SUPABASE_URL,
    supabaseKey: e.SUPABASE_SERVICE_ROLE_KEY,
    heliusKey: e.HELIUS_API_KEY,
    alchemyKeys: {
      ethereum: e.ALCHEMY_API_KEY_ETH ?? e.ALCHEMY_API_KEY,
      base: e.ALCHEMY_API_KEY_BASE ?? e.ALCHEMY_API_KEY,
      bnb: e.ALCHEMY_API_KEY_BNB ?? e.ALCHEMY_API_KEY,
      robinhood: e.ALCHEMY_API_KEY_ROBINHOOD ?? e.ALCHEMY_API_KEY,
    },
    heliusMaxPages: e.HELIUS_MAX_PAGES,
    dailyApiCap: e.SMIA_DAILY_API_CAP,
    candidateMaxPages: e.SMIA_CANDIDATE_MAX_PAGES,
    automationShare: e.SMIA_AUTOMATION_SHARE,
    cronSecret: e.SMIA_CRON_SECRET,
    webhookSecret: e.SMIA_WEBHOOK_SECRET,
    heliusWebhookId: e.HELIUS_WEBHOOK_ID,
    telegramBotToken: e.TELEGRAM_BOT_TOKEN,
    telegramChatId: e.TELEGRAM_CHAT_ID,
    snsProxyUrl: e.SNS_PROXY_URL,
    tokenMetadataProvider: e.SMR_TOKEN_METADATA_PROVIDER,
    marketProvider: e.SMR_MARKET_PROVIDER,
    walletBalanceProvider: e.SMR_WALLET_BALANCE_PROVIDER,
    labelProvider: e.SMR_LABEL_PROVIDER,
    tokenDiscoveryProvider: e.SMR_TOKEN_DISCOVERY_PROVIDER,
    tokenDiscoveryLimit: e.SMR_TOKEN_DISCOVERY_LIMIT,
    cacheTtlSeconds: e.SMR_CACHE_TTL_SECONDS,
    cacheMaxEntries: e.SMR_CACHE_MAX_ENTRIES,
    providerTimeoutMs: e.SMR_PROVIDER_TIMEOUT_MS,
    providerMaxRequestsPerMinute: e.SMR_PROVIDER_MAX_RPM,
  };
}
