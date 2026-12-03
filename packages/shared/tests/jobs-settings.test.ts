import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIFECYCLE_CONFIG, DEFAULT_MONITOR_CONFIG, JOB_IDS, MemoryAppSettingsRepository, MemoryJobRepository, applySettingsForm,
  inMaintenance, loadJobStates, runScheduler, updateJob, type JobHandlers, type JobId, type SchedulerDeps,
} from "../src";

function setup(fail: Partial<Record<JobId, boolean>> = {}) {
  const jobs = new MemoryJobRepository();
  const order: JobId[] = [];
  let calls = 0;
  let clock = Date.parse("2026-12-02T10:00:00Z");
  const handlers = Object.fromEntries(JOB_IDS.map((id) => [id, async () => {
    order.push(id);
    if (id === "extraction") calls += 4;
    if (fail[id]) throw new Error("boom api-key=SECRET");
    return { message: "done" };
  }])) as JobHandlers;
  const deps: SchedulerDeps = { jobs, handlers, callsToday: async () => calls, now: () => new Date(clock) };
  return { jobs, order, deps, advance: (min: number) => (clock += min * 60_000) };
}

describe("SMR-M14 scheduler", () => {
  it("is paused by default and does nothing", async () => {
    const { deps, order } = setup();
    expect((await runScheduler(deps, { trigger: "tick" })).reason).toContain("paused");
    expect(order).toEqual([]);
  });
  it("runs due jobs once, in priority order, and again only after the interval", async () => {
    const { deps, jobs, order, advance } = setup();
    await jobs.setControl({ paused: false });
    await runScheduler(deps, { trigger: "tick" });
    expect(order).toEqual([...JOB_IDS]);
    order.length = 0;
    await runScheduler(deps, { trigger: "tick" });
    expect(order).toEqual([]);
    advance(6);
    await runScheduler(deps, { trigger: "tick" });
    expect(order).toEqual(["monitoring", "signals", "trending"]);
  });
  it("backs off, suspends after repeated failures, hides keys and can be resumed", async () => {
    const { deps, jobs, advance } = setup({ signals: true });
    await jobs.setControl({ paused: false });
    for (let i = 0; i < 3; i++) {
      await runScheduler(deps, { trigger: "tick", maxFailures: 3 });
      advance(60);
    }
    const state = (await loadJobStates(jobs)).find((s) => s.id === "signals")!;
    expect(state).toMatchObject({ suspended: true, consecutiveFailures: 3, lastStatus: "failed" });
    expect(state.lastMessage).not.toContain("SECRET");
    await updateJob(jobs, "signals", { resume: true });
    expect((await loadJobStates(jobs)).find((s) => s.id === "signals")).toMatchObject({ suspended: false, nextRunAt: null });
  });
  it("records usage and enforces the per-job daily quota, also for run-now", async () => {
    const { deps, jobs, order } = setup();
    await updateJob(jobs, "extraction", { dailyCallQuota: 4 });
    await runScheduler(deps, { trigger: "manual", only: "extraction" });
    expect((await jobs.listRuns())[0]).toMatchObject({ status: "ok", callsUsed: 4 });
    const second = await runScheduler(deps, { trigger: "manual", only: "extraction" });
    expect(second.ran[0]!.status).toBe("skipped");
    expect(order).toEqual(["extraction"]);
  });
  it("does not overlap, honours disabled jobs and the maintenance window", async () => {
    const { deps, jobs, order } = setup();
    await jobs.setControl({ paused: false });
    expect((await runScheduler(deps, { trigger: "tick", maintenance: { startHour: 9, endHour: 11 } })).reason).toContain("maintenance");
    await updateJob(jobs, "clusters", { enabled: false });
    const [a, b] = await Promise.all([runScheduler(deps, { trigger: "tick" }), runScheduler(deps, { trigger: "tick" })]);
    expect([a.ran.length, b.ran.length].sort((x, y) => x - y)).toEqual([0, JOB_IDS.length - 1]);
    expect(order).not.toContain("clusters");
    expect(inMaintenance(new Date("2026-12-02T01:00:00Z"), { startHour: 23, endHour: 2 })).toBe(true);
  });
  it("marks runs left over from a dead process, and a hung job keeps the lock", async () => {
    const { deps, jobs } = setup();
    await jobs.startRun({ jobId: "signals", trigger: "tick", startedAt: "2026-12-02T09:00:00Z" });
    deps.handlers.monitoring = () => new Promise(() => {});
    await runScheduler(deps, { trigger: "manual", only: "monitoring", jobTimeoutMs: 5 });
    expect((await jobs.listRuns()).map((r) => r.status)).toEqual(["failed", "failed"]);
    expect((await runScheduler(deps, { trigger: "manual", only: "signals" })).reason).toContain("in progress");
  });
});

describe("operator settings", () => {
  const bases = { lifecycle: { ...DEFAULT_LIFECYCLE_CONFIG }, monitor: { ...DEFAULT_MONITOR_CONFIG } };
  it("stores overrides only; blank removes one", () => {
    const a = applySettingsForm({}, "budget", { dailyApiCap: "100", automationShare: "", candidateMaxPages: "" }, bases);
    expect(a).toEqual({ ok: true, values: { dailyApiCap: 100 } });
    expect(applySettingsForm({ dailyApiCap: 100 }, "budget", { dailyApiCap: "" }, bases)).toEqual({ ok: true, values: {} });
  });
  it("rejects out-of-range, fractional and contradictory values", () => {
    expect(applySettingsForm({}, "budget", { automationShare: "5" }, bases).ok).toBe(false);
    expect(applySettingsForm({}, "budget", { dailyApiCap: "1.5" }, bases).ok).toBe(false);
    expect(applySettingsForm({}, "lifecycle", { eliteScore: "30" }, bases).ok).toBe(false);
    expect(applySettingsForm({}, "monitor", { monitorPriorityMinutes: "60" }, bases).ok).toBe(false);
    expect(applySettingsForm({}, "scheduler", { maintenanceStartHour: "2" }, bases).ok).toBe(false);
  });
  it("keeps an audit trail of real changes only", async () => {
    const repo = new MemoryAppSettingsRepository();
    await repo.save({ dailyApiCap: 100 }, "user");
    await repo.save({ dailyApiCap: 100 }, "user");
    expect(await repo.history()).toHaveLength(1);
    expect((await repo.history())[0]!.changes).toEqual([{ key: "dailyApiCap", from: null, to: 100 }]);
  });
});

describe("scheduler fairness", () => {
  it("runs the longest-waiting job first", async () => {
    const { deps, jobs, order } = setup();
    await jobs.setControl({ paused: false });
    const states = await loadJobStates(jobs);
    for (const s of states) await jobs.saveState({ ...s, nextRunAt: s.id === "clusters" ? "2026-12-01T00:00:00.000Z" : "2026-12-02T09:00:00.000Z" });
    await runScheduler(deps, { trigger: "tick" });
    expect(order.slice(0, 2)).toEqual(["clusters", "monitoring"]);
  });
});
