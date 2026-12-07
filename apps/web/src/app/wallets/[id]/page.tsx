import { loadActivity, loadMoved } from "@/lib/activity";
import { MovedFinder } from "@/components/moved-finder";
import { ActivityBadge } from "@/components/activity-badge";
import { OperatorList } from "@/components/operator-list";
import { WatchMainButton } from "@/components/watch-main-button";
import { loadOperators } from "@/lib/operators";
import { LiveRefresh } from "@/components/live-refresh";
import { TokenLabel } from "@/components/token-label";
import { TradeTimeline } from "@/components/viz/trade-timeline";
import { loadDevs } from "@/lib/dev-intel";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CHAIN_NAMES, isEvmChain, nativeSymbol, buildEntityIndex, explorerUrl, matchThroughExchange, shortAddress, utcDay, LIFECYCLE_LABELS, type LifecycleHistoryEntry, type LifecycleState, type WalletLifecycleRecord } from "@smia/shared";
import { ChainMark } from "@/components/chain-tag";
import { computeWalletUnrealizedPnl } from "@/lib/wallet-unrealized";
import { computeWalletScoreV2 } from "@/lib/wallet-score-v2";
import { getDiscoveryRepository, getRepository, getWalletLifecycleRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { LifecycleOverrideForm } from "@/components/lifecycle-override-form";
import { toCandidateSummary, toProvenanceView, toStatusHistory } from "@/lib/provenance-view";
import { getEvmTokenNames, getTokenNames } from "@/lib/token-names";
import { getEvmBalances } from "@/lib/evm-read";
import { EvmBalanceList } from "@/components/evm-panels";
import { EvmMoneyPanel } from "@/components/evm-intel";
import { ManageEntry } from "@/components/manage-entry";
import { WalletSummary } from "@/components/wallet-summary";
import { TradingPanel } from "@/components/trading-panel";
import { RelationshipPanel } from "@/components/relationship-panel";
import { formatDateTime, formatPct } from "@/lib/format";
import { Badge, EvidenceBadge, Notice, PageHeader } from "@/components/ui";
import {
  addNoteAction,
  addTagAction,
  removeTagAction,
  setLabelAction,
  reactivateWalletAction,
  reevaluateWalletAction,
  archiveWalletAction,
  excludeWalletAction,
  toggleFlagAction,
} from "../actions";
import { T } from "@/components/t";
import { AiWalletSection } from "@/components/ai-wallet-section";
import { isAiEnabled } from "@/lib/ai-service";

export const metadata: Metadata = { title: "Wallet Profile" };
export const dynamic = "force-dynamic";

const LIFECYCLE_TONE: Record<LifecycleState, "neutral" | "info" | "good" | "warn" | "bad"> = {
  discovered: "neutral", investigating: "info", emerging: "info", qualified: "good", elite: "good", watch: "warn", rejected: "bad", excluded: "bad",
};

/** Token addresses of a wallet's trades, most traded first. */
function mostTraded(trades: readonly { tokenMint: string }[]): string[] {
  const n = new Map<string, number>();
  for (const t of trades) n.set(t.tokenMint, (n.get(t.tokenMint) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([mint]) => mint).slice(0, 100);
}

export default async function WalletProfilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ money?: string }> }) {
  const { id } = await params;
  const money = (await searchParams)?.money;
  const showMoney = money === "1";
  const repo = await getRepository();
  const w = await repo.getWallet(id);
  if (!w) notFound();
  const trades = await repo.listTrades(w.id, 5000);
  const unrealized = await computeWalletUnrealizedPnl(w.id).catch(() => null);
  const scoreV2 = await computeWalletScoreV2(w.id).catch(() => null);
  // M7: lifecycle state + audit history. A missing / failing lifecycle store only hides the panel.
  const lifecycle: { record: WalletLifecycleRecord | null; history: LifecycleHistoryEntry[] } | null = await (async () => {
    try {
      const lc = await getWalletLifecycleRepository();
      return { record: await lc.get(w.id), history: await lc.listHistory(w.id, 15) };
    } catch {
      return null;
    }
  })();
  const lifecycleState: LifecycleState = lifecycle?.record?.state ?? "discovered";
  const cfg = await getRuntimeConfig();
  const disabledReason =
    cfg.mode !== "live" ? "Demo mode: no live provider is connected, so history cannot be fetched."
    : isEvmChain(w.chain) ? (cfg.alchemyKeys[w.chain] ? (w.status === "excluded" ? "Excluded wallets are not scanned. Change its status first." : null) : `Set the Alchemy key for ${w.chain} in the server environment to enable fetching.`)
    : !cfg.heliusKey ? "Set HELIUS_API_KEY in the server environment to enable fetching."
    : w.status === "excluded" ? "Excluded wallets are not scanned. Change its status first."
    : null;
  const s = w.latestScore;
  const [edges, entityList, runs, dailyUsed] = await Promise.all([
    repo.listRelationships({ chain: w.chain, address: w.address, limit: 100 }),
    repo.listKnownEntities(w.chain),
    repo.listTraceRuns({ walletId: w.id, limit: 5 }),
    repo.getProviderUsage(isEvmChain(w.chain) ? `alchemy:${w.chain}` : "helius", utcDay(new Date())),
  ]);
  // M4.9e: candidate summary + status history. A missing / failing discovery store only hides the panel.
  const candidate = await (async () => {
    try {
      const discovery = await getDiscoveryRepository();
      const c = await discovery.getCandidateByWallet(w.id);
      return c ? { summary: toCandidateSummary(c), history: toStatusHistory(await discovery.listStatusHistory(c.id)) } : null;
    } catch {
      return null;
    }
  })();
  // Most recent first: these are the tokens the page shows.
  // Invented demo wallets are never looked up (reads happen in live mode only).
  const evmBalances = isEvmChain(w.chain) && !w.isSynthetic ? await getEvmBalances(w.chain, w.address) : null;
  const tokens = isEvmChain(w.chain)
    // Most traded tokens first, so the summary at the top is always named.
    ? await getEvmTokenNames(w.chain, [...mostTraded(trades), ...trades.slice(0, 200).map((t) => t.quoteMint), ...edges.flatMap((e) => e.evidence.map((x) => x.asset))])
    : await getTokenNames([...trades.slice(0, 200).flatMap((t) => [t.tokenMint, t.quoteMint]), ...edges.flatMap((e) => e.evidence.map((x) => x.asset))]);
  const created = (await loadDevs()).byAddress.get(w.address) ?? [];
  const createdNames = isEvmChain(w.chain) ? await getEvmTokenNames(w.chain, created.map((d) => d.mint)) : await getTokenNames(created.map((d) => d.mint));
  const ops = w.chain === "solana" ? await loadOperators([w.address, ...edges.filter((e) => e.directed && e.from === w.address).map((e) => e.to)]) : null;
  const trail = ops?.trails.get(w.address);
  const asMain = ops?.operators.filter((o) => o.main === w.address && o.funded.length) ?? [];
  const status = (await loadActivity([{ address: w.address, walletId: w.id, chain: w.chain }])).get(w.address);
  const movedMap = status ? await loadMoved() : null;
  const cameFrom = movedMap ? [...movedMap].filter(([, list]) => list.some((m) => m.address === w.address)).map(([from]) => from) : [];
  const provenance = w.provenance.map((p) => toProvenanceView(p, { synthetic: w.isSynthetic, chain: w.chain }));
  const entities = buildEntityIndex(entityList);
  const relLookup = await repo.lookupWallets(w.chain, [...new Set(edges.flatMap((e) => [e.from, e.to]))]);
  // Exchanges that paid this wallet, and what had been sent into them (stored transfers only).
  const isExchange = (a: string) => entities.get(w.chain, a)?.kind === "exchange";
  const payingExchanges = [...new Set(edges.filter((e) => e.directed && e.to === w.address && isExchange(e.from)).map((e) => e.from))].slice(0, 3);
  const exchangeEdges = (await Promise.all(payingExchanges.map((address) => repo.listRelationships({ chain: w.chain, address, limit: 500 })))).flat();
  const exchangeMatches = payingExchanges.length ? matchThroughExchange(w.address, exchangeEdges, isExchange).slice(0, 5) : [];
  const traceDisabled =
    cfg.mode !== "live" ? "Demo mode: no live provider is connected, so tracing is disabled (synthetic relationships may still be shown)."
    : isEvmChain(w.chain) && !cfg.alchemyKeys[w.chain] ? `Set the Alchemy key for ${w.chain} in the server environment to enable tracing.`
    : !isEvmChain(w.chain) && !cfg.heliusKey ? "Set HELIUS_API_KEY in the server environment to enable tracing."
    : w.status === "excluded" ? "Excluded wallets are not traced. Change its status first."
    : null;

  return (
    <>
      <p className="mb-3 text-sm"><Link href="/wallets" className="text-muted hover:text-fg"><T s={"← Wallet Database"} /></Link></p>
      <PageHeader
        title={w.displayLabel ?? "Wallet"}
        subtitle={
          <span className="break-all font-mono text-fg/90">{w.address}</span>
        }
        actions={
          <>
            <LiveRefresh seconds={60} />
            <Link className="btn btn-primary" href={isEvmChain(w.chain) ? `/entity/${w.address}?chain=${w.chain}` : `/entity/${w.address}`}><T s={"Full profile"} /></Link>
            <a className="btn" href={explorerUrl(w.chain, w.address)} target="_blank" rel="noopener noreferrer"><T s={"Open in explorer ↗"} /></a>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <Badge><span className="inline-flex items-center gap-1"><ChainMark chain={w.chain} />{CHAIN_NAMES[w.chain]}</span></Badge>
        <Badge tone={w.status === "active" ? "good" : w.status === "excluded" ? "bad" : "warn"}>{w.status}</Badge>
        {w.isWatchlisted ? <Badge tone="info"><T s={"watching"} /></Badge> : null}
        {w.isMonitored ? <Badge tone="accent"><T s={"monitored"} /></Badge> : null}
        {created.length ? <Badge tone="warn" title="Inferred from the first transaction of each token">★ DEV of {created.length} token(s)</Badge> : null}
        {w.isSynthetic ? <EvidenceBadge kind="synthetic" /> : null}
        {w.statusReason ? <span className="text-xs text-muted">Reason: {w.statusReason}</span> : null}
      </div>

      {w.status !== "active" ? (
        <div className="mb-4">
          <Notice tone="warn" title={`This wallet is ${w.status}`}><T s={"Automated discovery will not reactivate it. Only an explicit change below can."} /></Notice>
        </div>
      ) : null}

      <WalletSummary trades={trades} edges={edges} address={w.address} tier={LIFECYCLE_LABELS[lifecycleState]} tokens={tokens} />

      <AiWalletSection
        aiEnabled={isAiEnabled()}
        address={w.address}
        chain={w.chain}
        label={w.displayLabel}
        tradeCount={trades.length}
        lifecycleState={lifecycleState}
        relationshipCount={edges.length}
        recentTokens={trades.slice(0, 10).map((t) => tokens.get(t.tokenMint)?.symbol ?? shortAddress(t.tokenMint, 4, 4))}
        topTokensTraded={trades.slice(0, 10).map((t) => tokens.get(t.tokenMint)?.symbol ?? shortAddress(t.tokenMint, 4, 4))}
        knownRelationships={edges.slice(0, 5).map((e) => shortAddress(e.from === w.address ? e.to : e.from, 4, 4))}
      />

      {status ? (
        <section className="card card-pad mb-4 space-y-2" aria-labelledby="act-h">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="act-h" className="text-sm font-semibold"><T s={"Is it still in use?"} /></h2>
            <ActivityBadge status={status} always />
          </div>
          <p className="text-sm text-muted">
            {status.lastTradeAt ? `Last trade ${formatDateTime(status.lastTradeAt)}. ` : "No trade is loaded. "}
            {status.typicalGapDays ? `It usually trades about every ${status.typicalGapDays} day(s). ` : ""}
            {status.asOf ? `History read ${formatDateTime(status.asOf)}.` : ""}
          </p>
          {cameFrom.length ? <p className="text-sm">May continue from {cameFrom.map((a) => <Link key={a} className="mr-2 font-mono underline" href={`/search?q=${a}`}>{shortAddress(a, 5, 5)}</Link>)}<span className="text-muted"><T s={"(inferred from money received)"} /></span></p> : null}
          {/* Following a moved wallet reads Solana history only. */}
          {w.chain === "solana" && (status.state !== "active" || movedMap?.get(w.address)?.length) ? <MovedFinder address={w.address} known={movedMap?.get(w.address) ?? []} /> : null}
        </section>
      ) : null}

      {ops ? (
        <section className="card card-pad mb-4 space-y-2" aria-labelledby="money-h">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="money-h" className="text-sm font-semibold"><T s={"Main wallet and funded wallets"} /></h2>
            <WatchMainButton address={w.address} watched={ops.watched.has(w.address)} />
          </div>
          {trail ? (
            <p className="text-sm">Paid <b>{trail.sol.toFixed(2)} SOL</b> on {formatDateTime(trail.at)} by <Link className="font-mono underline" href={`/search?q=${trail.main}`}>{shortAddress(trail.main, 5, 5)}</Link> <span className="text-muted"><T s={"(likely its main wallet)"} /></span></p>
          ) : <p className="text-sm text-muted"><T s={"No main wallet found behind this one in the loaded transfers."} /></p>}
          {asMain.length ? <OperatorList operators={asMain} watched={ops.watched} /> : null}
          <p className="text-xs text-muted"><T s={"Watching it as a main wallet follows each new wallet it sends 0.3 SOL or more."} /></p>
        </section>
      ) : null}

      {exchangeMatches.length ? (
        <section className="card card-pad mb-4 space-y-2 border-2 border-line" aria-labelledby="ex-h">
          <h2 id="ex-h" className="text-sm font-semibold">Possible link through an exchange <Badge tone="warn"><T s={"weak clue"} /></Badge></h2>
          <ul className="space-y-1 text-sm">
            {exchangeMatches.map((m) => (
              <li key={`${m.from}${m.receivedAt}`}>
                <Link className="font-mono underline" href={`/search?q=${m.from}`}>{shortAddress(m.from, 5, 5)}</Link> sent {m.sentSol.toFixed(2)} SOL to {entities.get(w.chain, m.exchange)?.label ?? "an exchange"} on {formatDateTime(m.sentAt)}; this wallet received {m.receivedSol.toFixed(2)} SOL from it on {formatDateTime(m.receivedAt)}.
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted"><T s={"Guessed only from a similar amount and a short wait. Exchanges serve very many people, so this can easily be coincidence. It is never used to group wallets."} /></p>
        </section>
      ) : null}

      {created.length ? (
        <section className="card card-pad mb-4 border-2 border-warn/60">
          <h2 className="text-sm font-semibold"><T s={"★ Tokens this wallet likely created"} /></h2>
          <ul className="mt-2 flex flex-wrap gap-4 text-sm">
            {created.map((d) => <li key={d.mint}><TokenLabel mint={d.mint} tokens={createdNames} /><div className="text-xs text-muted">{formatDateTime(d.createdAt)}</div></li>)}
          </ul>
          <p className="mt-2 text-xs text-muted"><T s={"Inferred from who paid for each token's first transaction; not proof of identity."} /></p>
        </section>
      ) : null}

      {trades.length ? (
        <section className="card card-pad mb-4 space-y-2" aria-labelledby="wtl-h">
          <h2 id="wtl-h" className="text-sm font-semibold"><T s={"When it bought and sold"} /></h2>
          <TradeTimeline title="This wallet's trades" unit={nativeSymbol(w.chain)} points={trades.slice(0, 500).map((t) => ({ at: t.blockTime, side: t.side, sol: t.quoteKind === "SOL" || t.quoteKind === "NATIVE" ? t.quoteAmount : null, label: tokens.get(t.tokenMint)?.symbol ?? shortAddress(t.tokenMint, 4, 4), href: `/search?q=${t.tokenMint}`, dev: created.some((d) => d.mint === t.tokenMint) }))} />
          {trades.length > 500 ? <p className="text-xs text-muted"><T s={"The newest 500 trades are drawn."} /></p> : null}
        </section>
      ) : null}

      {unrealized ? (
        <div className="mb-4 card card-pad">
          <h2 className="text-sm font-semibold"><T s={"Unrealized PnL"} /></h2>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div><div className="label"><T s={"Open positions"} /></div><div className="font-medium">{unrealized.positions.length}</div></div>
            <div><div className="label"><T s={"Cost basis"} /></div><div className="font-medium">{unrealized.totalCostBasisUsd === null ? "—" : `$${unrealized.totalCostBasisUsd.toFixed(2)}`}</div></div>
            <div><div className="label"><T s={"Unrealized PnL"} /></div><div className="font-medium">{unrealized.totalUnrealizedPnlUsd === null ? "—" : `$${unrealized.totalUnrealizedPnlUsd.toFixed(2)}`}</div></div>
            <div><div className="label"><T s={"Priced / unpriced"} /></div><div className="font-medium">{unrealized.pricedPositions} / {unrealized.unpricedPositions}</div></div>
          </div>
          <p className="mt-2 text-xs text-muted"><T s={"Estimates use the latest available market snapshots. Missing prices remain unpriced; they are never treated as zero."} /></p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {/* Controls */}
        <section className="card card-pad space-y-3" aria-labelledby="ctl-h">
          <h2 id="ctl-h" className="text-sm font-semibold"><T s={"Controls"} /></h2>
          {isEvmChain(w.chain) ? <p className="text-xs text-warn"><T s={"EVM: press Monitor to have this wallet checked by the scheduled run. The buy radar on the home page includes it."} /></p> : null}
          <div className="flex flex-wrap gap-2">
            <FlagButton id={w.id} flag="watchlist" on={w.isWatchlisted} labelOn="Remove from watchlist" labelOff="Add to watchlist" />
            <FlagButton id={w.id} flag="monitor" on={w.isMonitored} labelOn="Stop monitoring" labelOff="Monitor" />
          </div>
          <form className="space-y-2">
            <input type="hidden" name="id" value={w.id} />
            <label className="label" htmlFor="st-reason"><T s={"Change status"} /></label>
            <input id="st-reason" name="reason" placeholder="Reason (optional)" maxLength={300} className="input" />
            <div className="flex flex-wrap gap-2">
              {w.status !== "active" ? <button className="btn btn-primary" formAction={reactivateWalletAction}><T s={"Reactivate"} /></button> : null}
              {w.status !== "archived" ? <button className="btn" formAction={archiveWalletAction}><T s={"Archive"} /></button> : null}
              {w.status !== "excluded" ? <button className="btn btn-danger" formAction={excludeWalletAction}><T s={"Exclude"} /></button> : null}
            </div>
          </form>
          <form action={setLabelAction} className="flex gap-2">
            <input type="hidden" name="id" value={w.id} />
            <label className="sr-only" htmlFor="lbl"><T s={"Label"} /></label>
            <input id="lbl" name="label" defaultValue={w.displayLabel ?? ""} placeholder="Label" maxLength={80} className="input" />
            <button className="btn"><T s={"Save"} /></button>
          </form>
        </section>

        {/* Tags */}
        <section className="card card-pad" aria-labelledby="tags-h">
          <h2 id="tags-h" className="mb-2 text-sm font-semibold"><T s={"Tags"} /></h2>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {w.tags.length === 0 ? <span className="text-sm text-muted"><T s={"No tags"} /></span> : null}
            {w.tags.map((t) => (
              <form key={t.tag} action={removeTagAction} className="inline-flex items-center">
                <input type="hidden" name="id" value={w.id} />
                <input type="hidden" name="tag" value={t.tag} />
                <Badge tone={t.origin === "auto" ? "neutral" : "accent"} title={t.origin === "auto" ? "Automatic tag" : "Your tag"}>
                  {t.tag}
                  <button className="ml-1.5 text-muted hover:text-bad" aria-label={`Remove tag ${t.tag}`}>×</button>
                </Badge>
              </form>
            ))}
          </div>
          <form action={addTagAction} className="flex gap-2">
            <input type="hidden" name="id" value={w.id} />
            <label className="sr-only" htmlFor="new-tag"><T s={"New tag"} /></label>
            <input id="new-tag" name="tag" placeholder="Add tag" maxLength={32} className="input" />
            <button className="btn"><T s={"Add"} /></button>
          </form>
        </section>

        {/* Notes */}
        <section className="card card-pad" aria-labelledby="notes-h">
          <h2 id="notes-h" className="mb-2 text-sm font-semibold"><T s={"Notes"} /></h2>
          <form action={addNoteAction} className="mb-3 flex flex-col gap-2 sm:flex-row">
            <input type="hidden" name="id" value={w.id} />
            <label className="sr-only" htmlFor="note"><T s={"Note"} /></label>
            <textarea id="note" name="body" required maxLength={2000} rows={2} placeholder="Add an observation (kept as your own annotation, not evidence)" className="input py-2" />
            <button className="btn btn-primary sm:self-start"><T s={"Add note"} /></button>
          </form>
          {w.notes.length === 0 ? <p className="text-sm text-muted"><T s={"No notes yet."} /></p> : (
            <ul className="space-y-2">
              {w.notes.map((n) => (
                <li key={n.id} className="rounded-lg border border-line px-3 py-2 text-sm">
                  <p className="whitespace-pre-wrap break-words">{n.body}</p>
                  <p className="mt-1 text-xs text-muted">{formatDateTime(n.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {isEvmChain(w.chain) && evmBalances ? (
          <section className="card card-pad lg:col-span-3 space-y-2">
            <h2 className="text-sm font-semibold"><T s={"Current balances"} /></h2>
            <EvmBalanceList chain={w.chain} value={evmBalances} />
          </section>
        ) : null}

        {isEvmChain(w.chain) && !w.isSynthetic ? <EvmMoneyPanel chain={w.chain} walletId={w.id} address={w.address} show={showMoney} again={money === "again"} /> : null}

        <TradingPanel wallet={w} trades={trades} disabledReason={disabledReason} tokens={tokens} />

        <RelationshipPanel tokens={tokens} wallet={w} edges={edges} lookup={relLookup} entities={entities} runs={runs} disabledReason={traceDisabled} dailyUsed={dailyUsed} dailyCap={cfg.dailyApiCap} />

        {/* Provenance */}
        <section className="card card-pad lg:col-span-3" aria-labelledby="prov-h">
          <div className="mb-2 flex items-center justify-between">
            <h2 id="prov-h" className="text-sm font-semibold">Discovery provenance ({w.provenance.length})</h2>
            <span className="text-xs text-muted">First seen {formatDateTime(w.firstSeenAt)} · last seen {formatDateTime(w.lastSeenAt)}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b border-line"><th className="th"><T s={"When"} /></th><th className="th"><T s={"Source"} /></th><th className="th"><T s={"Reason"} /></th><th className="th"><T s={"Evidence"} /></th><th className="th"><T s={"Reference"} /></th></tr></thead>
              <tbody className="divide-y divide-line">
                {provenance.map((p) => (
                  <tr key={p.id} className="align-top">
                    <td className="td whitespace-nowrap text-muted">{formatDateTime(p.seenAt)}</td>
                    <td className="td font-mono text-xs">{p.source}</td>
                    <td className="td">{p.reason}</td>
                    <td className="td min-w-[16rem] text-xs">
                      {p.kind === "observed" ? <EvidenceBadge kind="observed" /> : p.kind === "synthetic" ? <EvidenceBadge kind="synthetic" /> : p.kind === "user_supplied" ? <Badge tone="info">{p.kindText}</Badge> : null}
                      {p.kind === "none" ? <span className="text-muted">{p.kindText}</span> : null}
                      <ul className="mt-1 space-y-1">
                        {p.evidence.map((e, i) => (
                          <li key={i} className="space-y-0.5">
                            {e.signature ? (e.signatureUrl ? <a className="font-mono text-accent hover:underline" href={e.signatureUrl} target="_blank" rel="noopener noreferrer" title={e.signature}>{shortAddress(e.signature, 5, 5)} ↗</a> : <span className="font-mono" title={e.signature}>{shortAddress(e.signature, 5, 5)}</span>) : null}
                            {e.mint ? <div>{tokens.get(e.mint)?.symbol ?? "token"} {e.mintUrl ? <a className="font-mono text-accent hover:underline" href={e.mintUrl} target="_blank" rel="noopener noreferrer" title={e.mint}>{shortAddress(e.mint, 4, 4)} ↗</a> : <span className="font-mono" title={e.mint}>{shortAddress(e.mint, 4, 4)}</span>}</div> : null}
                            {e.time ? <div className="text-muted">{formatDateTime(e.time)}</div> : null}
                            {e.amount !== null ? <div className="text-muted">amount {e.amount}</div> : null}
                            {e.note ? <div className="text-muted">{e.note}</div> : null}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="td max-w-[220px] truncate font-mono text-xs text-muted" title={w.provenance.find((x) => x.id === p.id)?.dedupeKey}>{w.provenance.find((x) => x.id === p.id)?.dedupeKey}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {candidate ? (
          <section className="card card-pad lg:col-span-3" aria-labelledby="cand-h">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 id="cand-h" className="text-sm font-semibold">Discovery candidate <span className="font-normal text-muted"><T s={"· status history"} /></span></h2>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={candidate.summary.status.tone} title={candidate.summary.status.note ?? undefined}>{candidate.summary.status.text}</Badge>
                {w.isSynthetic ? <Badge tone="bad" title="Demo data, not a real wallet"><T s={"synthetic"} /></Badge> : null}
              </div>
            </div>
            <p className="mb-1 text-xs text-muted">
              {candidate.summary.priorityText}
              {candidate.summary.qualificationVersion ? <> · rule set <code className="font-mono">{candidate.summary.qualificationVersion}</code></> : null}
              {candidate.summary.status.note ? <> · {candidate.summary.status.note}</> : null}
            </p>
            {candidate.summary.reason ? <p className="mb-2 text-xs text-fg/80">{candidate.summary.reasonCode ? <Badge>{candidate.summary.reasonCode}</Badge> : null} {candidate.summary.reason}</p> : null}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-sm">
                <thead><tr className="border-b border-line"><th className="th"><T s={"When"} /></th><th className="th"><T s={"Change"} /></th><th className="th"><T s={"Code"} /></th><th className="th"><T s={"Reason"} /></th><th className="th">By</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {candidate.history.map((h) => (
                    <tr key={h.id} className="align-top">
                      <td className="td whitespace-nowrap text-muted">{formatDateTime(h.at)}</td>
                      <td className="td whitespace-nowrap">{h.transition}</td>
                      <td className="td text-xs">{h.reasonCode ?? "—"}</td>
                      <td className="td text-xs text-muted">{h.reason ?? "—"}</td>
                      <td className="td text-xs"><span title={h.actor}>{h.actorKind}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

      </div>

      <details className="card card-pad mt-4">
        <summary className="cursor-pointer text-sm font-semibold"><T s={"Scores, qualification and their history"} /></summary>
        <div className="mt-3">
      {lifecycle ? (
        <div className="mb-4 card card-pad">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold"><T s={"Qualification lifecycle"} /></h2>
            <form action={reevaluateWalletAction}>
              <input type="hidden" name="id" value={w.id} />
              <button type="submit" className="btn"><T s={"Re-evaluate now"} /></button>
            </form>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={LIFECYCLE_TONE[lifecycleState]}>{LIFECYCLE_LABELS[lifecycleState]}</Badge>
            {lifecycle.record?.pinned ? <Badge tone="warn" title="Set manually; automatic re-evaluation will not change it until the override is cleared"><T s={"Pinned by manual override"} /></Badge> : null}
            {lifecycle.record ? <span className="text-xs text-muted">since {formatDateTime(lifecycle.record.since)}</span> : <span className="text-xs text-muted"><T s={"Not evaluated yet"} /></span>}
          </div>
          <p className="mt-2 text-xs text-muted"><T s={"A state is a research classification under the current rules (sample-size gates, confidence minimums and hysteresis). It is not proof of smart-money status and not a prediction."} /></p>
          {lifecycle.history.length > 0 ? (
            <ul className="mt-3 space-y-1 text-xs">
              {lifecycle.history.map((h) => (
                <li key={h.id} className="flex flex-wrap gap-x-2">
                  <span className="text-muted">{formatDateTime(h.createdAt)}</span>
                  <span>{h.fromState ? LIFECYCLE_LABELS[h.fromState] : "—"} → {LIFECYCLE_LABELS[h.toState]}</span>
                  <span className="text-muted">{h.actor === "system" ? "automatic" : h.actor} · {h.reasonCode.replace(/_/g, " ")}{h.score !== null ? ` · score ${h.score}` : ""}</span>
                  {h.note ? <span className="w-full text-muted">{h.note}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          <LifecycleOverrideForm walletId={w.id} current={lifecycleState} pinned={Boolean(lifecycle.record?.pinned)} />
        </div>
      ) : null}

      {scoreV2 ? (
        <div className="mb-4 card card-pad">
          <h2 className="text-sm font-semibold"><T s={"Score v2 preview"} /></h2>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div><div className="label"><T s={"Score"} /></div><div className="font-medium">{scoreV2.score}/100</div></div>
            <div><div className="label"><T s={"Confidence"} /></div><div className="font-medium">{Math.round(scoreV2.confidence * 100)}%</div></div>
            <div><div className="label"><T s={"Version"} /></div><div className="font-medium">{scoreV2.version}</div></div>
            <div><div className="label"><T s={"Early entry"} /></div><div className="font-medium">{Math.round(scoreV2.components.earlyEntry * 100)}%</div></div>
            <div><div className="label"><T s={"Highest supportable tier"} /></div><div className="font-medium">{scoreV2.maxTier}</div></div>
            <div><div className="label"><T s={"Completed outcomes"} /></div><div className="font-medium">{scoreV2.sampleResults}</div></div>
          </div>
          <p className="mt-2 text-xs text-muted">{scoreV2.explanation}</p>
          {scoreV2.reasonCodes.length > 0 ? <p className="mt-1 text-xs text-muted">Reason codes: {scoreV2.reasonCodes.join(", ")}</p> : null}
          <p className="mt-1 text-xs text-muted"><T s={"Research indicator only; never a guarantee of profitability or proof of smart-money status."} /></p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {/* Score — score, confidence and risk are always separate */}
        <section className="card card-pad lg:col-span-3" aria-labelledby="score-h">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 id="score-h" className="text-sm font-semibold"><T s={"Latest score"} /></h2>
            {s ? <EvidenceBadge kind={w.isSynthetic ? "synthetic" : "calculated"} /> : null}
          </div>
          {s ? (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Metric label="Score" value={Math.round(s.score)} suffix="/100" hint="Performance & behaviour" />
                <Metric label="Confidence" value={formatPct(s.confidence)} hint="Data coverage & evidence" />
                <Metric label="Risk" value={Math.round(s.risk)} suffix="/100" hint="Suspicion, concentration, data quality" />
              </div>
              <p className="mt-3 text-xs text-muted">
                Version <code className="font-mono">{s.scoreVersion}</code> · calculated {formatDateTime(s.calculatedAt)}. {s.explanation}
              </p>
              <p className="mt-1 text-xs text-muted"><T s={"A score is a research indicator, not a guarantee of profitability."} /></p>
            </>
          ) : (
            <p className="text-sm text-muted"><T s={"No score yet. Transparent scoring (with component breakdown and confidence) is built in M5; metrics in M2."} /></p>
          )}
        </section>

        {/* History */}
        <section className="card card-pad lg:col-span-2" aria-labelledby="hist-h">
          <h2 id="hist-h" className="mb-2 text-sm font-semibold"><T s={"Score history"} /></h2>
          {w.scoreHistory.length === 0 ? <p className="text-sm text-muted"><T s={"No score history."} /></p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-sm">
                <thead><tr className="border-b border-line"><th className="th"><T s={"Calculated"} /></th><th className="th"><T s={"Version"} /></th><th className="th text-right"><T s={"Score"} /></th><th className="th text-right"><T s={"Confidence"} /></th><th className="th text-right"><T s={"Risk"} /></th></tr></thead>
                <tbody className="divide-y divide-line">
                  {w.scoreHistory.map((h) => (
                    <tr key={h.id}>
                      <td className="td whitespace-nowrap text-muted">{formatDateTime(h.calculatedAt)}</td>
                      <td className="td font-mono text-xs">{h.scoreVersion}</td>
                      <td className="td text-right tabular-nums">{Math.round(h.score)}</td>
                      <td className="td text-right tabular-nums">{formatPct(h.confidence)}</td>
                      <td className="td text-right tabular-nums">{Math.round(h.risk)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card card-pad" aria-labelledby="snap-h">
          <h2 id="snap-h" className="mb-2 text-sm font-semibold"><T s={"Metric snapshots"} /></h2>
          {w.metricsSnapshots.length === 0 ? <p className="text-sm text-muted"><T s={"No snapshots yet (M2)."} /></p> : (
            <ul className="space-y-3 text-sm">
              {w.metricsSnapshots.map((m) => (
                <li key={m.id} className="rounded-lg border border-line p-2.5">
                  <div className="text-xs text-muted">{formatDateTime(m.capturedAt)} · {m.source}</div>
                  <pre className="mt-1 overflow-x-auto font-mono text-xs">{JSON.stringify(m.metrics, null, 1)}</pre>
                  {Object.keys(m.coverage).length > 0 ? (
                    <p className="mt-1 break-all text-xs text-warn">Coverage: {JSON.stringify(m.coverage)}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
        </div>
      </details>

      <div className="mt-4">
        <ManageEntry key={w.id} kind="wallet" id={w.id} chain={w.chain} address={w.address} />
      </div>

      <div className="mt-4">
        <Notice tone="neutral" title={<T s={"Keep in mind"} />}><T s={"Scores and risk notes cover only what has been loaded. A wallet address does not necessarily represent a single person or entity."} /></Notice>
      </div>
    </>
  );
}

function Metric({ label, value, suffix, hint }: { label: string; value: React.ReactNode; suffix?: string; hint: string }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2.5">
      <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-0.5 text-2xl font-semibold tabular-nums">{value}<span className="text-sm font-normal text-muted">{suffix}</span></div>
      <div className="text-[11px] text-muted">{hint}</div>
    </div>
  );
}

function FlagButton({ id, flag, on, labelOn, labelOff }: { id: string; flag: "watchlist" | "monitor"; on: boolean; labelOn: string; labelOff: string }) {
  return (
    <form action={toggleFlagAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="flag" value={flag} />
      <input type="hidden" name="value" value={String(!on)} />
      <button className={`btn ${on ? "" : "btn-primary"}`}>{on ? labelOn : labelOff}</button>
    </form>
  );
}
