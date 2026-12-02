"use client";

import { useActionState } from "react";
import { LIFECYCLE_LABELS, LIFECYCLE_STATES, type LifecycleState } from "@smia/shared";
import { clearLifecycleOverrideAction, overrideLifecycleAction, type ActionState } from "@/app/wallets/actions";
import { T } from "@/components/t";

/** Manual lifecycle override. Needs an audit note (min 10 characters); the state is then pinned until the override is cleared. */
export function LifecycleOverrideForm({ walletId, current, pinned }: { walletId: string; current: LifecycleState; pinned: boolean }) {
  const [setState, setAction, setPending] = useActionState<ActionState | null, FormData>(overrideLifecycleAction, null);
  const [clearState, clearAction, clearPending] = useActionState<ActionState | null, FormData>(clearLifecycleOverrideAction, null);
  const msg = clearState ?? setState;
  return (
    <div className="mt-3 space-y-3">
      <form action={setAction} className="grid gap-2 sm:grid-cols-[180px_1fr_auto] sm:items-end">
        <input type="hidden" name="id" value={walletId} />
        <div>
          <label className="label" htmlFor="lc-state"><T s={"Set state"} /></label>
          <select id="lc-state" name="state" className="input" defaultValue={current}>
            {LIFECYCLE_STATES.map((s) => <option key={s} value={s}>{LIFECYCLE_LABELS[s]}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="lc-note"><T s={"Audit note (required, min 10 characters)"} /></label>
          <input id="lc-note" name="note" required minLength={10} maxLength={500} className="input" placeholder="Why is the state being changed manually?" />
        </div>
        <button type="submit" className="btn" disabled={setPending}><T s={"Apply & pin"} /></button>
      </form>
      {pinned ? (
        <form action={clearAction} className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
          <input type="hidden" name="id" value={walletId} />
          <div>
            <label className="label" htmlFor="lc-clear-note"><T s={"Audit note to clear the override"} /></label>
            <input id="lc-clear-note" name="note" required minLength={10} maxLength={500} className="input" placeholder="Why can automation take over again?" />
          </div>
          <button type="submit" className="btn" disabled={clearPending}><T s={"Clear override"} /></button>
        </form>
      ) : null}
      {msg ? <p className={`text-xs ${msg.ok ? "text-muted" : "text-bad"}`} role="status">{msg.message}</p> : null}
    </div>
  );
}
