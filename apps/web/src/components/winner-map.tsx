"use client";

import Link from "next/link";
import { useState } from "react";
import { T } from "@/components/t";

export interface WinnerLink { wallet: string; walletLabel: string; walletId: string; mint: string; tokenLabel: string; logoUrl?: string | null; roi: number | null }

const ROW = 40;

/** Wallets on the left, tokens on the right, a line for every win. Thicker = bigger gain. Hover or tap to follow lines. */
export function WinnerMap({ links, devs = [], chainName = "Solana" }: { links: WinnerLink[]; devs?: string[]; chainName?: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [minWins, setMinWins] = useState(1);
  const [minRoi, setMinRoi] = useState(0);
  const dev = new Set(devs);
  const label = new Map(links.flatMap((l) => [[l.wallet, l.walletLabel], [l.mint, l.tokenLabel]]));
  const logo = new Map(links.map((l) => [l.mint, l.logoUrl ?? null]));
  const q = query.trim().toLowerCase();
  const winsOf = new Map<string, number>();
  for (const l of links) winsOf.set(l.wallet, (winsOf.get(l.wallet) ?? 0) + 1);
  const mostWins = Math.max(1, ...winsOf.values());
  const roiCap = Math.min(1000, Math.max(100, ...links.map((l) => l.roi ?? 0)));
  const kept = links.filter((l) => (winsOf.get(l.wallet) ?? 0) >= minWins && (l.roi ?? 0) >= minRoi
    && (!q || [l.wallet, l.mint, l.walletLabel, l.tokenLabel].some((v) => v.toLowerCase().includes(q))));
  const count = (key: "wallet" | "mint") => {
    const m = new Map<string, number>();
    const best = new Map<string, number>();
    for (const l of kept) {
      m.set(l[key], (m.get(l[key]) ?? 0) + 1);
      best.set(l[key], Math.max(best.get(l[key]) ?? 0, l.roi ?? 0));
    }
    // Most wins first; equal counts by the biggest gain.
    return [...m].sort((a, b) => b[1] - a[1] || best.get(b[0])! - best.get(a[0])! || a[0].localeCompare(b[0]));
  };
  const wallets = count("wallet").slice(0, 20);
  const tokens = count("mint").slice(0, 20);
  const rows = Math.max(wallets.length, tokens.length);
  const H = rows * ROW + 40;
  const y = (list: [string, number][], key: string) => 40 + list.findIndex((x) => x[0] === key) * ROW + ((rows - list.length) * ROW) / 2;
  const shown = kept.filter((l) => wallets.some((w) => w[0] === l.wallet) && tokens.some((t) => t[0] === l.mint));
  const focus = hover ?? selected;
  const box = (key: string, n: number, x: number, top: number, color: string) => {
    const toggle = () => setSelected(selected === key ? null : key);
    const on = !focus || key === focus || shown.some((l) => (l.wallet === key && l.mint === focus) || (l.mint === key && l.wallet === focus));
    return (
      <g key={key} role="button" tabIndex={0} aria-pressed={selected === key} aria-label={`${label.get(key)}: ${n} wins${dev.has(key) ? ", token creator" : ""}`} className="cursor-pointer" opacity={on ? 1 : 0.25}
        onClick={toggle} onPointerEnter={() => setHover(key)} onPointerLeave={() => setHover(null)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}>
        <rect x={x} y={top - 15} width={210} height={30} rx={8} strokeWidth={selected === key ? 3 : 1.5} style={{ fill: "rgb(var(--panel))", stroke: `rgb(var(${dev.has(key) ? "--warn" : color}))` }} />
        {logo.has(key) ? (
          // The letter stays underneath, so a token without a working icon still has a mark.
          <g aria-hidden>
            <circle cx={x + 18} cy={top} r={10} style={{ fill: "rgb(var(--raised))" }} />
            <text x={x + 18} y={top + 4} textAnchor="middle" fontSize="11" fontWeight="700" style={{ fill: "rgb(var(--accent))" }}>{label.get(key)!.startsWith("0x") ? "?" : Array.from(label.get(key)!)[0]?.toUpperCase()}</text>
            {logo.get(key) ? <image href={logo.get(key)!} x={x + 8} y={top - 10} width={20} height={20} preserveAspectRatio="xMidYMid slice" style={{ clipPath: "circle(50%)" }} onError={(e) => { e.currentTarget.style.display = "none"; }} /> : null}
          </g>
        ) : null}
        <text x={x + 105} y={top + 4} textAnchor="middle" fontSize="12" style={{ fill: "rgb(var(--fg))" }}>{dev.has(key) ? "★DEV " : ""}{label.get(key)!.slice(0, dev.has(key) ? 15 : 20)} · {n}</text>
      </g>
    );
  };
  const first = selected ? links.find((l) => l.wallet === selected) : null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <input className="input w-48" type="search" placeholder="Find wallet or token" aria-label="Find a wallet or token" value={query} onChange={(e) => setQuery(e.target.value)} />
        {mostWins > 1 ? <label className="flex items-center gap-2 text-xs">Wins at least <input type="range" min={1} max={mostWins} value={minWins} onChange={(e) => setMinWins(Number(e.target.value))} /> <span className="w-5 tabular-nums">{minWins}</span></label> : null}
        <label className="flex items-center gap-2 text-xs">Gain at least <input type="range" min={0} max={roiCap} step={10} value={minRoi} onChange={(e) => setMinRoi(Number(e.target.value))} /> <span className="w-12 tabular-nums">{minRoi}%</span></label>
        <span className="text-xs text-muted">{wallets.length} wallets · {tokens.length} tokens</span>
      </div>
      {shown.length === 0 ? <p className="text-sm text-muted"><T s={"Nothing matches these filters."} /></p> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-bg">
          <svg viewBox={`0 0 900 ${H}`} className="block w-full min-w-[640px]" role="group" aria-label="Which wallets won on which tokens">
            <text x={125} y={16} textAnchor="middle" fontSize="13" fontWeight="700" style={{ fill: "rgb(var(--good))" }}><T s={"Wallets"} /></text>
            <text x={775} y={16} textAnchor="middle" fontSize="13" fontWeight="700" style={{ fill: "rgb(var(--info))" }}><T s={"Tokens they won on"} /></text>
            <text x={890} y={16} textAnchor="end" fontSize="11" style={{ fill: "rgb(var(--muted))" }}>{chainName}</text>
            {shown.map((l) => {
              const on = !focus || l.wallet === focus || l.mint === focus;
              const a = y(wallets, l.wallet), b = y(tokens, l.mint);
              return (
                <path key={`${l.wallet}-${l.mint}`} d={`M230 ${a} C450 ${a} 450 ${b} 670 ${b}`} fill="none" strokeWidth={1 + (Math.min(roiCap, l.roi ?? 0) / roiCap) * 5} opacity={on ? 0.6 : 0.06} style={{ stroke: "rgb(var(--good))" }}>
                  <title>{`${l.walletLabel} → ${l.tokenLabel}${l.roi !== null ? `: +${Math.round(l.roi)}%` : ""}`}</title>
                </path>
              );
            })}
            {wallets.map(([k, n]) => box(k, n, 20, y(wallets, k), "--good"))}
            {tokens.map(([k, n]) => box(k, n, 670, y(tokens, k), "--info"))}
          </svg>
        </div>
      )}
      {selected ? (
        <ul className="text-sm">{links.filter((l) => l.wallet === selected || l.mint === selected).sort((a, b) => (b.roi ?? -Infinity) - (a.roi ?? -Infinity)).slice(0, 20).map((l) => <li key={`${l.wallet}${l.mint}`}>{l.walletLabel} on {l.tokenLabel}: <b className="text-good">{l.roi !== null ? `+${Math.round(l.roi)}%` : "won"}</b></li>)}</ul>
      ) : null}
      {first ? <Link className="btn" href={`/wallets/${first.walletId}`}>Open {first.walletLabel}</Link> : <p className="text-xs text-muted"><T s={"The number is how many wins are recorded; a thicker line is a bigger gain. The 20 busiest wallets and tokens are drawn."} /></p>}
    </div>
  );
}
