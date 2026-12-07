import { countedUsd } from "@/lib/evm-read";
import Link from "next/link";
import {
  CHAIN_NAMES, EVM_CHAINS, exploreHref, GRADE_TEXT, NATIVE_SYMBOL, explorerTxUrl, explorerUrl, shortAddress, type EvmChain,
} from "@smia/shared";
import { ChainMark } from "./chain-tag";
import { addNoteAction, addTagAction, followAction, nameEntityAction, removeTagAction } from "@/app/entity/[address]/actions";
import { loadEvmEntity } from "@/lib/evm-entity";
import { formatAmount, formatDateTime, formatSigned } from "@/lib/format";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { ActivityBadge } from "./activity-badge";
import { VERDICT, pct } from "./buyer-results";
import { CopyButton } from "./copy-button";
import { EvmMoneyPanel } from "./evm-intel";
import { EvmBalanceList } from "./evm-panels";
import { FlowSection } from "./flow-section";
import { Identicon } from "./identicon";
import { QuickAdd } from "./quick-add";
import { RefreshHistoryForm } from "./refresh-history-form";
import { ReloadForm } from "./reload-form";
import { T } from "./t";
import { TokenLabel } from "./token-label";
import { Badge, Stat } from "./ui";
import { PnlChart } from "./viz/pnl-chart";
import { TradeTimeline } from "./viz/trade-timeline";

