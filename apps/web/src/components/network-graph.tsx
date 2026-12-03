"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatLKDateTime, type LinkStyle, type Network, type NetworkLink, type TokenVerdict } from "@smia/shared";
import { usePanZoom, ZoomButtons } from "./viz/pan-zoom";
import { T } from "@/components/t";

export interface NetworkInfo {
  label: string;
  walletId: string | null;
  verdict: TokenVerdict | null;
  detail: string[];
}

const FILL: Record<TokenVerdict, string> = { winner: "--good", gain: "--info", loss: "--bad", holding: "--warn", unknown: "--muted" };
const LEGEND: Array<[string, string]> = [["--good", "winner"], ["--info", "small gain"], ["--bad", "lost"], ["--warn", "still holding"], ["--muted", "not known"]];
const STYLE_TEXT: Record<LinkStyle, string> = { funding: "First funding", money: "Money sent", "same-time": "Same-moment buys", behaviour: "Act together" };
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const star = (x: number, y: number, r: number) => Array.from({ length: 10 }, (_, i) => { const a = (Math.PI * i) / 5 - Math.PI / 2, q = i % 2 ? r * 0.45 : r; return `${x + q * Math.cos(a)},${y + q * Math.sin(a)}`; }).join(" ");

/**
 * Bubble map of wallets and the money between them. Drag dots to rearrange, filter by kind and size of link,
 * and replay the transfers in the order they happened. Arrows show which way money went.
 */
