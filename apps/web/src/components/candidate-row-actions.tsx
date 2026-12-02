"use client";

import { useActionState } from "react";
import {
  archiveCandidateAction,
  rejectCandidateAction,
  requeueCandidateAction,
  restoreCandidateAction,
  watchlistCandidateAction,
  type CandidateActionState,
} from "@/app/radar/actions";
import { ACTION_LABEL, REJECT_REASON_MAX, REJECT_REASON_MIN, type CandidateActionKind } from "@/lib/candidate-actions";
import { Badge } from "./ui";
import { T } from "@/components/t";

type Action = (prev: CandidateActionState | null, formData: FormData) => Promise<CandidateActionState>;
const ACTIONS: Record<CandidateActionKind, Action> = {
  requeue: requeueCandidateAction,
  reject: rejectCandidateAction,
  archive: archiveCandidateAction,
  restore: restoreCandidateAction,
  watchlist: watchlistCandidateAction,
};
const CONFIRM: Partial<Record<CandidateActionKind, string>> = {
  archive: "Archive this candidate? It leaves the queue; you can restore it later.",
  restore: "Restore this candidate? It returns to status “new”.",
};

function ActionForm({ kind, id }: { kind: CandidateActionKind; id: string }) {
  const [state, action, pending] = useActionState<CandidateActionState | null, FormData>(ACTIONS[kind], null);
  const confirmText = CONFIRM[kind];
  const status = state ? <p role="status" className={`mt-1 text-xs ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</p> : null;

  if (kind === "reject") {
    return (
      <details className="w-full">
        <summary className="btn btn-danger min-h-11 cursor-pointer list-none"><T s={"Reject…"} /></summary>
        <form action={action} className="mt-2 space-y-2">
          <input type="hidden" name="id" value={id} />
          <label className="label" htmlFor={`rej-${id}`}><T s={"Reason (required)"} /></label>
          <input id={`rej-${id}`} name="reason" required minLength={REJECT_REASON_MIN} maxLength={REJECT_REASON_MAX} placeholder="Why is this not worth investigating?" className="input min-h-11" />
          <button type="submit" className="btn btn-danger min-h-11 w-full" disabled={pending}>{pending ? <T s={"Rejecting…"} /> : <T s={"Confirm reject"} />}</button>
        </form>
        {status}
      </details>
    );
  }
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (confirmText && !window.confirm(confirmText)) e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="btn min-h-11 w-full" disabled={pending}>{pending ? <T s={"Working…"} /> : ACTION_LABEL[kind]}</button>
      {status}
    </form>
  );
}

/** Buttons are exactly `actions` (computed from the status by `availableActions`); the server re-checks every action. */
export function CandidateRowActions({ id, actions, watchlisted }: { id: string; actions: CandidateActionKind[]; watchlisted: boolean }) {
  const shown = actions.filter((k) => !(k === "watchlist" && watchlisted));
  return (
    <div className="flex min-w-[9rem] flex-col gap-2">
      {watchlisted ? <Badge tone="info"><T s={"watching"} /></Badge> : null}
      {shown.length === 0 && !watchlisted ? <span className="text-xs text-muted"><T s={"No actions"} /></span> : null}
      {shown.map((k) => <ActionForm key={k} kind={k} id={id} />)}
    </div>
  );
}
