import type { Metadata } from "next";
import Link from "next/link";
import { PRE_WALLET_REJECTION_CODES, shortAddress } from "@smia/shared";
import { getConfig, getDiscoveryRepository } from "@/lib/repository";
import {
  HISTORY_AUDIT_LIMIT,
  HISTORY_REJECTIONS_LIMIT,
  HISTORY_RUNS_LIMIT,
  parseRejectionFilter,
  toAuditRow,
  toRunRow,
  type AuditRow,
  type RunRow,
} from "@/lib/history-view";
import { formatDateTime } from "@/lib/format";
import { RadarNav } from "@/components/radar-nav";
import { Badge, EmptyState, Notice, PageHeader } from "@/components/ui";
import { T, TOption } from "@/components/t";

export const metadata: Metadata = { title: "Discovery history" };
export const dynamic = "force-dynamic";

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const filter = parseRejectionFilter(await searchParams);
  const demo = getConfig().mode !== "live";

  let load:
    | { runs: RunRow[]; rejections: Awaited<ReturnType<Awaited<ReturnType<typeof getDiscoveryRepository>>["listRejections"]>>; audit: AuditRow[] }
    | { error: string };
  try {
    const discovery = await getDiscoveryRepository();
    const [runs, rejections, audit] = await Promise.all([
      discovery.listRuns({ limit: HISTORY_RUNS_LIMIT }),
      discovery.listRejections({ ...filter, limit: HISTORY_REJECTIONS_LIMIT }),
      discovery.listAudit({ limit: HISTORY_AUDIT_LIMIT }),
    ]);
    load = { runs: runs.map(toRunRow), rejections, audit: audit.map((a) => toAuditRow(a)) };
  } catch (e) {
    console.error("history page failed", e instanceof Error ? e.message : "unknown");
    load = { error: "Discovery history could not be loaded. Check the server configuration and try again." };
  }

  return (
    <>
      <RadarNav active="history" />
      <PageHeader
        title={<T s={"Discovery history"} />}
        subtitle={<T s={"Every discovery run with per-source results, the addresses rejected before a wallet record existed, and recent configuration changes."} />}
        actions={<><Link href="/radar" className="btn"><T s={"← Radar"} /></Link>{demo ? <Badge tone="bad" title="Demo data, not chain data"><T s={"Synthetic demo"} /></Badge> : null}</>}
      />
      {"error" in load ? (
        <Notice tone="bad" title={<T s={"Could not load history"} />}>{load.error}</Notice>
      ) : (
        <div className="space-y-4">
          <section className="card card-pad" aria-labelledby="runs-h">
            <h2 id="runs-h" className="mb-2 text-sm font-semibold">Runs <span className="font-normal text-muted">· latest {HISTORY_RUNS_LIMIT}</span></h2>
            {load.runs.length === 0 ? (
              <EmptyState title={<T s={"No runs yet"} />}><T s={"A run is recorded each time discovery is started manually or by the scheduled tick."} /></EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[52rem] text-left text-xs">
                  <thead className="text-muted"><tr><th className="py-1.5 pr-2"><T s={"Started"} /></th><th className="py-1.5 pr-2"><T s={"Finished"} /></th><th className="py-1.5 pr-2"><T s={"Trigger"} /></th><th className="py-1.5 pr-2"><T s={"Status"} /></th><th className="py-1.5 pr-2"><T s={"API calls"} /></th><th className="py-1.5 pr-2"><T s={"New · dup · rejected"} /></th><th className="py-1.5"><T s={"Per source and problems"} /></th></tr></thead>
                  <tbody>
                    {load.runs.map((r) => (
                      <tr key={r.id} className="border-t border-line align-top">
                        <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums">{formatDateTime(r.startedAt)}</td>
                        <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums">{r.finishedAt ? <>{formatDateTime(r.finishedAt)}<div className="text-muted">{r.duration}</div></> : <span className="text-muted">{r.finishedText}</span>}</td>
                        <td className="py-1.5 pr-2">{r.trigger}<div className="text-muted" title={r.actor}>{r.actor.startsWith("user") ? "user" : "automation"}</div></td>
                        <td className="py-1.5 pr-2"><Badge tone={r.tone}>{r.status}</Badge></td>
                        <td className="py-1.5 pr-2 tabular-nums">{r.apiCalls}</td>
                        <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums">{r.totals.created} · {r.totals.duplicate} · {r.totals.rejected}</td>
                        <td className="py-1.5">
                          {r.sources.length === 0 ? <span className="text-muted"><T s={"No source results stored."} /></span> : (
                            <ul className="space-y-1">
                              {r.sources.map((s) => (
                                <li key={s.source} title={s.note ?? undefined}>
                                  <Badge tone={s.tone}>{s.source}: {s.outcome.replace("skipped_", "skip ")}</Badge>{" "}
                                  <span className="tabular-nums text-muted">offered {s.candidates} · new {s.created} · duplicate {s.duplicate} · rejected {s.rejected}{s.dropped ? ` · dropped ${s.dropped}` : ""} · API {s.apiCalls}</span>
                                  {s.note ? <div className="text-muted">{s.note}</div> : null}
                                </li>
                              ))}
                            </ul>
                          )}
                          {r.problems.length > 0 ? <ul className="mt-1 space-y-0.5 text-warn">{r.problems.map((t, i) => <li key={i}>{t}</li>)}</ul> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card card-pad" aria-labelledby="rej-h">
            <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
              <h2 id="rej-h" className="text-sm font-semibold">Rejections <span className="font-normal text-muted">· before a wallet record exists · latest {HISTORY_REJECTIONS_LIMIT}</span></h2>
              <form method="get" className="flex items-end gap-2" role="search" aria-label="Filter rejections">
                <div>
                  <label className="label" htmlFor="h-reason"><T s={"Reason code"} /></label>
                  <select id="h-reason" name="reason" defaultValue={filter.reasonCode ?? ""} className="input">
                    <TOption value="" s={"All"} />
                    {PRE_WALLET_REJECTION_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <button className="btn btn-primary" type="submit"><T s={"Apply"} /></button>
                <Link href="/radar/history" className="btn"><T s={"Reset"} /></Link>
              </form>
            </div>
            {load.rejections.length === 0 ? (
              <EmptyState title={filter.reasonCode ? "No rejections with this code" : "No rejections yet"}><T s={"Invalid addresses, known entities and entries without evidence are logged here with a reason code."} /></EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-left text-xs">
                  <thead className="text-muted"><tr><th className="py-1.5 pr-2"><T s={"When"} /></th><th className="py-1.5 pr-2"><T s={"Entry"} /></th><th className="py-1.5 pr-2"><T s={"Source"} /></th><th className="py-1.5 pr-2"><T s={"Code"} /></th><th className="py-1.5"><T s={"Reason"} /></th></tr></thead>
                  <tbody>
                    {load.rejections.map((r) => (
                      <tr key={r.id} className="border-t border-line align-top">
                        <td className="py-1 pr-2 whitespace-nowrap tabular-nums">{formatDateTime(r.seenAt)}</td>
                        <td className="py-1 pr-2 font-mono"><Link className="text-accent hover:underline" href={`/search?q=${r.rawAddress}`}>{r.rawAddress.length > 12 ? shortAddress(r.rawAddress.slice(0, 64)) : r.rawAddress}</Link></td>
                        <td className="py-1 pr-2">{r.source}</td>
                        <td className="py-1 pr-2"><Badge tone="warn">{r.reasonCode}</Badge></td>
                        <td className="py-1 text-muted">{r.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card card-pad" aria-labelledby="aud-h">
            <h2 id="aud-h" className="mb-2 text-sm font-semibold">Configuration changes <span className="font-normal text-muted">· latest {HISTORY_AUDIT_LIMIT}</span></h2>
            {load.audit.length === 0 ? (
              <EmptyState title={<T s={"No changes recorded"} />}><T s={"Enabling automation, pausing, and source configuration changes are recorded here."} /></EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-left text-xs">
                  <thead className="text-muted"><tr><th className="py-1.5 pr-2"><T s={"When"} /></th><th className="py-1.5 pr-2">By</th><th className="py-1.5 pr-2"><T s={"Action"} /></th><th className="py-1.5"><T s={"Detail"} /></th></tr></thead>
                  <tbody>
                    {load.audit.map((a, i) => (
                      <tr key={`${a.at}-${i}`} className="border-t border-line align-top">
                        <td className="py-1 pr-2 whitespace-nowrap tabular-nums">{formatDateTime(a.at)}</td>
                        <td className="py-1 pr-2">{a.actor}</td>
                        <td className="py-1 pr-2 font-mono">{a.action}</td>
                        <td className="py-1 break-all font-mono text-muted">{a.detail || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
