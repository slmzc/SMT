import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/env";

const KEY = "k".repeat(30);
describe("loadConfig", () => {
  it("defaults to demo in development with no database", () => {
    expect(loadConfig({}).mode).toBe("demo");
  });
  it("is live when Supabase credentials exist", () => {
    expect(loadConfig({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: KEY }).mode).toBe("live");
  });
  it("does NOT silently fall back to demo data in production without a database", () => {
    expect(loadConfig({ SMIA_ENV: "production" }).mode).toBe("unconfigured");
    expect(loadConfig({ NODE_ENV: "production" }).mode).toBe("unconfigured");
  });
  it("demo mode must be explicit in production", () => {
    expect(loadConfig({ SMIA_ENV: "production", SMIA_DEMO_MODE: "true" }).mode).toBe("demo");
  });
  it("explicit demo flag wins over credentials (never mixes demo into a live DB)", () => {
    expect(loadConfig({ SMIA_DEMO_MODE: "true", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: KEY }).mode).toBe("demo");
  });
  it("rejects weak passwords and never echoes values", () => {
    expect(() => loadConfig({ SMIA_ACCESS_PASSWORD: "short" })).toThrow(/SMIA_ACCESS_PASSWORD/);
    try {
      loadConfig({ SMIA_ACCESS_PASSWORD: "short" });
    } catch (e) {
      expect(String(e)).not.toContain("short\"");
    }
  });
  it("does not expose secrets on the config object beyond what the server needs", () => {
    const cfg = loadConfig({ SMIA_ACCESS_PASSWORD: "supersecretpw" });
    expect(JSON.stringify(cfg)).not.toContain("supersecretpw");
  });
});

describe("provider settings", () => {
  it("defaults the Helius page budget and caps it", () => {
    expect(loadConfig({}).heliusMaxPages).toBe(5);
    expect(loadConfig({ HELIUS_MAX_PAGES: "12" }).heliusMaxPages).toBe(12);
    expect(() => loadConfig({ HELIUS_MAX_PAGES: "500" })).toThrow(/HELIUS_MAX_PAGES/);
  });
  it("accepts a Helius key but never echoes it in validation errors", () => {
    expect(loadConfig({ HELIUS_API_KEY: "abcdefghij" }).heliusKey).toBe("abcdefghij");
    try { loadConfig({ HELIUS_API_KEY: "short" }); } catch (e) { expect(String(e)).not.toContain("short\""); }
  });
});

describe("daily API cap (M3)", () => {
  it("defaults to 500 and is configurable within bounds", () => {
    expect(loadConfig({}).dailyApiCap).toBe(500);
    expect(loadConfig({ SMIA_DAILY_API_CAP: "120" }).dailyApiCap).toBe(120);
    expect(() => loadConfig({ SMIA_DAILY_API_CAP: "0" })).toThrow(/SMIA_DAILY_API_CAP/);
  });
});

describe("candidate investigation pages (M4.7)", () => {
  it("SMIA_CANDIDATE_MAX_PAGES defaults to 2 and is bounded 1-10", () => {
    expect(loadConfig({}).candidateMaxPages).toBe(2);
    expect(loadConfig({ SMIA_CANDIDATE_MAX_PAGES: "7" }).candidateMaxPages).toBe(7);
    expect(() => loadConfig({ SMIA_CANDIDATE_MAX_PAGES: "0" })).toThrow(/SMIA_CANDIDATE_MAX_PAGES/);
    expect(() => loadConfig({ SMIA_CANDIDATE_MAX_PAGES: "11" })).toThrow(/SMIA_CANDIDATE_MAX_PAGES/);
  });
});

