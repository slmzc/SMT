"use client";

import { useActionState } from "react";
import { investigateQueueAction, type InvestigateState } from "@/app/radar/actions";
import { Badge } from "./ui";
import { T } from "@/components/t";

export function InvestigateQueue({ queued, disabledReason }: { queued: number; disabledReason: string | null }) {
  const [state, action, pending] = useActionState<InvestigateState | null, FormData>(investigateQueueAction, null);
  return (
    <form action={action} className="space-y-3">
      <button type="submit" className="btn btn-primary" disabled={pending || queued === 0 || disabledReason !== null}>
        {pending ? <T s={"Investigating…"} /> : <T s={"Investigate queue now (up to 5 candidates)"} />}
      </button>
      {disabledReason ? <p className="text-xs text-muted">{disabledReason}</p> : queued === 0 ? <p className="text-xs text-muted"><T s={"Nothing is queued."} /></p> : null}
      {state ? <p role="status" className={`text-sm ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</p> : null}
      {state?.summary?.results.length ? (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[34rem] text-left text-xs">
            <thead className="bg-raised text-muted"><tr><th className="px-2 py-1.5"><T s={"Outcome"} /></th><th className="px-2 py-1.5"><T s={"Code"} /></th><th className="px-2 py-1.5"><T s={"Data"} /></th><th className="px-2 py-1.5"><T s={"Reason"} /></th></tr></thead>
            <tbody>
              {state.summary.results.map((r) => (
                <tr key={r.candidateId} className="border-t border-line align-top">
                  <td className="px-2 py-1"><Badge tone={r.outcome === "qualified" ? "good" : r.outcome === "rejected" || r.outcome === "retry_exhausted" ? "warn" : "neutral"}>{r.outcome.replace("_", " ")}</Badge></td>
                  <td className="px-2 py-1">{r.reasonCode ?? "—"}</td>
                  <td className="px-2 py-1">{r.usedStoredSnapshot ? "stored" : r.apiCalls ? `${r.apiCalls} API call(s)` : "—"}{r.historyComplete === false ? " · partial" : ""}</td>
                  <td className="px-2 py-1 text-muted">{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </form>
  );
}
