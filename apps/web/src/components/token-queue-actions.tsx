"use client";

import { useTransition } from "react";
import { queueQualifiedTokensAction, processNextQueuedTokenAction, extractNextQueuedTokenAction } from "@/app/tokens/queue-actions";
import { T } from "@/components/t";

export function TokenQueueActions({ liveMode }: { liveMode: boolean }) {
  const [pending, start] = useTransition();
  return (
    <div className="flex gap-2">
      <button type="button" className="btn" disabled={pending || !liveMode} onClick={() => start(async () => { await queueQualifiedTokensAction(); })}>
        {pending ? <T s={"Working…"} /> : <T s={"Queue qualified tokens"} />}
      </button>
      <button type="button" className="btn" disabled={pending || !liveMode} onClick={() => start(async () => { await processNextQueuedTokenAction(); })}>
        {pending ? <T s={"Working…"} /> : <T s={"Process next queued token"} />}
      </button>
      <button type="button" className="btn btn-primary" disabled={pending || !liveMode} onClick={() => start(async () => { await extractNextQueuedTokenAction(); })}>
        {pending ? <T s={"Extracting…"} /> : <T s={"Extract next queued token"} />}
      </button>
    </div>
  );
}
