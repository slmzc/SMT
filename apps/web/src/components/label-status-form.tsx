"use client";

import { useActionState } from "react";
import type { EntityLabelRecord } from "@smia/shared";
import { setLabelStatusAction, type LabelActionState } from "@/app/relationships/labels/actions";
import { T } from "@/components/t";

/** Retract or restore one label. Needs an audit note (min 10 characters); the row is kept. */
export function LabelStatusForm({ label }: { label: EntityLabelRecord }) {
  const [state, action, pending] = useActionState<LabelActionState | null, FormData>(setLabelStatusAction, null);
  const to = label.status === "active" ? "retracted" : "active";
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted hover:underline">{to === "retracted" ? "retract" : "restore"}</summary>
      <form action={action} className="mt-1 flex flex-wrap items-center gap-2">
        <input type="hidden" name="chain" value={label.chain} />
        <input type="hidden" name="address" value={label.address} />
        <input type="hidden" name="source" value={label.source} />
        <input type="hidden" name="sourceId" value={label.sourceId} />
        <input type="hidden" name="to" value={to} />
        <label className="sr-only" htmlFor={`ls-${label.address}-${label.source}-${label.sourceId}`}><T s={"Audit note"} /></label>
        <input id={`ls-${label.address}-${label.source}-${label.sourceId}`} name="note" required minLength={10} maxLength={500} className="input !w-56" placeholder="Why? (min 10 characters)" />
        <button type="submit" className="btn" disabled={pending}>{to === "retracted" ? <T s={"Retract"} /> : <T s={"Restore"} />}</button>
        {state ? <span className={state.ok ? "text-muted" : "text-bad"} role="status">{state.message}</span> : null}
      </form>
    </details>
  );
}
