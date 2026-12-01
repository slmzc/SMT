import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIFECYCLE_CONFIG,
  LIFECYCLE_STATES,
  LifecycleError,
  MemoryWalletLifecycleRepository,
  clearLifecycleOverride,
  evaluateLifecycle,
  evaluateWalletLifecycle,
  overrideWalletLifecycle,
  validateLifecycleConfig,
  type LifecycleEvaluationInput,
  type LifecycleScoreSnapshot,
  type LifecycleState,
} from "../src/wallet-lifecycle";

const base = (over: Partial<LifecycleEvaluationInput>): LifecycleEvaluationInput => ({
  current: "investigating", score: 50, confidence: 0.7, maxTier: "elite", sampleResults: 25, ...over,
});
const snap = (over: Partial<LifecycleScoreSnapshot> = {}): LifecycleScoreSnapshot => ({
  scoreVersion: "score-2", score: 50, confidence: 0.7, maxTier: "elite", sampleResults: 25, ...over,
});
let tick = 0;
const clock = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();

describe("SMR-M7 lifecycle: states and config", () => {
  it("has exactly the eight spec states", () => {
    expect([...LIFECYCLE_STATES]).toEqual(["discovered", "investigating", "emerging", "qualified", "elite", "watch", "rejected", "excluded"]);
  });
  it("rejects invalid configuration", () => {
    expect(() => validateLifecycleConfig({ ...DEFAULT_LIFECYCLE_CONFIG, promote: { emerging: 60, qualified: 50, elite: 80 } })).toThrow();
    expect(() => validateLifecycleConfig({ ...DEFAULT_LIFECYCLE_CONFIG, hysteresis: 30 })).toThrow();
    expect(() => validateLifecycleConfig({ ...DEFAULT_LIFECYCLE_CONFIG, minConfidence: { qualified: 0.9, elite: 0.5 } })).toThrow();
    expect(() => validateLifecycleConfig({ ...DEFAULT_LIFECYCLE_CONFIG, rejectBelow: 45 })).toThrow();
    expect(() => validateLifecycleConfig(DEFAULT_LIFECYCLE_CONFIG)).not.toThrow();
  });
});

describe("SMR-M7 lifecycle: automatic transitions", () => {
  it("discovered -> investigating on first evaluation", () => {
    const d = evaluateLifecycle(base({ current: "discovered" }));
    expect(d.next).toBe("investigating");
    expect(d.reasonCode).toBe("first_evaluation");
  });
  it("promotes only one rung per evaluation even with an excellent score", () => {
    const d = evaluateLifecycle(base({ current: "investigating", score: 95 }));
    expect(d.next).toBe("emerging");
    expect(evaluateLifecycle(base({ current: "emerging", score: 95 })).next).toBe("qualified");
    expect(evaluateLifecycle(base({ current: "qualified", score: 95 })).next).toBe("elite");
  });
  it("a thin sample (maxTier insufficient) cannot leave investigating", () => {
    const d = evaluateLifecycle(base({ current: "investigating", score: 95, maxTier: "insufficient", sampleResults: 1 }));
    expect(d.changed).toBe(false);
    expect(d.next).toBe("investigating");
  });
  it("a single huge win (maxTier capped at emerging) never reaches qualified or elite", () => {
    let state: LifecycleState = "investigating";
    for (let i = 0; i < 6; i += 1) state = evaluateLifecycle(base({ current: state, score: 99, maxTier: "emerging" })).next;
    expect(state).toBe("emerging");
  });
  it("elite requires the elite confidence minimum", () => {
    const d = evaluateLifecycle(base({ current: "qualified", score: 90, confidence: 0.5 }));
    expect(d.next).toBe("qualified");
    expect(d.changed).toBe(false);
  });
  it("hysteresis: a score slightly below the entry threshold holds the tier", () => {
    const d = evaluateLifecycle(base({ current: "qualified", score: 55 }));
    expect(d.changed).toBe(false);
    expect(d.explanation).toMatch(/hysteresis/);
  });
  it("hysteresis: a score well below the band demotes one rung", () => {
    const d = evaluateLifecycle(base({ current: "qualified", score: 51 }));
    expect(d.next).toBe("emerging");
    expect(d.reasonCode).toBe("demoted_score_below_hysteresis");
  });
  it("does not oscillate around a threshold", () => {
    let state: LifecycleState = "emerging";
    const seen: LifecycleState[] = [];
    for (const score of [61, 58, 61, 57, 62, 56, 60, 59]) {
      state = evaluateLifecycle(base({ current: state, score })).next;
      seen.push(state);
    }
    // one promotion at the first 61, then it holds through the 52..60 band
    expect(seen).toEqual(["qualified", "qualified", "qualified", "qualified", "qualified", "qualified", "qualified", "qualified"]);
  });
  it("evidence gate demotes immediately, without hysteresis", () => {
    const d = evaluateLifecycle(base({ current: "elite", score: 90, maxTier: "qualified" }));
    expect(d.next).toBe("qualified");
    expect(d.reasonCode).toBe("demoted_evidence_gate");
  });
  it("emerging drops to watch when the score collapses, and recovers later", () => {
    const down = evaluateLifecycle(base({ current: "emerging", score: 30 }));
    expect(down.next).toBe("watch");
    const up = evaluateLifecycle(base({ current: "watch", score: 45 }));
    expect(up.next).toBe("emerging");
    expect(up.reasonCode).toBe("recovered_from_watch");
  });
  it("rejects only with a sufficient sample", () => {
    expect(evaluateLifecycle(base({ current: "investigating", score: 10, sampleResults: 3 })).next).toBe("investigating");
    const d = evaluateLifecycle(base({ current: "investigating", score: 10, maxTier: "qualified", sampleResults: 12 }));
    expect(d.next).toBe("rejected");
    expect(d.reasonCode).toBe("rejected_low_score_sufficient_sample");
  });
  it("rejected and excluded are never changed by automation", () => {
    expect(evaluateLifecycle(base({ current: "rejected", score: 99 })).changed).toBe(false);
    expect(evaluateLifecycle(base({ current: "excluded", score: 99 })).changed).toBe(false);
  });
  it("ignores non-finite inputs", () => {
    expect(evaluateLifecycle(base({ current: "emerging", score: Number.NaN })).changed).toBe(false);
  });
});

