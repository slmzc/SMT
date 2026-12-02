import type { DiscoveryRunRecord, DiscoverySettings } from "@smia/shared";
import { setAutomationAction, setPausedAction } from "@/app/radar/actions";
import { Badge, EmptyState } from "./ui";
import { DiscoveryRunNow } from "./discovery-run-now";
import { formatDateTime } from "@/lib/format";
import { T } from "@/components/t";

const OUTCOME_TONE = { ran: "good", failed: "bad" } as const;

/** M4.8: automation switch, emergency pause, manual run and recent runs. Server component (forms post to server actions). */
export function AutomationPanel({
  settings,
  runs,
  usedToday,
  dailyCap,
  automationShare,
  cronConfigured,
  runDisabledReason,
}: {
  settings: DiscoverySettings;
  runs: DiscoveryRunRecord[];
  usedToday: number;
  dailyCap: number;
  automationShare: number;
  cronConfigured: boolean;
  runDisabledReason: string | null;
}) {
  const paused = settings.pausedAt !== null;
  return (
    <section className="card card-pad mt-3" aria-labelledby="auto-h">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="auto-h" className="text-sm font-semibold">Automation &amp; runs <span className="font-normal text-muted"><T s={"· cadence, budget, pause"} /></span></h2>
        <span className="text-xs text-muted">API today (resets 05:30 am): {usedToday} / {dailyCap} · automation may use {automationShare}% (SMIA_AUTOMATION_SHARE)</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={settings.enabled ? "good" : "neutral"}>Automation {settings.enabled ? "on" : "off"}</Badge>
        {paused ? <Badge tone="bad" title={settings.pausedAt ?? undefined}><T s={"PAUSED (emergency stop)"} /></Badge> : <Badge><T s={"Not paused"} /></Badge>}
        <Badge tone={cronConfigured ? "good" : "neutral"} title="POST /api/discovery/tick needs SMIA_CRON_SECRET and an external scheduler">{cronConfigured ? <T s={"Tick endpoint configured"} /> : "Tick endpoint off (no SMIA_CRON_SECRET)"}</Badge>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <form action={setAutomationAction}>
          <input type="hidden" name="enabled" value={String(!settings.enabled)} />
          <button type="submit" className="btn">{settings.enabled ? <T s={"Turn automation off"} /> : <T s={"Turn automation on"} />}</button>
        </form>
        <form action={setPausedAction}>
          <input type="hidden" name="paused" value={String(!paused)} />
          <button type="submit" className={paused ? "btn btn-primary" : "btn"}>{paused ? <T s={"Resume"} /> : <T s={"Pause (emergency stop)"} />}</button>
        </form>
      </div>
      <div className="mt-3"><DiscoveryRunNow disabledReason={runDisabledReason ?? (paused ? "Paused: resume first." : null)} /></div>

      <h3 className="mb-1 mt-4 text-xs font-semibold text-muted"><T s={"Recent runs"} /></h3>
      {runs.length === 0 ? (
        <EmptyState title={<T s={"No runs yet"} />}><T s={"Runs appear here with per-source results, API calls and any partial reasons."} /></EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-xs">
            <thead className="text-muted"><tr><th className="py-1.5 pr-2"><T s={"Started"} /></th><th className="py-1.5 pr-2"><T s={"Trigger"} /></th><th className="py-1.5 pr-2"><T s={"Status"} /></th><th className="py-1.5 pr-2">API</th><th className="py-1.5"><T s={"Sources"} /></th></tr></thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="border-t border-line align-top">
                  <td className="py-1 pr-2 whitespace-nowrap tabular-nums">{formatDateTime(r.startedAt)}</td>
                  <td className="py-1 pr-2">{r.trigger}</td>
                  <td className="py-1 pr-2"><Badge tone={r.status === "complete" ? "good" : r.status === "failed" ? "bad" : "warn"}>{r.status}</Badge></td>
                  <td className="py-1 pr-2 tabular-nums">{r.apiCalls}</td>
                  <td className="py-1 text-muted">
                    {r.sourceStats.map((s) => (
                      <span key={s.source} className="mr-2 inline-block" title={s.note}>
                        <Badge tone={OUTCOME_TONE[s.outcome as keyof typeof OUTCOME_TONE] ?? "neutral"}>{s.source}: {s.outcome === "ran" ? `+${s.created}` : s.outcome.replace("skipped_", "skip ")}</Badge>
                      </span>
                    ))}
                    {[...r.partialReasons, ...r.errors.map((e) => e.message)].map((t, i) => <div key={i}>{t}</div>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
