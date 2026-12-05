/**
 * SMR-M14: persisted, resumable scheduling of the existing pipelines. No analysis happens here.
 *  - One scheduler lease: jobs run one at a time (concurrency 1), in priority order.
 *  - State (next run, failures, suspension) and every run are stored, so a restart loses nothing.
 *  - Failures back off exponentially; after `maxFailures` in a row the job is suspended until a person resumes it.
 *  - A per-job daily call quota is checked BEFORE a job starts. Each job is itself bounded and uses the daily provider budget.
 */
export const JOB_DEFS = [
  { id: "monitoring", title: "Live wallet monitoring", intervalMinutes: 5, dailyCallQuota: 300 },
  { id: "signals", title: "Consensus signals", intervalMinutes: 5, dailyCallQuota: 0 },
  { id: "trending", title: "Trend detection", intervalMinutes: 5, dailyCallQuota: 0 },
  { id: "token_discovery", title: "Token discovery", intervalMinutes: 60, dailyCallQuota: 0 },
  { id: "token_screening", title: "Token screening and queueing", intervalMinutes: 30, dailyCallQuota: 90 },
  { id: "extraction", title: "Early buyer extraction", intervalMinutes: 15, dailyCallQuota: 150 },
  { id: "discovery", title: "Wallet discovery and investigation", intervalMinutes: 60, dailyCallQuota: 150 },
  { id: "campaigns", title: "Reverse campaigns (resume)", intervalMinutes: 15, dailyCallQuota: 100 },
  { id: "reevaluation", title: "Wallet re-evaluation", intervalMinutes: 360, dailyCallQuota: 0 },
  { id: "tracing", title: "Relationship tracing", intervalMinutes: 120, dailyCallQuota: 60 },
  { id: "clusters", title: "Cluster rebuild", intervalMinutes: 1440, dailyCallQuota: 0 },
  { id: "perps", title: "Smart-money perp positions", intervalMinutes: 15, dailyCallQuota: 0 },
  { id: "bitcoin", title: "Bitcoin wallets", intervalMinutes: 10, dailyCallQuota: 0 },
] as const;
export type JobId = (typeof JOB_DEFS)[number]["id"];
export const JOB_IDS: readonly JobId[] = JOB_DEFS.map((d) => d.id);

export type JobRunStatus = "running" | "ok" | "skipped" | "failed";

export interface JobState {
  id: JobId;
  enabled: boolean;
  intervalMinutes: number;
  /** 0 = no per-job limit (the job spends no counted calls, or only the global cap applies). */
  dailyCallQuota: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: JobRunStatus | null;
  lastMessage: string | null;
  consecutiveFailures: number;
  suspended: boolean;
}

export interface JobRun { id: string; jobId: JobId; trigger: "tick" | "manual"; status: JobRunStatus; startedAt: string; finishedAt: string | null; message: string | null; callsUsed: number }

export interface SchedulerControl { paused: boolean }

export interface JobRepository {
  getControl(): Promise<SchedulerControl>;
  setControl(control: SchedulerControl): Promise<void>;
  listStates(): Promise<JobState[]>;
  saveState(state: JobState): Promise<void>;
  /** One lease for the whole scheduler. false while another holder's lease has not expired. */
  acquireLease(holder: string, nowIso: string, untilIso: string): Promise<boolean>;
  releaseLease(holder: string): Promise<void>;
  startRun(run: { jobId: JobId; trigger: "tick" | "manual"; startedAt: string }): Promise<string>;
  finishRun(id: string, patch: { status: JobRunStatus; finishedAt: string; message: string | null; callsUsed: number }): Promise<void>;
  /** Marks runs still "running" as failed (the process that owned them is gone). */
  failInterrupted(nowIso: string): Promise<number>;
  listRuns(limit?: number): Promise<JobRun[]>;
  callsSince(jobId: JobId, sinceIso: string): Promise<number>;
}

export interface JobOutcome { status?: "ok" | "skipped"; message: string }
export type JobHandlers = Record<JobId, () => Promise<JobOutcome>>;

export interface SchedulerDeps {
  jobs: JobRepository;
  handlers: JobHandlers;
  /** Provider calls counted today; the difference around a job is its usage. */
  callsToday: () => Promise<number>;
  now?: () => Date;
}

