import type { Metadata } from "next";
import { formatDate, formatDateTime } from "@/lib/format";
import Link from "next/link";
import { BACKTRACK_LIMITS } from "@smia/shared";
import { getBacktrackRepository, getReverseCampaignRepository, getTokenRepository } from "@/lib/repository";
import { createBacktrackAction, createCampaignAction, runCampaignAction } from "./actions";
import { Badge, EmptyState, Notice, PageHeader } from "@/components/ui";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Reverse discovery" };
export const dynamic = "force-dynamic";

export default async function CampaignsPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  const error = (await searchParams)?.error;
  const [campaigns, backtracks, tokens] = await Promise.all([
    (await getReverseCampaignRepository()).listCampaigns(20),
    (await getBacktrackRepository()).list(20),
    (await getTokenRepository()).listTokens({ chain: "solana", status: "active", pageSize: 100 }),
  ]);
  return (
    <>
      <PageHeader
        title={<T s={"Reverse discovery"} />}
        subtitle={<T s={"Backtrack from historical winner tokens to wallets that bought several of them early. A campaign never proves insider status."} />}
      />
      <div className="space-y-4">
        {error ? <Notice tone="warn" title={<T s={"Campaign not created"} />}>{error}</Notice> : null}
        <form action={createBacktrackAction} className="card card-pad space-y-3">
          <h2 className="font-medium"><T s={"New backtracking campaign"} /></h2>
          <div>
            <label className="label" htmlFor="bt-name"><T s={"Campaign name"} /></label>
            <input id="bt-name" name="name" required minLength={3} maxLength={80} className="input" placeholder="November winners" />
          </div>
          <fieldset>
            <legend className="label">Source tokens (you decide which were winners; up to {BACKTRACK_LIMITS.maxTokens})</legend>
            {tokens.items.length === 0 ? (
              <p className="text-sm text-muted">No Solana tokens stored yet. <Link href="/tokens" className="underline"><T s={"Add tokens first"} /></Link>.</p>
            ) : (
              <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
                {tokens.items.map((t) => (
                  <label key={t.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="tokenId" value={t.id} />
                    <span className="truncate">{t.symbol ?? "(no symbol)"} <span className="text-muted">{t.address.slice(0, 6)}…{t.address.slice(-4)}</span></span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
            <div>
              <label className="label" htmlFor="bt-min"><T s={"Bought early in at least"} /></label>
              <input id="bt-min" name="minSourceTokens" type="number" min={1} max={BACKTRACK_LIMITS.maxTokens} defaultValue={2} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="bt-wallets"><T s={"Max wallets"} /></label>
              <input id="bt-wallets" name="maxWallets" type="number" min={1} max={BACKTRACK_LIMITS.maxWallets} defaultValue={20} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="bt-calls"><T s={"API call budget"} /></label>
              <input id="bt-calls" name="maxApiCalls" type="number" min={1} max={BACKTRACK_LIMITS.maxApiCalls} defaultValue={100} className="input" />
            </div>
            <button type="submit" className="btn btn-primary" disabled={tokens.items.length === 0}><T s={"Create"} /></button>
          </div>
        </form>
        {backtracks.map((c) => (
          <Link key={c.id} href={`/campaigns/${c.id}`} className="card card-pad flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-medium">{c.name}</div>
              <div className="text-xs text-muted">{c.apiCallsUsed}/{c.settings.maxApiCalls} API calls • {formatDate(c.createdAt)}</div>
            </div>
            <Badge tone={c.status === "completed" ? "good" : c.status === "budget_exhausted" ? "warn" : "neutral"}>{c.status.replace("_", " ")}</Badge>
          </Link>
        ))}
        <details>
          <summary className="cursor-pointer pt-4 font-medium"><T s={"Seed-wallet campaigns (earlier method)"} /></summary>
          <div className="mt-3 space-y-3">
        <form action={createCampaignAction} className="card card-pad grid gap-3 sm:grid-cols-[1fr_120px_auto] sm:items-end">
          <div>
            <label className="label" htmlFor="campaign-name"><T s={"Campaign name"} /></label>
            <input id="campaign-name" name="name" required minLength={3} maxLength={80} className="input" placeholder="Historical winners" />
          </div>
          <div>
            <label className="label" htmlFor="campaign-limit"><T s={"Seed wallets"} /></label>
            <input id="campaign-limit" name="limit" type="number" min={1} max={50} defaultValue={10} className="input" />
          </div>
          <button type="submit" className="btn btn-primary"><T s={"Create campaign"} /></button>
        </form>
        {campaigns.length === 0 ? (
          <EmptyState title={<T s={"No campaigns yet"} />}><T s={"Create a campaign from top-scored active wallets."} /></EmptyState>
        ) : (
          <div className="space-y-2">
            {campaigns.map((c) => (
              <div key={c.id} className="card card-pad flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-medium">{c.name}</div>
                  <div className="text-xs text-muted">{c.seedCount} seeds • {c.status} • {formatDateTime(c.createdAt)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={c.status === "completed" ? "good" : c.status === "failed" ? "bad" : "neutral"}>{c.status}</Badge>
                  <form action={runCampaignAction}>
                    <input type="hidden" name="id" value={c.id} />
                    <button type="submit" className="btn" disabled={c.status === "running"}><T s={"Run campaign"} /></button>
                  </form>
                </div>
              </div>
            ))}
          </div>
        )}
          </div>
        </details>
      </div>
    </>
  );
}
