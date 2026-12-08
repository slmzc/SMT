"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { TokenCard } from "@/components/token-card";
import { ChainTag } from "@/components/chain-tag";
import { useT } from "@/components/lang";
import type { TokenIdentity, Chain } from "@smia/shared";
import type { ScreenerSortField, SortDir } from "@/lib/screener";

export interface ScreenerRowView {
  id: string;
  chain: Chain;
  address: string;
  identity: TokenIdentity;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  fdvUsd: number | null;
  earlyBuyerCount: number;
  ageDays: number;
  intakeCount: number;
}

interface Props {
  rows: ScreenerRowView[];
  sort: ScreenerSortField;
  dir: SortDir;
}

function fmt(n: number | null, prefix = "$"): string {
  if (n == null) return "—";
  if (n >= 1_000_000_000) return `${prefix}${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${prefix}${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${prefix}${(n / 1_000).toFixed(1)}K`;
  if (n >= 1) return `${prefix}${n.toFixed(2)}`;
  if (n >= 0.0001) return `${prefix}${n.toFixed(4)}`;
  return `${prefix}${n.toExponential(2)}`;
}

export function ScreenerTable({ rows, sort, dir }: Props) {
  const t = useT();
  const router = useRouter();
  const sp = useSearchParams();

  function toggleSort(field: ScreenerSortField) {
    const params = new URLSearchParams(sp.toString());
    if (sort === field) {
      params.set("dir", dir === "desc" ? "asc" : "desc");
    } else {
      params.set("sort", field);
      params.set("dir", "desc");
    }
    router.push(`/screener?${params.toString()}`);
  }

  function sortIcon(field: ScreenerSortField) {
    if (sort !== field) return <span className="text-muted/40 ml-0.5">⇅</span>;
    return <span className="text-accent ml-0.5">{dir === "desc" ? "↓" : "↑"}</span>;
  }

  const cols: { field: ScreenerSortField; label: string; align?: "right"; hideOnMd?: boolean }[] = [
    { field: "priceUsd", label: "Price", align: "right" },
    { field: "marketCapUsd", label: "Market Cap", align: "right" },
    { field: "fdvUsd", label: "FDV", align: "right", hideOnMd: true },
    { field: "liquidityUsd", label: "Liquidity", align: "right" },
    { field: "volume24hUsd", label: "Volume 24h", align: "right" },
    { field: "earlyBuyerCount", label: "Early Buyers", align: "right" },
    { field: "ageDays", label: "Age", align: "right" },
    { field: "intakeCount", label: "Intakes", align: "right", hideOnMd: true },
  ];

  return (
    <>
      {/* Desktop table */}
      <div className="hidden md:block overflow-x-auto rounded-2xl border border-line/60">
        <table className="w-full min-w-[70rem] text-left text-xs">
          <thead className="bg-raised/80 text-muted">
            <tr>
              <th className="px-3 py-2.5 font-medium">{t("Token")}</th>
              <th className="px-3 py-2.5 font-medium">{t("Chain")}</th>
              {cols.map((c) => (
                <th
                  key={c.field}
                  className={`px-3 py-2.5 font-medium cursor-pointer select-none transition-colors hover:text-fg ${c.align === "right" ? "text-right" : ""} ${c.hideOnMd ? "hidden lg:table-cell" : ""}`}
                  onClick={() => toggleSort(c.field)}
                >
                  <span className="inline-flex items-center gap-0.5">
                    {t(c.label)}{sortIcon(c.field)}
                  </span>
                </th>
              ))}
              <th className="px-3 py-2.5 text-right font-medium">{t("Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="group border-t border-line/40 transition-colors hover:bg-raised/30">
                <td className="px-3 py-2.5">
                  <TokenCard chain={r.chain} address={r.address} identity={r.identity} href={`/tokens/${r.id}`} showChain={false} />
                </td>
                <td className="px-3 py-2.5"><ChainTag chain={r.chain} /></td>
                <td className="px-3 py-2.5 tabular-nums text-right">{fmt(r.priceUsd)}</td>
                <td className="px-3 py-2.5 tabular-nums text-right">
                  <span className={capColor(r.marketCapUsd)}>{fmt(r.marketCapUsd)}</span>
                </td>
                <td className="hidden lg:table-cell px-3 py-2.5 tabular-nums text-right text-muted">
                  {fmt(r.fdvUsd)}
                </td>
                <td className="px-3 py-2.5 tabular-nums text-right">
                  <span className={liqColor(r.liquidityUsd)}>{fmt(r.liquidityUsd)}</span>
                </td>
                <td className="px-3 py-2.5 tabular-nums text-right">{fmt(r.volume24hUsd)}</td>
                <td className="px-3 py-2.5 tabular-nums text-right">
                  <span className={r.earlyBuyerCount >= 5 ? "text-accent font-medium" : ""}>{r.earlyBuyerCount}</span>
                </td>
                <td className="px-3 py-2.5 tabular-nums text-right whitespace-nowrap">
                  {r.ageDays < 1 ? "<1d" : `${r.ageDays}d`}
                </td>
                <td className="hidden lg:table-cell px-3 py-2.5 tabular-nums text-right">
                  <span className={r.intakeCount >= 3 ? "text-accent font-medium" : "text-muted"}>{r.intakeCount}</span>
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  <span className="inline-flex gap-1.5">
                    <Link href={`/tokens/${r.id}`} className="rounded-lg border border-accent/30 bg-accent/8 px-2 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent/15" title={t("View details")}>
                      {t("Detail")}
                    </Link>
                    <Link href={`/wallets?q=${encodeURIComponent(r.identity?.symbol ?? r.address)}`} className="rounded-lg border border-line/60 px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-accent/30 hover:text-accent" title={t("Find wallets holding this token")}>
                      {t("Wallets")}
                    </Link>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile card layout */}
      <div className="md:hidden space-y-3">
        {rows.map((r) => (
          <div key={r.id} className="card card-pad space-y-3">
            {/* Header: token + chain */}
            <div className="flex items-center justify-between gap-2">
              <TokenCard chain={r.chain} address={r.address} identity={r.identity} href={`/tokens/${r.id}`} showChain={false} />
              <ChainTag chain={r.chain} />
            </div>

            {/* Stats grid */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <MobileStat label={t("Price")} value={fmt(r.priceUsd)} />
              <MobileStat label={t("MCap")} value={fmt(r.marketCapUsd)} color={capColor(r.marketCapUsd)} />
              <MobileStat label={t("Liq")} value={fmt(r.liquidityUsd)} color={liqColor(r.liquidityUsd)} />
              <MobileStat label={t("Vol 24h")} value={fmt(r.volume24hUsd)} />
              <MobileStat label={t("Buyers")} value={String(r.earlyBuyerCount)} color={r.earlyBuyerCount >= 5 ? "text-accent font-medium" : ""} />
              <MobileStat label={t("Age")} value={r.ageDays < 1 ? "<1d" : `${r.ageDays}d`} />
            </div>

            {/* Actions */}
            <div className="flex gap-2 pt-1 border-t border-line/30">
              <Link href={`/tokens/${r.id}`} className="btn btn-primary text-xs flex-1 text-center">
                {t("View Details")}
              </Link>
              <Link href={`/wallets?q=${encodeURIComponent(r.identity?.symbol ?? r.address)}`} className="btn btn-ghost text-xs flex-1 text-center">
                {t("Find Wallets")}
              </Link>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/** Compact stat cell for mobile card view. */
function MobileStat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-lg bg-raised/40 px-2 py-1.5">
      <div className="text-[10px] text-muted uppercase tracking-wider">{label}</div>
      <div className={`tabular-nums font-medium ${color ?? ""}`}>{value}</div>
    </div>
  );
}

/** Color-code market cap tiers. */
function capColor(v: number | null): string {
  if (v == null) return "text-muted";
  if (v >= 10_000_000) return "text-good font-medium";
  if (v >= 1_000_000) return "text-fg";
  if (v >= 100_000) return "text-warn";
  return "text-muted";
}

/** Color-code liquidity depth. */
function liqColor(v: number | null): string {
  if (v == null) return "text-muted";
  if (v >= 100_000) return "text-good";
  if (v >= 10_000) return "text-fg";
  return "text-warn";
}
