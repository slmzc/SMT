"use client";

import { useTransition } from "react";
import { queueQualifiedTokensAction, processNextQueuedTokenAction, extractNextQueuedTokenAction } from "@/app/tokens/queue-actions";

export function TokenQueueActions({ liveMode }: { liveMode: boolean }) {
  const [pending, start] = useTransition();
  return (
    <div className="flex gap-2">
      <button type="button" className="btn" disabled={pending || !liveMode} onClick={() => start(async () => { await queueQualifiedTokensAction(); })}>
        {pending ? "Working…" : "Queue qualified tokens"}
      </button>
      <button type="button" className="btn" disabled={pending || !liveMode} onClick={() => start(async () => { await processNextQueuedTokenAction(); })}>
        {pending ? "Working…" : "Process next queued token"}
      </button>
      <button type="button" className="btn btn-primary" disabled={pending || !liveMode} onClick={() => start(async () => { await extractNextQueuedTokenAction(); })}>
        {pending ? "Extracting…" : "Extract next queued token"}
      </button>
    </div>
  );
}
