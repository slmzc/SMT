import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { exploreHref, EVM_CHAINS, GRADE_TEXT, explorerUrl, isValidAddress, normalizeAddress, shortAddress, type EvmChain } from "@smia/shared";
import { EvmProfile } from "@/components/evm-profile";
import { getRepository } from "@/lib/repository";
import { ActivityBadge } from "@/components/activity-badge";
import { CopyButton } from "@/components/copy-button";
import { Identicon } from "@/components/identicon";
import { MovedFinder } from "@/components/moved-finder";
import { OperatorList } from "@/components/operator-list";
import { QuickAdd } from "@/components/quick-add";
import { ReloadForm } from "@/components/reload-form";
import { RefreshHistoryForm } from "@/components/refresh-history-form";
import { WatchMainButton } from "@/components/watch-main-button";
import { PnlChart } from "@/components/viz/pnl-chart";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { ExpandGraph } from "@/components/expand-graph";
import { TokenLabel } from "@/components/token-label";
import { Badge, Notice, Stat } from "@/components/ui";
import { TradeTimeline } from "@/components/viz/trade-timeline";
import { VERDICT, pct } from "@/components/buyer-results";
import { SCORE_TEXT } from "@/lib/score-text";
import { loadEntity } from "@/lib/entity";
import { formatAmount, formatDateTime } from "@/lib/format";
import { ago } from "@/lib/lang";
import { getT } from "@/lib/lang-server";
import { addNoteAction, addTagAction, followAction, nameEntityAction, removeTagAction } from "./actions";

