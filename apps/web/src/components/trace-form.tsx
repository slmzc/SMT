"use client";

import { useActionState, useState } from "react";
import { traceRelationshipsAction, type ActionState } from "@/app/wallets/actions";

export function TraceForm({ walletId, disabledReason, dailyUsed, dailyCap }: { walletId: string; disabledReason: string | null; dailyUsed: number; dailyCap: number }) {
  const [state, action, pending] = useActionState<ActionState | null, FormData>(traceRelationshipsAction, null);
  const [hops, setHops] = useState("2");
  return (
    <form action={action} className="w-full max-w-md space-y-2">
      <input type="hidden" name="id" value={walletId} />
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor="tr-hops">Hop depth</label>
          <select id="tr-hops" name="maxHops" className="input" value={hops} onChange={(e) => setHops(e.target.value)}>
            <option value="1">1 hop</option>
            <option value="2">2 hops (default)</option>
            <option value="3">3 hops (explicit opt-in)</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="tr-w">Max wallets</label>
          <input id="tr-w" name="maxWallets" type="number" min={1} max={50} defaultValue={12} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="tr-days">Window (days)</label>
          <input id="tr-days" name="windowDays" type="number" min={1} max={730} defaultValue={180} className="input" />
        </div>
        <div className="flex items-end">
          <label className="flex min-h-9 items-center gap-2 text-xs text-muted">
            <input type="checkbox" name="allowDepth3" disabled={hops !== "3"} />
            I explicitly enable 3-hop tracing
          </label>
        </div>
      </div>
      <button className="btn btn-primary" disabled={pending || disabledReason !== null} title={disabledReason ?? undefined}>
        {pending ? "Tracing…" : "Trace relationships"}
      </button>
      <p className="text-xs text-muted">API budget today (resets 05:30 am): {dailyUsed}/{dailyCap} calls. A 5-minute cooldown applies per wallet.</p>
      {disabledReason ? <p className="text-xs text-muted">{disabledReason}</p> : null}
      {state ? <p role="status" className={`text-xs ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</p> : null}
    </form>
  );
}