export interface SchedulerOptions {
  trigger: "tick" | "manual";
  /** Run exactly this job now (ignores pause, schedule, maintenance and suspension; never the quota or the budget). */
  only?: JobId;
  maxFailures?: number;
  maintenance?: { startHour: number; endHour: number } | null;
  /** No further job is STARTED after this much time. */
  timeBudgetMs?: number;
  jobTimeoutMs?: number;
}

export interface SchedulerResult { ran: { jobId: JobId; status: JobRunStatus; message: string }[]; reason: string | null }

const LEASE_MS = 5 * 60_000;
const RUN_LIMIT_MS = 55_000;
const MIN = 60_000;

export function inMaintenance(now: Date, w: { startHour: number; endHour: number } | null | undefined): boolean {
  if (!w) return false;
  const h = now.getUTCHours();
  return w.startHour < w.endHour ? h >= w.startHour && h < w.endHour : h >= w.startHour || h < w.endHour;
}

export const jobBackoffMinutes = (failures: number) => Math.min(1440, 5 * 2 ** Math.min(Math.max(1, failures) - 1, 10));

/** Stored states merged over the defaults, in priority order. */
export async function loadJobStates(repo: JobRepository): Promise<JobState[]> {
  const stored = new Map((await repo.listStates()).map((s) => [s.id, s]));
  return JOB_DEFS.map((d) => stored.get(d.id) ?? {
    id: d.id, enabled: true, intervalMinutes: d.intervalMinutes, dailyCallQuota: d.dailyCallQuota, nextRunAt: null, lastRunAt: null,
    lastStatus: null, lastMessage: null, consecutiveFailures: 0, suspended: false,
  });
}

const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/api-key=[^&\s]+/gi, "api-key=***").slice(0, 400);

export async function runScheduler(deps: SchedulerDeps, opts: SchedulerOptions): Promise<SchedulerResult> {
  const now = deps.now ?? (() => new Date());
  const none = (reason: string): SchedulerResult => ({ ran: [], reason });
  if (!opts.only) {
    if ((await deps.jobs.getControl()).paused) return none("The scheduler is paused.");
    if (inMaintenance(now(), opts.maintenance)) return none("Inside the maintenance window.");
  }
  const holder = globalThis.crypto.randomUUID();
  const lease = () => deps.jobs.acquireLease(holder, now().toISOString(), new Date(now().getTime() + LEASE_MS).toISOString());
  if (!(await lease())) return none("Another scheduler run is in progress.");
  const started = now().getTime();
  const ran: SchedulerResult["ran"] = [];
  let timedOut = false;
  try {
    await deps.jobs.failInterrupted(now().toISOString());
    const due = (await loadJobStates(deps.jobs)).filter((s) =>
      opts.only ? s.id === opts.only : s.enabled && !s.suspended && (!s.nextRunAt || Date.parse(s.nextRunAt) <= now().getTime()))
      // Longest-waiting first, so jobs low in the list are not starved when ticks are rare. Ties keep the priority order.
      .sort((a, b) => (a.nextRunAt ?? "").localeCompare(b.nextRunAt ?? ""));
    for (const state of due) {
      if (now().getTime() - started >= (opts.timeBudgetMs ?? 25_000)) break;
      if (!opts.only && (await deps.jobs.getControl()).paused) break;
      const t = now();
      const day = `${t.toISOString().slice(0, 10)}T00:00:00.000Z`;
      const runId = await deps.jobs.startRun({ jobId: state.id, trigger: opts.trigger, startedAt: t.toISOString() });
      let status: JobRunStatus;
      let message: string;
      let callsUsed = 0;
      if (state.dailyCallQuota > 0 && (await deps.jobs.callsSince(state.id, day)) >= state.dailyCallQuota) {
        status = "skipped";
        message = `Daily call quota for this job (${state.dailyCallQuota}) is used up.`;
      } else {
        const before = await deps.callsToday();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const outcome = await Promise.race([
            deps.handlers[state.id](),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                timedOut = true;
                reject(new Error("Job timed out; the scheduler stays locked until its lease expires."));
              // The whole run stays under the 60 s request limit of the tick endpoint.
              }, opts.jobTimeoutMs ?? Math.max(1_000, RUN_LIMIT_MS - (now().getTime() - started)));
            }),
          ]);
          status = outcome.status ?? "ok";
          message = outcome.message;
        } catch (e) {
          status = "failed";
          message = clean(e);
        } finally {
          clearTimeout(timer);
        }
        callsUsed = Math.max(0, (await deps.callsToday()) - before);
      }
      const failures = status === "failed" ? state.consecutiveFailures + 1 : 0;
      const wait = status === "failed" ? jobBackoffMinutes(failures) : state.intervalMinutes;
      const end = now();
      await deps.jobs.saveState({
        ...state, lastRunAt: t.toISOString(), lastStatus: status, lastMessage: message, consecutiveFailures: failures,
        suspended: failures >= (opts.maxFailures ?? 5), nextRunAt: new Date(end.getTime() + wait * MIN).toISOString(),
      });
      await deps.jobs.finishRun(runId, { status, finishedAt: end.toISOString(), message, callsUsed });
      ran.push({ jobId: state.id, status, message });
      if (timedOut) break;
      await deps.jobs.releaseLease(holder);
      if (!(await lease())) break;
    }
    return { ran, reason: null };
  } finally {
    // After a timeout the work may still be running: keep the lease so nothing overlaps it.
    if (!timedOut) await deps.jobs.releaseLease(holder);
  }
}

