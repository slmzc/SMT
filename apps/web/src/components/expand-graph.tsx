"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatLKDateTime, type MoneyLink } from "@smia/shared";
import { neighboursAction, type Neighbourhood } from "@/app/graph-actions";
import { useT } from "./lang";
import { usePanZoom, ZoomButtons } from "./viz/pan-zoom";

const W = 900, H = 600, MAX_NODES = 80;
type Point = { x: number; y: number };

/** Click a wallet to open its money links around it. Lines point the way the money went. */
export function ExpandGraph({ root }: { root: string }) {
  const t = useT();
  const [links, setLinks] = useState<MoneyLink[]>([]);
  const [names, setNames] = useState<Neighbourhood["names"]>({});
  const [nodes, setNodes] = useState<Record<string, Point>>({ [root]: { x: W / 2, y: H / 2 } });
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string>(root);
  const [minSol, setMinSol] = useState(0);
  const [days, setDays] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const loading = useRef(false);
  const pz = usePanZoom(W, H);

  const open = useCallback(async (address: string) => {
    if (loading.current) return;
    loading.current = true;
    setBusy(true);
    setNote("");
    const found = await neighboursAction(address).catch(() => null);
    loading.current = false;
    setBusy(false);
    if (!found) return setNote(t("The look-up failed. Try again in a minute."));
    if (!found.links.length) setNote(t("No stored money links for this wallet. Trace it on its wallet page first."));
    setOpened((o) => new Set(o).add(address));
    setNames((n) => ({ ...n, ...found.names }));
    setLinks((old) => [...new Map([...old, ...found.links].map((l) => [`${l.from}|${l.to}`, l])).values()]);
    setNodes((old) => {
      const next = { ...old };
      const centre = next[address] ?? { x: W / 2, y: H / 2 };
      const fresh = [...new Set(found.links.flatMap((l) => [l.from, l.to]))].filter((a) => !next[a]).slice(0, MAX_NODES - Object.keys(next).length);
      // The first ring surrounds the centre; later ones fan out away from the middle of the drawing.
      const first = address === root;
      const away = Math.atan2(centre.y - H / 2, centre.x - W / 2);
      fresh.forEach((a, i) => {
        const angle = first ? (i / fresh.length) * Math.PI * 2 : away + ((i + 0.5) / fresh.length - 0.5) * Math.PI * 1.4;
        const r = first ? 210 : 140 + (i % 2) * 45;
        next[a] = { x: centre.x + r * Math.cos(angle), y: centre.y + r * Math.sin(angle) };
      });
      return next;
    });
  }, [root, t]);

  useEffect(() => { void open(root); }, [open, root]);

  const since = days ? Date.now() - days * 86_400_000 : 0;
  const visible = links.filter((l) => l.sol >= minSol && Date.parse(l.lastAt) >= since && nodes[l.from] && nodes[l.to]);
  const shown = new Set([root, ...visible.flatMap((l) => [l.from, l.to])]);
  const maxSol = Math.max(1, ...visible.map((l) => l.sol));
  const mine = visible.filter((l) => l.from === selected || l.to === selected);
  const label = (a: string) => names[a]?.label ?? `${a.slice(0, 4)}…${a.slice(-4)}`;

  // Shrink the whole map so that newly opened wallets never fall outside the drawing.
  const points = [...shown].flatMap((a) => (nodes[a] ? [nodes[a]!] : []));
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x0 = Math.min(0, ...xs.map((x) => x - 60)), x1 = Math.max(W, ...xs.map((x) => x + 60));
  const y0 = Math.min(0, ...ys.map((y) => y - 40)), y1 = Math.max(H, ...ys.map((y) => y + 50));
  const k = Math.min(1, W / (x1 - x0), H / (y1 - y0));
  const fit = `translate(${(W - (x0 + x1) * k) / 2} ${(H - (y0 + y1) * k) / 2}) scale(${k})`;

  if (opened.has(root) && !links.length) return <p className="text-sm text-muted">{t("No stored money links for this wallet. Trace it on its wallet page first.")}</p>;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1">{t("At least")} <input className="input w-24" type="number" min={0} step={0.5} value={minSol} onChange={(e) => setMinSol(Math.max(0, Number(e.target.value) || 0))} /> SOL</label>
        {[0, 7, 30].map((d) => <button key={d} type="button" aria-pressed={days === d} className={`btn ${days === d ? "btn-primary" : ""}`} onClick={() => setDays(d)}>{d === 0 ? t("All time") : t("{n} days", { n: d })}</button>)}
        <span aria-live="polite" className="text-xs text-muted">{busy ? t("Loading…") : note}</span>
      </div>
      <div ref={pz.box} className="space-y-2 bg-panel">
        <ZoomButtons zoom={pz.zoom} reset={pz.reset} fullscreen={pz.fullscreen}>
          <span className="text-xs text-muted">{t("Click a dot to open its links. Drag the background to move.")}</span>
        </ZoomButtons>
        <div className="overflow-x-auto rounded-lg border border-line bg-bg">
          <svg ref={pz.svg} viewBox={`0 0 ${W} ${H}`} className="block max-h-[75vh] w-full min-w-[640px]" role="group" aria-label={t("Money links, expandable")}>
            <defs>
              <marker id="exp-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 L10 5 L0 10 z" style={{ fill: "rgb(var(--muted))" }} /></marker>
            </defs>
            <rect width={W} height={H} fill="transparent" className="cursor-grab" {...pz.background} />
            <g transform={pz.transform}><g transform={fit}>
              {visible.map((l) => {
                const a = nodes[l.from]!, b = nodes[l.to]!;
                const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
                const on = l.from === selected || l.to === selected;
                return (
                  <line key={`${l.from}|${l.to}`} x1={a.x + ux * 16} y1={a.y + uy * 16} x2={b.x - ux * 16} y2={b.y - uy * 16} markerEnd="url(#exp-arrow)"
                    strokeWidth={1 + (l.sol / maxSol) * 4} opacity={on ? 0.95 : 0.35} style={{ stroke: on ? "rgb(var(--accent))" : "rgb(var(--muted))" }}>
                    <title>{`${label(l.from)} → ${label(l.to)}: ${l.sol.toFixed(2)} SOL · ${formatLKDateTime(l.lastAt)}`}</title>
                  </line>
                );
              })}
              {Object.entries(nodes).filter(([a]) => shown.has(a)).map(([a, p]) => (
                <g key={a} role="button" tabIndex={0} aria-label={label(a)} aria-pressed={selected === a} className="cursor-pointer"
                  onClick={() => { setSelected(a); if (!opened.has(a) && !names[a]?.service) void open(a); }}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(a); if (!opened.has(a) && !names[a]?.service) void open(a); } }}>
                  <circle cx={p.x} cy={p.y} r={a === root ? 17 : 13} strokeWidth={selected === a ? 4 : 2}
                    style={{ fill: names[a]?.service ? "rgb(var(--panel))" : opened.has(a) ? "rgb(var(--accent))" : "rgb(var(--accent) / 0.35)", stroke: selected === a ? "rgb(var(--fg))" : names[a]?.service ? "rgb(var(--warn))" : "rgb(var(--panel))" }} />
                  <text x={p.x} y={p.y + 30} textAnchor="middle" fontSize="11" style={{ fill: "rgb(var(--fg))" }}>{label(a).slice(0, 16)}</text>
                </g>
              ))}
            </g></g>
          </svg>
        </div>
      </div>
      <div className="rounded-lg border border-line p-3 text-sm">
        <p className="flex flex-wrap items-center gap-2"><b>{label(selected)}</b> <Link className="underline" href={`/entity/${selected}`}>{t("Open profile")}</Link></p>
        <ul className="mt-1 space-y-0.5">
          {mine.slice(0, 8).map((l) => (
            <li key={`${l.from}|${l.to}`}>{l.from === selected ? "→" : "←"} {label(l.from === selected ? l.to : l.from)} · <b>{l.sol.toFixed(2)} SOL</b> <span className="text-muted">· {formatLKDateTime(l.lastAt)}</span></li>
          ))}
        </ul>
      </div>
      <p className="text-xs text-muted">{t("Stored transfers only. Money moving between two addresses does not show that one person owns both. Exchanges and services are not opened.")}</p>
    </div>
  );
}
