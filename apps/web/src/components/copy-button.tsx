"use client";

import { useState } from "react";

export function CopyButton({ value, label = "Copy address" }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button" data-copy={value} aria-label={label} title={label} className="rounded px-1 text-xs text-muted hover:text-accent"
      onClick={() => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {})}
    >
      {done ? "✓" : "⧉"}
    </button>
  );
}