export interface JobPatch { enabled?: boolean; intervalMinutes?: number; dailyCallQuota?: number; resume?: boolean }

export async function updateJob(repo: JobRepository, id: JobId, patch: JobPatch): Promise<void> {
  const state = (await loadJobStates(repo)).find((s) => s.id === id);
  if (!state) throw new Error("Unknown job");
  const whole = (v: number, lo: number, hi: number, what: string) => {
    if (!Number.isInteger(v) || v < lo || v > hi) throw new Error(`${what} must be a whole number from ${lo} to ${hi}`);
    return v;
  };
  await repo.saveState({
    ...state,
    enabled: patch.enabled ?? state.enabled,
    intervalMinutes: patch.intervalMinutes === undefined ? state.intervalMinutes : whole(patch.intervalMinutes, 1, 10_080, "Interval"),
    dailyCallQuota: patch.dailyCallQuota === undefined ? state.dailyCallQuota : whole(patch.dailyCallQuota, 0, 1_000_000, "Quota"),
    ...(patch.resume ? { suspended: false, consecutiveFailures: 0, nextRunAt: null } : {}),
  });
}

export class MemoryJobRepository implements JobRepository {
  private control: SchedulerControl = { paused: true };
  private states = new Map<JobId, JobState>();
  private runs: JobRun[] = [];
  private lease: { holder: string; until: string } | null = null;
  async getControl() { return { ...this.control }; }
  async setControl(c: SchedulerControl) { this.control = { ...c }; }
  async listStates() { return [...this.states.values()].map((s) => ({ ...s })); }
  async saveState(s: JobState) { this.states.set(s.id, { ...s }); }
  async acquireLease(holder: string, nowIso: string, untilIso: string) {
    if (this.lease && this.lease.until > nowIso) return false;
    this.lease = { holder, until: untilIso };
    return true;
  }
  async releaseLease(holder: string) { if (this.lease?.holder === holder) this.lease = null; }
  async startRun(run: { jobId: JobId; trigger: "tick" | "manual"; startedAt: string }) {
    const id = globalThis.crypto.randomUUID();
    this.runs.unshift({ id, ...run, status: "running", finishedAt: null, message: null, callsUsed: 0 });
    return id;
  }
  async finishRun(id: string, patch: { status: JobRunStatus; finishedAt: string; message: string | null; callsUsed: number }) {
    this.runs = this.runs.map((r) => (r.id === id ? { ...r, ...patch } : r));
  }
  async failInterrupted(nowIso: string) {
    let n = 0;
    this.runs = this.runs.map((r) => (r.status === "running" ? (n++, { ...r, status: "failed" as const, finishedAt: nowIso, message: "Interrupted." }) : r));
    return n;
  }
  async listRuns(limit = 30) { return this.runs.slice(0, limit).map((r) => ({ ...r })); }
  async callsSince(jobId: JobId, sinceIso: string) {
    return this.runs.filter((r) => r.jobId === jobId && r.startedAt >= sinceIso).reduce((sum, r) => sum + r.callsUsed, 0);
  }
}