export function NetworkGraph({ network, info, showLegend = true, unit = "SOL" }: { network: Network; info: Record<string, NetworkInfo>; showLegend?: boolean; unit?: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [link, setLink] = useState<NetworkLink | null>(null);
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const [off, setOff] = useState<Set<LinkStyle>>(new Set());
  const [minSol, setMinSol] = useState(0);
  const [labels, setLabels] = useState(true);
  const [query, setQuery] = useState("");
  const [step, setStep] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const dragging = useRef<{ address: string; dx: number; dy: number; far: boolean } | null>(null);
  const swallow = useRef(false);
  const pz = usePanZoom(network.width, network.height);

  const times = useMemo(() => [...new Set(network.links.flatMap((l) => (l.firstAt ? [l.firstAt] : [])))].sort(), [network]);
  const maxSol = useMemo(() => Math.max(0, ...network.links.map((l) => l.totalSol ?? 0)), [network]);
  const until = step === null ? null : times[step] ?? null;

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setStep((s) => {
      const next = (s ?? -1) + 1;
      if (next >= times.length - 1) setPlaying(false);
      return Math.min(next, times.length - 1);
    }), 900);
    return () => clearInterval(timer);
  }, [playing, times]);

  const pos = new Map(network.nodes.map((n) => [n.address, { ...n, ...moved[n.address] }]));
  const visible = network.links.filter((l) =>
    !off.has(l.style) && (!minSol || l.style === "same-time" || l.style === "behaviour" || (l.totalSol ?? 0) >= minSol) && (!until || !l.firstAt || l.firstAt <= until));
  const near = new Set<string>(selected ? [selected] : []);
  if (selected) for (const l of visible) { if (l.from === selected) near.add(l.to); if (l.to === selected) near.add(l.from); }
  const q = query.trim().toLowerCase();
  const matches = new Set(q ? network.nodes.filter((n) => n.address.toLowerCase().includes(q) || (info[n.address]?.label ?? "").toLowerCase().includes(q)).map((n) => n.address) : []);

  // Money in and out per wallet, from what is shown: it sizes the dots.
  const volume = new Map<string, number>();
  for (const l of visible) for (const a of [l.from, l.to]) volume.set(a, (volume.get(a) ?? 0) + (l.totalSol ?? 0));
  const top = Math.max(0, ...volume.values());
  const radius = (a: string) => 13 + (top ? Math.sqrt((volume.get(a) ?? 0) / top) * 9 : 2);

  const chosen = selected ? info[selected] : null;
  const unlinked = network.nodes.filter((n) => n.group === null);
  const nameOf = (a: string) => info[a]?.label ?? short(a);
  const present = (["funding", "money", "behaviour", "same-time"] as LinkStyle[]).filter((s) => network.links.some((l) => l.style === s));
  const pickNode = (a: string) => { setLink(null); setSelected(selected === a ? null : a); };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {showLegend ? LEGEND.map(([c, t]) => <span key={t} className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: `rgb(var(${c}))` }} />{t}</span>)
          : <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "rgb(var(--good))" }} />has a winning trade</span>}
        {network.nodes.some((n) => n.dev) ? <span className="font-semibold text-warn"><T s={"★ DEV (token creator)"} /></span> : null}
        <span><T s={"◇ shared address"} /></span><span><T s={"□ exchange / service"} /></span><span><T s={"bigger dot = more coins moved"} /></span>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input className="input w-44" type="search" placeholder="Find a wallet" aria-label="Find a wallet in the map" value={query} onChange={(e) => setQuery(e.target.value)} />
        {present.map((s) => (
          <button key={s} type="button" aria-pressed={!off.has(s)} className={`btn ${off.has(s) ? "opacity-50 line-through" : ""}`}
            onClick={() => setOff((o) => { const n = new Set(o); if (n.has(s)) n.delete(s); else n.add(s); return n; })}>{STYLE_TEXT[s]}</button>
        ))}
        <button type="button" aria-pressed={labels} className="btn" onClick={() => setLabels(!labels)}>{labels ? <T s={"Hide amounts"} /> : <T s={"Show amounts"} />}</button>
        {maxSol > 0 ? (
          <label className="flex items-center gap-2 text-xs">
            Min {unit} <input type="range" min={0} max={maxSol} step={maxSol / 100} value={minSol} onChange={(e) => setMinSol(Number(e.target.value))} />
            <span className="w-14 tabular-nums">{minSol.toFixed(2)}</span>
          </label>
        ) : null}
      </div>

      {times.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button type="button" className="btn" onClick={() => { if (playing) { setPlaying(false); return; } if (step === null || step >= times.length - 1) setStep(0); setPlaying(true); }}>{playing ? <T s={"⏸ Pause"} /> : <T s={"▶ Replay money flow"} />}</button>
          <input type="range" className="min-w-[10rem] flex-1" aria-label="Show transfers up to this time" min={0} max={times.length - 1} value={step ?? times.length - 1}
            aria-valuetext={formatLKDateTime(until ?? times.at(-1))} onChange={(e) => { setPlaying(false); const v = Number(e.target.value); setStep(v >= times.length - 1 ? null : v); }} />
          <span className="tabular-nums text-muted">{until ? `up to ${formatLKDateTime(until)}` : "all transfers"}</span>
        </div>
      ) : null}

      <div ref={pz.box} className="space-y-2 bg-panel">
        <ZoomButtons zoom={pz.zoom} reset={() => { pz.reset(); setMoved({}); }} fullscreen={pz.fullscreen}>
          <span className="text-xs text-muted"><T s={"Drag dots or the background. Ctrl/⌘ + wheel zooms."} /></span>
        </ZoomButtons>
        <div className="overflow-x-auto rounded-lg border border-line bg-bg">
          <svg ref={pz.svg} viewBox={`0 0 ${network.width} ${network.height}`} className="block max-h-[80vh] w-full min-w-[680px]" role="group" aria-label="Map of connections between wallets">
            <defs>
              <marker id="net-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0 0 L10 5 L0 10 z" style={{ fill: "rgb(var(--muted))" }} />
              </marker>
            </defs>
            <rect x={0} y={0} width={network.width} height={network.height} fill="transparent" className="cursor-grab" {...pz.background} />
            <g transform={pz.transform}>
              {network.groups.map((g) => {
                // The bubble follows its dots when they are dragged.
                const pts = [...g.members, ...g.shared].map((a) => pos.get(a)!).filter(Boolean);
                const cx = pts.reduce((n, p) => n + p.x, 0) / pts.length, cy = pts.reduce((n, p) => n + p.y, 0) / pts.length;
                const still = !pts.some((p) => moved[p.address]);
                const x = still ? g.x : cx, y = still ? g.y : cy;
                const r = still ? g.r : Math.max(70, ...pts.map((p) => Math.hypot(p.x - cx, p.y - cy) + 45));
                return (
                  <g key={g.index} pointerEvents="none">
                    <circle cx={x} cy={y} r={r} style={{ fill: "rgb(var(--accent) / 0.07)", stroke: "rgb(var(--accent) / 0.5)" }} />
                    <text x={x} y={y - r + 17} textAnchor="middle" fontSize="12" fontWeight="700" style={{ fill: "rgb(var(--accent))" }}>Group {g.index + 1} · {g.members.length} wallets</text>
                  </g>
                );
              })}
              {unlinked.length && network.unlinked ? <text x={20} y={Math.min(...unlinked.map((n) => n.y)) - 28} fontSize="12" fontWeight="600" style={{ fill: "rgb(var(--muted))" }}><T s={"No link found"} /></text> : null}
              {visible.map((l) => {
                const a = pos.get(l.from), b = pos.get(l.to);
                if (!a || !b) return null;
                const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
                const ga = radius(l.from) + 3, gb = radius(l.to) + 3;
                const x1 = a.x + (dx / len) * ga, y1 = a.y + (dy / len) * ga, x2 = b.x - (dx / len) * gb, y2 = b.y - (dy / len) * gb;
                const on = link ? link === l : !selected || l.from === selected || l.to === selected;
                const live = l.directed && ((selected && on) || link === l || (until && l.firstAt === until));
                const width = l.directed ? (l.style === "funding" ? 2.5 : 1.5) + (maxSol ? ((l.totalSol ?? 0) / maxSol) * 3 : 0) : 1.8;
                return (
                  <g key={`${l.style}:${l.from}:${l.to}`} opacity={on ? 1 : 0.1} className="cursor-pointer" onClick={() => { setSelected(null); setLink(link === l ? null : l); }}>
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={12} />
                    <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={width} strokeDasharray={live ? "8 4" : l.style === "same-time" ? "3 5" : l.style === "behaviour" ? "9 5" : undefined}
                      opacity={l.style === "same-time" ? 0.55 : 0.85} style={{ stroke: live || l.style === "behaviour" ? "rgb(var(--accent))" : "rgb(var(--muted))" }} markerEnd={l.directed ? "url(#net-arrow)" : undefined}>
                      {live ? <animate attributeName="stroke-dashoffset" from="24" to="0" dur="0.8s" repeatCount="indefinite" /> : null}
                    </line>
                    <title>{`${STYLE_TEXT[l.style]}: ${nameOf(l.from)} → ${nameOf(l.to)}${l.totalSol ? `\n${l.totalSol.toFixed(unit === "SOL" ? 2 : 4)} ${unit}` : ""}${l.firstAt ? `\n${formatLKDateTime(l.firstAt)}` : ""}${l.note ? `\n${l.note}` : ""}`}</title>
                    {labels && l.directed && l.totalSol && on && len > 80 ? (
                      <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 3} textAnchor="middle" fontSize="10" strokeWidth={3} paintOrder="stroke" style={{ fill: "rgb(var(--fg))", stroke: "rgb(var(--bg))" }}>{l.totalSol.toFixed(unit === "SOL" ? 2 : 4)} {unit}</text>
                    ) : null}
                  </g>
                );
              })}
              {network.nodes.map((raw) => {
                const n = pos.get(raw.address)!;
                const d = info[n.address];
                const color = n.kind === "member" ? (d?.verdict ? FILL[d.verdict] : "--accent") : n.kind === "service" ? "--warn" : "--accent";
                const r = radius(n.address);
                const dim = q ? !matches.has(n.address) : Boolean(selected && !near.has(n.address));
                const ring = selected === n.address || matches.has(n.address);
                return (
                  <g key={n.address} role="button" tabIndex={0} aria-pressed={selected === n.address} aria-label={`${d?.label ?? n.address}${n.dev ? ", token creator" : ""}. ${(d?.detail ?? []).join(" ")}`}
                    className="cursor-pointer" opacity={dim ? 0.2 : 1}
                    onPointerDown={(e) => { if (e.pointerType === "touch") return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); const p = pz.toDrawing(e.clientX, e.clientY); dragging.current = { address: n.address, dx: n.x - p.x, dy: n.y - p.y, far: false }; swallow.current = false; }}
                    onPointerMove={(e) => { const g = dragging.current; if (!g || g.address !== n.address) return; const p = pz.toDrawing(e.clientX, e.clientY); const x = p.x + g.dx, y = p.y + g.dy; if (!g.far && Math.hypot(x - n.x, y - n.y) < 4) return; g.far = true; setMoved((m) => ({ ...m, [n.address]: { x, y } })); }}
                    onPointerUp={() => { swallow.current = Boolean(dragging.current?.far); dragging.current = null; }}
                    onClick={() => { if (swallow.current) { swallow.current = false; return; } pickNode(n.address); }}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickNode(n.address); } }}>
                    {n.kind === "member" ? (
                      <circle cx={n.x} cy={n.y} r={r} strokeWidth={ring ? 4 : 2} style={{ fill: `rgb(var(${color}) / 0.85)`, stroke: ring ? "rgb(var(--fg))" : "rgb(var(--panel))" }} />
                    ) : (
                      <rect x={n.x - 13} y={n.y - 13} width={26} height={26} rx={n.kind === "service" ? 4 : 1} transform={n.kind === "shared" ? `rotate(45 ${n.x} ${n.y})` : undefined} strokeWidth={ring ? 4 : 2} style={{ fill: "rgb(var(--panel))", stroke: `rgb(var(${color}))` }} />
                    )}
                    {n.dev ? (
                      <>
                        <circle cx={n.x} cy={n.y} r={r + 5} fill="none" strokeWidth={2.5} strokeDasharray="4 3" style={{ stroke: "rgb(var(--warn))" }} />
                        <polygon points={star(n.x, n.y, r * 0.7)} style={{ fill: "rgb(var(--panel))" }} />
                      </>
                    ) : null}
                    <text x={n.x} y={n.y + r + 15} textAnchor="middle" fontSize="11" fontWeight={n.dev ? 700 : 400} style={{ fill: "rgb(var(--fg))" }}>{n.dev ? "DEV " : ""}{(d?.label ?? short(n.address)).slice(0, 14)}</text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      </div>

      <div className="rounded-lg border border-line p-3 text-sm" aria-live="polite">
        {chosen && selected ? (
          <div className="space-y-1">
            <div><b>{chosen.label}</b> <span className="break-all font-mono text-xs text-muted">{selected}</span></div>
            <ul className="list-disc pl-5">{chosen.detail.map((t, i) => <li key={i}>{t}</li>)}</ul>
            {chosen.walletId ? <Link className="btn" href={`/wallets/${chosen.walletId}`}><T s={"Open this wallet"} /></Link> : null}
          </div>
        ) : link ? (
          <div className="space-y-1">
            <div><b>{STYLE_TEXT[link.style]}</b>: {nameOf(link.from)} {link.directed ? "→" : "—"} {nameOf(link.to)}</div>
            {link.totalSol ? <div className="tabular-nums">{link.totalSol.toFixed(unit === "SOL" ? 2 : 4)} {unit} in {link.count} transaction(s)</div> : null}
            {link.firstAt ? <div className="text-muted">First: {formatLKDateTime(link.firstAt)} · Latest: {formatLKDateTime(link.lastAt)}</div> : null}
            {link.note ? <div>{link.note}</div> : null}
          </div>
        ) : <p className="text-muted"><T s={"Tap a dot or a line for details, with dates in Sri Lanka time. A connection never proves that one person owns both wallets."} /></p>}
      </div>
    </div>
  );
}
