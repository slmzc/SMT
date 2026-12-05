"use client";

import { useEffect, useRef, useState } from "react";

interface Item { id: number; message: string; ok: boolean }

/** Short messages at the bottom of the screen ("added 2", "checked 20"). They go away by themselves and never move the page. */
export function Toaster() {
  const [items, setItems] = useState<Item[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ message: string; ok: boolean }>).detail;
      if (!d?.message) return;
      const id = ++seq.current;
      setItems((x) => [...x.slice(-2), { id, message: d.message, ok: d.ok }]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), d.ok ? 4500 : 8000);
    };
    window.addEventListener("smr-toast", on);
    return () => window.removeEventListener("smr-toast", on);
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
      {items.map((i) => (
        <div key={i.id} role="status" className={`pointer-events-auto max-w-md rounded-lg border px-3 py-2 text-sm shadow-lg ${i.ok ? "border-good/40 bg-panel text-fg" : "border-bad/50 bg-panel text-bad"}`}>
          <span aria-hidden className="mr-1.5">{i.ok ? "✓" : "⚠"}</span>{i.message}
        </div>
      ))}
    </div>
  );
}