describe("SMR-M7 lifecycle: service, history and manual override", () => {
  it("persists first evaluation and appends history with the score snapshot", async () => {
    const repo = new MemoryWalletLifecycleRepository();
    const r = await evaluateWalletLifecycle(repo, "w1", snap({ score: 70 }), DEFAULT_LIFECYCLE_CONFIG, clock);
    expect(r.record.state).toBe("investigating");
    const hist = await repo.listHistory("w1");
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ fromState: "discovered", toState: "investigating", actor: "system", reasonCode: "first_evaluation", scoreVersion: "score-2", score: 70 });
  });
  it("an unchanged evaluation writes no history", async () => {
    const repo = new MemoryWalletLifecycleRepository();
    await evaluateWalletLifecycle(repo, "w1", snap({ score: 10, sampleResults: 2 }), DEFAULT_LIFECYCLE_CONFIG, clock);
    await evaluateWalletLifecycle(repo, "w1", snap({ score: 10, sampleResults: 2 }), DEFAULT_LIFECYCLE_CONFIG, clock);
    expect(await repo.listHistory("w1")).toHaveLength(1);
  });
  it("manual override needs a user actor and an audit note", async () => {
    const repo = new MemoryWalletLifecycleRepository();
    await expect(overrideWalletLifecycle(repo, "w1", "excluded", { actor: "system", note: "automation tried this" })).rejects.toMatchObject({ code: "user_action_required" });
    await expect(overrideWalletLifecycle(repo, "w1", "excluded", { actor: "user", note: "short" })).rejects.toMatchObject({ code: "note_required" });
    await expect(overrideWalletLifecycle(repo, "w1", "bogus" as LifecycleState, { actor: "user", note: "long enough note" })).rejects.toBeInstanceOf(LifecycleError);
    expect(await repo.get("w1")).toBeNull();
  });
  it("override pins the state; automation then does nothing until cleared", async () => {
    const repo = new MemoryWalletLifecycleRepository();
    await overrideWalletLifecycle(repo, "w1", "excluded", { actor: "user:ravi", note: "known exchange hot wallet" }, clock);
    const auto = await evaluateWalletLifecycle(repo, "w1", snap({ score: 99 }), DEFAULT_LIFECYCLE_CONFIG, clock);
    expect(auto.skippedBecausePinned).toBe(true);
    expect((await repo.get("w1"))?.state).toBe("excluded");
    await clearLifecycleOverride(repo, "w1", { actor: "user:ravi", note: "label was wrong, unpinning" }, clock);
    expect((await repo.get("w1"))?.pinned).toBe(false);
    // excluded stays excluded for automation even when unpinned; reopening is a user action
    const after = await evaluateWalletLifecycle(repo, "w1", snap({ score: 99 }), DEFAULT_LIFECYCLE_CONFIG, clock);
    expect(after.record.state).toBe("excluded");
    await overrideWalletLifecycle(repo, "w1", "investigating", { actor: "user:ravi", note: "reopen for fresh review" }, clock);
    await clearLifecycleOverride(repo, "w1", { actor: "user:ravi", note: "let automation resume" }, clock);
    const resumed = await evaluateWalletLifecycle(repo, "w1", snap({ score: 70 }), DEFAULT_LIFECYCLE_CONFIG, clock);
    expect(resumed.record.state).toBe("emerging");
  });
  it("history is complete and newest first", async () => {
    const repo = new MemoryWalletLifecycleRepository();
    await evaluateWalletLifecycle(repo, "w1", snap({ score: 70 }), DEFAULT_LIFECYCLE_CONFIG, clock);
    await evaluateWalletLifecycle(repo, "w1", snap({ score: 70 }), DEFAULT_LIFECYCLE_CONFIG, clock);
    await overrideWalletLifecycle(repo, "w1", "watch", { actor: "user", note: "waiting for more history" }, clock);
    await clearLifecycleOverride(repo, "w1", { actor: "user", note: "history is long enough now" }, clock);
    const hist = await repo.listHistory("w1");
    expect(hist.map((h) => h.reasonCode)).toEqual(["override_cleared", "manual_override", "promoted_score_and_evidence", "first_evaluation"]);
    expect(hist[1]).toMatchObject({ actor: "user", note: "waiting for more history", fromState: "emerging", toState: "watch" });
  });
  it("clearing without a pin is rejected", async () => {
    const repo = new MemoryWalletLifecycleRepository();
    await evaluateWalletLifecycle(repo, "w1", snap(), DEFAULT_LIFECYCLE_CONFIG, clock);
    await expect(clearLifecycleOverride(repo, "w1", { actor: "user", note: "nothing pinned here" })).rejects.toMatchObject({ code: "not_pinned" });
  });
  it("full ladder reaches Elite only through every rung with strong evidence", async () => {
    const repo = new MemoryWalletLifecycleRepository();
    const states: LifecycleState[] = [];
    for (let i = 0; i < 5; i += 1) states.push((await evaluateWalletLifecycle(repo, "w1", snap({ score: 90, confidence: 0.8 }), DEFAULT_LIFECYCLE_CONFIG, clock)).record.state);
    expect(states).toEqual(["investigating", "emerging", "qualified", "elite", "elite"]);
  });
});
