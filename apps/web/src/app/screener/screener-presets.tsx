"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useT } from "@/components/lang";

interface Preset {
  label: string;
  icon: string;
  params: Record<string, string>;
  hint: string;
}

const PRESETS: Preset[] = [
  { label: "New Tokens", icon: "🆕", params: { maxAge: "7", sort: "ageDays", dir: "asc" }, hint: "< 7 days old" },
  { label: "High Liquidity", icon: "💧", params: { minLiq: "100000", sort: "liquidityUsd", dir: "desc" }, hint: "> $100K liquidity" },
  { label: "Many Buyers", icon: "👥", params: { minBuyers: "5", sort: "earlyBuyerCount", dir: "desc" }, hint: "5+ early buyers" },
  { label: "Micro Cap", icon: "🔬", params: { maxMcap: "1000000", sort: "marketCapUsd", dir: "desc" }, hint: "< $1M market cap" },
  { label: "High Volume", icon: "📊", params: { minVol: "50000", sort: "volume24hUsd", dir: "desc" }, hint: "> $50K volume" },
  { label: "Top MCap", icon: "🏆", params: { minMcap: "10000000", sort: "marketCapUsd", dir: "desc" }, hint: "> $10M market cap" },
];

export function ScreenerPresets() {
  const t = useT();
  const sp = useSearchParams();

  function isActive(preset: Preset): boolean {
    return Object.entries(preset.params).every(([k, v]) => sp.get(k) === v);
  }

  return (
    <div className="flex flex-wrap gap-2">
      <span className="self-center text-xs font-medium text-muted mr-1">{t("Quick")}:</span>
      {PRESETS.map((p) => {
        const active = isActive(p);
        const href = active ? "/screener" : `/screener?${new URLSearchParams(p.params).toString()}`;
        return (
          <Link
            key={p.label}
            href={href}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all ${
              active
                ? "border-accent/40 bg-accent/12 text-accent shadow-sm"
                : "border-line/60 bg-raised/40 text-muted hover:border-accent/30 hover:text-fg hover:bg-raised/60"
            }`}
            title={t(p.hint)}
          >
            <span>{p.icon}</span>
            <span>{t(p.label)}</span>
          </Link>
        );
      })}
    </div>
  );
}
