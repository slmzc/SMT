"use client";

import Link from "next/link";
import { useState } from "react";
import type { Network, TokenVerdict } from "@smia/shared";

export interface NetworkInfo {
  label: string;
  walletId: string | null;
  verdict: TokenVerdict | null;
  detail: string[];
}

const FILL: Record<TokenVerdict, string> = { winner: "--good", gain: "--info", loss: "--bad", holding: "--warn", unknown: "--muted" };
const LEGEND: Array<[string, string]> = [["--good", "winner"], ["--info", "small gain"], ["--bad", "lost"], ["--warn", "still holding"], ["--muted", "not known"]];

/** Bubble map: one circle per connected group, arrows show which way money went. */
export function NetworkGraph({ network, info, showLegend = true }: { network: Network; info: Record<string, NetworkInfo>; showLegend?: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const pos = new Map(network.nodes.map((n) => [n.address, n]));
  const near = new Set<string>(selected ? [selected] : []);
  if (selected) for (const l of network.links) { if (l.from === selected) near.add(l.to); if (l.to === selected) near.add(l.from); }
  const chosen = selected ? info[selected] : null;
  const unlinkedTop = Math.min(...network.nodes.filter((n) => n.group === null).map((n) => n.y));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {showLegend ? LEGEND.map(([c, t]) => <span key={t} className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: `rgb(var(${c}))` }} />{t}</span>) : null}
        {showLegend ? null : <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "rgb(var(--good))" }} />has a winning trade</span>}
        <span>◇ shared address</span><span>□ exchange / service</span><span>→ money sent</span><span>⇢ thick: first funding</span><span>┄ bought at the same moment</span>
        {network.links.some((l) => l.style === "behaviour") ? <span style={{ color: "rgb(var(--accent))" }}>╌ act together (no direct money)</span> : null}
      </div>
      <div className="overflow-x-auto rounded-lg border border-line bg-bg">
        <svg viewBox={`0 0 ${network.width} ${network.height}`} className="block w-full min-w-[680px]" role="group" aria-label="Map of connections between wallets">
          <defs>
            <marker id="net-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M0 0 L10 5 L0 10 z" style={{ fill: "rgb(var(--muted))" }} />
            </marker>
          </defs>
          {network.groups.map((g) => (
            <g key={g.index}>
              <circle cx={g.x} cy={g.y} r={g.r} style={{ fill: "rgb(var(--accent) / 0.07)", stroke: "rgb(var(--accent) / 0.5)" }} />
              <text x={g.x} y={g.y - g.r + 17} textAnchor="middle" fontSize="12" fontWeight="700" style={{ fill: "rgb(var(--accent))" }}>Group {g.index + 1} · {g.members.length} wallets</text>
            </g>
          ))}
          {network.unlinked ? <text x={20} y={unlinkedTop - 28} fontSize="12" fontWeight="600" style={{ fill: "rgb(var(--muted))" }}>No link found</text> : null}
          {network.links.map((l, i) => {
            const a = pos.get(l.from), b = pos.get(l.to);
            if (!a || !b) return null;
            const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
            const gap = 19;
            const on = !selected || l.from === selected || l.to === selected;
            return (
              <line key={i} x1={a.x + (dx / len) * gap} y1={a.y + (dy / len) * gap} x2={b.x - (dx / len) * gap} y2={b.y - (dy / len) * gap}
                strokeWidth={l.style === "funding" ? 3.5 : 1.8} strokeDasharray={l.style === "same-time" ? "3 5" : l.style === "behaviour" ? "9 5" : undefined}
                opacity={on ? (l.style === "same-time" ? 0.55 : 0.85) : 0.1} style={{ stroke: l.style === "behaviour" ? "rgb(var(--accent))" : "rgb(var(--muted))" }} markerEnd={l.directed ? "url(#net-arrow)" : undefined}>
                <title>{l.style === "behaviour" ? l.note : l.style === "same-time" ? "Bought at the same moment (a weak hint)" : `${l.style === "funding" ? "First funding" : "Money sent"}${l.totalSol ? `: ${l.totalSol.toFixed(2)} SOL` : ""}`}</title>
              </line>
            );
          })}
          {network.nodes.map((n) => {
            const d = info[n.address];
            const color = n.kind === "member" ? (d?.verdict ? FILL[d.verdict] : "--accent") : n.kind === "service" ? "--warn" : "--accent";
            const pick = () => setSelected(selected === n.address ? null : n.address);
            return (
              <g key={n.address} role="button" tabIndex={0} aria-pressed={selected === n.address} aria-label={`${d?.label ?? n.address}. ${(d?.detail ?? []).join(" ")}`}
                className="cursor-pointer" opacity={selected && !near.has(n.address) ? 0.25 : 1}
                onClick={pick} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } }}>
                {n.kind === "member" ? (
                  <circle cx={n.x} cy={n.y} r={15} strokeWidth={selected === n.address ? 4 : 2} style={{ fill: `rgb(var(${color}) / 0.85)`, stroke: selected === n.address ? "rgb(var(--fg))" : "rgb(var(--panel))" }} />
                ) : (
                  <rect x={n.x - 13} y={n.y - 13} width={26} height={26} rx={n.kind === "service" ? 4 : 1} transform={n.kind === "shared" ? `rotate(45 ${n.x} ${n.y})` : undefined} strokeWidth={2} style={{ fill: "rgb(var(--panel))", stroke: `rgb(var(${color}))` }} />
                )}
                <text x={n.x} y={n.y + 31} textAnchor="middle" fontSize="11" style={{ fill: "rgb(var(--fg))" }}>{(d?.label ?? `${n.address.slice(0, 4)}…`).slice(0, 14)}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="rounded-lg border border-line p-3 text-sm" aria-live="polite">
        {chosen && selected ? (
          <div className="space-y-1">
            <div><b>{chosen.label}</b> <span className="break-all font-mono text-xs text-muted">{selected}</span></div>
            <ul className="list-disc pl-5">{chosen.detail.map((t, i) => <li key={i}>{t}</li>)}</ul>
            {chosen.walletId ? <Link className="btn" href={`/wallets/${chosen.walletId}`}>Open this wallet</Link> : null}
          </div>
        ) : <p className="text-muted">Tap a dot to see who it is connected to. A connection never proves that one person owns both wallets.</p>}
      </div>
    </div>
  );
}
