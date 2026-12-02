import { OperatorList } from "@/components/operator-list";
import { loadOperators } from "@/lib/operators";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { shortAddress } from "@smia/shared";
import { getEarlyBuyerRepository, getExtractionProgressRepository, getRepository, getTokenQualificationSettingsRepository, getTokenRepository, getTokenResearchRepository } from "@/lib/repository";
import { RefreshTokenResearchButton } from "@/components/refresh-token-research";
import { EvaluateTokenQualificationButton } from "@/components/evaluate-token-qualification";
import { getTokenQualificationRepository } from "@/lib/repository";
import { TokenOverrideForm } from "@/components/token-override-form";
import { deriveTokenTier, effectiveQualification } from "@smia/shared";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { AnalyzeToken } from "@/components/analyze-token";
import { BuyerSummary, VERDICT, pct } from "@/components/buyer-results";
import { BuyerTable } from "@/components/buyer-table";
import { DevCard } from "@/components/dev-card";
import { LiveRefresh } from "@/components/live-refresh";
import { TradeTimeline } from "@/components/viz/trade-timeline";
import { loadDevView } from "@/lib/dev-intel";
import { NetworkGraph } from "@/components/network-graph";
import { loadTokenBuyers } from "@/lib/token-analysis";
import { buildNetworkView } from "@/lib/network-view";
import { getTokenNames } from "@/lib/token-names";
import { getSettingValues } from "@/lib/runtime-settings";
import { formatDateTime, formatInt, formatSupply } from "@/lib/format";
import { SOL_MINT, impliedMarketCap } from "@smia/shared";
import { getQuotes } from "@/lib/market";
import { getTokenSupplies } from "@/lib/token-supply";
import { loadActivity } from "@/lib/activity";

export const metadata: Metadata = { title: "Token research" };
export const dynamic = "force-dynamic";
/** The analyze action runs in steps; each may take a while. */
export const maxDuration = 60;

