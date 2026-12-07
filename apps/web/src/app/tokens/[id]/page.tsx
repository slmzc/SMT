import Link from "next/link";
import { OperatorList } from "@/components/operator-list";
import { loadOperators } from "@/lib/operators";
import type { Metadata } from "next";
import { SavedTokenReads } from "@/components/saved-token-reads";
import { notFound } from "next/navigation";
import { CHAIN_NAMES, isEvmChain, shortAddress, type BuyerRef, type Chain, findGroupCandidates } from "@smia/shared";
import { ChainMark } from "@/components/chain-tag";
import { getEarlyBuyerRepository, getExtractionProgressRepository, getRepository, getTokenGroupRepository, getTokenQualificationSettingsRepository, getTokenRepository, getTokenResearchRepository } from "@/lib/repository";
import { RefreshTokenResearchButton } from "@/components/refresh-token-research";
import { EvaluateTokenQualificationButton } from "@/components/evaluate-token-qualification";
import { getTokenQualificationRepository } from "@/lib/repository";
import { TokenOverrideForm } from "@/components/token-override-form";
import { deriveTokenTier, effectiveQualification } from "@smia/shared";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { AnalyzeToken } from "@/components/analyze-token";
import { BuyerSummary, VERDICT, pct } from "@/components/buyer-results";
import { BuyerTable } from "@/components/buyer-table";
import { holderShares } from "@/lib/holders";
import { DevCard } from "@/components/dev-card";
import { LiveRefresh } from "@/components/live-refresh";
import { TradeTimeline } from "@/components/viz/trade-timeline";
import { loadDevView } from "@/lib/dev-intel";
import { NetworkGraph } from "@/components/network-graph";
import { loadTokenBuyers } from "@/lib/token-analysis";
import { buildNetworkView } from "@/lib/network-view";
import { getEvmTokenNames, getTokenNames } from "@/lib/token-names";
import { getSettingValues } from "@/lib/runtime-settings";
import { formatDateTime, formatInt, formatSupply } from "@/lib/format";
import { SOL_MINT, buyerClues, habitClues, impliedMarketCap } from "@smia/shared";
import { getT } from "@/lib/lang-server";
import { getQuotes } from "@/lib/market";
import { getTokenSupplies } from "@/lib/token-supply";
import { getEvmSupply } from "@/lib/evm-read";
import { TokenIcon } from "@/components/token-icon";
import { loadActivity } from "@/lib/activity";
import { T } from "@/components/t";
import { ManageEntry } from "@/components/manage-entry";
import { CrossChainLinkForm } from "@/components/cross-chain-link-form";

export const metadata: Metadata = { title: "Token research" };
export const dynamic = "force-dynamic";
/** The analyze action runs in steps; each may take a while. */
export const maxDuration = 60;

