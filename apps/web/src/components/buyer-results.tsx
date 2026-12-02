import Link from "next/link";
import { WINNER_RULE, shortAddress, type TokenIdentity, type TokenVerdict } from "@smia/shared";
import type { BuyerView } from "@/lib/token-analysis";
import { formatDateTime } from "@/lib/format";
import { Badge } from "./ui";
import { TokenLabel } from "./token-label";

export const VERDICT: Record<TokenVerdict, { text: string; tone: "good" | "info" | "bad" | "warn" | "neutral"; bar: string }> = {
  winner: { text: "winner", tone: "good", bar: "bg-good" },
  gain: { text: "small gain", tone: "info", bar: "bg-info" },
  loss: { text: "lost", tone: "bad", bar: "bg-bad" },
  holding: { text: "still holding", tone: "warn", bar: "bg-warn" },
  unknown: { text: "not known", tone: "neutral", bar: "bg-muted/40" },
};

export const pct = (v: number | null) => (v === null ? "" : `${v >= 0 ? "+" : ""}${Math.round(v)}%`);

export function BuyerSummary({ views }: { views: BuyerView[] }) {
  const counts = (Object.keys(VERDICT) as TokenVerdict[]).map((v) => ({ v, n: views.filter((x) => (x.here?.verdict ?? "unknown") === v).length }));
  return (
    <div>
      <div className="flex h-4 overflow-hidden rounded-full bg-raised" aria-hidden>
        {counts.map(({ v, n }) => (n ? <div key={v} className={VERDICT[v].bar} style={{ width: `${(n / views.length) * 100}%` }} /> : null))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-2 text-sm">
        {counts.map(({ v, n }) => <li key={v}><Badge tone={VERDICT[v].tone}>{n} {VERDICT[v].text}</Badge></li>)}
      </ul>
      <p className="mt-2 text-xs text-muted">
        “Winner” = sold for at least {WINNER_RULE.minRoiPct}% more than paid, gaining at least {WINNER_RULE.minSol} SOL (or ${WINNER_RULE.minUsd}). Calculated from the trades that could be loaded; fees are not included. It describes the past only.
      </p>
    </div>
  );
}

export function BuyerTable({ views, tokens }: { views: BuyerView[]; tokens: ReadonlyMap<string, TokenIdentity> }) {
  const rank: Record<TokenVerdict, number> = { winner: 0, gain: 1, holding: 2, loss: 3, unknown: 4 };
  const sorted = [...views].sort((a, b) => rank[a.here?.verdict ?? "unknown"] - rank[b.here?.verdict ?? "unknown"] || (a.buyer.rank ?? 999) - (b.buyer.rank ?? 999));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[46rem] text-sm">
        <thead><tr><th className="th">Buyer #</th><th className="th">Wallet</th><th className="th">First buy</th><th className="th">On this token</th><th className="th">Also won on</th></tr></thead>
        <tbody>
          {sorted.map(({ buyer, walletId, analyzed, here, otherWins, tier }) => {
            const v = VERDICT[here?.verdict ?? "unknown"];
            return (
              <tr key={buyer.id} className="border-t border-line align-top">
                <td className="td tabular-nums">{buyer.rank}</td>
                <td className="td">
                  {walletId ? <Link href={`/wallets/${walletId}`} className="font-mono underline">{shortAddress(buyer.walletAddress, 5, 5)}</Link> : <span className="font-mono">{shortAddress(buyer.walletAddress, 5, 5)}</span>}
                  {tier === "qualified" || tier === "elite" ? <> <Badge tone="good">{tier}</Badge></> : null}
                  {otherWins.length && here?.verdict === "winner" ? <> <Badge tone="accent">repeat winner</Badge></> : null}
                </td>
                <td className="td text-xs">
                  <a className="underline" href={buyer.signature.startsWith("synthetic-") ? undefined : `https://solscan.io/tx/${encodeURIComponent(buyer.signature)}`} target="_blank" rel="noreferrer">{formatDateTime(buyer.firstBuyAt)}</a>
                  {buyer.quoteAmount != null ? <div className="text-muted">{Number(buyer.quoteAmount.toFixed(3))} {buyer.quoteKind}</div> : null}
                </td>
                <td className="td">
                  {analyzed ? <Badge tone={v.tone}>{v.text}</Badge> : <Badge tone="neutral">not analyzed yet</Badge>}
                  {here?.roiPct != null ? <span className="ml-1 tabular-nums">{pct(here.roiPct)}</span> : null}
                  {here?.pnlSol != null ? <div className="text-xs text-muted">{here.pnlSol >= 0 ? "+" : ""}{here.pnlSol.toFixed(2)} SOL</div> : null}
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
  );
}
