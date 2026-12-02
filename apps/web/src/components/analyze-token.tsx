"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { analyzeTokenAction } from "@/app/tokens/analyze-actions";
import { T } from "@/components/t";

/** Runs the analysis step by step until finished. Leaving the page stops it; pressing the button again continues. */
export function AnalyzeToken({ tokenId, autoStart, hasBuyers, topN }: { tokenId: string; autoStart: boolean; hasBuyers: boolean; topN: number }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [progress, setProgress] = useState<{ total: number; remaining: number } | null>(null);
  const stop = useRef(false);
  const started = useRef(false);

  const run = useCallback(async () => {
    stop.current = false;
    setRunning(true);
    setMessage({ ok: true, text: "Reading the token's first transactions…" });
    const skip: string[] = [];
    try {
      let step = await analyzeTokenAction(tokenId, true, []);
      for (;;) {
        setMessage({ ok: step.ok, text: skip.length && step.done ? `${step.message} ${skip.length} wallet(s) could not be read.` : step.message });
        if (step.total) setProgress({ total: step.total, remaining: step.remaining });
        router.refresh();
        if (step.done || stop.current) break;
        step = await analyzeTokenAction(tokenId, false, skip);
        skip.push(...step.failed);
      }
    } catch {
      setMessage({ ok: false, text: "The request failed or timed out. Press the button to continue." });
    } finally {
      setRunning(false);
    }
  }, [tokenId, router]);

  useEffect(() => {
    if (autoStart && !started.current) {
      started.current = true;
      void run();
    }
    return () => {
      stop.current = true;
    };
  }, [autoStart, run]);

  const pct = progress?.total ? Math.round(((progress.total - progress.remaining) / progress.total) * 100) : 0;
  return (
    <div className="card card-pad space-y-3 border-accent/40">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={running}>
          {running ? <T s={"Analyzing…"} /> : hasBuyers ? <T s={"Update / continue analysis"} /> : <T s={"Find early buyers & winners"} />}
        </button>
        {running ? <button type="button" className="btn" onClick={() => (stop.current = true)}><T s={"Stop"} /></button> : null}
        <p className="text-xs text-muted">Reads the first {topN} buyers, then each one&apos;s trades and money transfers, then follows the money back up to 3 steps. Uses up to {10 + topN * 5} provider calls, plus up to {topN * 4} for the money paths, from today&apos;s budget. Keep this page open.</p>
      </div>
      {progress ? (
        <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Wallets analyzed">
          <div className="h-2 overflow-hidden rounded-full bg-raised"><div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} /></div>
          <div className="mt-1 text-xs text-muted">{progress.total - progress.remaining} of {progress.total} wallets analyzed</div>
        </div>
      ) : null}
      {message ? <p role="status" className={`text-sm ${message.ok ? "" : "text-bad"}`}>{message.text}</p> : null}
    </div>
  );
}
