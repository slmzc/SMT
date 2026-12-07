"use client";

import { useState, useMemo } from "react";
import { useT } from "@/components/lang";
import Link from "next/link";

export interface ClusterHeatmapEntry {
  clusterId: string;
  label: string;
  memberCount: number;
  coinCount: number;
  strength: number; // 0-1
  reviewStatus: string;
  chain: string;
  topCoins: string[];
}

/** Heatmap-style overview of cluster activity. */
export function ClusterHeatmap({ clusters }: { clusters: ClusterHeatmapEntry[] }) {
  const t = useT();
  const [sortBy, setSortBy] = useState<"strength" | "members" | "coins">("strength");

  const sorted = useMemo(() => {
    return [...clusters].sort((a, b) => {
      if (sortBy === "strength") return b.strength - a.strength;
      if (sortBy === "members") return b.memberCount - a.memberCount;
      return b.coinCount - a.coinCount;
    });
  }, [clusters, sortBy]);

  if (clusters.length === 0) return null;

  const maxMembers = Math.max(1, ...clusters.map((c) => c.memberCount));
  const maxCoins = Math.max(1, ...clusters.map((c) => c.coinCount));

  return (
    <div className="card card-pad space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{t("Cluster Activity Heatmap")}</h3>
        <div className="flex gap-1 text-xs">
          {(["strength", "members", "coins"] as const).map((s) => (
            <button
              key={s}
              onClick={() => setSortBy(s)}
              className={`rounded-lg px-2 py-1 transition-colors ${sortBy === s ? "bg-accent/15 text-accent font-medium" : "text-muted hover:bg-raised"}`}
            >
              {t(s === "strength" ? "Strength" : s === "members" ? "Members" : "Coins")}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {sorted.map((c) => {
          const hue = c.strength >= 0.6 ? "good" : c.strength >= 0.3 ? "warn" : "bad";
          const statusColor = c.reviewStatus === "confirmed" ? "text-good" : c.reviewStatus === "dismissed" ? "text-muted" : "text-warn";
          return (
            <Link
              key={c.clusterId}
              href={`/clusters#c-${c.clusterId}`}
              className="group relative overflow-hidden rounded-xl border border-line/40 p-3 transition-all hover:border-accent/50 hover:shadow-sm"
            >
              {/* Strength bar background */}
              <div
                className={`absolute inset-0 opacity-[0.06] bg-${hue}`}
                style={{ width: `${c.strength * 100}%` }}
              />
              <div className="relative space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{c.label}</span>
                  <span className={`text-[10px] font-medium ${statusColor}`}>
                    {c.reviewStatus}
                  </span>
                </div>

                {/* Metrics row */}
                <div className="flex gap-3 text-[10px] text-muted">
                  <span title={t("Members")}>
                    <span className="font-medium text-fg">{c.memberCount}</span> {t("wallets")}
                  </span>
                  <span title={t("Shared tokens")}>
                    <span className="font-medium text-fg">{c.coinCount}</span> {t("coins")}
                  </span>
                </div>

                {/* Strength meter */}
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 rounded-full bg-line/30 overflow-hidden">
                    <div
                      className={`h-full rounded-full bg-${hue} transition-all`}
                      style={{ width: `${Math.max(5, c.strength * 100)}%` }}
                    />
                  </div>
                  <span className="text-[10px] tabular-nums text-muted">{(c.strength * 100).toFixed(0)}%</span>
                </div>

                {/* Top coins */}
                {c.topCoins.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {c.topCoins.slice(0, 4).map((coin) => (
                      <span key={coin} className="rounded-md bg-raised px-1.5 py-0.5 text-[9px] text-muted">{coin}</span>
                    ))}
                    {c.topCoins.length > 4 && <span className="text-[9px] text-muted">+{c.topCoins.length - 4}</span>}
                  </div>
                )}
              </div>
            </Link>
          );
        })}
      </div>

      {/* Legend */}
      <div className="flex gap-4 text-[10px] text-muted">
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-good" /> {t("Strong")} (≥60%)</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-warn" /> {t("Moderate")} (30-60%)</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-bad" /> {t("Weak")} (&lt;30%)</span>
      </div>
    </div>
  );
}
