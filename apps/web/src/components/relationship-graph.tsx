"use client";

import Link from "next/link";
import { useState } from "react";
import { formatLKDate, formatLKDateTime, type EvidenceStrength, type FlowNode, type FlowSide } from "@smia/shared";
import { usePanZoom, ZoomButtons } from "./viz/pan-zoom";
import { T } from "@/components/t";

export interface GraphNodeView extends FlowNode {
  label: string;
  /** Name of a known service (exchange, router...), if any. */
  entity: string | null;
  walletId: string | null;
  /** Created a token that was analyzed here (inferred). */
  dev?: boolean;
}

const W = 900;
const ROW = 66;
const BOX_W = 190;
const SIDE_TITLE: Record<FlowSide, string> = { in: "Sent money to it", out: "Received money from it", shared: "Weaker shared links" };
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const STROKE = { weak: 1.5, moderate: 2.5, strong: 4 } as const;

export function RelationshipGraph({ focusLabel, focusAddress, focusDev, nodes: all, hidden, recenterBase, unit = "SOL" }: {
  unit?: string;
  focusDev?: boolean;
  focusLabel: string; focusAddress: string; nodes: GraphNodeView[]; hidden: Record<FlowSide, number>;
  /** When set, a selected address can be made the new centre by linking to `${recenterBase}<address>`. */
  recenterBase?: string;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [minStrength, setMin] = useState<EvidenceStrength>("weak");
  const [query, setQuery] = useState("");
  const rankOf: Record<EvidenceStrength, number> = { weak: 0, moderate: 1, strong: 2 };
  const q = query.trim().toLowerCase();
  const nodes = all.filter((n) => rankOf[n.strength] >= rankOf[minStrength] && (!q || n.address.toLowerCase().includes(q) || (n.entity ?? n.label).toLowerCase().includes(q)));
  const biggest = Math.max(0, ...nodes.map((n) => n.totalSol ?? 0));
  const by = (s: FlowSide) => nodes.filter((n) => n.side === s);
  const left = by("in"), right = by("out"), shared = by("shared");
  const columns = Math.max(left.length, right.length, 1);
  const top = 40;
  const midY = top + (columns * ROW) / 2;
  const sharedY = top + columns * ROW + 70;
  const perRow = 4;
  const H = shared.length ? sharedY + Math.ceil(shared.length / perRow) * ROW : top + columns * ROW + 10;
  const pos = new Map<string, { x: number; y: number }>();
  for (const [list, x] of [[left, 105], [right, W - 105]] as const) {
    const offset = ((columns - list.length) * ROW) / 2;
    list.forEach((n, i) => pos.set(n.address, { x, y: top + offset + i * ROW + ROW / 2 }));
  }
  shared.forEach((n, i) => pos.set(n.address, { x: 112 + (i % perRow) * 225, y: sharedY + Math.floor(i / perRow) * ROW + 10 }));
  const pz = usePanZoom(W, H);
  const chosen = nodes.find((n) => n.address === selected) ?? null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input className="input w-44" type="search" placeholder="Find an address" aria-label="Find an address in the drawing" value={query} onChange={(e) => setQuery(e.target.value)} />
        {(["weak", "moderate", "strong"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={minStrength === s} className={`btn ${minStrength === s ? "btn-primary" : ""}`} onClick={() => setMin(s)}>{s === "weak" ? <T s={"All evidence"} /> : `${s}+`}</button>
        ))}
        <span className="text-xs text-muted">{nodes.length} of {all.length} shown</span>
      </div>
      <div ref={pz.box} className="space-y-2 bg-panel">
      <ZoomButtons zoom={pz.zoom} reset={pz.reset} fullscreen={pz.fullscreen} />
      <div className="overflow-x-auto rounded-lg border border-line bg-bg">
        <svg ref={pz.svg} viewBox={`0 0 ${W} ${H}`} className="block max-h-[80vh] w-full min-w-[680px]" role="group" aria-label={`Money flow around ${focusLabel}`}>
          <defs>
            <marker id="rg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" style={{ fill: "rgb(var(--muted))" }} />
            </marker>
          </defs>
          <rect x={0} y={0} width={W} height={H} fill="transparent" className="cursor-grab" {...pz.background} />
          <g transform={pz.transform}>
          {left.length ? <text x={105} y={22} textAnchor="middle" fontSize="13" fontWeight="600" style={{ fill: "rgb(var(--good))" }}>{SIDE_TITLE.in}</text> : null}
          {right.length ? <text x={W - 105} y={22} textAnchor="middle" fontSize="13" fontWeight="600" style={{ fill: "rgb(var(--info))" }}>{SIDE_TITLE.out}</text> : null}
          {shared.length ? <text x={W / 2} y={sharedY - 34} textAnchor="middle" fontSize="13" fontWeight="600" style={{ fill: "rgb(var(--muted))" }}>{SIDE_TITLE.shared} (dashed)</text> : null}

          {nodes.map((n) => {
            const p = pos.get(n.address)!;
            const isShared = n.side === "shared";
            const from = n.side === "in" ? { x: p.x + BOX_W / 2, y: p.y } : isShared ? { x: W / 2, y: midY + 30 } : { x: W / 2 + 95, y: midY };
            const to = n.side === "in" ? { x: W / 2 - 95, y: midY } : isShared ? { x: p.x, y: p.y - 24 } : { x: p.x - BOX_W / 2, y: p.y };
            const bend = isShared ? `M${from.x} ${from.y} L${to.x} ${to.y}` : `M${from.x} ${from.y} C${(from.x + to.x) / 2} ${from.y} ${(from.x + to.x) / 2} ${to.y} ${to.x} ${to.y}`;
            const dim = selected && selected !== n.address;
            return (
              <path
                key={`e-${n.address}`} d={bend} fill="none" strokeWidth={STROKE[n.strength] + (biggest ? ((n.totalSol ?? 0) / biggest) * 3 : 0)} opacity={dim ? 0.2 : 0.75}
                strokeDasharray={isShared ? "5 5" : selected === n.address ? "8 4" : undefined} style={{ stroke: selected === n.address ? "rgb(var(--accent))" : "rgb(var(--muted))" }}
                markerEnd={isShared ? undefined : "url(#rg-arrow)"} markerStart={n.bothWays ? "url(#rg-arrow)" : undefined}
              >
                {selected === n.address && !isShared ? <animate attributeName="stroke-dashoffset" from="24" to="0" dur="0.8s" repeatCount="indefinite" /> : null}
              </path>
            );
          })}

          <g>
            <rect x={W / 2 - 95} y={midY - 30} width={190} height={60} rx={14} style={{ fill: "rgb(var(--accent))" }} />
            <text x={W / 2} y={midY - 4} textAnchor="middle" fontSize="14" fontWeight="700" style={{ fill: "rgb(var(--onaccent))" }}>{focusDev ? "★ DEV " : ""}{clip(focusLabel, focusDev ? 16 : 22)}</text>
            <text x={W / 2} y={midY + 16} textAnchor="middle" fontSize="11" style={{ fill: "rgb(var(--onaccent))" }}><T s={"in the middle"} /></text>
          </g>

          {nodes.map((n) => {
            const p = pos.get(n.address)!;
            const on = selected === n.address;
            const pick = () => setSelected(on ? null : n.address);
            return (
              <g
                key={n.address} role="button" tabIndex={0} aria-pressed={on} aria-label={`${n.label}: ${n.sentences.join(" ")}`} className="cursor-pointer"
                onClick={pick} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } }}
              >
                <rect x={p.x - BOX_W / 2} y={p.y - 24} width={BOX_W} height={48} rx={10} strokeWidth={on ? 3 : 1.5}
                  style={{ fill: "rgb(var(--panel))", stroke: on ? "rgb(var(--accent))" : n.dev || n.entity ? "rgb(var(--warn))" : "rgb(var(--line))" }} />
                <text x={p.x} y={p.y - 3} textAnchor="middle" fontSize="13" fontWeight="600" style={{ fill: "rgb(var(--fg))" }}>{n.dev ? "★ DEV " : ""}{clip(n.entity ?? n.label, n.dev ? 18 : 24)}</text>
                <text x={p.x} y={p.y + 15} textAnchor="middle" fontSize="11" style={{ fill: "rgb(var(--muted))" }}>
                  {n.totalSol !== null && n.side !== "shared" ? `${n.totalSol.toFixed(unit === "SOL" ? 2 : 4)} ${unit}${n.bothWays ? " ⇄" : ""} · ` : ""}{n.side === "shared" ? `${n.strength} evidence` : formatLKDate(n.lastAt)}
                </text>
              </g>
            );
          })}
          </g>
        </svg>
      </div>
      </div>

      <div className="rounded-lg border border-line p-3 text-sm" aria-live="polite">
        {chosen ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{chosen.entity ?? chosen.label}</span>
              <span className="break-all font-mono text-xs text-muted">{chosen.address}</span>
            </div>
            <p className="text-xs">First: <b>{formatLKDateTime(chosen.firstAt)}</b> · Latest: <b>{formatLKDateTime(chosen.lastAt)}</b> · {chosen.strength} evidence</p>
            <ul className="list-disc space-y-0.5 pl-5">{chosen.sentences.map((s, i) => <li key={i}>{s}</li>)}</ul>
            {chosen.viaInfrastructure ? <p className="text-warn"><T s={"This is a shared service (such as an exchange). Many unrelated people use it."} /></p> : null}
            <p className="text-xs text-muted">Based on {chosen.evidenceCount} transaction{chosen.evidenceCount === 1 ? "" : "s"}. A link does not mean one person owns both addresses.{chosen.isSynthetic ? " (Synthetic demo data.)" : ""}</p>
            <div className="flex flex-wrap gap-2">
              {chosen.walletId ? <Link className="btn" href={`/wallets/${chosen.walletId}`}><T s={"Open this wallet"} /></Link> : null}
              {recenterBase && chosen.address !== focusAddress ? <Link className="btn" href={`${recenterBase}${encodeURIComponent(chosen.address)}`}><T s={"Put it in the middle"} /></Link> : null}
            </div>
          </div>
        ) : (
          <p className="text-muted"><T s={"Tap a box to read what connects it to the one in the middle. Arrows show which way money went; a thicker line means more evidence or more coins. Dates are Sri Lanka time."} /></p>
        )}
      </div>
      {hidden.in + hidden.out + hidden.shared > 0 ? <p className="text-xs text-muted">{hidden.in + hidden.out + hidden.shared} weaker connection(s) are not drawn. The list has all of them.</p> : null}
    </div>
  );
}
