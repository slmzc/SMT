import Link from "next/link";
import { formatDateTime, formatInt, timeAgo } from "@/lib/format";
import { availableActions } from "@/lib/candidate-actions";
import type { CandidateEmptyView, CandidateRow } from "@/lib/candidate-view";
import { Badge, EmptyState, EvidenceBadge } from "./ui";
import { CandidateRowActions } from "./candidate-row-actions";
import { T } from "@/components/t";

/** Candidate list with row actions (M4.9c). The table scrolls inside its own container. */
export function CandidateTable({ rows, empty }: { rows: CandidateRow[]; empty: CandidateEmptyView }) {
  if (rows.length === 0) return <EmptyState title={empty.title}>{empty.body}</EmptyState>;
  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1240px] text-sm">
          <thead className="border-b border-line bg-raised/50">
            <tr>
              <th scope="col" className="th"><T s={"Wallet"} /></th>
              <th scope="col" className="th"><T s={"Status"} /></th>
              <th scope="col" className="th"><T s={"Priority"} /></th>
              <th scope="col" className="th"><T s={"Reason"} /></th>
              <th scope="col" className="th"><T s={"Preliminary metrics"} /></th>
              <th scope="col" className="th"><T s={"Sources"} /></th>
              <th scope="col" className="th"><T s={"Updated"} /></th>
              <th scope="col" className="th"><T s={"Actions"} /></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.id} className="align-top hover:bg-raised/40">
                <td className="td">
                  <Link href={`/wallets/${r.walletId}`} className="font-mono text-accent hover:underline" title={r.address ?? undefined}>
                    {r.addressShort}
                  </Link>
                  {r.synthetic ? <div className="mt-0.5"><Badge tone="bad" title="Demo data, not a real wallet"><T s={"synthetic"} /></Badge></div> : null}
                </td>
                <td className="td">
                  <Badge tone={r.statusView.tone} title={r.statusView.note ?? undefined}>{r.statusView.text}</Badge>
                  {r.statusView.note ? <div className="mt-1 max-w-[12rem] text-xs text-muted">{r.statusView.note}</div> : null}
                </td>
                <td className="td text-xs">
                  <span title={r.priorityTitle} className="tabular-nums">{r.priorityText}</span>
                </td>
                <td className="td max-w-md text-xs">
                  {r.reasonCode ? <div className="mb-0.5"><Badge tone={r.status === "rejected" ? "warn" : "neutral"}>{r.reasonCode}</Badge></div> : null}
                  <div className="text-fg/90">{r.reason}</div>
                  <div className="mt-0.5 text-muted">{r.reasonIsDecision ? <T s={"Screen / decision reason"} /> : <T s={"Discovery reason"} />}</div>
                  {r.reasonNote ? <div className="mt-1 rounded border border-line px-2 py-1 text-muted">{r.reasonNote}</div> : null}
                </td>
                <td className="td text-xs">
                  {r.metrics.state === "stored" ? (
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge tone={r.metrics.coverage === "COMPLETE" ? "good" : "warn"} title={r.metrics.coverageHint}>{r.metrics.coverage}</Badge>
                        <EvidenceBadge kind="estimated" />
                      </div>
                      <div className="tabular-nums">{formatInt(r.metrics.swaps)} swaps · {formatInt(r.metrics.tokens)} tokens · {formatInt(r.metrics.activeDays)} active days</div>
                      {r.metrics.coverage === "PARTIAL" ? <div className="text-warn">{r.metrics.coverageHint}</div> : null}
                      <div className="text-muted" title={formatDateTime(r.metrics.capturedAt)}>stored {timeAgo(r.metrics.capturedAt)}{r.metrics.pagesFetched ? ` · ${r.metrics.pagesFetched} page(s)` : ""} · from stored data, 0 API calls</div>
                    </div>
                  ) : (
                    <span className="text-muted">{r.metrics.text}</span>
                  )}
                </td>
                <td className="td text-xs">
                  {r.sourceCount === 0 ? <span className="text-muted">—</span> : (
                    <div className="flex flex-wrap items-center gap-1">
                      {r.sources.map((s) => <Badge key={s}>{s}</Badge>)}
                      {r.moreSources > 0 ? <span className="text-muted">+{r.moreSources} more</span> : null}
                    </div>
                  )}
                  <div className="mt-0.5 text-muted">{r.sourceCount} source{r.sourceCount === 1 ? "" : "s"}</div>
                </td>
                <td className="td whitespace-nowrap text-xs text-muted" title={formatDateTime(r.updatedAt)}>{timeAgo(r.updatedAt)}</td>
                <td className="td"><CandidateRowActions id={r.id} actions={availableActions(r.status)} watchlisted={r.watchlisted} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
