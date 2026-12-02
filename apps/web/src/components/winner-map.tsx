"use client";

import Link from "next/link";
import { useState } from "react";

export interface WinnerLink { wallet: string; walletLabel: string; walletId: string; mint: string; tokenLabel: string; roi: number | null }

const ROW = 40;

/** Wallets on the left, tokens on the right, a line for every win. Tap either side to follow its lines. */
export function WinnerMap({ links }: { links: WinnerLink[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const count = (key: "wallet" | "mint") => {
    const m = new Map<string, number>();
    for (const l of links) m.set(l[key], (m.get(l[key]) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const wallets = count("wallet").slice(0, 20);
  const tokens = count("mint").slice(0, 20);
  const H = Math.max(wallets.length, tokens.length) * ROW + 40;
  const y = (list: [string, number][], key: string) => 40 + list.findIndex((x) => x[0] === key) * ROW + ((Math.max(wallets.length, tokens.length) - list.length) * ROW) / 2;
  const label = new Map(links.flatMap((l) => [[l.wallet, l.walletLabel], [l.mint, l.tokenLabel]]));
  const shown = links.filter((l) => wallets.some((w) => w[0] === l.wallet) && tokens.some((t) => t[0] === l.mint));
  const box = (key: string, n: number, x: number, top: number, color: string) => (
    <g key={key} role="button" tabIndex={0} aria-pressed={selected === key} aria-label={`${label.get(key)}: ${n} wins`} className="cursor-pointer"
      onClick={() => setSelected(selected === key ? null : key)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(selected === key ? null : key); } }}>
      <rect x={x} y={top - 15} width={210} height={30} rx={8} strokeWidth={selected === key ? 3 : 1.5} style={{ fill: "rgb(var(--panel))", stroke: `rgb(var(${color}))` }} />
      <text x={x + 105} y={top + 4} textAnchor="middle" fontSize="12" style={{ fill: "rgb(var(--fg))" }}>{label.get(key)!.slice(0, 20)} · {n}</text>
    </g>
  );
  const first = selected ? links.find((l) => l.wallet === selected) : null;
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-lg border border-line bg-bg">
        <svg viewBox={`0 0 900 ${H}`} className="block w-full min-w-[640px]" role="group" aria-label="Which wallets won on which tokens">
          <text x={125} y={16} textAnchor="middle" fontSize="13" fontWeight="700" style={{ fill: "rgb(var(--good))" }}>Wallets</text>
          <text x={775} y={16} textAnchor="middle" fontSize="13" fontWeight="700" style={{ fill: "rgb(var(--info))" }}>Tokens they won on</text>
          {shown.map((l) => {
            const on = !selected || l.wallet === selected || l.mint === selected;
            const a = y(wallets, l.wallet), b = y(tokens, l.mint);
            return <path key={`${l.wallet}-${l.mint}`} d={`M230 ${a} C450 ${a} 450 ${b} 670 ${b}`} fill="none" strokeWidth={selected && on ? 3 : 1.5} opacity={on ? 0.6 : 0.06} style={{ stroke: "rgb(var(--good))" }} />;
          })}
          {wallets.map(([k, n]) => box(k, n, 20, y(wallets, k), "--good"))}
          {tokens.map(([k, n]) => box(k, n, 670, y(tokens, k), "--info"))}
        </svg>
      </div>
      {first ? <Link className="btn" href={`/wallets/${first.walletId}`}>Open {first.walletLabel}</Link> : <p className="text-xs text-muted">The number is how many wins are recorded. The 20 busiest wallets and tokens are drawn; the list below has all of them.</p>}
    </div>
  );
}
