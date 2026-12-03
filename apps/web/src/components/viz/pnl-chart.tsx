"use client";

import { useState } from "react";
import { formatLKDateTime } from "@smia/shared";
import { useT } from "../lang";

export interface PnlChartPoint { at: string; label: string; sol: number; total: number }

const W = 900, H = 220, L = 56, R = 16, T = 14, B = 26;

/** Running total of realized SOL: one step per closed token, spaced evenly in date order. */
export function PnlChart({ points, unit = "SOL" }: { points: PnlChartPoint[]; unit?: string }) {
  const t = useT();
  const [at, setAt] = useState<number | null>(null);
  const lo = Math.min(0, ...points.map((p) => p.total)), hi = Math.max(0, ...points.map((p) => p.total));
  const span = hi - lo || 1;
  const y = (v: number) => T + ((hi - v) / span) * (H - T - B);
  const step = (W - L - R) / Math.max(1, points.length);
  const x = (i: number) => L + (i + 1) * step;
  const path = `M ${L} ${y(0)}` + points.map((p, i) => ` H ${x(i)} V ${y(p.total)}`).join("");
  const sol = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(unit === "SOL" ? 2 : 4)} ${unit}`;
  const chosen = at === null ? null : points[at];

  return (
    <div className="space-y-1">
      <p className="min-h-5 text-xs text-muted" aria-live="polite">
        {chosen ? <>{formatLKDateTime(chosen.at)} · {chosen.label} · <b className={chosen.sol >= 0 ? "text-good" : "text-bad"}>{sol(chosen.sol)}</b> · {t("total")} {sol(chosen.total)}</> : t("Move over the chart to see each closed token.")}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`} className="block w-full touch-pan-y" role="img"
        aria-label={`${t("Realized result over time")}: ${sol(points.at(-1)?.total ?? 0)}`}
        onPointerLeave={() => setAt(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          setAt(Math.max(0, Math.min(points.length - 1, Math.round((px - L) / step) - 1)));
        }}
      >
        {[hi, 0, lo].filter((v, i, all) => all.indexOf(v) === i).map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} strokeDasharray={v === 0 ? undefined : "3 4"} style={{ stroke: "rgb(var(--line))" }} />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="12" style={{ fill: "rgb(var(--muted))" }}>{Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}</text>
          </g>
        ))}
        <path d={path} fill="none" strokeWidth={2} strokeLinejoin="round" style={{ stroke: "rgb(var(--accent))" }} />
        {chosen && at !== null ? (
          <>
            <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} style={{ stroke: "rgb(var(--muted))" }} />
            <circle cx={x(at)} cy={y(chosen.total)} r={4.5} strokeWidth={2} style={{ fill: "rgb(var(--accent))", stroke: "rgb(var(--panel))" }} />
          </>
        ) : null}
        {points.length ? <text x={L} y={H - 6} fontSize="12" style={{ fill: "rgb(var(--muted))" }}>{formatLKDateTime(points[0]!.at).split(" |")[0]}</text> : null}
        {points.length > 1 ? <text x={W - R} y={H - 6} textAnchor="end" fontSize="12" style={{ fill: "rgb(var(--muted))" }}>{formatLKDateTime(points.at(-1)!.at).split(" |")[0]}</text> : null}
      </svg>
    </div>
  );
}
