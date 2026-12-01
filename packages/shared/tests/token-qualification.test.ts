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
  it("is versioned token-qual-3", () => expect(TOKEN_QUALIFICATION_VERSION).toBe("token-qual-3"));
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
