"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { formatLKTime } from "@smia/shared";
import { T } from "@/components/t";

export interface AutoCheckResult { ran: boolean; checked: number; changes: number }

/**
 * Keeps a page current while it is open: every few seconds it asks the server to read what is stale (the server decides, so many
 * tabs or short timers cannot flood a provider) and then redraws the page from stored data. Can be paused; hidden tabs are skipped.
 */
export function AutoCheck({ action, seconds = 45 }: { action: () => Promise<AutoCheckResult>; seconds?: number }) {
  const router = useRouter();
  const [on, setOn] = useState(true);
  const [pending, start] = useTransition();
  const [last, setLast] = useState<{ at: number; r: AutoCheckResult } | null>(null);
  const busy = useRef(false);
  // Each redraw hands this component a fresh function object; keeping it in a ref stops that from restarting the timer (and looping).
  const actionRef = useRef(action);
  actionRef.current = action;
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    if (!on) return;
    const tick = () => {
      if (document.hidden || busy.current) return;
      busy.current = true;
      start(async () => {
        try {
          const r = await actionRef.current();
          setLast({ at: Date.now(), r });
          routerRef.current.refresh();
        } catch {
          // The page keeps showing what is stored; the next round tries again.
        } finally {
          busy.current = false;
        }
      });
    };
    tick();
    const timer = setInterval(tick, seconds * 1000);
    return () => clearInterval(timer);
  }, [on, seconds]);

  return (
    <button type="button" aria-pressed={on} className="btn text-xs" onClick={() => setOn(!on)} title={on ? "Pause the automatic update" : "Resume the automatic update"}>
      <span aria-hidden className={`mr-1.5 inline-block h-2 w-2 rounded-full ${on ? (pending ? "animate-ping bg-accent" : "animate-pulse bg-good") : "bg-muted"}`} />
      {on ? (pending ? <T s={"Updating…"} /> : <T s={"Live"} />) : <T s={"Paused"} />}
      {last ? ` · ${formatLKTime(last.at)}${last.r.ran ? ` · ${last.r.checked} ✓${last.r.changes ? ` · ${last.r.changes} Δ` : ""}` : ""}` : ""}
    </button>
  );
}
