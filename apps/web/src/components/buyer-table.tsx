"use client";

import { ActivityBadge } from "./activity-badge";
import Link from "next/link";
import { useState } from "react";
import { shortAddress, type TokenIdentity, type ActivityStatus, type TokenVerdict, type Trail } from "@smia/shared";
import type { BuyerView } from "@/lib/token-analysis";
import { formatDateTime } from "@/lib/format";
import { VERDICT, pct } from "./buyer-results";
import { Badge } from "./ui";
import { TokenLabel } from "./token-label";
import { T } from "@/components/t";

type Key = "verdict" | "rank" | "roi" | "pnl" | "time" | "size" | "wins";
const ORDER: Record<TokenVerdict, number> = { winner: 0, gain: 1, holding: 2, loss: 3, unknown: 4 };
const value: Record<Key, (v: BuyerView) => number> = {
  verdict: (v) => -ORDER[v.here?.verdict ?? "unknown"] * 1000 - (v.buyer.rank ?? 999),
  rank: (v) => -(v.buyer.rank ?? 999),
  roi: (v) => v.here?.roiPct ?? -1e12,
  pnl: (v) => v.here?.pnlSol ?? -1e12,
  time: (v) => -Date.parse(v.buyer.firstBuyAt),
  size: (v) => v.buyer.quoteAmount ?? -1,
  wins: (v) => v.otherWins.length,
};

