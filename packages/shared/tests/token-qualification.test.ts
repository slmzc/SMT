import { describe, expect, it } from "vitest";
import { evaluateTokenQualification } from "../src/token-qualification";

describe("SMR-M4 token qualification", () => {
  it("passes when liquidity, volume and metadata evidence clear the gates", () => {
    const res = evaluateTokenQualification({ liquidityUsd: 25000, volume24hUsd: 5000, hasSymbol: true, hasName: true, hasDecimals: true });
    expect(res.status).toBe("pass");
  });
  it("fails when liquidity is below the fail threshold", () => {
    const res = evaluateTokenQualification({ liquidityUsd: 500, volume24hUsd: 5000, hasSymbol: true, hasName: true, hasDecimals: true });
    expect(res.status).toBe("fail");
    expect(res.reasons.join(" ")).toContain("fail threshold");
  });
  it("returns unknown when evidence is missing", () => {
    const res = evaluateTokenQualification({});
    expect(res.status).toBe("unknown");
    expect(res.checks.some((c) => c.status === "unknown")).toBe(true);
  });
});

import { MemoryTokenQualificationRepository, effectiveQualification, tokenOverrideSchema, TOKEN_QUALIFICATION_VERSION } from "../src";

const base = { liquidityUsd: 25000, volume24hUsd: 5000, hasSymbol: true, hasName: true, hasDecimals: true };
const safeRisk = { mintAuthority: "revoked", freezeAuthority: "revoked", top1HolderPct: 12, top10HolderPct: 40 } as const;

describe("SMR-M4 risk checks", () => {
  it("is versioned token-qual-4", () => expect(TOKEN_QUALIFICATION_VERSION).toBe("token-qual-4"));
  it("legacy input without risk adds no risk checks", () => {
    const res = evaluateTokenQualification(base);
    expect(res.checks.some((c) => c.id === "mint_authority")).toBe(false);
    expect(res.status).toBe("pass");
  });
  it("passes only when authorities are revoked and concentration is moderate", () => {
    expect(evaluateTokenQualification({ ...base, risk: safeRisk }).status).toBe("pass");
  });
  it("active mint or freeze authority fails by default, and is configurable", () => {
    expect(evaluateTokenQualification({ ...base, risk: { ...safeRisk, mintAuthority: "active" } }).status).toBe("fail");
    expect(evaluateTokenQualification({ ...base, risk: { ...safeRisk, freezeAuthority: "active" } }).status).toBe("fail");
    const relaxed = evaluateTokenQualification({ ...base, risk: { ...safeRisk, freezeAuthority: "active" } }, { failOnActiveFreezeAuthority: false });
    expect(relaxed.status).toBe("unknown");
  });
  it("unreadable authority or holders is UNKNOWN, never PASS", () => {
    const res = evaluateTokenQualification({ ...base, risk: { mintAuthority: "unknown", freezeAuthority: "revoked", top1HolderPct: null, top10HolderPct: null } });
    expect(res.status).toBe("unknown");
    expect(res.checks.find((c) => c.id === "holder_concentration")?.status).toBe("unknown");
  });
  it("high concentration needs review; extreme concentration fails", () => {
    expect(evaluateTokenQualification({ ...base, risk: { ...safeRisk, top1HolderPct: 60 } }).status).toBe("unknown");
    expect(evaluateTokenQualification({ ...base, risk: { ...safeRisk, top1HolderPct: 60, top10HolderPct: 99 } }).status).toBe("fail");
  });
});

