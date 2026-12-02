"use client";

import { useActionState } from "react";
import { refreshHistoryAction, type ActionState } from "@/app/wallets/actions";
import { T } from "@/components/t";

export function RefreshHistoryForm({ walletId, disabledReason }: { walletId: string; disabledReason: string | null }) {
  const [state, action, pending] = useActionState<ActionState | null, FormData>(refreshHistoryAction, null);
  return (
    <form action={action} className="space-y-1.5">
      <input type="hidden" name="id" value={walletId} />
      <button className="btn btn-primary" disabled={pending || disabledReason !== null} title={disabledReason ?? undefined}>
        {pending ? <T s={"Fetching history…"} /> : <T s={"Refresh trade history"} />}
      </button>
      {disabledReason ? <p className="max-w-xs text-xs text-muted">{disabledReason}</p> : null}
      {state ? (
        <p role="status" className={`max-w-md text-xs ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</p>
      ) : null}
    </form>
  );
}