describe("automation settings (M4.8)", () => {
  it("SMIA_AUTOMATION_SHARE defaults to 70 and is bounded 10-100", () => {
    expect(loadConfig({}).automationShare).toBe(70);
    expect(loadConfig({ SMIA_AUTOMATION_SHARE: "10" }).automationShare).toBe(10);
    expect(loadConfig({ SMIA_AUTOMATION_SHARE: "100" }).automationShare).toBe(100);
    expect(() => loadConfig({ SMIA_AUTOMATION_SHARE: "9" })).toThrow(/SMIA_AUTOMATION_SHARE/);
    expect(() => loadConfig({ SMIA_AUTOMATION_SHARE: "101" })).toThrow(/SMIA_AUTOMATION_SHARE/);
  });
  it("SMIA_CRON_SECRET is optional, needs >= 24 characters and is never echoed in errors", () => {
    expect(loadConfig({}).cronSecret).toBeUndefined();
    expect(loadConfig({ SMIA_CRON_SECRET: "c".repeat(24) }).cronSecret).toBe("c".repeat(24));
    expect(() => loadConfig({ SMIA_CRON_SECRET: "short-secret" })).toThrow(/SMIA_CRON_SECRET/);
    try { loadConfig({ SMIA_CRON_SECRET: "short-secret" }); } catch (e) { expect(String(e)).not.toContain("short-secret"); }
  });
  it("neither new variable is NEXT_PUBLIC_ (they are read only on the server)", () => {
    const env = readFileSync(join(__dirname, "../../../.env.example"), "utf8");
    expect(env).not.toMatch(/NEXT_PUBLIC_SMIA_(CRON_SECRET|AUTOMATION_SHARE)/);
    expect(env).toContain("SMIA_CRON_SECRET");
    expect(env).toContain("SMIA_AUTOMATION_SHARE");
  });
});

describe("SMR-M1 provider and cache settings", () => {
  it("defaults providers to auto and cache/request limits to safe values", () => {
    const cfg = loadConfig({});
    expect(cfg.tokenMetadataProvider).toBe("auto");
    expect(cfg.marketProvider).toBe("auto");
    expect(cfg.walletBalanceProvider).toBe("auto");
    expect(cfg.labelProvider).toBe("auto");
    expect(cfg.cacheTtlSeconds).toBe(900);
    expect(cfg.cacheMaxEntries).toBe(5000);
    expect(cfg.providerTimeoutMs).toBe(10000);
    expect(cfg.providerMaxRequestsPerMinute).toBe(120);
  });
  it("accepts configured provider selections and cache bounds", () => {
    const cfg = loadConfig({
      SMR_TOKEN_METADATA_PROVIDER: "helius",
      SMR_MARKET_PROVIDER: "dexscreener",
      SMR_WALLET_BALANCE_PROVIDER: "helius",
      SMR_LABEL_PROVIDER: "none",
      SMR_CACHE_TTL_SECONDS: "3600",
      SMR_CACHE_MAX_ENTRIES: "10000",
    });
    expect(cfg.tokenMetadataProvider).toBe("helius");
    expect(cfg.marketProvider).toBe("dexscreener");
    expect(cfg.cacheTtlSeconds).toBe(3600);
    expect(cfg.cacheMaxEntries).toBe(10000);
  });
  it("rejects invalid provider selections and cache bounds without echoing values", () => {
    expect(() => loadConfig({ SMR_TOKEN_METADATA_PROVIDER: "unknown" })).toThrow(/SMR_TOKEN_METADATA_PROVIDER/);
    expect(() => loadConfig({ SMR_CACHE_TTL_SECONDS: "10" })).toThrow(/SMR_CACHE_TTL_SECONDS/);
    expect(() => loadConfig({ SMR_CACHE_MAX_ENTRIES: "10" })).toThrow(/SMR_CACHE_MAX_ENTRIES/);
    expect(() => loadConfig({ SMR_PROVIDER_TIMEOUT_MS: "5" })).toThrow(/SMR_PROVIDER_TIMEOUT_MS/);
    expect(() => loadConfig({ SMR_PROVIDER_MAX_RPM: "0" })).toThrow(/SMR_PROVIDER_MAX_RPM/);
    expect(loadConfig({ SMR_LABEL_PROVIDER: "builtin" }).labelProvider).toBe("builtin");
  });
});

describe("SMR-M2b token discovery settings", () => {
  it("defaults automatic token discovery to auto with a bounded limit", () => {
    const cfg = loadConfig({});
    expect(cfg.tokenDiscoveryProvider).toBe("auto");
    expect(cfg.tokenDiscoveryLimit).toBe(20);
    expect(loadConfig({ SMR_TOKEN_DISCOVERY_LIMIT: "50" }).tokenDiscoveryLimit).toBe(50);
    expect(() => loadConfig({ SMR_TOKEN_DISCOVERY_LIMIT: "51" })).toThrow(/SMR_TOKEN_DISCOVERY_LIMIT/);
  });
});
