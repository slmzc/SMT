import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  diffSettings, type AppSettingsRepository, type JobId, type JobRepository, type JobRun, type JobRunStatus, type JobState,
  type SchedulerControl, type SettingValues, type SettingsHistoryEntry,
} from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}
const client = (url: string, key: string) => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

/** Supabase adapters for migration 0028. Server-side service-role access only. Unverified against a live project (SQL is tested on PGlite). */
export class SupabaseAppSettingsRepository implements AppSettingsRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = client(url, serviceKey);
  }
  async get(): Promise<SettingValues> {
    const { data, error } = await this.db.from("app_settings").select("data").limit(1);
    fail(error, "read app_settings");
    return (data?.[0]?.data as SettingValues) ?? {};
  }
  async save(values: SettingValues, actor: string) {
    const changes = diffSettings(await this.get(), values);
    if (!changes.length) return;
    const { error } = await this.db.rpc("save_app_settings", { p_data: values, p_actor: actor, p_changes: changes });
    fail(error, "save app_settings");
  }
  async history(limit = 20): Promise<SettingsHistoryEntry[]> {
    const { data, error } = await this.db.from("app_settings_history").select("*").order("created_at", { ascending: false }).limit(limit);
    fail(error, "read app_settings_history");
    return (data ?? []).map((r: Row) => ({ id: r.id, actor: r.actor, changes: r.changes, createdAt: r.created_at }));
  }
}

const readRun = (r: Row): JobRun => ({ id: r.id, jobId: r.job_id, trigger: r.trigger, status: r.status, startedAt: r.started_at, finishedAt: r.finished_at, message: r.message, callsUsed: r.calls_used });

export class SupabaseJobRepository implements JobRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = client(url, serviceKey);
  }
  async getControl(): Promise<SchedulerControl> {
    const { data, error } = await this.db.from("job_control").select("paused").limit(1);
    fail(error, "read job_control");
    return { paused: data?.[0]?.paused ?? true };
  }
  async setControl(c: SchedulerControl) {
    const { error } = await this.db.from("job_control").update({ paused: c.paused }).eq("id", true);
    fail(error, "update job_control");
  }
  async listStates() {
    const { data, error } = await this.db.from("job_states").select("data");
    fail(error, "read job_states");
    return (data ?? []).map((r: Row) => r.data as JobState);
  }
  async saveState(s: JobState) {
    const { error } = await this.db.from("job_states").upsert({ job_id: s.id, data: s, updated_at: new Date().toISOString() });
    fail(error, "save job_state");
  }
  async acquireLease(holder: string, nowIso: string, untilIso: string) {
    // A single conditional UPDATE, so two callers cannot both win.
    const { data, error } = await this.db.from("job_control").update({ lease_holder: holder, lease_until: untilIso })
      .eq("id", true).or(`lease_until.is.null,lease_until.lte.${nowIso}`).select("id");
    fail(error, "acquire job lease");
    return (data?.length ?? 0) > 0;
  }
  async releaseLease(holder: string) {
    const { error } = await this.db.from("job_control").update({ lease_holder: null, lease_until: null }).eq("id", true).eq("lease_holder", holder);
    fail(error, "release job lease");
  }
  async startRun(run: { jobId: JobId; trigger: "tick" | "manual"; startedAt: string }) {
    const { data, error } = await this.db.from("job_runs").insert({ job_id: run.jobId, trigger: run.trigger, started_at: run.startedAt }).select("id").single();
    fail(error, "start job run");
    return (data as Row).id as string;
  }
  async finishRun(id: string, p: { status: JobRunStatus; finishedAt: string; message: string | null; callsUsed: number }) {
    const { error } = await this.db.from("job_runs").update({ status: p.status, finished_at: p.finishedAt, message: p.message, calls_used: p.callsUsed }).eq("id", id);
    fail(error, "finish job run");
  }
  async failInterrupted(nowIso: string) {
    const { data, error } = await this.db.from("job_runs").update({ status: "failed", finished_at: nowIso, message: "Interrupted." }).eq("status", "running").select("id");
    fail(error, "close interrupted runs");
    return data?.length ?? 0;
  }
  async listRuns(limit = 30) {
    const { data, error } = await this.db.from("job_runs").select("*").order("started_at", { ascending: false }).limit(limit);
    fail(error, "list job runs");
    return (data ?? []).map(readRun);
  }
  async callsSince(jobId: JobId, sinceIso: string) {
    const { data, error } = await this.db.from("job_runs").select("calls_used").eq("job_id", jobId).gte("started_at", sinceIso).gt("calls_used", 0).limit(1000);
    fail(error, "sum job calls");
    return (data ?? []).reduce((n: number, r: Row) => n + r.calls_used, 0);
  }
}
