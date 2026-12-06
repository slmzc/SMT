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
        <div key={i.id} role="status" className={`animate-slide-up pointer-events-auto max-w-md rounded-xl border px-4 py-2.5 text-sm font-medium shadow-xl ${i.ok ? "border-good/30 bg-panel text-fg" : "border-bad/40 bg-panel text-bad"}`} style={{ backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)" }}>
          <span aria-hidden className="mr-2">{i.ok ? "✓" : "⚠"}</span>{i.message}
        </div>
      ))}
    </div>
  );
}