/** The early buyers, sortable by any column and filterable. */
export function BuyerTable({ holders, views, tokens, dev, trails, repeatOperators, activity, entryCaps }: { holders?: Record<string, number | null>; entryCaps?: Record<string, number>; views: BuyerView[]; tokens: ReadonlyMap<string, TokenIdentity>; dev?: string | null; trails?: ReadonlyMap<string, Trail>; repeatOperators?: ReadonlySet<string>; activity?: Record<string, ActivityStatus> }) {
  const [sort, setSort] = useState<{ key: Key; flip: boolean }>({ key: "verdict", flip: false });
  const [filter, setFilter] = useState<TokenVerdict | "all">("all");
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const rows = views
    .filter((v) => (filter === "all" || (v.here?.verdict ?? "unknown") === filter) && (!q || v.buyer.walletAddress.toLowerCase().includes(q)))
    .sort((a, b) => (value[sort.key](b) - value[sort.key](a)) * (sort.flip ? -1 : 1));
  const maxRoi = Math.max(1, ...views.map((v) => Math.abs(v.here?.roiPct ?? 0)));
  const head = (key: Key, text: string) => (
    <button type="button" className="font-semibold hover:text-accent" onClick={() => setSort((s) => ({ key, flip: s.key === key ? !s.flip : false }))}>
      {text}{sort.key === key ? (sort.flip ? " ↑" : " ↓") : ""}
    </button>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1 text-sm">
        {(["all", ...Object.keys(VERDICT)] as (TokenVerdict | "all")[]).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} className={`btn ${filter === f ? "btn-primary" : ""}`} onClick={() => setFilter(f)}>{f === "all" ? <T s={"All"} /> : VERDICT[f].text}</button>
        ))}
        <input className="input w-44" type="search" placeholder="Find a wallet" aria-label="Find a wallet in the table" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="text-xs text-muted">{rows.length} of {views.length}</span>
      </div>
      <div className="max-h-[34rem] overflow-auto">
        <table className="w-full min-w-[52rem] text-sm">
          <thead className="sticky top-0 bg-panel"><tr>
            <th className="th">{head("rank", "Buyer #")}</th><th className="th"><T s={"Wallet"} /></th><th className="th">{head("time", "First buy")} · {head("size", "size")}</th>
            <th className="th">{head("verdict", "Result")} · {head("roi", "%")} · {head("pnl", "SOL")}</th><th className="th">{head("wins", "Also won on")}</th>
          </tr></thead>
          <tbody>
            {rows.map(({ buyer, walletId, analyzed, here, otherWins, tier }) => {
              const v = VERDICT[here?.verdict ?? "unknown"];
              const roi = here?.roiPct ?? null;
              return (
                <tr key={buyer.id} className="border-t border-line align-top">
                  <td className="td tabular-nums">{buyer.rank}</td>
                  <td className="td">
                    {walletId ? <Link href={`/wallets/${walletId}`} className="font-mono underline">{shortAddress(buyer.walletAddress, 5, 5)}</Link> : <span className="font-mono">{shortAddress(buyer.walletAddress, 5, 5)}</span>}
                    {holders && buyer.walletAddress in holders ? <> <Badge tone="accent"><T s={"big holder"} />{holders[buyer.walletAddress] === null ? "" : ` ${holders[buyer.walletAddress]}%`}</Badge></> : null}
                    {dev === buyer.walletAddress ? <> <Badge tone="warn">★ DEV</Badge></> : null}
                    {tier === "qualified" || tier === "elite" ? <> <Badge tone="good">{tier}</Badge></> : null}
                    {otherWins.length && here?.verdict === "winner" ? <> <Badge tone="accent"><T s={"repeat winner"} /></Badge></> : null}
                    {!otherWins.length && here?.verdict === "winner" ? (
                      repeatOperators?.has(buyer.walletAddress)
                        ? <> <Badge tone="info" title="This wallet has one win, but the main wallet behind it and the wallets it paid won on several tokens"><T s={"same owner? won repeatedly"} /></Badge></>
                        : <> <Badge tone="warn" title="A single win can easily be chance, even for a very early buy"><T s={"one win: may be luck"} /></Badge></>
                    ) : null}
                    {activity?.[buyer.walletAddress] ? <> <ActivityBadge status={activity[buyer.walletAddress]} /></> : null}
                    {trails?.has(buyer.walletAddress) ? (
                      <div className="mt-1 whitespace-nowrap text-xs text-muted">
                        ← <Link className="font-mono underline" href={`/search?q=${trails.get(buyer.walletAddress)!.main}`}>{shortAddress(trails.get(buyer.walletAddress)!.main, 4, 4)}</Link> paid {trails.get(buyer.walletAddress)!.sol.toFixed(2)} SOL
                      </div>
                    ) : null}
                  </td>
                  <td className="td whitespace-nowrap text-xs">
                    <a className="underline" href={buyer.signature.startsWith("synthetic-") ? undefined : `https://solscan.io/tx/${encodeURIComponent(buyer.signature)}`} target="_blank" rel="noreferrer">{formatDateTime(buyer.firstBuyAt)}</a>
                    {buyer.quoteAmount != null ? <div className="text-muted">{Number(buyer.quoteAmount.toFixed(3))} {buyer.quoteKind}</div> : null}
                    {entryCaps?.[buyer.id] ? <div title="Estimated from the price paid and total supply; SOL at today’s price">mcap ≈ ${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(entryCaps[buyer.id]!)}</div> : null}
                  </td>
                  <td className="td">
                    {analyzed ? <Badge tone={v.tone}>{v.text}</Badge> : <Badge tone="neutral"><T s={"not analyzed yet"} /></Badge>}
                    {roi != null ? <span className="ml-1 tabular-nums">{pct(roi)}</span> : null}
                    {here?.pnlSol != null ? <span className="ml-1 text-xs text-muted">{here.pnlSol >= 0 ? "+" : ""}{here.pnlSol.toFixed(2)} SOL</span> : null}
                    {roi != null ? <div className="mt-1 h-1.5 w-32 overflow-hidden rounded-full bg-raised" aria-hidden><div className={`h-full ${roi >= 0 ? "bg-good" : "bg-bad"}`} style={{ width: `${(Math.abs(roi) / maxRoi) * 100}%` }} /></div> : null}
                  </td>
                  <td className="td">
                    {otherWins.length ? (
                      <ul className="space-y-1">
                        {otherWins.slice(0, 3).map((r) => <li key={r.mint} className="flex items-center gap-2"><TokenLabel mint={r.mint} tokens={tokens} compact /><span className="text-xs text-good">{pct(r.roiPct)}</span></li>)}
                        {otherWins.length > 3 ? <li className="text-xs text-muted">+{otherWins.length - 3} more</li> : null}
                      </ul>
                    ) : <span className="text-xs text-muted">{analyzed ? "none found" : "—"}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
