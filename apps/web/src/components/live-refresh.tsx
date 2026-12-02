"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatLKTime } from "@smia/shared";
import { T } from "@/components/t";

/** Redraws the page from stored data on a timer (no provider calls). Can be paused; hidden tabs are skipped. */
export function LiveRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  const [on, setOn] = useState(true);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    setAt(Date.now());
    if (!on) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      router.refresh();
      setAt(Date.now());
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [on, seconds, router]);
  return (
    <button type="button" aria-pressed={on} className="btn text-xs" onClick={() => setOn(!on)} title={on ? "Pause the automatic redraw" : "Resume the automatic redraw"}>
      <span aria-hidden className={`mr-1.5 inline-block h-2 w-2 rounded-full ${on ? "animate-pulse bg-good" : "bg-muted"}`} />
      {on ? <T s={"Live"} /> : <T s={"Paused"} />}{at ? ` · ${formatLKTime(at)}` : ""}
    </button>
  );
}
