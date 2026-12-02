import type { Metadata } from "next";
import Link from "next/link";
import { JOB_DEFS, automationCap, automationKey, inMaintenance, loadJobStates, utcDay } from "@smia/shared";
import { Badge, EmptyState, Notice, PageHeader, Stat } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { getConfig, getJobRepository, getRepository } from "@/lib/repository";
import { getRuntimeConfig, getSchedulerSettings } from "@/lib/runtime-settings";
import { resumeJobAction, runJobAction, saveJobAction, setSchedulerPausedAction } from "./actions";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Jobs" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TONE = { ok: "good", skipped: "neutral", failed: "bad", running: "info" } as const;
const title = (id: string) => JOB_DEFS.find((d) => d.id === id)?.title ?? id;

export default async function JobsPage({ searchParams }: { searchParams?: Promise<{ msg?: string; error?: string }> }) {
  const sp = (await searchParams) ?? {};
  let data;
  try {
    const repo = await getJobRepository();
    data = await Promise.all([repo.getControl(), loadJobStates(repo), repo.listRuns(40)]);
  } catch {
    return (
      <>
        <PageHeader title={<T s={"Jobs"} />} />
        <Notice tone="warn" title={<T s={"Jobs are not available"} />}><T s={"Check that migration 0028 is applied."} /></Notice>
      </>
    );
  }
  const [control, states, runs] = data;
  const [cfg, settings, wallets] = await Promise.all([getRuntimeConfig(), getSchedulerSettings(), getRepository()]);
  const day = utcDay(new Date());
  const [used, autoUsed] = await Promise.all([wallets.getProviderUsage("helius", day), wallets.getProviderUsage(automationKey("helius"), day)]);
  const cronSet = Boolean(getConfig().cronSecret);

  return (
    <>
      <PageHeader
        title={<T s={"Jobs"} />}
        subtitle={<T s={"One scheduler for the app's background work. Jobs run one at a time, longest-waiting first, within the daily provider budget."} />}
        actions={
          <>
            <form action={setSchedulerPausedAction}>
              <input type="hidden" name="paused" value={control.paused ? "false" : "true"} />
              <button type="submit" className={`btn ${control.paused ? "btn-primary" : ""}`}>{control.paused ? <T s={"Start scheduler"} /> : <T s={"Pause scheduler"} />}</button>
            </form>
            <Link href="/settings#scheduler" className="btn"><T s={"Scheduler settings"} /></Link>
          </>
        }
      />
      <div className="space-y-4">
        {sp.msg ? <Notice tone="info" title={sp.msg} /> : null}
        {sp.error ? <Notice tone="bad" title={<T s={"Action failed"} />}>{sp.error}</Notice> : null}
        {control.paused ? <Notice tone="info" title={<T s={"The scheduler is paused"} />}><T s={"Scheduled ticks do nothing. “Run now” still works."} /></Notice> : null}
        {!control.paused && inMaintenance(new Date(), settings.maintenance) ? <Notice tone="warn" title={<T s={"Maintenance window"} />}><T s={"No scheduled jobs start until it ends."} /></Notice> : null}
        {!cronSet ? <Notice tone="warn" title={<T s={"No scheduled runs yet"} />}>Set SMIA_CRON_SECRET and have a scheduler call POST /api/jobs/tick every few minutes. An example is in deploy/scheduler.example.yml.</Notice> : null}

        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label={<T s={"Helius calls today"} />} value={`${used} / ${cfg.dailyApiCap}`} hint={<T s={"resets 05:30 am; manual and automated"} />} />
          <Stat label={<T s={"Automated calls today"} />} value={`${autoUsed} / ${automationCap(cfg.dailyApiCap, cfg.automationShare)}`} hint={`${cfg.automationShare}% share; jobs always use it`} />
          <Stat label={<T s={"Suspended jobs"} />} value={states.filter((s) => s.suspended).length} hint={`suspended after ${settings.maxFailures} failures in a row`} />
        </div>

        <section className="space-y-2">
          {states.map((s) => (
            <div key={s.id} className="card card-pad space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold">{title(s.id)}</h2>
                  {s.suspended ? <Badge tone="bad"><T s={"suspended"} /></Badge> : !s.enabled ? <Badge><T s={"off"} /></Badge> : null}
                  {s.lastStatus ? <Badge tone={TONE[s.lastStatus]}>{s.lastStatus}</Badge> : <Badge><T s={"never run"} /></Badge>}
                </div>
                <div className="flex gap-2">
                  {s.suspended ? <form action={resumeJobAction}><input type="hidden" name="job" value={s.id} /><button type="submit" className="btn"><T s={"Resume"} /></button></form> : null}
                  <form action={runJobAction}><input type="hidden" name="job" value={s.id} /><button type="submit" className="btn"><T s={"Run now"} /></button></form>
                </div>
              </div>
              <div className="text-sm text-muted">
                {s.lastRunAt ? `Last run ${formatDateTime(s.lastRunAt)}. ` : ""}{s.nextRunAt && !s.suspended && s.enabled ? `Next from ${formatDateTime(s.nextRunAt)}. ` : ""}{s.lastMessage ?? ""}
              </div>
              <form action={saveJobAction} className="flex flex-wrap items-end gap-3 text-sm" key={`${s.enabled}:${s.intervalMinutes}:${s.dailyCallQuota}`}>
                <input type="hidden" name="job" value={s.id} />
                <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Enabled</label>
                <label>Every (min)<input className="input mt-1 block w-28" type="number" name="intervalMinutes" min={1} max={10080} defaultValue={s.intervalMinutes} required /></label>
                <label>Daily call quota (0 = none)<input className="input mt-1 block w-32" type="number" name="dailyCallQuota" min={0} max={1000000} defaultValue={s.dailyCallQuota} required /></label>
                <button type="submit" className="btn"><T s={"Save"} /></button>
              </form>
            </div>
          ))}
          <p className="text-xs text-muted"><T s={"A quota is checked before a job starts, so the last run of a day can go over it by that run's own limit. Calls made by hand while a job runs are counted against that job."} /></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold"><T s={"Run log"} /></h2>
          {runs.length === 0 ? (
            <EmptyState title={<T s={"No runs yet"} />}><T s={"Use “Run now” on a job, or start the scheduler."} /></EmptyState>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr><th className="p-2"><T s={"Started"} /></th><th className="p-2"><T s={"Job"} /></th><th className="p-2"><T s={"Trigger"} /></th><th className="p-2"><T s={"Status"} /></th><th className="p-2"><T s={"Calls"} /></th><th className="p-2"><T s={"Result"} /></th></tr></thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="border-t border-line align-top">
                      <td className="p-2 whitespace-nowrap">{formatDateTime(r.startedAt)}</td><td className="p-2">{title(r.jobId)}</td><td className="p-2">{r.trigger}</td>
                      <td className="p-2"><Badge tone={TONE[r.status]}>{r.status}</Badge></td><td className="p-2">{r.callsUsed}</td><td className="p-2 text-muted">{r.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