export const metadata: Metadata = { title: "Profile" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SECTIONS = [["summary", "Summary"], ["performance", "Result"], ["holdings", "Holdings"], ["money", "Money"], ["map", "Connection map"], ["trades", "Recent trades"], ["notes", "Notes"]] as const;
const usd = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 100_000 ? "compact" : "standard", maximumFractionDigits: n >= 100 ? 1 : 2 }).format(n)}`);

export default async function EntityPage({ params, searchParams }: { params: Promise<{ address: string }>; searchParams?: Promise<{ chain?: string; money?: string }> }) {
  const address = decodeURIComponent((await params).address);
  if (isValidAddress("ethereum", address)) {
    const asked = await searchParams;
    const lower = normalizeAddress("ethereum", address);
    let chain: EvmChain | undefined = EVM_CHAINS.find((c) => c === asked?.chain);
    // Without a chain in the link: the first chain this address is saved on.
    if (!chain) {
      const repo = await getRepository();
      for (const c of EVM_CHAINS) if (!chain && (await repo.findWallet(c, lower))) chain = c;
    }
    return <EvmProfile chain={chain ?? "ethereum"} address={lower} money={asked?.money} />;
  }
  if (!isValidAddress("solana", address)) notFound();
  const t = await getT();
  const e = await loadEntity(address);
  const r = e.record;
  const walletLink = (a: string) => <Link className="font-mono underline" href={`/entity/${a}`}>{e.lookup.get(a)?.displayLabel ?? shortAddress(a, 5, 5)}</Link>;
  const maxHour = Math.max(1, ...e.hours);
  const w = e.wallet;
  const cfg = await getRuntimeConfig();
  const refreshOff = cfg.mode !== "live" ? t("Demo mode: no live provider is connected, so history cannot be fetched.")
    : !cfg.heliusKey ? t("The live data key is not set on the server.") : w?.status === "excluded" ? t("Excluded wallets are not scanned. Change its status first.") : null;
  const counts = (Object.keys(VERDICT) as (keyof typeof VERDICT)[]).map((v) => [v, e.results.filter((x) => x.verdict === v).length] as const);

  return (
    <>
      <div className="min-w-0 space-y-4 [&>*]:min-w-0">
        <header className="card card-pad space-y-3">
          <div className="flex flex-wrap items-start gap-3">
            <Identicon value={e.main} />
            <div className="min-w-0 flex-1 basis-56">
              <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{e.label ?? shortAddress(e.main, 6, 6)}</h1>
              <p className="break-all font-mono text-xs text-muted">{e.main} <CopyButton value={e.main} label={t("Copy address")} /></p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {e.grouped ? <Badge tone="accent">{t("{n} wallets seen as one", { n: e.members.length + e.hidden })}</Badge> : <Badge>{t("single wallet")}</Badge>}
                <Badge title={GRADE_TEXT[r.grade].help}>{t(GRADE_TEXT[r.grade].label)}</Badge>
                {e.created.length ? <Badge tone="warn">★ DEV · {e.created.length}</Badge> : null}
                {w?.isWatchlisted ? <Badge tone="info">{t("watching")}</Badge> : null}
                {w?.isSynthetic ? <Badge tone="bad">Synthetic</Badge> : null}
                {e.activity ? <ActivityBadge status={e.activity} always /> : null}
                {e.trades[0] ? <span className="text-xs text-muted">{t("last trade")} {formatDateTime(e.trades[0].blockTime)} ({ago(t, e.trades[0].blockTime)})</span> : null}
              </div>
            </div>
            <div className="flex flex-wrap items-start gap-2">
              {w ? (
                <ReloadForm action={followAction}>
                  <input type="hidden" name="id" value={w.id} />
                  <input type="hidden" name="value" value={String(!w.isWatchlisted)} />
                  <button className={`btn ${w.isWatchlisted ? "" : "btn-primary"}`}>{w.isWatchlisted ? t("Stop following") : t("Follow")}</button>
                </ReloadForm>
              ) : <QuickAdd chain="solana" address={e.main} expected={e.main} mode="wallet" label={t("Add this wallet")} primary />}
              <WatchMainButton address={e.main} watched={e.watched.has(e.main)} />
              {w ? <RefreshHistoryForm walletId={w.id} disabledReason={refreshOff} /> : null}
              <Link className="btn" href={exploreHref({ chain: "solana", address: e.main })}>{t("Explore")}</Link>
              <a className="btn" href={explorerUrl("solana", e.main)} target="_blank" rel="noopener noreferrer">{t("Open in explorer")} ↗</a>
              {w ? <Link className="btn" href={`/wallets/${w.id}`}>{t("Manage")}</Link> : null}
            </div>
          </div>
          <ReloadForm action={nameEntityAction} className="flex max-w-sm gap-1">
            <input type="hidden" name="address" value={e.main} />
            <input className="input min-w-0 flex-1" name="label" maxLength={80} defaultValue={e.label ?? ""} placeholder={t("Give it a name")} aria-label={t("Give it a name")} />
            <button type="submit" className="btn">{t("Save")}</button>
          </ReloadForm>
        </header>

        <nav aria-label={t("Sections of this profile")} className="sticky top-[53px] z-10 flex gap-1 overflow-x-auto rounded-lg border border-line bg-panel/95 p-1 backdrop-blur lg:top-2">
          {SECTIONS.filter(([id]) => (id !== "performance" || e.pnl.length) && (id !== "notes" || e.wallet)).map(([id, text]) => <a key={id} href={`#${id}`} className="whitespace-nowrap rounded-md px-3 py-1.5 text-sm hover:bg-raised">{t(text)}</a>)}
        </nav>
        {address !== e.main ? <Notice tone="neutral" title={t("Shown under its likely main wallet")}>{t("You opened")} {walletLink(address)}. {t("It was paid by this main wallet before it traded. This is an inference from transfers, not proof of one owner.")}</Notice> : null}

        <section id="summary" aria-label={t("Summary")} className="grid scroll-mt-28 grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label={t("Holdings now")} value={usd(e.totalUsd)} hint={e.balancesRead ? `${e.sol === null ? "—" : formatAmount(e.sol, 2)} SOL · ${t("{n} unpriced", { n: e.unpriced })}` : t("balances not read")} />
          <Stat label={t("Realized result")} value={r.netSol === null ? "—" : <span className={r.netSol >= 0 ? "text-good" : "text-bad"}>{r.netSol >= 0 ? "+" : ""}{formatAmount(r.netSol, 2)} SOL</span>} hint={t("closed trades, before fees")} />
          <Stat label={t("Ended higher")} value={r.winRate === null ? "—" : `${Math.round(r.winRate)}%`} hint={t("{wins} large wins in {n} closed", { wins: r.wins, n: r.closed })} />
          <Stat label={t("Typical hold")} value={r.medianHoldMinutes === null ? "—" : r.medianHoldMinutes < 90 ? `${Math.round(r.medianHoldMinutes)} min` : `${(r.medianHoldMinutes / 60).toFixed(1)} h`} />
          <Stat label={t("Measured after signals")} value={e.measured.measured ? `${e.measured.up} / ${e.measured.measured}` : "—"} hint={t(SCORE_TEXT[e.measured.verdict])} />
        </section>

        {e.record.closed || e.results.length ? (
          <section className="card card-pad space-y-2" aria-label={t("Wins and losses")}>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
              {counts.map(([v, n]) => (n ? <div key={v} className={VERDICT[v].bar} style={{ flexGrow: n }} /> : null))}
            </div>
            <ul className="flex flex-wrap gap-2 text-sm">{counts.filter(([, n]) => n).map(([v, n]) => <li key={v}><Badge tone={VERDICT[v].tone}>{n} {t(VERDICT[v].text)}</Badge></li>)}</ul>
          </section>
        ) : null}

        {e.activity && (e.activity.state !== "active" || e.moved.length) ? (
          <section className="card card-pad space-y-2" aria-labelledby="mv-h">
            <h2 id="mv-h" className="font-semibold">{t("It has gone quiet: where did it move?")}</h2>
            <MovedFinder address={e.main} known={e.moved} />
          </section>
        ) : null}

        {e.pnl.length ? (
          <section id="performance" className="card card-pad scroll-mt-28 space-y-2" aria-labelledby="pnl-h">
            <h2 id="pnl-h" className="font-semibold">{t("Realized result over time")} (SOL)</h2>
            <PnlChart points={e.pnl.map((p) => ({ at: p.at, label: e.names.get(p.mint)?.symbol ?? shortAddress(p.mint, 4, 4), sol: p.sol, total: p.total }))} />
            <p className="text-xs text-muted">{t("Calculated. Each closed token is counted once, at its last sale; fees are not included. The table below lists them.")}</p>
          </section>
        ) : null}

        {e.grouped ? (
          <section className="card card-pad text-sm" aria-labelledby="mem-h">
            <h2 id="mem-h" className="mb-1 font-semibold">{t("Wallets in this profile")}</h2>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {e.members.map((a) => <li key={a}>{walletLink(a)} {a === e.main ? <Badge tone="info">main</Badge> : null} <span className="text-xs text-muted">{t("{n} trades", { n: e.tradesByWallet.get(a)!.length })}</span></li>)}
            </ul>
            {e.hidden ? <p className="text-xs text-muted">{t("{n} more wallets are not included in the figures.", { n: e.hidden })}</p> : null}
          </section>
        ) : null}

        <div id="holdings" className="grid scroll-mt-28 grid-cols-1 gap-4 xl:grid-cols-2 [&>*]:min-w-0">
          <section className="card card-pad space-y-2" aria-labelledby="hold-h">
            <h2 id="hold-h" className="font-semibold">{t("Token holdings")}</h2>
            {e.holdings.length === 0 ? <p className="text-sm text-muted">{e.balancesRead ? t("No tokens held.") : t("Balances were not read: no live provider, or today’s budget is used up.")}</p> : (
              <div className="max-h-96 overflow-auto"><table className="w-full text-sm">
                <thead className="sticky top-0 bg-panel text-left text-muted"><tr><th className="th">Token</th><th className="th">{t("Amount")}</th><th className="th">{t("Value")}</th><th className="th">{t("Cost (SOL)")}</th></tr></thead>
                <tbody>{e.holdings.map((h) => <tr key={h.mint} className="border-t border-line"><td className="td"><TokenLabel mint={h.mint} tokens={e.names} compact /></td><td className="td tabular-nums">{formatAmount(h.amount, 2)}</td><td className="td tabular-nums">{usd(h.valueUsd)}</td><td className="td tabular-nums">{e.openCost.has(h.mint) ? formatAmount(e.openCost.get(h.mint)!, 2) : "—"}</td></tr>)}</tbody>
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

        <section id="money" className="card card-pad scroll-mt-28 space-y-2" aria-labelledby="money-h">
          <h2 id="money-h" className="font-semibold">{t("Where its money comes from and goes")}</h2>
          {e.trail ? (
            <p className="text-sm">{t("Paid {sol} SOL on {when} by", { sol: Number(e.trail.sol.toFixed(2)), when: formatDateTime(e.trail.at) })} {walletLink(e.trail.main)} <span className="text-muted">{t("(likely its main wallet)")}</span></p>
          ) : <p className="text-sm text-muted">{t("No main wallet found behind this one in the loaded transfers.")}</p>}
          {e.operator ? <OperatorList operators={[e.operator]} watched={e.watched} /> : null}
          {e.exchangeClues.length ? (
            <div className="rounded-lg border border-line p-3 text-sm">
              <p className="font-semibold">{t("Possible link through an exchange")} <Badge tone="warn">{t("weak clue")}</Badge></p>
              <ul className="mt-1 space-y-1">
                {e.exchangeClues.map((c) => <li key={`${c.from}${c.receivedAt}`}>{walletLink(c.from)} → {c.name} ({c.sentSol.toFixed(2)} SOL, {formatDateTime(c.sentAt)}) → {c.receivedSol.toFixed(2)} SOL, {formatDateTime(c.receivedAt)}</li>)}
              </ul>
              <p className="mt-1 text-xs text-muted">{t("Guessed only from a similar amount and a short wait. Exchanges serve very many people, so this can easily be coincidence. It is never used to group wallets.")}</p>
            </div>
          ) : null}
        </section>

        {e.created.length ? (
          <section className="card card-pad space-y-2 border-2 border-warn/60" aria-labelledby="dev-h">
            <h2 id="dev-h" className="font-semibold">{t("★ Tokens this wallet likely created")}</h2>
            <ul className="flex flex-wrap gap-4 text-sm">{e.created.map((d) => <li key={d.mint}><TokenLabel mint={d.mint} tokens={e.names} /><div className="text-xs text-muted">{formatDateTime(d.createdAt)}</div></li>)}</ul>
            <p className="text-xs text-muted">{t("Inferred from who paid for each token's first transaction; not proof of identity.")}</p>
          </section>
        ) : null}

        <section id="map" className="card card-pad scroll-mt-28 space-y-2" aria-labelledby="gr-h">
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
        <section id="trades" className="card card-pad scroll-mt-28 space-y-2" aria-labelledby="rt-h">
          <h2 id="rt-h" className="font-semibold">{t("Recent trades")}</h2>
          {e.recent.length === 0 ? <p className="text-sm text-muted">{t("No trades loaded. Load history on the wallet page.")}</p> : (
            <div className="max-h-96 overflow-auto"><table className="w-full min-w-[40rem] text-sm">
              <thead className="sticky top-0 bg-panel text-left text-muted"><tr><th className="th">{t("Time")}</th><th className="th">{t("Side")}</th><th className="th">Token</th><th className="th">{t("Amount")}</th><th className="th">{t("Paid / received")}</th><th className="th">Wallet</th><th className="th">Tx</th></tr></thead>
              <tbody>{e.recent.map((x) => (
                <tr key={`${x.wallet}${x.signature}${x.tokenMint}${x.side}`} className="border-t border-line">
                  <td className="td whitespace-nowrap text-muted">{formatDateTime(x.blockTime)}</td>
                  <td className="td"><Badge tone={x.side === "buy" ? "good" : "bad"}>{x.side}</Badge></td>
                  <td className="td"><TokenLabel mint={x.tokenMint} tokens={e.names} compact /></td>
                  <td className="td tabular-nums">{formatAmount(x.tokenAmount, 2)}</td>
                  <td className="td tabular-nums">{x.quoteKind === "SOL" ? `${formatAmount(x.quoteAmount, 2)} SOL` : x.quoteKind === "USD" ? usd(x.quoteAmount) : "—"}</td>
                  <td className="td">{walletLink(x.wallet)}</td>
                  <td className="td">{w?.isSynthetic ? <span className="text-xs text-muted">synthetic</span> : <a className="underline" href={`https://solscan.io/tx/${x.signature}`} target="_blank" rel="noopener noreferrer">↗</a>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>

        {w ? (
          <div id="notes" className="grid scroll-mt-28 grid-cols-1 gap-4 lg:grid-cols-3 [&>*]:min-w-0">
            <section className="card card-pad space-y-2" aria-labelledby="tg-h">
              <h2 id="tg-h" className="font-semibold">{t("Tags")}</h2>
              <div className="flex flex-wrap gap-1.5">
                {w.tags.length === 0 ? <span className="text-sm text-muted">{t("No tags")}</span> : null}
                {w.tags.map((x) => (
                  <ReloadForm key={x.tag} action={removeTagAction} className="inline-flex">
                    <input type="hidden" name="id" value={w.id} /><input type="hidden" name="tag" value={x.tag} />
                    <Badge tone={x.origin === "auto" ? "neutral" : "accent"}>{x.tag}<button className="ml-1.5 text-muted hover:text-bad" aria-label={`Remove tag ${x.tag}`}>×</button></Badge>
                  </ReloadForm>
                ))}
              </div>
              <ReloadForm action={addTagAction} className="flex gap-2">
                <input type="hidden" name="id" value={w.id} />
                <input name="tag" maxLength={32} className="input min-w-0 flex-1" placeholder={t("New tag")} aria-label={t("New tag")} />
                <button className="btn">{t("Add")}</button>
              </ReloadForm>
            </section>
            <section className="card card-pad space-y-2" aria-labelledby="nt-h">
              <h2 id="nt-h" className="font-semibold">{t("Notes")}</h2>
              <ReloadForm action={addNoteAction} className="flex flex-col gap-2">
                <input type="hidden" name="id" value={w.id} />
                <textarea name="body" required maxLength={2000} rows={2} className="input py-2" aria-label={t("Notes")} />
                <button className="btn self-start">{t("Add note")}</button>
              </ReloadForm>
              <ul className="max-h-60 space-y-2 overflow-auto">{w.notes.map((n) => <li key={n.id} className="rounded-lg border border-line px-3 py-2 text-sm"><p className="whitespace-pre-wrap break-words">{n.body}</p><p className="mt-1 text-xs text-muted">{formatDateTime(n.createdAt)}</p></li>)}</ul>
            </section>
            <section className="card card-pad space-y-2" aria-labelledby="pv-h">
              <h2 id="pv-h" className="font-semibold">{t("How it was found")}</h2>
              <ul className="max-h-60 space-y-2 overflow-auto text-sm">{w.provenance.slice(0, 20).map((p) => <li key={p.id}>{p.reason}<div className="text-xs text-muted">{p.source} · {formatDateTime(p.seenAt)}</div></li>)}</ul>
            </section>
          </div>
        ) : null}

        <p className="text-xs text-muted">{t("Calculated from loaded public data, which can be partial. It is research, not advice.")}</p>
      </div>
    </>
  );
}
