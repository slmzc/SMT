import Link from "next/link";
import { CHAIN_NAMES, GRADE_TEXT, nativeSymbol, type TraderGrade } from "@smia/shared";
import type { EvmChainWinners, EvmWinnerRow } from "@/lib/evm-winners";
import { EVM_LISTED } from "@/lib/evm-winners";
import { ActivityBadge } from "./activity-badge";
import { ChainMark, ChainTag } from "./chain-tag";
import { TokenCard } from "./token-card";
import { Badge } from "./ui";
import { WinnerMap } from "./winner-map";
import { T } from "@/components/t";

const TONE: Record<TraderGrade, "good" | "info" | "neutral" | "bad"> = { consistent: "good", repeat: "good", single: "info", "fast-bot": "bad", "net-loss": "bad", thin: "neutral" };
const signed = (n: number, digits: number) => `${n >= 0 ? "+" : ""}${n.toFixed(digits)}`;

export type EvmSort = "sol" | "wins" | "roi";

/** One EVM chain's winning wallets. "sol" sorting means the chain's own coin here. */
export function EvmWinnerSection({ data, sort, hideBots }: { data: EvmChainWinners; sort: EvmSort; hideBots: boolean }) {
  const coin = nativeSymbol(data.chain);
  const net = (r: EvmWinnerRow) => r.netNative ?? -Infinity;
  const best = (r: EvmWinnerRow) => r.wins[0]!.roiPct ?? 0;
  const by: Record<EvmSort, (a: EvmWinnerRow, b: EvmWinnerRow) => number> = {
    sol: (a, b) => net(b) - net(a) || (b.netUsd ?? 0) - (a.netUsd ?? 0),
    wins: (a, b) => b.wins.length - a.wins.length || net(b) - net(a),
    roi: (a, b) => best(b) - best(a) || net(b) - net(a),
  };
  // Only the rows that were named and checked for activity are listed.
  const rows = data.rows.slice(0, EVM_LISTED).filter((r) => !hideBots || r.record.grade !== "fast-bot").sort((a, b) => by[sort](a, b) || a.address.localeCompare(b.address));
  const links = rows.flatMap((r) => r.wins.map((w) => ({ wallet: r.address, walletId: r.walletId, walletLabel: r.label, mint: w.mint, tokenLabel: data.names.get(w.mint)?.symbol ?? `${w.mint.slice(0, 6)}…`, logoUrl: data.names.get(w.mint)?.logoUrl ?? null, roi: w.roiPct })));
  return (
    <section className="card card-pad space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold"><ChainMark chain={data.chain} size={16} />{CHAIN_NAMES[data.chain]}</h2>
        <ChainTag chain={data.chain} />
        <Badge>{rows.length} wallets with wins</Badge>
        <span className="text-xs text-muted">{data.checked} wallets checked</span>
      </div>
      {data.failed ? <p className="text-sm text-muted"><T s={"This chain’s wallets could not be read."} /></p> : rows.length === 0 ? (
        <p className="text-sm text-muted"><T s={"No winning wallet yet on this chain. Open an EVM token, use “Check results of the first 5 buyers”, or add a wallet and refresh its trade history."} /></p>
      ) : (
        <>
          <details>
            <summary className="cursor-pointer text-sm font-medium"><T s={"Who won on what"} /></summary>
            <div className="mt-2"><WinnerMap links={links} chainName={CHAIN_NAMES[data.chain]} /></div>
          </details>
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.address} className="py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Link className="font-mono font-semibold underline" href={`/wallets/${r.walletId}`}>{r.label}</Link>
                  <Badge tone={r.wins.length > 1 ? "good" : "neutral"}>{r.wins.length} token{r.wins.length > 1 ? "s" : ""} won</Badge>
                  <Badge tone={TONE[r.record.grade]} title={GRADE_TEXT[r.record.grade].help}>{GRADE_TEXT[r.record.grade].label}</Badge>
                  <ActivityBadge status={data.activity.get(r.address)} />
                  <Link className="text-xs underline" href={`/entity/${r.address}?chain=${data.chain}`}><T s={"profile"} /></Link>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {r.record.closed} closed token(s){r.record.winRate !== null ? ` · ${Math.round(r.record.winRate)}% ended higher` : ""}
                  {r.netNative !== null ? ` · net ${signed(r.netNative, 4)} ${coin}` : ""}
                  {r.netUsd !== null ? ` · net ${signed(r.netUsd, 2)} USD (stablecoins)` : ""}
                </p>
                <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {r.wins.slice(0, 9).map((w) => (
                    <li key={w.mint} className="flex items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-2 text-sm">
                      <TokenCard chain={data.chain} address={w.mint} identity={data.names.get(w.mint)} />
                      {w.roiPct !== null ? <span className="shrink-0 font-semibold tabular-nums text-good">+{Math.round(w.roiPct)}%</span> : null}
                    </li>
                  ))}
                </ul>
                {r.wins.length > 9 ? <p className="mt-1 text-xs text-muted">{r.wins.length - 9} more on its profile.</p> : null}
              </li>
            ))}
          </ul>
          {data.rows.length > EVM_LISTED ? <p className="text-xs text-muted">{data.rows.length - EVM_LISTED} more winning wallets not listed.</p> : null}
        </>
      )}
    </section>
  );
}
