import { describe, it, expect } from "vitest";
import { AI_PROVIDER_DEFAULTS } from "../src/ai-types";
import type { AiFeature, WalletAnalysisInput, AlertSummaryInput, TradeSignalInput, AutoNamingInput } from "../src/ai-types";

describe("AI types", () => {
  it("exports AI_PROVIDER_DEFAULTS as disabled", () => {
    expect(AI_PROVIDER_DEFAULTS.enabled).toBe(false);
    expect(AI_PROVIDER_DEFAULTS.provider).toBe("none");
  });

  it("AiFeature type covers all four features", () => {
    const features: AiFeature[] = ["wallet-analysis", "alert-summary", "trade-signals", "auto-naming"];
    expect(features).toHaveLength(4);
  });

  it("WalletAnalysisInput has required fields", () => {
    const input: WalletAnalysisInput = {
      address: "0x123",
      chain: "ethereum",
      tradeCount: 100,
      recentTokens: ["USDC", "PEPE"],
      relationshipCount: 5,
    };
    expect(input.address).toBe("0x123");
    expect(input.tradeCount).toBe(100);
  });

  it("AlertSummaryInput has required fields", () => {
    const input: AlertSummaryInput = {
      period: "daily",
      newSignals: 3,
      dismissedSignals: 1,
      activeSignals: 5,
      topTokens: [{ symbol: "PEPE", walletCount: 3 }],
      newWallets: 2,
      statusChanges: [],
      healthIssues: [],
    };
    expect(input.period).toBe("daily");
    expect(input.topTokens[0]!.symbol).toBe("PEPE");
  });

  it("TradeSignalInput has required fields", () => {
    const input: TradeSignalInput = {
      tokenSymbol: "PEPE",
      tokenName: "Pepe",
      walletCount: 4,
      walletLabels: ["elite", "qualified"],
      windowHours: 6,
      riskStatus: "pass",
    };
    expect(input.walletCount).toBe(4);
  });

  it("AutoNamingInput has required fields", () => {
    const input: AutoNamingInput = {
      address: "0xabc",
      chain: "base",
      topTokensTraded: ["ETH", "USDC"],
      knownRelationships: [],
    };
    expect(input.chain).toBe("base");
  });
});