export default async function TokenDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ analyze?: string; buyers?: string; risk?: string; goplus?: string; holders?: string; cross?: string; live?: string }> }) {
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
  const groupRepo = await getTokenGroupRepository();
  const tokenGroup = token.groupId && groupRepo ? await groupRepo.getGroup(token.groupId) : null;
  // Fetch market data for all cross-chain group members
  const memberMarkets = new Map<string, { priceUsd: number | null; liquidityUsd: number | null }>();
  if (tokenGroup && tokenGroup.members.length > 1) {
    await Promise.all(tokenGroup.members.filter((m) => m.tokenId !== token.id).map(async (m) => {
      try {
        const snap = await research.listMarketSnapshots(m.tokenId, 1);
        if (snap[0]) memberMarkets.set(m.tokenId, { priceUsd: snap[0].priceUsd ?? null, liquidityUsd: snap[0].liquidityUsd ?? null });
      } catch { /* best effort */ }
    }));
  }
  // Find name-symbol suggestions (NOT auto-grouped) for the cross-chain link form
  const allTokens = await repo.listTokens({ pageSize: 2000 });
  // Chains already represented in the group (including the current token's chain)
  const occupiedChains = new Set<Chain>([token.chain, ...(tokenGroup?.members.map((m) => m.chain) ?? [])]);
  const crossChainSuggestions = findGroupCandidates(
    token.chain, token.address, token.symbol ?? "", token.name,
    allTokens.items.filter((t) => t.id !== token.id).map((t) => ({ id: t.id, chain: t.chain, address: t.address, symbol: t.symbol, name: t.name, groupId: t.groupId })),
  ).filter((c) =>
    c.basis === "name-symbol"
    && !tokenGroup?.members.some((m) => m.tokenId === c.tokenId)
    // Don't suggest a contract on a chain that already has a confirmed member in this group
    && !occupiedChains.has(c.chain),
  );
  const latestMarket = market[0];
  const sp = await searchParams;
  const autoStart = sp.analyze === "1" && buyers.length === 0;
  const topN = (await getSettingValues()).earlyBuyerTopN ?? 20;
  const { views, edges } = await loadTokenBuyers(token, buyers);
  // Early buyers of a Solana token come from the saved analysis; an EVM token's are read inside SavedTokenReads.
  const savedBuyers: BuyerRef[] = isEvmChain(token.chain) ? [] : views.filter((v) => !v.buyer.excluded && v.buyer.rank).map((v) => ({ address: v.buyer.walletAddress, rank: v.buyer.rank }));
  const flags: Record<string, string | undefined> = { ...sp };
  const holderPct = await holderShares(token.chain, token.address);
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
  const habitWallets = await (await getRepository()).lookupWallets("solana", views.slice(0, 40).map((v) => v.buyer.walletAddress));
  const habits = habitClues(await Promise.all([...habitWallets].map(async ([address, w]) => ({ address, trades: await (await getRepository()).listTrades(w.id, 500) }))));
  const devLinked = [...new Set((dev?.insiders ?? []).map((i) => i.address))];
  const clues = [...(devLinked.length ? [{ kind: "dev-money" as const, strength: "moderate" as const, wallets: devLinked, at: "", sol: null, funder: dev!.record.address }] : []), ...buyerClues(
    views.map((v) => ({ address: v.buyer.walletAddress, at: v.buyer.firstBuyAt, sol: v.buyer.quoteKind === "SOL" ? v.buyer.quoteAmount : null })),
    new Map([...ops.trails].map(([a, trail]) => [a, trail.main])),
  ), ...habits];
  const t = await getT();
  const supply = isEvmChain(token.chain) ? (await getEvmSupply(token.chain, token.address)) ?? undefined : (await getTokenSupplies([token.address])).get(token.address);
  // Market cap implied by each buyer's first buy; SOL is converted at today's price, so it is an estimate.
  const solUsd = (await getQuotes([SOL_MINT])).get(SOL_MINT)?.priceUsd ?? null;
  const entryCaps: Record<string, number> = {};
  for (const { buyer } of views) {
    const usd = buyer.quoteAmount == null ? null : buyer.quoteKind === "USD" ? buyer.quoteAmount : buyer.quoteKind === "SOL" && solUsd ? buyer.quoteAmount * solUsd : null;
    const cap = usd !== null && buyer.tokenAmount && supply ? impliedMarketCap(usd, buyer.tokenAmount, supply.supply) : null;
    if (cap !== null) entryCaps[buyer.id] = cap;
  }
  const activity = Object.fromEntries(await loadActivity(views.flatMap((v) => (v.walletId ? [{ address: v.buyer.walletAddress, walletId: v.walletId }] : []))));
  const nameList = [token.address, ...views.flatMap((v) => v.otherWins.slice(0, 3).map((r) => r.mint)), ...(dev?.otherTokens.map((t) => t.mint) ?? [])];
  const tokenNames = isEvmChain(token.chain) ? await getEvmTokenNames(token.chain, nameList) : await getTokenNames(nameList);
  // Stored research first; otherwise what the name look-up and the mint account say.
  const shownName = token.name ?? tokenNames.get(token.address)?.name ?? null;
  const shownSymbol = token.symbol ?? tokenNames.get(token.address)?.symbol ?? null;
  const shownDecimals = token.decimals ?? supply?.decimals ?? null;
  return (
    <>
      <PageHeader
        title={token.symbol ?? token.name ?? tokenNames.get(token.address)?.symbol ?? shortAddress(token.address)}
        subtitle={<span className="inline-flex items-center gap-1"><ChainMark chain={token.chain} />{CHAIN_NAMES[token.chain]} • {shortAddress(token.address, 8, 8)}</span>}
        actions={<><LiveRefresh /><RefreshTokenResearchButton tokenId={token.id} liveMode={token.status === "active"} /><EvaluateTokenQualificationButton tokenId={token.id} liveMode={token.status === "active"} /></>}
      />
      <div className="space-y-4">
        {!shownName || !shownSymbol || shownDecimals === null ? (
          <div className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
            <T s={"Some token details could not be read"} /> ({[!shownName && "name", !shownSymbol && "symbol", shownDecimals === null && "decimals"].filter(Boolean).join(", ")}). <T s={"Press Refresh research. If it stays like this, the address may not be a token on this chain:"} /> <a className="underline" href="#manage"><T s={"Edit or remove"} /></a>
          </div>
        ) : null}
        <section aria-label="Token details" className="card card-pad grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="col-span-2 sm:col-span-5 flex items-center gap-3">
            <TokenIcon url={token.logoUrl ?? tokenNames.get(token.address)?.logoUrl} text={shownSymbol ?? "?"} size={40} />
            <div className="grid flex-1 grid-cols-3 gap-3">
              <div><div className="label"><T s={"Name"} /></div><div className="font-medium">{shownName ?? "unresolved"}</div></div>
              <div><div className="label"><T s={"Symbol"} /></div><div className="font-medium">{shownSymbol ?? "unresolved"}</div></div>
              <div><div className="label"><T s={"Decimals"} /></div><div className="font-medium">{shownDecimals ?? "unresolved"}</div></div>
            </div>
          </div>
          <div className="col-span-2 sm:col-span-5 break-all font-mono text-xs text-muted">{token.address}</div>
          <div><div className="label"><T s={"Total supply"} /></div><div className="font-medium tabular-nums" title={supply ? formatInt(Math.round(supply.supply)) : undefined}>{supply ? formatSupply(supply.supply) : "—"}</div></div>
          <div>
            <div className="label"><span className="inline-flex items-center gap-1"><ChainMark chain={token.chain} size={12} /><T s={"Price"} /></span></div>
            <div className="font-medium">{latestMarket?.priceUsd != null ? `$${latestMarket.priceUsd}` : "—"}</div>
            {latestMarket?.priceUsd != null ? <div className="text-[11px] text-muted">{latestMarket.source}</div> : null}
            {/* Per-network prices from cross-chain group */}
            {tokenGroup && tokenGroup.members.length > 1 ? (
              <div className="mt-1 space-y-0.5">
                {tokenGroup.members.filter((m) => m.tokenId !== token.id).map((m) => {
                  const mm = memberMarkets.get(m.tokenId);
                  return mm?.priceUsd != null ? (
                    <div key={m.tokenId} className="flex items-center gap-1 text-[11px] text-muted">
                      <ChainMark chain={m.chain} size={11} />
                      <span>${mm.priceUsd}</span>
                    </div>
                  ) : null;
                })}
              </div>
            ) : null}
          </div>
          <div>
            <div className="label"><span className="inline-flex items-center gap-1"><ChainMark chain={token.chain} size={12} /><T s={"Liquidity"} /></span></div>
            <div className="font-medium">{latestMarket?.liquidityUsd != null ? `$${Math.round(latestMarket.liquidityUsd).toLocaleString("en-US")}` : "—"}</div>
            {/* Per-network liquidity from cross-chain group */}
            {tokenGroup && tokenGroup.members.length > 1 ? (
              <div className="mt-1 space-y-0.5">
                {tokenGroup.members.filter((m) => m.tokenId !== token.id).map((m) => {
                  const mm = memberMarkets.get(m.tokenId);
                  return mm?.liquidityUsd != null ? (
                    <div key={m.tokenId} className="flex items-center gap-1 text-[11px] text-muted">
                      <ChainMark chain={m.chain} size={11} />
                      <span>${Math.round(mm.liquidityUsd).toLocaleString("en-US")}</span>
                    </div>
                  ) : null;
                })}
              </div>
            ) : null}
          </div>
          <div><div className="label"><T s={"24h volume"} /></div><div className="font-medium">{latestMarket?.volume24hUsd != null ? `$${Math.round(latestMarket.volume24hUsd).toLocaleString("en-US")}` : "—"}</div></div>
          <div><div className="label"><T s={"Market cap"} /></div><div className="font-medium">{latestMarket?.marketCapUsd != null ? `$${Math.round(latestMarket.marketCapUsd).toLocaleString("en-US")}` : "—"}</div></div>
          <div><div className="label">DEX</div><div className="font-medium">{latestMarket?.dex ?? "—"}</div></div>
        </section>
        <CrossChainLinkForm tokenId={token.id} currentChain={token.chain} group={tokenGroup} suggestions={crossChainSuggestions} />
        {isEvmChain(token.chain) ? null : <AnalyzeToken tokenId={token.id} autoStart={autoStart} hasBuyers={views.length > 0} topN={topN} />}
        <SavedTokenReads tokenId={token.id} chain={token.chain} address={token.address} flags={flags} savedBuyers={savedBuyers} />
        {extractionProgress?.lastError ? <p className="text-xs text-warn">Last queue extraction error: {extractionProgress.lastError}</p> : null}
        {dev ? <DevCard dev={dev} tokens={tokenNames} /> : views.length ? <p className="text-xs text-muted"><T s={"The creator (dev) has not been identified. Press “Update / continue analysis”; it needs the token's very first transaction."} /></p> : null}
        {views.length ? (
          <>
            {clues.length ? (
              <section className="card card-pad space-y-2 border-2 border-warn/50" aria-labelledby="cl-h">
                <h2 id="cl-h" className="text-sm font-semibold">{t("Clues of one organiser among the early buyers")}</h2>
                <ul className="space-y-2 text-sm">
                  {clues.slice(0, 8).map((c) => (
                    <li key={`${c.kind}${c.wallets.join()}`}>
                      <Badge tone={c.strength === "moderate" ? "warn" : "neutral"}>{c.strength === "moderate" ? t("moderate clue") : t("weak clue")}</Badge>{" "}
                      {c.kind === "dev-money" ? t("{n} early buyers exchanged money directly with the token creator.", { n: c.wallets.length })
                        : c.kind === "same-hours" ? t("{n} buyers trade in almost the same hours of the day.", { n: c.wallets.length })
                        : c.kind === "same-second" ? t("{n} wallets bought in the same second ({when}).", { n: c.wallets.length, when: formatDateTime(c.at) })
                        : c.kind === "same-size" ? t("{n} wallets bought almost the same amount ({sol} SOL) within a minute.", { n: c.wallets.length, sol: Number(c.sol!.toFixed(3)) })
                        : t("{n} wallets were paid by the same wallet ({funder}).", { n: c.wallets.length, funder: shortAddress(c.funder!, 5, 5) })}
                      <span className="mt-0.5 block text-xs">{c.wallets.slice(0, 10).map((a) => <Link key={a} className="mr-2 font-mono underline" href={`/entity/${a}`}>{shortAddress(a, 4, 4)}</Link>)}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted">{t("Launch bots can produce the same patterns by chance. None of these proves one owner.")}</p>
              </section>
            ) : null}
            <section className="card card-pad space-y-3" aria-labelledby="eb-h">
              <h2 id="eb-h" className="text-sm font-semibold">Early buyers <span className="font-normal text-muted">({buyerCounts.ranked} ranked, {buyerCounts.excluded} pools/services left out)</span></h2>
              {views.some((v) => !v.buyer.launchReached) ? <p className="text-xs text-warn"><T s={"Some ranks mean “earliest observed”, not “first ever”."} /></p> : null}
              <BuyerSummary views={views} />
              <BuyerTable holders={holderPct} entryCaps={entryCaps} activity={activity} views={views} tokens={tokenNames} dev={dev?.record.address} trails={ops.trails} repeatOperators={new Set([...ops.operatorOf].filter(([, o]) => o.proof === "proven" || o.proof === "repeated").map(([a]) => a))} />
            </section>
            <section className="card card-pad space-y-2" aria-labelledby="mw-h">
              <h2 id="mw-h" className="text-sm font-semibold"><T s={"Main wallets behind these buyers"} /></h2>
              <p className="text-xs text-muted"><T s={"Who paid the buying wallets shortly before they bought. Their record is counted together. A very early buy alone does not show skill."} /></p>
              <OperatorList operators={ops.operators} watched={ops.watched} />
            </section>
            <section className="card card-pad space-y-2" aria-labelledby="tl-h">
              <h2 id="tl-h" className="text-sm font-semibold"><T s={"Who bought and sold, and when"} /></h2>
              <TradeTimeline title="Early buyers' trades of this token" points={timeline} />
            </section>
            {net ? (
              <section className="card card-pad space-y-3" aria-labelledby="net-h">
                <h2 id="net-h" className="text-sm font-semibold"><T s={"How these buyers are connected"} /></h2>
                {net.network.groups.length ? (
                  <ul className="space-y-1 text-sm">
                    {net.network.groups.map((g) => <li key={g.index}><b>Group {g.index + 1}</b> ({g.members.length} wallets): {g.sentences.join(" ")}</li>)}
                  </ul>
                ) : <p className="text-sm text-muted"><T s={"No money link between these buyers has been found in the transfers loaded so far."} /></p>}
                <NetworkGraph network={net.network} info={net.info} />
              </section>
            ) : null}
          </>
        ) : null}
        <details className="card card-pad">
          <summary className="cursor-pointer text-sm font-semibold"><T s={"Raw provider snapshots"} /></summary>
          <div className="mt-3 space-y-3">
        <div className="card card-pad">
          <h2 className="text-sm font-semibold"><T s={"Metadata snapshots"} /></h2>
          {meta.length === 0 ? <EmptyState title={<T s={"No metadata snapshots yet"} />}><T s={"Run research to fetch provider metadata."} /></EmptyState> : (
            <ul className="mt-2 space-y-2 text-xs">
              {meta.map((m) => <li key={m.id} className="flex items-center justify-between gap-3 border-t border-line pt-2"><span>{m.source}{" — "}{[m.symbol, m.name, m.decimals != null ? `${m.decimals} decimals` : null].filter(Boolean).join(" · ") || "no identity fields"}</span><span className="text-muted">{formatDateTime(m.fetchedAt)}</span></li>)}
            </ul>
          )}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold"><T s={"Market snapshots"} /></h2>
          {market.length === 0 ? <EmptyState title={<T s={"No market snapshots yet"} />}><T s={"Run research to fetch market and liquidity data."} /></EmptyState> : (
            <ul className="mt-2 space-y-2 text-xs">
              {market.map((m) => <li key={m.id} className="flex items-center justify-between gap-3 border-t border-line pt-2"><span>{m.source}</span><span className="text-muted">{formatDateTime(m.fetchedAt)}</span></li>)}
            </ul>
          )}
        </div>
          </div>
        </details>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold"><T s={"Preliminary qualification"} /></h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={effective.status === "pass" && (qualification || overrides.length) ? "good" : effective.status === "fail" ? "bad" : "neutral"}>{qualification || overrides.length ? effective.status : "not evaluated"}{effective.source === "override" ? " (override)" : ""}</Badge>
            <Badge tone={tier === "priority" || tier === "investigate" ? "good" : tier === "reject" ? "bad" : "neutral"}>tier: {tier}</Badge>
            <span className="text-xs text-muted">{qualification ? `${qualification.version} • ${formatDateTime(qualification.evaluatedAt)}` : <T s={"Run qualification after refreshing research."} />}</span>
          </div>
          {effective.source === "override" ? <p className="mt-2 text-xs text-warn">Manual override active: <b>{effective.status}</b> (automated result: {effective.computedStatus ?? "none"}). Note: {effective.override?.note}</p> : null}
          {qualification?.reasons?.length ? <ul className="mt-2 space-y-1 text-xs text-muted">{qualification.reasons.map((r, i) => <li key={i}>• {r}</li>)}</ul> : null}
          {Array.isArray(qualification?.checks) && qualification.checks.length ? (
            <table className="mt-3 w-full text-xs">
              <thead><tr className="text-left text-muted"><th className="py-1"><T s={"Check"} /></th><th><T s={"Result"} /></th><th><T s={"Observed"} /></th><th><T s={"Threshold"} /></th></tr></thead>
              <tbody>
                {(qualification.checks as Array<{ id: string; label: string; status: string; observed: string; threshold: string }>).map((c) => (
                  <tr key={c.id} className="border-t border-line"><td className="py-1">{c.label}</td><td><Badge tone={c.status === "pass" ? "good" : c.status === "fail" ? "bad" : "neutral"}>{c.status}</Badge></td><td>{c.observed}</td><td className="text-muted">{c.threshold}</td></tr>
                ))}
              </tbody>
            </table>
          ) : null}
          <p className="mt-2 text-xs text-muted"><T s={"Unknown means evidence is missing; it is never treated as safe. Risk checks are observed on-chain fields, not a honeypot or safety verdict."} /></p>
          <h3 className="mt-4 text-sm font-semibold"><T s={"Manual override"} /></h3>
          <TokenOverrideForm tokenId={token.id} hasActiveOverride={effective.source === "override"} />
          {overrides.length ? <ul className="mt-3 space-y-1 text-xs text-muted">{overrides.map((o) => <li key={o.id}>{formatDateTime(o.createdAt)} — {o.status} (auto: {o.computedStatus ?? "none"}){o.revokedAt ? " — cleared" : ""}: {o.note}</li>)}</ul> : null}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold"><T s={"Status"} /></h2>
          <div className="mt-2"><Badge tone={token.status === "active" ? "good" : "neutral"}>{token.status}</Badge></div>
        </div>
      </div>
      <div className="mt-4"><ManageEntry key={token.id} kind="token" id={token.id} chain={token.chain} address={token.address} /></div>
    </>
  );
}
