"use client";

import { CHAIN_NAMES, type Chain } from "@smia/shared";
import { useT } from "./lang";

/* ── Chain distribution mini-bar ── */
export function ChainDistribution({ byChain }: { byChain: Record<string, number> }) {
  const t = useT();
  const entries = Object.entries(byChain)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  if (total === 0) return null;

  const top = entries.slice(0, 8);
  const rest = entries.slice(8).reduce((s, [, n]) => s + n, 0);
  if (rest > 0) top.push(["other", rest]);

  const BAR_COLORS = [
    "rgb(var(--accent))",
    "rgb(var(--good))",
    "rgb(var(--info))",
    "rgb(var(--warn))",
    "rgb(var(--accent2))",
    "rgb(var(--bad) / 0.7)",
    "rgb(var(--accent) / 0.5)",
    "rgb(var(--good) / 0.5)",
    "rgb(var(--info) / 0.5)",
  ];

  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">{t("Wallets by chain")}</h3>
      {/* Stacked bar */}
      <div className="mb-2 flex h-3 overflow-hidden rounded-full">
        {top.map(([chain, count], i) => (
          <div
            key={chain}
            className="transition-all duration-500"
            style={{
              width: `${(count / total) * 100}%`,
              background: BAR_COLORS[i % BAR_COLORS.length],
              minWidth: count > 0 ? 4 : 0,
            }}
            title={`${CHAIN_NAMES[chain as Chain] ?? chain}: ${count}`}
          />
        ))}
      </div>
      {/* Legend */}
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {top.map(([chain, count], i) => (
          <div key={chain} className="flex items-center gap-1.5 text-[11px]">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: BAR_COLORS[i % BAR_COLORS.length] }} />
            <span className="text-muted">{CHAIN_NAMES[chain as Chain] ?? chain}</span>
            <span className="tabular-nums font-medium">{count}</span>
            <span className="text-muted">({Math.round((count / total) * 100)}%)</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Score tier breakdown ── */
const TIERS = [
  { label: "Elite (90+)", min: 90, max: 100, tone: "bg-good" },
  { label: "Strong (70–89)", min: 70, max: 89, tone: "bg-accent" },
  { label: "Medium (50–69)", min: 50, max: 69, tone: "bg-info" },
  { label: "Weak (30–49)", min: 30, max: 49, tone: "bg-warn" },
  { label: "Low (<30)", min: 0, max: 29, tone: "bg-bad/60" },
] as const;

export function ScoreTiers({ tiers }: { tiers: { label: string; count: number; tone: string }[] }) {
  const t = useT();
  const total = tiers.reduce((s, tier) => s + tier.count, 0);
  if (total === 0) return <p className="text-sm text-muted">{t("No scored wallets yet.")}</p>;

  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">{t("Score distribution")}</h3>
      <div className="space-y-1.5">
        {tiers.map((tier) => {
          const pct = total > 0 ? (tier.count / total) * 100 : 0;
          return (
            <div key={tier.label} className="flex items-center gap-2">
              <span className="w-28 text-xs text-muted">{tier.label}</span>
              <div className="flex-1 rounded-full bg-raised/60 h-2.5 overflow-hidden">
                <div
                  className={`h-full rounded-full ${tier.tone} transition-all duration-700`}
                  style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }}
                />
              </div>
              <span className="w-10 text-right text-xs tabular-nums font-medium">{tier.count}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export { TIERS as SCORE_TIERS };

/* ── Coverage metrics mini-grid ── */
export function CoverageGrid({ items }: { items: { label: string; value: string; hint?: string; tone?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="rounded-xl border border-line/50 bg-raised/40 px-3 py-2 transition-colors hover:border-accent/30">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">{item.label}</div>
          <div className={`text-lg font-bold tabular-nums ${item.tone ?? ""}`}>{item.value}</div>
          {item.hint ? <div className="text-[10px] text-muted">{item.hint}</div> : null}
        </div>
      ))}
    </div>
  );
}