export default async function TokenDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ analyze?: string }> }) {
  const { id } = await params;
  const repo = await getTokenRepository();
  const research = await getTokenResearchRepository();
  const qualifications = await getTokenQualificationRepository();
  const earlyRepo = await getEarlyBuyerRepository();
  const extractionProgress = await (await getExtractionProgressRepository()).get(id);
  const [token, meta, market, qualification, overrides, buyers, buyerCounts] = await Promise.all([
    repo.getToken(id),
    research.listMetadataSnapshots(id, 10),
    research.listMarketSnapshots(id, 10),
    qualifications.latest(id),
    qualifications.listOverrides(id),
    earlyRepo.listForToken(id, { includeExcluded: true, limit: 100 }),
    earlyRepo.countForToken(id),
  ]);
  const effective = effectiveQualification(qualification, overrides[0] ?? null);
  const tokenSettings = await (await getTokenQualificationSettingsRepository()).get();
  const tier = deriveTokenTier(effective.status, { liquidityUsd: market[0]?.liquidityUsd, volume24hUsd: market[0]?.volume24hUsd }, tokenSettings);
  if (!token) notFound();
  const latestMarket = market[0];
  const autoStart = (await searchParams).analyze === "1" && buyers.length === 0;
  const topN = (await getSettingValues()).earlyBuyerTopN ?? 20;
  const { views, edges } = await loadTokenBuyers(token, buyers);
  const { view: dev, edges: devEdges } = await loadDevView(token, views.map((v) => v.buyer.walletAddress));
  const allEdges = [...new Map([...edges, ...devEdges].map((e) => [`${e.type}|${e.from}|${e.to}`, e])).values()];
  const walletRepo = await getRepository();
  // Every buyer's stored trades of this token: who bought and sold, and when.
  const timeline = (await Promise.all(views.map(async (v) => (v.walletId ? (await walletRepo.listTrades(v.walletId, 2000)) : [])
    .filter((t) => t.tokenMint === token.address)
    .map((t) => ({ at: t.blockTime, side: t.side, sol: t.quoteKind === "SOL" ? t.quoteAmount : null, label: `#${v.buyer.rank} ${shortAddress(v.buyer.walletAddress, 4, 4)}`, href: `/wallets/${v.walletId}`, dev: dev?.record.address === v.buyer.walletAddress }))))).flat();
  if (dev && !views.some((v) => v.buyer.walletAddress === dev.record.address)) {
    timeline.push(...dev.trades.map((t) => ({ at: t.blockTime, side: t.side, sol: t.quoteKind === "SOL" ? t.quoteAmount : null, label: dev.label ?? shortAddress(dev.record.address, 4, 4), href: `/wallets/${dev.walletId}`, dev: true })));
  }
  const net = views.length
    ? await buildNetworkView(
        [...views.map((v) => ({ address: v.buyer.walletAddress, firstBuyAt: v.buyer.firstBuyAt })),
          ...(dev && !views.some((v) => v.buyer.walletAddress === dev.record.address) ? [{ address: dev.record.address }] : [])],
        allEdges,
        new Map(views.map((v) => [v.buyer.walletAddress, {
          verdict: v.here?.verdict ?? "unknown",
          detail: [`Buyer #${v.buyer.rank} of this token: ${VERDICT[v.here?.verdict ?? "unknown"].text} ${pct(v.here?.roiPct ?? null)}`.trim() + ".", ...(v.otherWins.length ? [`Also won on ${v.otherWins.length} other token(s).`] : [])],
        }])),
      )
    : null;
  const ops = await loadOperators(views.map((v) => v.buyer.walletAddress), new Map(views.map((v) => [v.buyer.walletAddress, v.buyer.firstBuyAt])));
  const supply = token.chain === "solana" ? (await getTokenSupplies([token.address])).get(token.address) : undefined;
  // Market cap implied by each buyer's first buy; SOL is converted at today's price, so it is an estimate.
  const solUsd = (await getQuotes([SOL_MINT])).get(SOL_MINT)?.priceUsd ?? null;
  const entryCaps: Record<string, number> = {};
  for (const { buyer } of views) {
    const usd = buyer.quoteAmount == null ? null : buyer.quoteKind === "USD" ? buyer.quoteAmount : buyer.quoteKind === "SOL" && solUsd ? buyer.quoteAmount * solUsd : null;
    const cap = usd !== null && buyer.tokenAmount && supply ? impliedMarketCap(usd, buyer.tokenAmount, supply.supply) : null;
    if (cap !== null) entryCaps[buyer.id] = cap;
  }
  const activity = Object.fromEntries(await loadActivity(views.flatMap((v) => (v.walletId ? [{ address: v.buyer.walletAddress, walletId: v.walletId }] : []))));
  const tokenNames = await getTokenNames([token.address, ...views.flatMap((v) => v.otherWins.slice(0, 3).map((r) => r.mint)), ...(dev?.otherTokens.map((t) => t.mint) ?? [])]);
  // Stored research first; otherwise what the name look-up and the mint account say.
  const shownName = token.name ?? tokenNames.get(token.address)?.name ?? null;
  const shownSymbol = token.symbol ?? tokenNames.get(token.address)?.symbol ?? null;
  const shownDecimals = token.decimals ?? supply?.decimals ?? null;
  return (
    <>
      <PageHeader
        title={token.symbol ?? token.name ?? tokenNames.get(token.address)?.symbol ?? shortAddress(token.address)}
        subtitle={`${token.chain} • ${shortAddress(token.address, 8, 8)}`}
        actions={<><LiveRefresh /><RefreshTokenResearchButton tokenId={token.id} liveMode={token.status === "active"} /><EvaluateTokenQualificationButton tokenId={token.id} liveMode={token.status === "active"} /></>}
      />
      <div className="space-y-4">
        {!shownName || !shownSymbol || shownDecimals === null ? (
          <div className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
            Token details are not fully resolved yet ({[!shownName && "name", !shownSymbol && "symbol", shownDecimals === null && "decimals"].filter(Boolean).join(", ")} missing). Use <b>Refresh research</b> to retry; unresolved fields are never guessed.
          </div>
        ) : null}
        <section aria-label="Token details" className="card card-pad grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="col-span-2 sm:col-span-5 flex items-center gap-3">
            {token.logoUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={token.logoUrl} alt="" width={40} height={40} className="h-10 w-10 rounded-full" /> : null}
            <div className="grid flex-1 grid-cols-3 gap-3">
              <div><div className="label">Name</div><div className="font-medium">{shownName ?? "unresolved"}</div></div>
              <div><div className="label">Symbol</div><div className="font-medium">{shownSymbol ?? "unresolved"}</div></div>
              <div><div className="label">Decimals</div><div className="font-medium">{shownDecimals ?? "unresolved"}</div></div>
            </div>
          </div>
          <div className="col-span-2 sm:col-span-5 break-all font-mono text-xs text-muted">{token.address}</div>
          <div><div className="label">Total supply</div><div className="font-medium tabular-nums" title={supply ? formatInt(Math.round(supply.supply)) : undefined}>{supply ? formatSupply(supply.supply) : "—"}</div></div>
          <div><div className="label">Price</div><div className="font-medium">{latestMarket?.priceUsd != null ? `$${latestMarket.priceUsd}` : "—"}</div></div>
          <div><div className="label">Liquidity</div><div className="font-medium">{latestMarket?.liquidityUsd != null ? `$${Math.round(latestMarket.liquidityUsd).toLocaleString("en-US")}` : "—"}</div></div>
          <div><div className="label">24h volume</div><div className="font-medium">{latestMarket?.volume24hUsd != null ? `$${Math.round(latestMarket.volume24hUsd).toLocaleString("en-US")}` : "—"}</div></div>
          <div><div className="label">Market cap</div><div className="font-medium">{latestMarket?.marketCapUsd != null ? `$${Math.round(latestMarket.marketCapUsd).toLocaleString("en-US")}` : "—"}</div></div>
          <div><div className="label">DEX</div><div className="font-medium">{latestMarket?.dex ?? "—"}</div></div>
        </section>
        <AnalyzeToken tokenId={token.id} autoStart={autoStart} hasBuyers={views.length > 0} topN={topN} />
        {extractionProgress?.lastError ? <p className="text-xs text-warn">Last queue extraction error: {extractionProgress.lastError}</p> : null}
        {dev ? <DevCard dev={dev} tokens={tokenNames} /> : views.length ? <p className="text-xs text-muted">The creator (dev) has not been identified. Press “Update / continue analysis”; it needs the token&apos;s very first transaction.</p> : null}
        {views.length ? (
          <>
            <section className="card card-pad space-y-3" aria-labelledby="eb-h">
              <h2 id="eb-h" className="text-sm font-semibold">Early buyers <span className="font-normal text-muted">({buyerCounts.ranked} ranked, {buyerCounts.excluded} pools/services left out)</span></h2>
              {views.some((v) => !v.buyer.launchReached) ? <p className="text-xs text-warn">Some ranks mean “earliest observed”, not “first ever”.</p> : null}
              <BuyerSummary views={views} />
              <BuyerTable entryCaps={entryCaps} activity={activity} views={views} tokens={tokenNames} dev={dev?.record.address} trails={ops.trails} repeatOperators={new Set([...ops.operatorOf].filter(([, o]) => o.proof === "proven" || o.proof === "repeated").map(([a]) => a))} />
            </section>
            <section className="card card-pad space-y-2" aria-labelledby="mw-h">
              <h2 id="mw-h" className="text-sm font-semibold">Main wallets behind these buyers</h2>
              <p className="text-xs text-muted">Who paid the buying wallets shortly before they bought. Their record is counted together. A very early buy alone does not show skill.</p>
              <OperatorList operators={ops.operators} watched={ops.watched} />
            </section>
            <section className="card card-pad space-y-2" aria-labelledby="tl-h">
              <h2 id="tl-h" className="text-sm font-semibold">Who bought and sold, and when</h2>
              <TradeTimeline title="Early buyers' trades of this token" points={timeline} />
            </section>
            {net ? (
              <section className="card card-pad space-y-3" aria-labelledby="net-h">
                <h2 id="net-h" className="text-sm font-semibold">How these buyers are connected</h2>
                {net.network.groups.length ? (
                  <ul className="space-y-1 text-sm">
                    {net.network.groups.map((g) => <li key={g.index}><b>Group {g.index + 1}</b> ({g.members.length} wallets): {g.sentences.join(" ")}</li>)}
                  </ul>
                ) : <p className="text-sm text-muted">No money link between these buyers has been found in the transfers loaded so far.</p>}
                <NetworkGraph network={net.network} info={net.info} />
              </section>
            ) : null}
          </>
        ) : null}
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Metadata snapshots</h2>
          {meta.length === 0 ? <EmptyState title="No metadata snapshots yet">Run research to fetch provider metadata.</EmptyState> : (
            <ul className="mt-2 space-y-2 text-xs">
              {meta.map((m) => <li key={m.id} className="flex items-center justify-between gap-3 border-t border-line pt-2"><span>{m.source}{" — "}{[m.symbol, m.name, m.decimals != null ? `${m.decimals} decimals` : null].filter(Boolean).join(" · ") || "no identity fields"}</span><span className="text-muted">{formatDateTime(m.fetchedAt)}</span></li>)}
            </ul>
          )}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Market snapshots</h2>
          {market.length === 0 ? <EmptyState title="No market snapshots yet">Run research to fetch market and liquidity data.</EmptyState> : (
            <ul className="mt-2 space-y-2 text-xs">
              {market.map((m) => <li key={m.id} className="flex items-center justify-between gap-3 border-t border-line pt-2"><span>{m.source}</span><span className="text-muted">{formatDateTime(m.fetchedAt)}</span></li>)}
            </ul>
          )}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Preliminary qualification</h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={effective.status === "pass" && (qualification || overrides.length) ? "good" : effective.status === "fail" ? "bad" : "neutral"}>{qualification || overrides.length ? effective.status : "not evaluated"}{effective.source === "override" ? " (override)" : ""}</Badge>
            <Badge tone={tier === "priority" || tier === "investigate" ? "good" : tier === "reject" ? "bad" : "neutral"}>tier: {tier}</Badge>
            <span className="text-xs text-muted">{qualification ? `${qualification.version} • ${formatDateTime(qualification.evaluatedAt)}` : "Run qualification after refreshing research."}</span>
          </div>
          {effective.source === "override" ? <p className="mt-2 text-xs text-warn">Manual override active: <b>{effective.status}</b> (automated result: {effective.computedStatus ?? "none"}). Note: {effective.override?.note}</p> : null}
          {qualification?.reasons?.length ? <ul className="mt-2 space-y-1 text-xs text-muted">{qualification.reasons.map((r, i) => <li key={i}>• {r}</li>)}</ul> : null}
          {Array.isArray(qualification?.checks) && qualification.checks.length ? (
            <table className="mt-3 w-full text-xs">
              <thead><tr className="text-left text-muted"><th className="py-1">Check</th><th>Result</th><th>Observed</th><th>Threshold</th></tr></thead>
              <tbody>
                {(qualification.checks as Array<{ id: string; label: string; status: string; observed: string; threshold: string }>).map((c) => (
                  <tr key={c.id} className="border-t border-line"><td className="py-1">{c.label}</td><td><Badge tone={c.status === "pass" ? "good" : c.status === "fail" ? "bad" : "neutral"}>{c.status}</Badge></td><td>{c.observed}</td><td className="text-muted">{c.threshold}</td></tr>
                ))}
              </tbody>
            </table>
          ) : null}
          <p className="mt-2 text-xs text-muted">Unknown means evidence is missing; it is never treated as safe. Risk checks are observed on-chain fields, not a honeypot or safety verdict.</p>
          <h3 className="mt-4 text-sm font-semibold">Manual override</h3>
          <TokenOverrideForm tokenId={token.id} hasActiveOverride={effective.source === "override"} />
          {overrides.length ? <ul className="mt-3 space-y-1 text-xs text-muted">{overrides.map((o) => <li key={o.id}>{formatDateTime(o.createdAt)} — {o.status} (auto: {o.computedStatus ?? "none"}){o.revokedAt ? " — cleared" : ""}: {o.note}</li>)}</ul> : null}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Status</h2>
          <div className="mt-2"><Badge tone={token.status === "active" ? "good" : "neutral"}>{token.status}</Badge></div>
        </div>
      </div>
    </>
  );
}