export async function EvmProfile({ chain, address, money }: { chain: EvmChain; address: string; money?: string }) {
  const e = await loadEvmEntity(chain, address);
  const cfg = await getRuntimeConfig();
  const w = e.wallet;
  const coin = NATIVE_SYMBOL[chain];
  const r = e.record;
  const refreshOff = cfg.mode !== "live" ? "Demo mode: no live provider is connected, so history cannot be fetched."
    : !cfg.alchemyKeys[chain] ? "The live data key is not set on the server." : w?.status === "excluded" ? "Excluded wallets are not scanned. Change its status first." : null;
  const counts = (Object.keys(VERDICT) as (keyof typeof VERDICT)[]).map((v) => [v, e.results.filter((x) => x.verdict === v).length] as const);
  const value = e.balances ? countedUsd(e.balances) : null;
  const maxHour = Math.max(1, ...e.hours);
  const hidden = (name: string, v: string) => <input type="hidden" name={name} value={v} />;
  return (
    <div className="min-w-0 space-y-4 [&>*]:min-w-0">
      <nav aria-label="Chain" className="flex flex-wrap gap-2">
        {EVM_CHAINS.map((c) => <Link key={c} className={`btn ${c === chain ? "btn-primary" : ""}`} href={`/entity/${address}?chain=${c}`}><span className="inline-flex items-center gap-1"><ChainMark chain={c} />{CHAIN_NAMES[c]}</span></Link>)}
      </nav>
      <header className="card card-pad space-y-3">
        <div className="flex flex-wrap items-start gap-3">
          <Identicon value={address} />
          <div className="min-w-0 flex-1 basis-56">
            <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{w?.displayLabel ?? shortAddress(address, 6, 6)}</h1>
            <p className="break-all font-mono text-xs text-muted">{address} <CopyButton value={address} label="Copy address" /></p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone="accent"><span className="inline-flex items-center gap-1"><ChainMark chain={chain} />{CHAIN_NAMES[chain]}</span></Badge>
              <Badge title={GRADE_TEXT[r.grade].help}><T s={GRADE_TEXT[r.grade].label} /></Badge>
              {w?.isWatchlisted ? <Badge tone="info"><T s={"watching"} /></Badge> : null}
              {w?.isSynthetic ? <Badge tone="bad">Synthetic</Badge> : null}
              {e.activity ? <ActivityBadge status={e.activity} always /> : null}
              {e.trades[0] ? <span className="text-xs text-muted"><T s={"last trade"} /> {formatDateTime(e.trades[0].blockTime)}</span> : null}
            </div>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            {w ? (
              <ReloadForm action={followAction}>
                {hidden("id", w.id)}{hidden("value", String(!w.isWatchlisted))}
                <button className={`btn ${w.isWatchlisted ? "" : "btn-primary"}`}><T s={w.isWatchlisted ? "Stop following" : "Follow"} /></button>
              </ReloadForm>
            ) : <QuickAdd chain={chain} address={address} mode="wallet" label="Add this wallet" primary />}
            {w ? <RefreshHistoryForm walletId={w.id} disabledReason={refreshOff} /> : null}
            <Link className="btn" href={exploreHref({ chain, address })}><T s={"Explore"} /></Link>
            <a className="btn" href={explorerUrl(chain, address)} target="_blank" rel="noopener noreferrer"><T s={"Open in explorer"} /> ↗</a>
            {w ? <Link className="btn" href={`/wallets/${w.id}`}><T s={"Manage"} /></Link> : null}
          </div>
        </div>
        <ReloadForm action={nameEntityAction} className="flex max-w-sm gap-1">
          {hidden("address", address)}{hidden("chain", chain)}
          <input className="input min-w-0 flex-1" name="label" maxLength={80} defaultValue={w?.displayLabel ?? ""} placeholder="Name" aria-label="Name" />
          <button type="submit" className="btn"><T s={"Save"} /></button>
        </ReloadForm>
      </header>

      <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={<T s={"Holdings now"} />} value={value === null ? "—" : `$${formatAmount(value, 2)}`} hint={e.balances ? `${formatAmount(e.balances.native)} ${coin}` : <T s={"balances not read"} />} />
        <Stat label={<T s={"Realized result"} />} value={e.netNative === null ? "—" : `${formatSigned(e.netNative)} ${coin}`} hint={e.netUsd === null ? <T s={"closed trades, before fees"} /> : `${formatSigned(e.netUsd, 2)} USD`} />
        <Stat label={<T s={"Ended higher"} />} value={r.winRate === null ? "—" : `${Math.round(r.winRate)}%`} hint={`${r.wins} / ${r.closed}`} />
        <Stat label={<T s={"Typical hold"} />} value={r.medianHoldMinutes === null ? "—" : r.medianHoldMinutes < 90 ? `${Math.round(r.medianHoldMinutes)} min` : `${(r.medianHoldMinutes / 60).toFixed(1)} h`} />
      </section>

      {e.results.length ? (
        <section className="card card-pad space-y-2" aria-label="Wins and losses">
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>{counts.map(([v, n]) => (n ? <div key={v} className={VERDICT[v].bar} style={{ flexGrow: n }} /> : null))}</div>
          <ul className="flex flex-wrap gap-2 text-sm">{counts.filter(([, n]) => n).map(([v, n]) => <li key={v}><Badge tone={VERDICT[v].tone}>{n} <T s={VERDICT[v].text} /></Badge></li>)}</ul>
        </section>
      ) : null}

      {e.pnl.length ? (
        <section className="card card-pad space-y-2">
          <h2 className="font-semibold"><T s={"Realized result over time"} /> ({coin})</h2>
          <PnlChart unit={coin} points={e.pnl.map((p) => ({ at: p.at, label: e.names.get(p.mint)?.symbol ?? shortAddress(p.mint, 4, 4), sol: p.sol, total: p.total }))} />
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 [&>*]:min-w-0">
        <section className="card card-pad space-y-2">
          <h2 className="font-semibold"><T s={"Token holdings"} /></h2>
          {e.balances ? <EvmBalanceList chain={chain} value={e.balances} /> : <p className="text-sm text-muted"><T s={"Balances were not read: no live provider, or today’s budget is used up."} /></p>}
        </section>
        <section className="card card-pad space-y-2">
          <h2 className="font-semibold"><T s={"Results by token"} /></h2>
          {e.results.length === 0 ? <p className="text-sm text-muted"><T s={"No trades loaded. Load history on the wallet page."} /></p> : (
            <div className="max-h-96 overflow-auto"><table className="w-full text-sm">
              <thead className="sticky top-0 bg-panel text-left text-muted"><tr><th className="th">Token</th><th className="th"><T s={"Result"} /></th><th className="th">%</th><th className="th">{coin} / USD</th></tr></thead>
              <tbody>{e.results.slice(0, 60).map((x) => (
                <tr key={x.mint} className="border-t border-line">
                  <td className="td"><TokenLabel chain={chain} mint={x.mint} tokens={e.names} compact /></td>
                  <td className="td"><T s={VERDICT[x.verdict].text} /></td>
                  <td className="td tabular-nums">{pct(x.roiPct)}</td>
                  <td className="td tabular-nums">{x.pnlNative !== undefined ? `${formatSigned(x.pnlNative)} ${coin}` : x.pnlUsd !== null ? `${formatSigned(x.pnlUsd, 2)} USD` : "—"}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      </div>

      <section className="card card-pad space-y-2">
        <h2 className="font-semibold"><T s={"Connection map"} /></h2>
        {e.edges.length ? <FlowSection edges={e.edges} focus={address} focusLabel={w?.displayLabel ?? "This wallet"} entities={e.entities} lookup={e.lookup} />
          : <p className="text-sm text-muted"><T s={"No stored transfers. Trace the wallet on its wallet page first."} /></p>}
      </section>

      {w && !w.isSynthetic ? <EvmMoneyPanel chain={chain} walletId={w.id} address={address} show={money === "1"} again={money === "again"} /> : null}

      {e.trades.length ? (
        <>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3 [&>*]:min-w-0">
            <section className="card card-pad space-y-2 xl:col-span-2">
              <h2 className="font-semibold"><T s={"When it bought and sold"} /></h2>
              <TradeTimeline title="Trades" unit={coin} points={e.trades.slice(0, 500).map((x) => ({ at: x.blockTime, side: x.side, sol: x.quoteKind === "NATIVE" ? x.quoteAmount : null, label: e.names.get(x.tokenMint)?.symbol ?? shortAddress(x.tokenMint, 4, 4), href: `/search?q=${x.tokenMint}` }))} />
            </section>
            <section className="card card-pad space-y-2">
              <h2 className="font-semibold"><T s={"Hours it trades (Sri Lanka time)"} /></h2>
              <div className="flex h-28 items-end gap-0.5">{e.hours.map((n, h) => <div key={h} className="flex-1 rounded-t bg-accent/70" style={{ height: `${(n / maxHour) * 100}%`, minHeight: n ? 3 : 1 }} title={`${String(h).padStart(2, "0")}:00 · ${n}`} />)}</div>
              <div className="flex justify-between text-[11px] text-muted"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
            </section>
          </div>
          <section className="card card-pad space-y-2">
            <h2 className="font-semibold"><T s={"Recent trades"} /></h2>
            <div className="max-h-96 overflow-auto"><table className="w-full min-w-[36rem] text-sm">
              <thead className="sticky top-0 bg-panel text-left text-muted"><tr><th className="th"><T s={"Time"} /></th><th className="th"><T s={"Side"} /></th><th className="th">Token</th><th className="th"><T s={"Amount"} /></th><th className="th"><T s={"Paid / received"} /></th><th className="th">Tx</th></tr></thead>
              <tbody>{e.trades.slice(0, 50).map((x) => (
                <tr key={`${x.signature}${x.tokenMint}${x.side}`} className="border-t border-line">
                  <td className="td whitespace-nowrap text-muted">{formatDateTime(x.blockTime)}</td>
                  <td className="td"><Badge tone={x.side === "buy" ? "good" : "bad"}>{x.side}</Badge></td>
                  <td className="td"><TokenLabel chain={chain} mint={x.tokenMint} tokens={e.names} compact /></td>
                  <td className="td tabular-nums">{formatAmount(x.tokenAmount, 2)}</td>
                  <td className="td tabular-nums">{formatAmount(x.quoteAmount)} {x.quoteKind === "NATIVE" ? coin : "USD"}</td>
                  <td className="td">{w?.isSynthetic ? <span className="text-xs text-muted">synthetic</span> : <a className="underline" href={explorerTxUrl(chain, x.signature)} target="_blank" rel="noopener noreferrer">↗</a>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </section>
        </>
      ) : null}

      {w ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <section className="card card-pad space-y-2">
            <h2 className="font-semibold"><T s={"Tags"} /></h2>
            <div className="flex flex-wrap gap-1.5">
              {w.tags.map((x) => (
                <ReloadForm key={x.tag} action={removeTagAction} className="inline-flex">
                  {hidden("id", w.id)}{hidden("tag", x.tag)}
                  <Badge tone={x.origin === "auto" ? "neutral" : "accent"}>{x.tag}<button className="ml-1.5 text-muted hover:text-bad" aria-label={`Remove tag ${x.tag}`}>×</button></Badge>
                </ReloadForm>
              ))}
            </div>
            <ReloadForm action={addTagAction} className="flex gap-2">
              {hidden("id", w.id)}
              <input name="tag" maxLength={32} className="input min-w-0 flex-1" aria-label="New tag" />
              <button className="btn"><T s={"Add"} /></button>
            </ReloadForm>
          </section>
          <section className="card card-pad space-y-2">
            <h2 className="font-semibold"><T s={"Notes"} /></h2>
            <ReloadForm action={addNoteAction} className="flex flex-col gap-2">
              {hidden("id", w.id)}
              <textarea name="body" required maxLength={2000} rows={2} className="input py-2" aria-label="Notes" />
              <button className="btn self-start"><T s={"Add note"} /></button>
            </ReloadForm>
            <ul className="max-h-60 space-y-2 overflow-auto">{w.notes.map((n) => <li key={n.id} className="rounded-lg border border-line px-3 py-2 text-sm"><p className="whitespace-pre-wrap break-words">{n.body}</p><p className="mt-1 text-xs text-muted">{formatDateTime(n.createdAt)}</p></li>)}</ul>
          </section>
        </div>
      ) : null}
      <p className="text-xs text-muted"><T s={"Calculated from loaded public data, which can be partial. It is research, not advice."} /></p>
    </div>
  );
}
