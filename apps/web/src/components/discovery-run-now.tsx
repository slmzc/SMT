"use client";

import { useActionState } from "react";
import { runDiscoveryNowAction, type RunDiscoveryState } from "@/app/radar/actions";

export function DiscoveryRunNow({ disabledReason }: { disabledReason: string | null }) {
  const [state, action, pending] = useActionState<RunDiscoveryState | null, FormData>(runDiscoveryNowAction, null);
  return (
    <form action={action} className="space-y-2">
      <button type="submit" className="btn" disabled={pending || disabledReason !== null}>{pending ? "Running…" : "Run discovery now (respects cadence & caps)"}</button>
      {disabledReason ? <p className="text-xs text-muted">{disabledReason}</p> : null}
      {state ? <p role="status" className={`text-sm ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</p> : null}
    </form>
  );
}
