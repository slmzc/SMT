"use client";

import Link from "next/link";
import { useState } from "react";
import { formatLKDateTime, formatLKShort } from "@smia/shared";
import { T } from "@/components/t";

export interface TimelinePoint {
  at: string;
  side: "buy" | "sell";
  /** Size in the chain's coin (`unit`); null when the swap was priced in something else (drawn as a small mark). */
  sol: number | null;
  /** What is shown for it: a wallet or a token name. */
  label: string;
  href?: string;
  dev?: boolean;
}

const W = 900, H = 240, L = 46, R = 12, MID = 116, ARM = 90, IN = 20;
const RANGES = { all: null, "30d": 30 * 24, "7d": 7 * 24, "24h": 24, "1h": 1 } as const;

/**
 * Buys above the line, sells below, height = SOL. Time runs left to right in Sri Lanka time. Hover or tap a mark for the
 * exact moment; drag across the chart to zoom into a period. A table holds the same data.
 */
export function TradeTimeline({ points, title, unit = "SOL" }: { points: TimelinePoint[]; title: string; unit?: string }) {
  const [range, setRange] = useState<keyof typeof RANGES>("all");
  const [window_, setWindow] = useState<[number, number] | null>(null);
  const [brush, setBrush] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [sides, setSides] = useState<"both" | "buy" | "sell">("both");
  if (!points.length) return <p className="text-sm text-muted"><T s={"No trades to draw yet."} /></p>;

  const sorted = [...points].sort((a, b) => a.at.localeCompare(b.at));
  const lastAt = Date.parse(sorted.at(-1)!.at);
  const hours = RANGES[range];
  let lo = window_?.[0] ?? (hours ? lastAt - hours * 3_600_000 : Date.parse(sorted[0]!.at));
  let hi = window_?.[1] ?? lastAt;
  if (hi - lo < 60_000) { lo -= 60_000; hi += 60_000; }
  const shown = sorted.filter((p) => { const t = Date.parse(p.at); return t >= lo && t <= hi && (sides === "both" || p.side === sides); });
  const max = Math.max(0.0001, ...shown.map((p) => p.sol ?? 0));
  // Marks are inset so the first and last ones don't sit on the axis labels.
  const x = (t: number) => L + IN + ((t - lo) / (hi - lo)) * (W - L - R - 2 * IN);
  const h = (v: number | null) => (v === null ? 8 : Math.max(6, (v / max) * ARM));
  const timeAt = (px: number) => lo + ((Math.min(W - R - IN, Math.max(L + IN, px)) - L - IN) / (W - L - R - 2 * IN)) * (hi - lo);
  const svgX = (e: React.PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); return ((e.clientX - b.left) / b.width) * W; };
  const active = hover !== null ? shown[hover] : null;
  const total = (s: "buy" | "sell") => shown.filter((p) => p.side === s).reduce((n, p) => n + (p.sol ?? 0), 0);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1 text-sm">
        {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((r) => (
          <button key={r} type="button" aria-pressed={!window_ && range === r} className={`btn ${!window_ && range === r ? "btn-primary" : ""}`} onClick={() => { setRange(r); setWindow(null); setHover(null); }}>{r}</button>
        ))}
        {window_ ? <button type="button" className="btn btn-primary" onClick={() => setWindow(null)}><T s={"✕ zoomed"} /></button> : null}
        <span className="mx-1 text-muted">|</span>
        {(["both", "buy", "sell"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={sides === s} className={`btn ${sides === s ? "btn-primary" : ""}`} onClick={() => { setSides(s); setHover(null); }}>{s === "both" ? <T s={"Buys + sells"} /> : s === "buy" ? "▲ Buys" : "▼ Sells"}</button>
        ))}
      </div>
      <p className="text-xs">
        <span className="font-semibold text-good">▲ bought {total("buy").toFixed(unit === "SOL" ? 2 : 4)} {unit}</span> · <span className="font-semibold text-bad">▼ sold {total("sell").toFixed(unit === "SOL" ? 2 : 4)} {unit}</span>
        <span className="text-muted"> · {shown.length} trade(s) · Sri Lanka time</span>
      </p>
      <div className="relative overflow-x-auto rounded-lg border border-line bg-bg">
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full min-w-[620px] select-none" role="img" aria-label={`${title}: ${shown.length} trades`}
          onPointerDown={(e) => { if (e.pointerType !== "touch") setBrush([svgX(e), svgX(e)]); }}
          onPointerMove={(e) => {
            const px = svgX(e);
            if (brush) setBrush([brush[0], px]);
            let best: number | null = null, d = 14;
            shown.forEach((p, i) => { const dist = Math.abs(x(Date.parse(p.at)) - px); if (dist < d) { d = dist; best = i; } });
            setHover(best);
          }}
          onPointerUp={() => { if (brush && Math.abs(brush[1] - brush[0]) > 12) { setWindow([timeAt(Math.min(...brush)), timeAt(Math.max(...brush))]); setHover(null); } setBrush(null); }}
          onPointerLeave={() => setBrush(null)}>
          {[1, 0.5].map((f) => (
            <g key={f}>
              {[-1, 1].map((s) => <line key={s} x1={L} x2={W - R} y1={MID + s * f * ARM} y2={MID + s * f * ARM} style={{ stroke: "rgb(var(--line))" }} strokeDasharray="2 4" />)}
              <text x={L - 4} y={MID - f * ARM + 4} textAnchor="end" fontSize="10" style={{ fill: "rgb(var(--muted))" }}>{(max * f).toFixed(max * f >= 10 ? 0 : max >= 0.1 ? 2 : 4)}</text>
            </g>
          ))}
          <line x1={L} x2={W - R} y1={MID} y2={MID} style={{ stroke: "rgb(var(--muted))" }} />
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <text key={f} x={x(lo + f * (hi - lo))} y={H - 6} textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"} fontSize="10" style={{ fill: "rgb(var(--muted))" }}>{formatLKShort(lo + f * (hi - lo))}</text>
          ))}
          {shown.map((p, i) => {
            const px = x(Date.parse(p.at)), len = h(p.sol), up = p.side === "buy";
            const y = up ? MID - len : MID + len;
            const color = up ? "rgb(var(--good))" : "rgb(var(--bad))";
            return (
              <g key={i} opacity={hover === null || hover === i ? 1 : 0.35}>
                <line x1={px} x2={px} y1={MID} y2={y} strokeWidth={2} style={{ stroke: color }} />
                <path d={up ? `M${px - 5} ${y + 4}L${px} ${y - 5}L${px + 5} ${y + 4}Z` : `M${px - 5} ${y - 4}L${px} ${y + 5}L${px + 5} ${y - 4}Z`} style={{ fill: color, stroke: "rgb(var(--bg))" }} />
                {p.dev ? <text x={px} y={up ? y - 8 : y + 15} textAnchor="middle" fontSize="10" fontWeight="700" style={{ fill: "rgb(var(--warn))" }}>★DEV</text> : null}
              </g>
            );
          })}
          {brush ? <rect x={Math.min(...brush)} y={8} width={Math.abs(brush[1] - brush[0])} height={H - 30} style={{ fill: "rgb(var(--accent) / 0.15)", stroke: "rgb(var(--accent))" }} /> : null}
        </svg>
      </div>
      <p className="min-h-5 text-sm" aria-live="polite">
        {active ? (
          <>
            <b className={active.side === "buy" ? "text-good" : "text-bad"}>{active.side === "buy" ? "▲ buy" : "▼ sell"}</b> {active.dev ? <b className="text-warn">★DEV </b> : null}
            {active.href ? <Link className="underline" href={active.href}>{active.label}</Link> : active.label} · {active.sol === null ? `not priced in ${unit}` : `${active.sol.toFixed(unit === "SOL" ? 3 : 5)} ${unit}`} · {formatLKDateTime(active.at)}
          </>
        ) : <span className="text-xs text-muted"><T s={"Hover or tap a mark. Drag across the chart to zoom into a period."} /></span>}
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted"><T s={"Show as a table"} /></summary>
        <div className="max-h-64 overflow-auto">
          <table className="w-full min-w-[30rem]">
            <thead><tr><th className="th">Date | time</th><th className="th"><T s={"Side"} /></th><th className="th"><T s={"Who / what"} /></th><th className="th">{unit}</th></tr></thead>
            <tbody>{[...shown].reverse().slice(0, 200).map((p, i) => (
              <tr key={i} className="border-t border-line"><td className="td whitespace-nowrap">{formatLKDateTime(p.at)}</td><td className="td">{p.side}</td><td className="td">{p.dev ? "★DEV " : ""}{p.label}</td><td className="td tabular-nums">{p.sol?.toFixed(unit === "SOL" ? 3 : 5) ?? "—"}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
