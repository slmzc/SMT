import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GRADE_TEXT, explorerUrl, isValidAddress, shortAddress } from "@smia/shared";
import { CopyButton } from "@/components/copy-button";
import { ExpandGraph } from "@/components/expand-graph";
import { TokenLabel } from "@/components/token-label";
import { Badge, Notice, PageHeader, Stat } from "@/components/ui";
import { TradeTimeline } from "@/components/viz/trade-timeline";
import { VERDICT, pct } from "@/components/buyer-results";
import { SCORE_TEXT } from "@/lib/score-text";
import { loadEntity } from "@/lib/entity";
import { formatAmount, formatDateTime } from "@/lib/format";
import { ago } from "@/lib/lang";
import { getT } from "@/lib/lang-server";
import { nameEntityAction } from "./actions";

export const metadata: Metadata = { title: "Profile" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const usd = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 100_000 ? "compact" : "standard", maximumFractionDigits: n >= 100 ? 1 : 2 }).format(n)}`);

export default async function EntityPage({ params }: { params: Promise<{ address: string }> }) {
  const address = decodeURIComponent((await params).address);
  if (!isValidAddress("solana", address)) notFound();
  const t = await getT();
  const e = await loadEntity(address);
  const r = e.record;
  const walletLink = (a: string) => <Link className="font-mono underline" href={`/entity/${a}`}>{e.lookup.get(a)?.displayLabel ?? shortAddress(a, 5, 5)}</Link>;
  const maxHour = Math.max(1, ...e.hours);

  return (
    <>
      <PageHeader
        title={e.label ?? shortAddress(e.main, 6, 6)}
        subtitle={<span className="break-all font-mono text-xs">{e.main} <CopyButton value={e.main} label={t("Copy address")} /></span>}
        actions={<a className="btn" href={explorerUrl("solana", e.main)} target="_blank" rel="noopener noreferrer">{t("Open in explorer")} ↗</a>}
      />
      <div className="min-w-0 space-y-4 [&>*]:min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          {e.grouped ? <Badge tone="accent">{t("{n} wallets seen as one", { n: e.members.length + e.hidden })}</Badge> : <Badge>{t("single wallet")}</Badge>}
          <Badge title={GRADE_TEXT[r.grade].help}>{t(GRADE_TEXT[r.grade].label)}</Badge>
          {e.trades[0] ? <span className="text-xs text-muted">{t("last trade")} {formatDateTime(e.trades[0].blockTime)} ({ago(t, e.trades[0].blockTime)})</span> : null}
          <form action={nameEntityAction} className="ml-auto flex gap-1">
            <input type="hidden" name="address" value={e.main} />
            <input className="input w-44" name="label" maxLength={80} defaultValue={e.label ?? ""} placeholder={t("Give it a name")} aria-label={t("Give it a name")} />
            <button type="submit" className="btn">{t("Save")}</button>
          </form>
        </div>
        {address !== e.main ? <Notice tone="neutral" title={t("Shown under its likely main wallet")}>{t("You opened")} {walletLink(address)}. {t("It was paid by this main wallet before it traded. This is an inference from transfers, not proof of one owner.")}</Notice> : null}

        <section aria-label={t("Summary")} className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label={t("Holdings now")} value={usd(e.totalUsd)} hint={e.balancesRead ? `${e.sol === null ? "—" : formatAmount(e.sol, 2)} SOL · ${t("{n} unpriced", { n: e.unpriced })}` : t("balances not read")} />
          <Stat label={t("Realized result")} value={r.netSol === null ? "—" : <span className={r.netSol >= 0 ? "text-good" : "text-bad"}>{r.netSol >= 0 ? "+" : ""}{formatAmount(r.netSol, 2)} SOL</span>} hint={t("closed trades, before fees")} />
          <Stat label={t("Ended higher")} value={r.winRate === null ? "—" : `${Math.round(r.winRate)}%`} hint={t("{wins} large wins in {n} closed", { wins: r.wins, n: r.closed })} />
          <Stat label={t("Typical hold")} value={r.medianHoldMinutes === null ? "—" : r.medianHoldMinutes < 90 ? `${Math.round(r.medianHoldMinutes)} min` : `${(r.medianHoldMinutes / 60).toFixed(1)} h`} />
          <Stat label={t("Measured after signals")} value={e.measured.measured ? `${e.measured.up} / ${e.measured.measured}` : "—"} hint={t(SCORE_TEXT[e.measured.verdict])} />
        </section>

        {e.grouped ? (
          <section className="card card-pad text-sm" aria-labelledby="mem-h">
            <h2 id="mem-h" className="mb-1 font-semibold">{t("Wallets in this profile")}</h2>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {e.members.map((a) => <li key={a}>{walletLink(a)} {a === e.main ? <Badge tone="info">main</Badge> : null} <span className="text-xs text-muted">{t("{n} trades", { n: e.tradesByWallet.get(a)!.length })}</span></li>)}
            </ul>
            {e.hidden ? <p className="text-xs text-muted">{t("{n} more wallets are not included in the figures.", { n: e.hidden })}</p> : null}
          </section>
        ) : null}

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 [&>*]:min-w-0">
          <section className="card card-pad space-y-2" aria-labelledby="hold-h">
            <h2 id="hold-h" className="font-semibold">{t("Token holdings")}</h2>
            {e.holdings.length === 0 ? <p className="text-sm text-muted">{e.balancesRead ? t("No tokens held.") : t("Balances were not read: no live provider, or today’s budget is used up.")}</p> : (
              <div className="max-h-96 overflow-auto"><table className="w-full text-sm">
                <thead className="sticky top-0 bg-panel text-left text-muted"><tr><th className="th">Token</th><th className="th">{t("Amount")}</th><th className="th">{t("Value")}</th></tr></thead>
                <tbody>{e.holdings.map((h) => <tr key={h.mint} className="border-t border-line"><td className="td"><TokenLabel mint={h.mint} tokens={e.names} compact /></td><td className="td tabular-nums">{formatAmount(h.amount, 2)}</td><td className="td tabular-nums">{usd(h.valueUsd)}</td></tr>)}</tbody>
              </table></div>
            )}
            {e.otherHoldings > 0 ? <p className="text-xs text-muted">{t("{n} smaller or unpriced tokens not listed.", { n: e.otherHoldings })}</p> : null}
          </section>

          <section className="card card-pad space-y-2" aria-labelledby="cp-h">
            <h2 id="cp-h" className="font-semibold">{t("Who it exchanges money with")}</h2>
            {e.counterparties.length === 0 ? <p className="text-sm text-muted">{t("No stored transfers. Trace the wallet on its wallet page first.")}</p> : (
              <div className="max-h-96 overflow-auto"><table className="w-full text-sm">
                <thead className="sticky top-0 bg-panel text-left text-muted"><tr><th className="th">{t("Address")}</th><th className="th">{t("Sent to it")}</th><th className="th">{t("Received")}</th></tr></thead>
                <tbody>{e.counterparties.map((c) => (
                  <tr key={c.address} className="border-t border-line">
                    <td className="td"><Link className="font-mono underline" href={`/entity/${c.address}`}>{c.service?.label ?? c.label ?? shortAddress(c.address, 5, 5)}</Link> {c.service ? <Badge tone="warn">{c.service.kind}</Badge> : null}</td>
                    <td className="td tabular-nums">{c.out ? `${formatAmount(c.out, 2)} SOL` : "—"}</td>
                    <td className="td tabular-nums">{c.in ? `${formatAmount(c.in, 2)} SOL` : "—"}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        </div>

        <section className="card card-pad space-y-2" aria-labelledby="gr-h">
          <h2 id="gr-h" className="font-semibold">{t("Connection map")}</h2>
          <ExpandGraph root={e.main} />
        </section>

        <section className="card card-pad space-y-2" aria-labelledby="res-h">
          <h2 id="res-h" className="font-semibold">{t("Results by token")}</h2>
          {e.results.length === 0 ? <p className="text-sm text-muted">{t("No trades loaded. Load history on the wallet page.")}</p> : (
            <div className="max-h-96 overflow-auto"><table className="w-full text-sm">
              <thead className="sticky top-0 bg-panel text-left text-muted"><tr><th className="th">Token</th><th className="th">{t("Result")}</th><th className="th">%</th><th className="th">SOL</th><th className="th">Wallet</th></tr></thead>
              <tbody>{e.results.slice(0, 60).map((x) => (
                <tr key={`${x.wallet}${x.mint}`} className="border-t border-line">
                  <td className="td"><TokenLabel mint={x.mint} tokens={e.names} compact /></td>
                  <td className="td">{t(VERDICT[x.verdict].text)}</td>
                  <td className="td tabular-nums">{pct(x.roiPct)}</td>
                  <td className="td tabular-nums">{x.pnlSol === null ? "—" : formatAmount(x.pnlSol, 2)}</td>
                  <td className="td">{walletLink(x.wallet)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>

        {e.trades.length ? (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3 [&>*]:min-w-0">
            <section className="card card-pad space-y-2 xl:col-span-2" aria-labelledby="tl-h">
              <h2 id="tl-h" className="font-semibold">{t("When it bought and sold")}</h2>
              <TradeTimeline title="Trades" points={e.trades.slice(0, 500).map((x) => ({ at: x.blockTime, side: x.side, sol: x.quoteKind === "SOL" ? x.quoteAmount : null, label: e.names.get(x.tokenMint)?.symbol ?? shortAddress(x.tokenMint, 4, 4), href: `/search?q=${x.tokenMint}` }))} />
            </section>
            <section className="card card-pad space-y-2" aria-labelledby="hr-h">
              <h2 id="hr-h" className="font-semibold">{t("Hours it trades (Sri Lanka time)")}</h2>
              <div className="flex h-28 items-end gap-0.5" role="img" aria-label={t("Hours it trades (Sri Lanka time)")}>
                {e.hours.map((n, h) => <div key={h} className="flex-1 rounded-t bg-accent/70" style={{ height: `${(n / maxHour) * 100}%`, minHeight: n ? 3 : 1 }} title={`${String(h).padStart(2, "0")}:00 · ${n}`} />)}
              </div>
              <div className="flex justify-between text-[11px] text-muted"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
              <p className="text-xs text-muted">{t("A habit, not an identity: many people trade at the same hours.")}</p>
            </section>
          </div>
        ) : null}
        <p className="text-xs text-muted">{t("Calculated from loaded public data, which can be partial. It is research, not advice.")}</p>
      </div>
    </>
  );
}
