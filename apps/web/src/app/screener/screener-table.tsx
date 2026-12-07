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

  const cols: { field: ScreenerSortField; label: string; align?: "right" }[] = [
    { field: "priceUsd", label: "Price", align: "right" },
    { field: "marketCapUsd", label: "Market Cap", align: "right" },
    { field: "liquidityUsd", label: "Liquidity", align: "right" },
    { field: "volume24hUsd", label: "Volume 24h", align: "right" },
    { field: "earlyBuyerCount", label: "Early Buyers", align: "right" },
    { field: "ageDays", label: "Age", align: "right" },
  ];

  return (
    <div className="overflow-x-auto rounded-2xl border border-line/60">
      <table className="w-full min-w-[60rem] text-left text-xs">
        <thead className="bg-raised/80 text-muted">
          <tr>
            <th className="px-3 py-2.5 font-medium">{t("Token")}</th>
            <th className="px-3 py-2.5 font-medium">{t("Chain")}</th>
            {cols.map((c) => (
              <th
                key={c.field}
                className={`px-3 py-2.5 font-medium cursor-pointer select-none transition-colors hover:text-fg ${c.align === "right" ? "text-right" : ""}`}
                onClick={() => toggleSort(c.field)}
              >
                <span className="inline-flex items-center gap-0.5">
                  {t(c.label)}{sortIcon(c.field)}
                </span>
              </th>
            ))}
            <th className="px-3 py-2.5" />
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
              <td className="px-3 py-2.5">
                <Link href={`/tokens/${r.id}`} className="text-accent opacity-0 transition-opacity group-hover:opacity-100 hover:underline">→</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
