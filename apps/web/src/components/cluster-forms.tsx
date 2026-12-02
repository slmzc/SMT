"use client";

import { useActionState } from "react";
import { CLUSTER_NOTE_MAX, CLUSTER_NOTE_MIN } from "@smia/shared";
import { rebuildClustersAction, reviewClusterAction, type ClusterActionState } from "@/app/clusters/actions";
import { T } from "@/components/t";

export function RebuildClustersForm() {
  const [state, action, pending] = useActionState<ClusterActionState | null, FormData>(rebuildClustersAction, null);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <T s={"Rebuilding…"} /> : <T s={"Rebuild clusters (new run)"} />}</button>
      {state ? <span className={`max-w-sm text-right text-xs ${state.ok ? "text-muted" : "text-bad"}`} role="status">{state.message}</span> : null}
    </form>
  );
}

/** Confirm or dismiss one cluster. Needs an audit note (min 10 characters); every decision is kept in the history. */
export function ClusterReviewForm({ chain, clusterKey, hasDecision }: { chain: string; clusterKey: string; hasDecision: boolean }) {
  const [state, action, pending] = useActionState<ClusterActionState | null, FormData>(reviewClusterAction, null);
  const noteId = `cr-${clusterKey}`;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted hover:underline">{hasDecision ? "review again" : "review"}</summary>
      <form action={action} className="mt-1 flex flex-wrap items-center gap-2">
        <input type="hidden" name="chain" value={chain} />
        <input type="hidden" name="clusterKey" value={clusterKey} />
        <label className="sr-only" htmlFor={noteId}><T s={"Audit note"} /></label>
        <input id={noteId} name="note" required minLength={CLUSTER_NOTE_MIN} maxLength={CLUSTER_NOTE_MAX} className="input !w-64" placeholder={`Why? (min ${CLUSTER_NOTE_MIN} characters)`} />
        <button type="submit" name="verdict" value="confirmed" className="btn" disabled={pending}><T s={"Confirm"} /></button>
        <button type="submit" name="verdict" value="dismissed" className="btn" disabled={pending}><T s={"Dismiss"} /></button>
        {state ? <span className={state.ok ? "text-muted" : "text-bad"} role="status">{state.message}</span> : null}
      </form>
    </details>
  );
}
