"use client";

import { useActionState } from "react";
import { runInternalSourcesAction, type InternalRunState } from "@/app/radar/actions";
import { Badge } from "./ui";
import { T } from "@/components/t";

export function InternalSourcesRun() {
  const [state, action, pending] = useActionState<InternalRunState | null, FormData>(runInternalSourcesAction, null);
  return (
    <form action={action} className="space-y-3">
      <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <T s={"Running…"} /> : <T s={"Run internal sources now (0 API calls)"} />}</button>
      {state ? <p role="status" className={`text-sm ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</p> : null}
      {state?.reports?.length ? (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[34rem] text-left text-xs">
            <thead className="bg-raised text-muted">
              <tr><th className="px-2 py-1.5"><T s={"Source"} /></th><th className="px-2 py-1.5"><T s={"Edges seen"} /></th><th className="px-2 py-1.5"><T s={"Infra skipped"} /></th><th className="px-2 py-1.5"><T s={"Below threshold"} /></th><th className="px-2 py-1.5"><T s={"Offered"} /></th><th className="px-2 py-1.5"><T s={"New"} /></th><th className="px-2 py-1.5"><T s={"Known"} /></th></tr>
            </thead>
            <tbody>
              {state.reports.map((r) => (
                <tr key={r.kind} className="border-t border-line">
                  <td className="px-2 py-1">{r.label}</td>
                  {r.available ? (
                    <>
                      <td className="px-2 py-1 tabular-nums">{r.considered}</td>
                      <td className="px-2 py-1 tabular-nums">{r.skippedInfrastructure}</td>
                      <td className="px-2 py-1 tabular-nums">{r.skippedBelowThreshold}</td>
                      <td className="px-2 py-1 tabular-nums">{r.candidates}{r.capped ? ` (+${r.capped} capped)` : ""}</td>
                      <td className="px-2 py-1 tabular-nums">{r.stats.created}</td>
                      <td className="px-2 py-1 tabular-nums">{r.stats.alreadyKnown}</td>
                    </>
                  ) : (
                    <td colSpan={6} className="px-2 py-1"><Badge tone="neutral"><T s={"Unavailable"} /></Badge> <span className="text-muted">{r.unavailable}</span></td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </form>
  );
}
