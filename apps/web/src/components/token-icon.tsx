"use client";

import { useState } from "react";

/** A token's icon, or its first letter when there is none or the image does not load. */
export function TokenIcon({ url, text, size = 22 }: { url: string | null | undefined; text: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const box = { width: size, height: size };
  return url && !broken ? (
    // eslint-disable-next-line @next/next/no-img-element -- remote logos from an allow-listed host
    <img src={url} alt="" {...box} style={box} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="shrink-0 rounded-full bg-raised object-cover" />
  ) : (
    <span aria-hidden style={box} className="grid shrink-0 place-items-center rounded-full bg-accent/15 text-[10px] font-bold uppercase text-accent">{Array.from(text)[0] ?? "?"}</span>
  );
}