describe("SMR-M4 manual override", () => {
  it("requires an audit note of at least 10 characters", () => {
    expect(tokenOverrideSchema.safeParse({ status: "pass", note: "short" }).success).toBe(false);
    expect(tokenOverrideSchema.safeParse({ status: "pass", note: "Reviewed pool and lock manually" }).success).toBe(true);
    expect(tokenOverrideSchema.safeParse({ status: "unknown", note: "Reviewed pool and lock manually" }).success).toBe(false);
  });
  it("override wins but keeps the computed result; revoking restores computed", async () => {
    const repo = new MemoryTokenQualificationRepository();
    await repo.record("t1", evaluateTokenQualification({}), "2026-12-01T00:00:00Z");
    const o = await repo.setOverride("t1", "pass", "Manually reviewed; accepted risk", "2026-12-01T01:00:00Z");
    expect(o.computedStatus).toBe("unknown");
    const eff = effectiveQualification(await repo.latest("t1"), await repo.latestOverride("t1"));
    expect(eff).toMatchObject({ status: "pass", source: "override", computedStatus: "unknown" });
    expect(await repo.revokeOverride("t1", "2026-12-01T02:00:00Z")).toBe(true);
    expect(await repo.revokeOverride("t1", "2026-12-01T03:00:00Z")).toBe(false);
    const after = effectiveQualification(await repo.latest("t1"), await repo.latestOverride("t1"));
    expect(after).toMatchObject({ status: "unknown", source: "computed" });
  });
  it("a fail override blocks a computed pass", async () => {
    const repo = new MemoryTokenQualificationRepository();
    await repo.record("t2", evaluateTokenQualification(base), "2026-12-01T00:00:00Z");
    await repo.setOverride("t2", "fail", "Suspicious pool, blocking", "2026-12-01T01:00:00Z");
    expect(effectiveQualification(await repo.latest("t2"), await repo.latestOverride("t2")).status).toBe("fail");
  });
  it("no evaluation and no override is unknown", () => {
    expect(effectiveQualification(null, null).status).toBe("unknown");
  });
});

import { deriveTokenTier } from "../src";

describe("SMR-M4 market-cap, age and tiers", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  it("legacy input without cap/age adds no such checks", () => {
    const r = evaluateTokenQualification(base);
    expect(r.checks.some((c) => c.id === "market_cap" || c.id === "token_age")).toBe(false);
  });
  it("passes with a cap in range and a pair older than the minimum", () => {
    const r = evaluateTokenQualification({ ...base, marketCapUsd: 250000, pairCreatedAt: "2026-11-25T12:00:00Z", now });
    expect(r.status).toBe("pass");
    expect(r.checks.find((c) => c.id === "token_age")?.observed).toBe("6d");
  });
  it("missing cap or age is UNKNOWN, never PASS", () => {
    const r = evaluateTokenQualification({ ...base, marketCapUsd: null, pairCreatedAt: null, now });
    expect(r.status).toBe("unknown");
    expect(r.checks.filter((c) => c.status === "unknown").map((c) => c.id).sort()).toEqual(["market_cap", "token_age"]);
  });
  it("too-new pair, tiny cap, and out-of-window age are flagged for review", () => {
    expect(evaluateTokenQualification({ ...base, marketCapUsd: 250000, pairCreatedAt: "2026-12-01T11:40:00Z", now }).status).toBe("unknown");
    expect(evaluateTokenQualification({ ...base, marketCapUsd: 500, pairCreatedAt: "2026-11-01T00:00:00Z", now }).status).toBe("unknown");
    expect(evaluateTokenQualification({ ...base, marketCapUsd: 250000, pairCreatedAt: "2026-01-01T00:00:00Z", now }, { maxPairAgeDays: 30 }).status).toBe("unknown");
    expect(evaluateTokenQualification({ ...base, marketCapUsd: 90_000_000, pairCreatedAt: "2026-11-01T00:00:00Z", now }, { maxMarketCapUsd: 50_000_000 }).status).toBe("unknown");
  });
  it("derives tiers: fail->reject, unknown->review, pass->investigate, strong pass->priority", () => {
    expect(deriveTokenTier("fail", { liquidityUsd: 1e6, volume24hUsd: 1e6 })).toBe("reject");
    expect(deriveTokenTier("unknown", { liquidityUsd: 1e6, volume24hUsd: 1e6 })).toBe("review");
    expect(deriveTokenTier("pass", { liquidityUsd: 20000, volume24hUsd: 5000 })).toBe("investigate");
    expect(deriveTokenTier("pass", { liquidityUsd: 60000, volume24hUsd: 30000 })).toBe("priority");
    expect(deriveTokenTier("pass", { liquidityUsd: 60000, volume24hUsd: null })).toBe("investigate");
  });
});


import { MemoryTokenQualificationSettingsRepository, TokenSettingsError, queuePriorityForTier, validateTokenQualificationSettings } from "../src";

const chk = (res: ReturnType<typeof evaluateTokenQualification>, id: string) => res.checks.find((c) => c.id === id);

