import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { ProviderRuntime } from "@smia/shared";
import { loadConfig } from "@/lib/env";
import { buildProviders } from "@/lib/provider-registry";

const live = { SMIA_ENV: "production", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k".repeat(24) };

describe("provider registry (config -> adapters)", () => {
  it("wires nothing external in demo mode but still offers labels", () => {
    const p = buildProviders(loadConfig({ SMIA_DEMO_MODE: "true" }), new ProviderRuntime());
    expect(p.market).toBeNull();
    expect(p.tokenMetadata).toBeNull();
    expect(p.walletBalance).toBeNull();
    expect(p.labels?.id).toBe("builtin-labels");
  });
  it("live mode wires market, metadata and (with a key) balances", () => {
    const p = buildProviders(loadConfig({ ...live, HELIUS_API_KEY: "helius-key-123" }), new ProviderRuntime());
    expect(p.market?.id).toBe("dexscreener");
    expect(p.tokenMetadata?.id).toBe("solana-rpc+dexscreener");
    expect(p.walletBalance?.id).toBe("helius-balance");
  });
  it("balances need a Helius key; `none` disables each capability", () => {
    expect(buildProviders(loadConfig(live), new ProviderRuntime()).walletBalance).toBeNull();
    const off = buildProviders(loadConfig({ ...live, HELIUS_API_KEY: "helius-key-123", SMR_MARKET_PROVIDER: "none", SMR_TOKEN_METADATA_PROVIDER: "none", SMR_WALLET_BALANCE_PROVIDER: "none", SMR_LABEL_PROVIDER: "none" }), new ProviderRuntime());
    expect([off.market, off.tokenMetadata, off.walletBalance, off.labels]).toEqual([null, null, null, null]);
  });
  it("`helius` metadata selection uses on-chain identity only", () => {
    const p = buildProviders(loadConfig({ ...live, SMR_TOKEN_METADATA_PROVIDER: "helius" }), new ProviderRuntime());
    expect(p.tokenMetadata?.id).toBe("solana-rpc");
  });
});
