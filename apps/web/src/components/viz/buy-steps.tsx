"use client";

import { useState } from "react";
import { formatLKDateTime, formatLKTime } from "@smia/shared";
import { useT } from "../lang";

/** How the number of buying wallets grew across the radar window. */
export function BuySteps({ joins, from, to }: { joins: { at: string; name: string }[]; from: string; to: string }) {
  const [i, setI] = useState<number | null>(null);
  const t = useT();
  const a = Date.parse(from), b = Date.parse(to), W = 440, H = 52;
  const list = [...joins].sort((x, y) => x.at.localeCompare(y.at));
  const x = (t: string) => Math.min(W - 4, Math.max(2, ((Date.parse(t) - a) / (b - a)) * W));
  const y = (n: number) => H - 4 - (n / Math.max(1, list.length)) * (H - 10);
  const path = list.reduce((d, j, k) => `${d}H${x(j.at)}V${y(k + 1)}`, `M0 ${y(0)}`) + `H${W}`;
  return (
    <div className="mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={t("Wallets joined over time: {n}", { n: list.length })} onPointerLeave={() => setI(null)}>
        <path d={`${path}V${H}H0Z`} style={{ fill: "rgb(var(--good) / 0.12)" }} />
        <path d={path} fill="none" strokeWidth={2} style={{ stroke: "rgb(var(--good))" }} />
        {list.map((j, k) => (
          <g key={k} onPointerEnter={() => setI(k)} onClick={() => setI(k)} className="cursor-pointer">
            <circle cx={x(j.at)} cy={y(k + 1)} r={11} fill="transparent" />
            <circle cx={x(j.at)} cy={y(k + 1)} r={i === k ? 5 : 3} style={{ fill: "rgb(var(--good))", stroke: "rgb(var(--panel))" }} />
          </g>
        ))}
      </svg>
      <p className="text-[11px] text-muted" aria-live="polite">
        {i !== null && list[i] ? `${i + 1}. ${t("{name} joined {when}", { name: list[i]!.name, when: formatLKDateTime(list[i]!.at) })}` : `${formatLKTime(from)} → ${formatLKTime(to)} · ${t("wallets joining")}`}
      </p>
    </div>
  );
}