describe("SMR-M4 sellability proxy", () => {
  it("is not applied when trade counts were never requested (legacy callers)", () => {
    expect(chk(evaluateTokenQualification(base), "sellability")).toBeUndefined();
  });
  it("missing counts are unknown and block a pass", () => {
    const res = evaluateTokenQualification({ ...base, risk: safeRisk, marketCapUsd: 50000, pairCreatedAt: "2026-01-01T00:00:00Z", trades24h: null, now: new Date("2026-02-01T00:00:00Z") });
    expect(chk(res, "sellability")?.status).toBe("unknown");
    expect(res.status).toBe("unknown");
  });
  it("many buys and zero sells FAIL; few buys are unknown; healthy ratio passes; low ratio needs review", () => {
    const run = (buys: number, sells: number) => chk(evaluateTokenQualification({ ...base, trades24h: { buys, sells } }), "sellability")?.status;
    expect(run(100, 0)).toBe("fail");
    expect(run(5, 0)).toBe("unknown");
    expect(run(100, 40)).toBe("pass");
    expect(run(200, 2)).toBe("unknown");
  });
  it("a sellability FAIL makes the whole screen fail, so the token cannot be queued without an audit-noted override", () => {
    expect(evaluateTokenQualification({ ...base, trades24h: { buys: 100, sells: 0 } }).status).toBe("fail");
  });
});

describe("SMR-M4 unique buyers and volume quality", () => {
  it("unique-buyer rule is off by default and opt-in via settings", () => {
    expect(chk(evaluateTokenQualification({ ...base, uniqueBuyers: null }), "unique_buyers")).toBeUndefined();
    const on = { minUniqueBuyers: 10 };
    expect(chk(evaluateTokenQualification({ ...base, uniqueBuyers: null }, on), "unique_buyers")?.status).toBe("unknown");
    expect(chk(evaluateTokenQualification({ ...base, uniqueBuyers: 4 }, on), "unique_buyers")?.status).toBe("unknown");
    expect(chk(evaluateTokenQualification({ ...base, uniqueBuyers: 12 }, on), "unique_buyers")?.status).toBe("pass");
  });
  it("volume/liquidity above the configured ratio needs review; unset ratio adds no check", () => {
    expect(chk(evaluateTokenQualification({ ...base, volume24hUsd: 900000 }), "volume_quality")).toBeUndefined();
    const cfg = { maxVolumeToLiquidityRatio: 10 };
    expect(chk(evaluateTokenQualification({ ...base, volume24hUsd: 900000 }, cfg), "volume_quality")?.status).toBe("unknown");
    expect(chk(evaluateTokenQualification({ ...base, volume24hUsd: 50000 }, cfg), "volume_quality")?.status).toBe("pass");
  });
});

describe("SMR-M4 settings validation and storage", () => {
  it("accepts defaults and rejects contradictory combinations with per-field messages", () => {
    expect(validateTokenQualificationSettings({}).ok).toBe(true);
    const bad = validateTokenQualificationSettings({ failLiquidityUsd: 9000, minLiquidityUsd: 5000, maxMarketCapUsd: 5, warnTop10HolderPct: 99 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(["failLiquidityUsd", "maxMarketCapUsd", "warnTop10HolderPct"]);
  });
  it("memory repository validates, stores and audits every save", async () => {
    const repo = new MemoryTokenQualificationSettingsRepository();
    await repo.save({ minLiquidityUsd: 8000 }, "user:radar", "2026-12-01T00:00:00Z");
    expect(await repo.get()).toEqual({ minLiquidityUsd: 8000 });
    await expect(repo.save({ failLiquidityUsd: 99999 }, "user:radar")).rejects.toBeInstanceOf(TokenSettingsError);
    expect(await repo.get()).toEqual({ minLiquidityUsd: 8000 });
    const h = await repo.history();
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ actor: "user:radar" });
  });
  it("stored settings change the evaluation", () => {
    const input = { ...base, liquidityUsd: 6000 };
    expect(evaluateTokenQualification(input).checks.find((c) => c.id === "liquidity")?.status).toBe("pass");
    expect(evaluateTokenQualification(input, { minLiquidityUsd: 8000 }).checks.find((c) => c.id === "liquidity")?.status).toBe("unknown");
  });
  it("maps tiers to queue priorities", () => {
    expect([queuePriorityForTier("priority"), queuePriorityForTier("investigate"), queuePriorityForTier("review"), queuePriorityForTier("reject")]).toEqual([2, 1, 0, 0]);
  });
});
