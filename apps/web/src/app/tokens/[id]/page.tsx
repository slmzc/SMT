import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { shortAddress } from "@smia/shared";
import { getEarlyBuyerRepository, getExtractionProgressRepository, getTokenQualificationSettingsRepository, getTokenRepository, getTokenResearchRepository } from "@/lib/repository";
import { RefreshTokenResearchButton } from "@/components/refresh-token-research";
import { EvaluateTokenQualificationButton } from "@/components/evaluate-token-qualification";
import { getTokenQualificationRepository } from "@/lib/repository";
import { TokenOverrideForm } from "@/components/token-override-form";
import { deriveTokenTier, effectiveQualification } from "@smia/shared";
import { Badge, EmptyState, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Token research" };
export const dynamic = "force-dynamic";

export default async function TokenDetailPage({ params }: { params: Promise<{ id: string }> }) {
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
  return (
    <>
      <PageHeader
        title={token.symbol ?? token.name ?? shortAddress(token.address)}
        subtitle={`${token.chain} • ${shortAddress(token.address, 8, 8)}`}
        actions={<><RefreshTokenResearchButton tokenId={token.id} liveMode={token.status === "active"} /><EvaluateTokenQualificationButton tokenId={token.id} liveMode={token.status === "active"} /></>}
      />
      <div className="space-y-4">
        {!token.name || !token.symbol || token.decimals === null ? (
          <div className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
            Token details are not fully resolved yet ({[!token.name && "name", !token.symbol && "symbol", token.decimals === null && "decimals"].filter(Boolean).join(", ")} missing). Use <b>Refresh research</b> to retry; unresolved fields are never guessed.
          </div>
        ) : null}
        <div className="card card-pad grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-4 flex items-center gap-3">
            {token.logoUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={token.logoUrl} alt="" width={40} height={40} className="h-10 w-10 rounded-full" /> : null}
            <div className="grid flex-1 gap-3 sm:grid-cols-3">
              <div><div className="label">Name</div><div className="font-medium">{token.name ?? "unresolved"}</div></div>
              <div><div className="label">Symbol</div><div className="font-medium">{token.symbol ?? "unresolved"}</div></div>
              <div><div className="label">Decimals</div><div className="font-medium">{token.decimals ?? "unresolved"}</div></div>
            </div>
          </div>
          <div className="sm:col-span-4 break-all font-mono text-xs text-muted">{token.address}</div>
          <div><div className="label">Price</div><div className="font-medium">{latestMarket?.priceUsd != null ? `$${latestMarket.priceUsd}` : "—"}</div></div>
          <div><div className="label">Liquidity</div><div className="font-medium">{latestMarket?.liquidityUsd != null ? `$${Math.round(latestMarket.liquidityUsd).toLocaleString("en-US")}` : "—"}</div></div>
          <div><div className="label">24h volume</div><div className="font-medium">{latestMarket?.volume24hUsd != null ? `$${Math.round(latestMarket.volume24hUsd).toLocaleString("en-US")}` : "—"}</div></div>
          <div><div className="label">DEX</div><div className="font-medium">{latestMarket?.dex ?? "—"}</div></div>
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Metadata snapshots</h2>
          {meta.length === 0 ? <EmptyState title="No metadata snapshots yet">Run research to fetch provider metadata.</EmptyState> : (
            <ul className="mt-2 space-y-2 text-xs">
              {meta.map((m) => <li key={m.id} className="flex items-center justify-between gap-3 border-t border-line pt-2"><span>{m.source}{" — "}{[m.symbol, m.name, m.decimals != null ? `${m.decimals} decimals` : null].filter(Boolean).join(" · ") || "no identity fields"}</span><span className="text-muted">{m.fetchedAt.slice(0, 16).replace("T", " ")}</span></li>)}
            </ul>
          )}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Market snapshots</h2>
          {market.length === 0 ? <EmptyState title="No market snapshots yet">Run research to fetch market and liquidity data.</EmptyState> : (
            <ul className="mt-2 space-y-2 text-xs">
              {market.map((m) => <li key={m.id} className="flex items-center justify-between gap-3 border-t border-line pt-2"><span>{m.source}</span><span className="text-muted">{m.fetchedAt.slice(0, 16).replace("T", " ")}</span></li>)}
            </ul>
          )}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Preliminary qualification</h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={effective.status === "pass" && (qualification || overrides.length) ? "good" : effective.status === "fail" ? "bad" : "neutral"}>{qualification || overrides.length ? effective.status : "not evaluated"}{effective.source === "override" ? " (override)" : ""}</Badge>
            <Badge tone={tier === "priority" || tier === "investigate" ? "good" : tier === "reject" ? "bad" : "neutral"}>tier: {tier}</Badge>
            <span className="text-xs text-muted">{qualification ? `${qualification.version} • ${qualification.evaluatedAt.slice(0, 16).replace("T", " ")}` : "Run qualification after refreshing research."}</span>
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
          {overrides.length ? <ul className="mt-3 space-y-1 text-xs text-muted">{overrides.map((o) => <li key={o.id}>{o.createdAt.slice(0, 16).replace("T", " ")} — {o.status} (auto: {o.computedStatus ?? "none"}){o.revokedAt ? " — cleared" : ""}: {o.note}</li>)}</ul> : null}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Early buyers <span className="font-normal text-muted">({buyerCounts.ranked} ranked, {buyerCounts.excluded} tagged/excluded)</span></h2>
          {extractionProgress ? (
            <p className="mt-2 text-xs text-muted" data-testid="extraction-progress">
              <Badge tone={extractionProgress.status === "complete" ? "good" : extractionProgress.status === "in_progress" ? "warn" : "neutral"}>{extractionProgress.status.replace("_", " ")}</Badge>{" "}
              {extractionProgress.pagesFetchedTotal} page(s), {extractionProgress.transactionsTotal} transaction(s) over {extractionProgress.runs} run(s).
              {extractionProgress.status === "in_progress" ? " Older history remains; “Extract next” continues from the saved cursor." : null}
              {extractionProgress.stopReason ? ` ${extractionProgress.stopReason}` : null}
              {extractionProgress.lastError ? ` Last error: ${extractionProgress.lastError}` : null}
            </p>
          ) : null}
          {buyers.length === 0 ? <EmptyState title="No early-buyer observations yet">They are recorded when this token is extracted from the qualified queue.</EmptyState> : (
            <>
              {buyers.some((b) => !b.excluded && !b.launchReached) ? <p className="mt-2 text-xs text-warn">Launch was not reached in at least one scan: ranks mean “earliest observed”, not “first ever”.</p> : null}
              <table className="mt-2 w-full text-xs">
                <thead><tr className="text-left text-muted"><th className="py-1">#</th><th>Wallet</th><th>First buy (UTC)</th><th>Amount</th><th>Price / token</th><th>Tx</th><th>Source</th></tr></thead>
                <tbody>
                  {buyers.map((b) => (
                    <tr key={b.id} className="border-t border-line">
                      <td className="py-1">{b.excluded ? "—" : buyers.filter((x) => !x.excluded).indexOf(b) + 1}</td>
                      <td className="font-mono">{shortAddress(b.walletAddress, 5, 5)}{b.excluded ? <> <Badge tone="neutral">{b.tag}: {b.tagLabel}</Badge></> : null}</td>
                      <td>{b.firstBuyAt.slice(0, 19).replace("T", " ")}</td>
                      <td>{b.quoteAmount != null ? `${Math.round(b.quoteAmount * 1e4) / 1e4} ${b.quoteKind}` : "—"}</td>
                      <td title="Calculated from this swap's legs (quote ÷ token amount); not a market quote">{b.pricePerToken != null ? `${Number(b.pricePerToken.toPrecision(4))} ${b.quoteKind}` : "—"}</td>
                      <td className="font-mono"><a className="underline" href={`https://solscan.io/tx/${b.signature}`} target="_blank" rel="noreferrer">{b.signature.slice(0, 8)}…</a></td>
                      <td className="text-muted">{b.provider}{b.dexSource ? ` / ${b.dexSource}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-muted">Evidence only: these wallets are not scored or qualified here. Tags come from the known-entity registry or a high-frequency heuristic. Price per token is calculated from each buy&apos;s swap legs (quote ÷ token amount) in the quote currency shown; it is not a market price and SOL and USD are never mixed.</p>
            </>
          )}
        </div>
        <div className="card card-pad">
          <h2 className="text-sm font-semibold">Status</h2>
          <div className="mt-2"><Badge tone={token.status === "active" ? "good" : "neutral"}>{token.status}</Badge></div>
        </div>
      </div>
    </>
  );
}
