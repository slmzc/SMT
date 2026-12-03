import { NATIVE_SYMBOL, computePortfolio, explorerTxUrl, isEvmChain, shortAddress, type TokenIdentity, type Trade, type WalletDetail } from "@smia/shared";
import { formatAmount, formatDateTime, formatHours, formatPct, formatSigned } from "@/lib/format";
import { Badge, EmptyState, EvidenceBadge, Notice } from "./ui";
import { RefreshHistoryForm } from "./refresh-history-form";
import { TokenLabel } from "./token-label";
import { T } from "@/components/t";

type Cov = {
  historyComplete?: boolean; pagesFetched?: number; maxPages?: number; rateLimited?: boolean;
  transactionsFetched?: number; unparsed?: number; notes?: string[];
};

function Card({ label, value, sub, kind }: { label: string; value: React.ReactNode; sub?: React.ReactNode; kind?: "observed" | "estimated" | "calculated" }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs uppercase tracking-wide text-muted">{label}</span>
        {kind ? <EvidenceBadge kind={kind} /> : null}
      </div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
      {sub ? <div className="mt-0.5 text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}

const pnlClass = (n: number) => (n > 0 ? "text-good" : n < 0 ? "text-bad" : "");

export function TradingPanel({
  wallet, trades, disabledReason, tokens,
}: { wallet: WalletDetail; trades: Trade[]; disabledReason: string | null; tokens: ReadonlyMap<string, TokenIdentity> }) {
  const { positions, metrics: m } = computePortfolio(trades);
  const evm = isEvmChain(wallet.chain) ? wallet.chain : null;
  const kind = evm ? "NATIVE" : "SOL";
  const unit = evm ? NATIVE_SYMBOL[evm] : "SOL";
  const snap = wallet.metricsSnapshots.find((s) => s.source === (evm ? "alchemy" : "helius"));
  const cov = (snap?.coverage ?? {}) as Cov;
  const synthetic = trades.length > 0 && trades.every((t) => t.signature.startsWith("synthetic-"));
  const partial = snap ? cov.historyComplete === false : false;
  const realizedUsd = m.realized.USD.results > 0;

  return (
    <section className="card card-pad lg:col-span-3" aria-labelledby="trade-h">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="trade-h" className="text-sm font-semibold"><T s={"Trading performance"} /></h2>
          <p className="mt-0.5 text-xs text-muted">
            Estimated from swap history. Observed = read directly from transactions; Estimated = derived and may be incomplete.
            {snap ? ` Last fetched ${formatDateTime(snap.capturedAt)}.` : ""}
          </p>
        </div>
        <RefreshHistoryForm walletId={wallet.id} disabledReason={disabledReason} />
      </div>

      {synthetic ? (
        <div className="mb-3"><Notice tone="bad" title={<T s={"These trades are SYNTHETIC demo data"} />}><T s={"Generated for evaluating the interface; they are not real transactions and have no explorer links."} /></Notice></div>
      ) : null}

      {trades.length === 0 ? (
        <EmptyState title={<T s={"No trade history loaded"} />}><T s={"Use “Refresh trade history” to fetch this wallet's swaps. Until then no performance numbers are shown — nothing is estimated from nothing."} /></EmptyState>
      ) : (
        <div className="space-y-4">
          {partial || m.coverage.notes.length > 1 || (cov.unparsed ?? 0) > 0 ? (
            <Notice tone={partial ? "warn" : "neutral"} title={partial ? "Partial history — treat all numbers below as incomplete" : "Data coverage & limitations"}>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {(cov.notes && cov.notes.length ? cov.notes : m.coverage.notes).map((n) => <li key={n}>{n}</li>)}
              </ul>
              {snap ? (
                <p className="mt-1 text-xs text-muted">
                  Fetched {cov.transactionsFetched ?? "?"} swap tx in {cov.pagesFetched ?? "?"}/{cov.maxPages ?? "?"} page(s);
                  history {cov.historyComplete ? "fully reached" : "not fully reached"}.
                </p>
              ) : null}
            </Notice>
          ) : null}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card kind="observed" label="Trades" value={m.trades.total} sub={`${m.trades.buys} buys · ${m.trades.sells} sells · ${m.trades.unpriced} unpriced`} />
            <Card kind="observed" label="Tokens traded" value={m.trades.tokens} sub={`${m.activity.activeDays} active day(s)`} />
            <Card kind="estimated" label={`Realized PnL (${unit})`} value={<span className={pnlClass(m.realized[kind].pnl)}>{m.realized[kind].results ? `${formatSigned(m.realized[kind].pnl)} ${unit}` : "—"}</span>}
              sub={m.realized[kind].roiPct !== null ? `ROI ${formatSigned(m.realized[kind].roiPct!, 1)}% on ${formatAmount(m.realized[kind].costMatched)} ${unit} matched cost` : "No matched sells"} />
            <Card kind="estimated" label="Win rate" value={m.winRate.value !== null ? formatPct(m.winRate.value) : "Not shown"}
              sub={m.winRate.value !== null ? `${m.winRate.wins} of ${m.winRate.results} realized results` : m.winRate.reason} />
            {realizedUsd ? (
              <Card kind="estimated" label="Realized PnL (USD)" value={<span className={pnlClass(m.realized.USD.pnl)}>{formatSigned(m.realized.USD.pnl, 2)} USD</span>}
                sub={m.realized.USD.roiPct !== null ? `ROI ${formatSigned(m.realized.USD.roiPct, 1)}%` : undefined} />
            ) : null}
            <Card kind="estimated" label="Avg holding time" value={formatHours(m.avgHoldingHours)} sub="Weighted by matched quantity" />
            {evm ? null : <Card kind="estimated" label="Realized drawdown" value={m.realizedDrawdownSol !== null ? `${formatAmount(m.realizedDrawdownSol)} SOL` : "—"} sub="Peak-to-trough of realized PnL only" />}
            {evm ? null : <Card kind="calculated" label="Top position share" value={m.topPositionShare !== null ? formatPct(m.topPositionShare) : "—"} sub="Of open SOL cost basis" />}
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold">Positions ({positions.length})</h3>
            <p className="mb-2 text-xs text-muted"><T s={"Token names are looked up automatically and are not verified. Open positions show cost basis, not current value (no unrealized PnL)."} /></p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-sm">
                <thead><tr className="border-b border-line">
                  <th className="th"><T s={"Token"} /></th><th className="th"><T s={"Status"} /></th><th className="th text-right"><T s={"Net qty"} /></th>
                  <th className="th text-right">{evm ? `Open cost (${unit})` : <T s={"Open cost (SOL)"} />}</th><th className="th text-right">{evm ? `Realized (${unit})` : <T s={"Realized (SOL)"} />}</th><th className="th text-right"><T s={"Buys / sells"} /></th><th className="th"><T s={"Last trade"} /></th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {positions.slice(0, 50).map((p) => (
                    <tr key={p.tokenMint}>
                      <td className="td"><TokenLabel chain={wallet.chain} mint={p.tokenMint} tokens={tokens} /></td>
                      <td className="td">
                        <Badge tone={p.status === "open" ? "info" : "neutral"}>{p.status}</Badge>
                        {p.balanceInferredFromOutsideHistory ? <span className="ml-1"><Badge tone="warn" title="Sold more than bought in the fetched history"><T s={"partial"} /></Badge></span> : null}
                      </td>
                      <td className="td text-right tabular-nums">{formatAmount(Math.max(0, p.netQuantity))}</td>
                      <td className="td text-right tabular-nums">{p.status === "open" && p.openCostBasis[kind] > 0 ? formatAmount(p.openCostBasis[kind]) : "—"}</td>
                      <td className={`td text-right tabular-nums ${pnlClass(p.realized[kind].pnl)}`}>{p.realized[kind].cost > 0 ? formatSigned(p.realized[kind].pnl) : "—"}</td>
                      <td className="td text-right tabular-nums">{p.buys} / {p.sells}</td>
                      <td className="td whitespace-nowrap text-muted">{formatDateTime(p.lastTradeAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {positions.length > 50 ? <p className="mt-1 text-xs text-muted">Showing 50 of {positions.length}.</p> : null}
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold">Recent trades <span className="font-normal text-muted">(latest 50 of {trades.length}; each links to its source transaction)</span></h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead><tr className="border-b border-line">
                  <th className="th"><T s={"Time"} /></th><th className="th"><T s={"Side"} /></th><th className="th"><T s={"Token"} /></th><th className="th text-right"><T s={"Amount"} /></th>
                  <th className="th text-right"><T s={"Other leg"} /></th><th className="th"><T s={"Via"} /></th><th className="th">Tx</th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {trades.slice(0, 50).map((t) => (
                    <tr key={`${t.signature}${t.tokenMint}${t.side}`}>
                      <td className="td whitespace-nowrap text-muted">{formatDateTime(t.blockTime)}</td>
                      <td className="td"><Badge tone={t.side === "buy" ? "good" : "bad"}>{t.side}</Badge></td>
                      <td className="td"><TokenLabel chain={wallet.chain} mint={t.tokenMint} tokens={tokens} compact /></td>
                      <td className="td text-right tabular-nums">{formatAmount(t.tokenAmount)}</td>
                      <td className="td text-right tabular-nums">
                        {formatAmount(t.quoteAmount)} {t.quoteKind !== "SOL" ? <TokenLabel chain={wallet.chain} mint={t.quoteMint} tokens={tokens} compact /> : t.quoteKind}
                        {t.quoteKind === "OTHER" ? <span className="ml-1"><Badge tone="warn" title="Token-for-token swap: no SOL/USD price"><T s={"unpriced"} /></Badge></span> : null}
                      </td>
                      <td className="td text-xs text-muted">{t.source}</td>
                      <td className="td font-mono text-xs">
                        {t.signature.startsWith("synthetic-") ? <span className="text-muted"><T s={"synthetic"} /></span> : (
                          <a className="text-accent hover:underline" href={explorerTxUrl(wallet.chain, t.signature)} target="_blank" rel="noopener noreferrer">{shortAddress(t.signature, 4, 4)} ↗</a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="text-xs text-muted"><T s={"Method: FIFO cost basis per quote currency; fees and slippage are not modelled; see docs/metrics.md. A research indicator, not a guarantee of future performance."} /></p>
        </div>
      )}
    </section>
  );
}
