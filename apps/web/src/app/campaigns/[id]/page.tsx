import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { shortAddress, summarizeBacktrack, BACKTRACK_LIMITS } from "@smia/shared";
import { getTokenNames } from "@/lib/token-names";
import { getBacktrackRepository, getConfig } from "@/lib/repository";
import { addBudgetAction, runBacktrackAction } from "../actions";
import { Badge, EmptyState, Notice, PageHeader, Stat } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Backtracking campaign" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const when = formatDateTime;

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ message?: string }> }) {
  const { id } = await params;
  const message = (await searchParams)?.message;
  const repo = await getBacktrackRepository();
  const campaign = await repo.get(id).catch(() => null);
  if (!campaign) notFound();
  const [tokens, wallets] = await Promise.all([repo.listTokens(id), repo.listWallets(id)]);
  const s = summarizeBacktrack(tokens, wallets);
  const names = await getTokenNames([...tokens.map((t) => t.mint), ...wallets.flatMap((w) => w.evidence.map((e) => e.mint))]);
  const nameOf = (mint: string, symbol: string | null) => symbol ?? names.get(mint)?.symbol ?? shortAddress(mint);
  const cfg = getConfig();
  const live = cfg.mode === "live" && Boolean(cfg.heliusKey);
  const done = campaign.status === "completed";

  return (
    <>
      <PageHeader
        title={campaign.name}
        subtitle={<T s={"Each run processes up to 3 steps (a source token or a wallet) and saves progress. States come from the wallet qualification gates only."} />}
        actions={
          <form action={runBacktrackAction}>
            <input type="hidden" name="id" value={id} />
            <button type="submit" className="btn btn-primary" disabled={!live || done || campaign.status === "budget_exhausted"}>
              {campaign.status === "draft" ? <T s={"Start"} /> : <T s={"Resume"} />}
            </button>
          </form>
        }
      />
      <div className="space-y-4">
        <Link href="/campaigns" className="text-sm underline"><T s={"All campaigns"} /></Link>
        {!live ? <Notice tone="warn" title={<T s={"Runs are not available"} />}>A connected database and HELIUS_API_KEY are needed.</Notice> : null}
        {message ?? campaign.note ? <Notice tone="info" title={campaign.status.replace("_", " ")}>{message ?? campaign.note}</Notice> : null}
        {campaign.status === "budget_exhausted" && campaign.settings.maxApiCalls < BACKTRACK_LIMITS.maxApiCalls ? (
          <form action={addBudgetAction} className="card card-pad flex flex-wrap items-end gap-3">
            <input type="hidden" name="id" value={id} />
            <div>
              <label className="label" htmlFor="extra"><T s={"Extra API calls"} /></label>
              <input id="extra" name="extra" type="number" min={1} max={BACKTRACK_LIMITS.maxApiCalls - campaign.settings.maxApiCalls} defaultValue={Math.min(50, BACKTRACK_LIMITS.maxApiCalls - campaign.settings.maxApiCalls)} className="input" />
            </div>
            <button type="submit" className="btn"><T s={"Add budget"} /></button>
          </form>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={<T s={"Source tokens done"} />} value={`${s.tokens.done}/${s.tokens.total}`} hint={`${s.tokens.partial} partial history, ${s.tokens.failed} failed`} />
          <Stat label={<T s={"Wallets investigated"} />} value={`${s.wallets.done}/${s.wallets.total}`} hint={`${s.wallets.pending} pending, ${s.wallets.failed} failed, ${s.wallets.skipped} skipped`} />
          <Stat label={<T s={"Repeat early buyers"} />} value={s.wallets.repeat} hint={`${campaign.belowMinimum} below minimum, ${campaign.overCap} over wallet cap`} />
          <Stat label={<T s={"API calls"} />} value={`${campaign.apiCallsUsed}/${campaign.settings.maxApiCalls}`} />
        </div>

        <section className="card card-pad space-y-2">
          <h2 className="font-medium"><T s={"Source tokens"} /></h2>
          {tokens.map((t) => (
            <div key={t.tokenId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div>
                <Link href={`/tokens/${t.tokenId}`} className="underline">{nameOf(t.mint, t.symbol)}</Link>
                <span className="text-muted">{t.status === "pending" && t.pagesUsed === 0 ? " • not processed yet" : ` • ${t.buyersFound} early buyers • ${t.launchReached ? "launch reached" : "earliest observed only"}`}{t.note ? ` • ${t.note}` : ""}</span>
              </div>
              <Badge tone={t.status === "done" ? "good" : t.status === "failed" ? "bad" : "neutral"}>{t.status}</Badge>
            </div>
          ))}
        </section>

        {wallets.length === 0 ? (
          <EmptyState title={<T s={"No candidate wallets yet"} />}>{done ? <T s={"No wallet met the repeat minimum."} /> : <T s={"Wallets appear after all source tokens are processed."} />}</EmptyState>
        ) : (
          wallets.map((w) => (
            <section key={w.address} className="card card-pad space-y-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {w.walletId ? <Link href={`/wallets/${w.walletId}`} className="font-mono underline">{shortAddress(w.address)}</Link> : <span className="font-mono">{shortAddress(w.address)}</span>}
                <div className="flex gap-2">
                  {w.lifecycleState ? <Badge tone="neutral">{w.lifecycleState}</Badge> : null}
                  <Badge tone={w.status === "done" ? "good" : w.status === "failed" ? "bad" : "neutral"}>{w.status}</Badge>
                </div>
              </div>
              {w.outcomes ? (
                <div>
                  Other tokens (calculated): {w.outcomes.successful} successful, {w.outcomes.failed} failed, {w.outcomes.unresolved} unresolved of {w.outcomes.otherTokens}
                  {w.score !== null ? ` • score ${Math.round(w.score)}` : ""}{w.confidence !== null ? ` • confidence ${w.confidence.toFixed(2)}` : ""}
                </div>
              ) : null}
              <ul className="text-muted">
                {w.evidence.map((e) => (
                  <li key={e.tokenId}>
                    <span title={e.mint}>{nameOf(e.mint, e.symbol)}</span>: bought {when(e.firstBuyAt)}{e.rank ? `, #${e.rank} ${e.launchReached ? "from launch" : "earliest observed"}` : ""} •{" "}
                    <a className="underline" href={`https://solscan.io/tx/${encodeURIComponent(e.signature)}`} target="_blank" rel="noreferrer"><T s={"transaction"} /></a>
                  </li>
                ))}
              </ul>
              {w.note ? <div className="text-xs text-muted">{w.note}</div> : null}
            </section>
          ))
        )}
      </div>
    </>
  );
}
