import type { Metadata } from "next";
import Link from "next/link";
import {
  CANDIDATE_STATUSES,
  INTERNAL_SOURCE_DEFS,
  LARGE_HOLDER_SOURCE_DEF,
  RECURRENCE_SOURCE_DEF,
  TOKEN_SOURCE_DEFS,
  shortAddress,
  utcDay,
} from "@smia/shared";
import { getClusterRepository, getDiscoveryRepository, getRepository, getReverseCampaignRepository, getTokenRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { QUAL_1_DEFAULTS } from "@smia/shared";
import { isDiscoveryStale, qualificationSummary } from "@/lib/radar-nav";
import { getVersion } from "@/lib/version";
import { formatInt, formatDateTime } from "@/lib/format";
import { RadarNav } from "@/components/radar-nav";
import { Badge, EmptyState, Notice, PageHeader, Stat } from "@/components/ui";
import { SeedListForm } from "@/components/seed-list-form";
import { InternalSourcesRun } from "@/components/internal-sources-run";
import { TokenTargetsPanel } from "@/components/token-targets-panel";
import { withTokenNames } from "@/lib/token-names";
import { InvestigateQueue } from "@/components/investigate-queue";
import { AutomationPanel } from "@/components/automation-panel";
import { T } from "@/components/t";
import { LiveRefresh } from "@/components/live-refresh";

export const metadata: Metadata = { title: "Smart Money Radar" };
export const dynamic = "force-dynamic";

export default async function RadarPage() {
  const cfg = await getRuntimeConfig();
  const v = getVersion();
  const [wallets, discovery, tokens] = await Promise.all([getRepository(), getDiscoveryRepository(), getTokenRepository()]);
  const [counts, rejections, sources, targets, used, decided, settings, runs] = await Promise.all([
    discovery.countByStatus(),
    discovery.listRejections({ limit: 10 }),
    discovery.listSources(),
    discovery.listTargets({ chain: "solana" }),
    wallets.getProviderUsage("helius", utcDay(new Date())),
    Promise.all([
      discovery.listCandidates({ status: "qualified", sort: "updated", pageSize: 5 }),
      discovery.listCandidates({ status: "rejected", sort: "updated", pageSize: 5 }),
    ]).then(async ([q, r]) => {
      const items = [...q.items, ...r.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8);
      return Promise.all(items.map(async (c) => ({ c, address: (await wallets.getWallet(c.walletId))?.address ?? null })));
    }),
    discovery.getSettings(),
    discovery.listRuns({ limit: 8 }),
  ]);
  const tokenPage = await tokens.listTokens({ pageSize: 5 });
  const [clusterList, campaignList] = await Promise.all([
    getClusterRepository().then((r) => r.listClusters(undefined, { includeDismissed: false })).catch(() => []),
    getReverseCampaignRepository().then((r) => r.listCampaigns(5)).catch(() => []),
  ]);
  const registered = new Set(sources.map((s) => s.id));
  const live = cfg.mode === "live";

  return (
    <>
      <RadarNav active="hub" />
      <PageHeader
        title={<T s={"Smart Money Radar"} />}
        subtitle={<T s={"Discovery sources feed one candidate queue. Review candidates, check run history and tune limits from the sections above."} />}
        actions={<><LiveRefresh seconds={60} /><Link href="/radar/candidates" className="btn"><T s={"Candidate list →"} /></Link><Link href="/radar/history" className="btn"><T s={"History →"} /></Link><Link href="/radar/settings" className="btn"><T s={"Settings →"} /></Link><Badge tone="accent" title="Sub-milestone in progress toward v0.4.0">{v.subMilestone ? `${v.subMilestone} · in progress` : "SMR 2.0"}</Badge></>}
      />
      <div className="mb-4">
        <Notice tone="warn" title={<T s={"A candidate is a lead, not a recommendation"} />}><T s={"Discovery only finds addresses worth checking. It is not a score and never means “smart money”. Seed lists are supplied by you; counterparties and funders come from stored transfer evidence, and a transfer or funding event is not proof of common ownership."} /></Notice>
      </div>

      {isDiscoveryStale(runs[0]?.startedAt) ? (
        <div className="mb-4"><Notice tone="warn" title={<T s={"Discovery data may be stale"} />}>{runs.length === 0 ? <T s={"No discovery run has happened yet."} /> : <T s={"The last run started more than 24 hours ago."} />} Candidates below reflect the last run; start one with “Run now” or enable automation.</Notice></div>
      ) : null}
      <section aria-label="Candidate queue" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {CANDIDATE_STATUSES.map((s) => <Stat key={s} label={s} value={formatInt(counts[s])} />)}
      </section>

      <section className="card card-pad mt-3" aria-labelledby="intel-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="intel-h" className="text-sm font-semibold"><T s={"SMR Intelligence"} /></h2>
          <div className="flex flex-wrap gap-2">
            <Link href="/tokens" className="btn"><T s={"Tokens →"} /></Link>
            <Link href="/clusters" className="btn"><T s={"Clusters →"} /></Link>
            <Link href="/campaigns" className="btn"><T s={"Campaigns →"} /></Link>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={<T s={"Tokens tracked"} />} value={formatInt(tokenPage.total)} />
          <Stat label={<T s={"Clusters"} />} value={formatInt(clusterList.length)} />
          <Stat label={<T s={"Campaigns"} />} value={formatInt(campaignList.length)} />
          <Stat label={<T s={"Token targets"} />} value={formatInt(targets.length)} />
        </div>
        <p className="mt-2 text-xs text-muted"><T s={"Token intake, cluster inference and reverse-discovery campaigns are investigation tools. They never prove insider status or guarantee profitability."} /></p>
      </section>

      <section className="card card-pad mt-3" aria-labelledby="token-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="token-h" className="text-sm font-semibold"><T s={"Token Intelligence"} /></h2>
          <Link href="/tokens" className="btn"><T s={"Open tokens →"} /></Link>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label={<T s={"Tokens tracked"} />} value={formatInt(tokenPage.total)} />
          <Stat label={<T s={"Latest token"} />} value={tokenPage.items[0]?.symbol ?? tokenPage.items[0]?.name ?? "—"} />
          <Stat label={<T s={"Latest source"} />} value={tokenPage.items[0]?.source ?? "—"} />
        </div>
        {tokenPage.items.length === 0 ? (
          <p className="mt-3 text-xs text-muted"><T s={"No token research records yet. Add a mint manually or run automatic token discovery."} /></p>
        ) : (
          <ul className="mt-3 divide-y divide-line text-sm">
            {tokenPage.items.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <Link href={`/tokens/${t.id}`} className="font-medium hover:underline">{t.symbol ?? t.name ?? shortAddress(t.address)}</Link>
                  <Link href={`/search?q=${t.address}`} className="font-mono text-xs text-accent hover:underline">{shortAddress(t.address, 6, 6)}</Link>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted">
                  <Badge tone={t.status === "active" ? "good" : "neutral"}>{t.status}</Badge>
                  <span>{t.source}</span>
                  <span>{t.intakeCount} intake{t.intakeCount === 1 ? "" : "s"}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card card-pad mt-3" aria-labelledby="src-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="src-h" className="text-sm font-semibold"><T s={"Sources"} /></h2>
          <span className="text-xs text-muted">API calls today (resets 05:30 am): {formatInt(used)} / {formatInt(cfg.dailyApiCap)} · internal sources add 0</span>
        </div>
        <ul className="divide-y divide-line text-sm">
          <li className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0"><div className="font-medium"><T s={"Seed lists"} /></div><div className="text-xs text-muted">Your own pasted addresses (below). One source per list: <code className="font-mono">seed:&lt;name&gt;</code>.</div></div>
            <Badge tone="good"><T s={"Available"} /></Badge>
          </li>
          {INTERNAL_SOURCE_DEFS.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="font-medium">{d.label}</div>
                <div className="text-xs text-muted">{d.available ? d.description : d.unavailableNote}</div>
              </div>
              <div className="flex items-center gap-2">
                {registered.has(d.id) ? <Badge title="Row exists in discovery_sources"><T s={"Registered"} /></Badge> : null}
                {d.available ? <Badge tone="good"><T s={"Available"} /></Badge> : <Badge tone="neutral"><T s={"Available after M6"} /></Badge>}
              </div>
            </li>
          ))}
          {TOKEN_SOURCE_DEFS.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="font-medium">{d.label}</div>
                <div className="text-xs text-muted">{d.description}</div>
              </div>
              <div className="flex items-center gap-2">
                {registered.has(d.id) ? <Badge title="Row exists in discovery_sources"><T s={"Registered"} /></Badge> : null}
                <Badge tone="good"><T s={"Available"} /></Badge>
              </div>
            </li>
          ))}
          {[LARGE_HOLDER_SOURCE_DEF, RECURRENCE_SOURCE_DEF].map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="font-medium">{d.label}</div>
                <div className="text-xs text-muted">{d.description}</div>
              </div>
              <div className="flex items-center gap-2">
                {registered.has(d.id) ? <Badge title="Row exists in discovery_sources"><T s={"Registered"} /></Badge> : null}
                <Badge tone="good"><T s={"Available"} /></Badge>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-3"><InternalSourcesRun /></div>
        {!live ? <p className="mt-2 text-xs text-muted"><T s={"Demo mode: only synthetic data is used. Monitored/watchlisted synthetic wallets with stored synthetic relationships can produce synthetic candidates."} /></p> : null}
      </section>

      <AutomationPanel
        settings={settings}
        runs={runs}
        usedToday={used}
        dailyCap={cfg.dailyApiCap}
        automationShare={cfg.automationShare}
        cronConfigured={Boolean(cfg.cronSecret)}
        runDisabledReason={null}
      />

      <div className="mt-3"><TokenTargetsPanel targets={await withTokenNames(targets)} liveMode={live} hasProvider={Boolean(cfg.heliusKey)} /></div>

      <div className="mt-3"><SeedListForm liveImport={live} /></div>

      <section className="card card-pad mt-3" aria-labelledby="inv-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="inv-h" className="text-sm font-semibold">Investigation <span className="font-normal text-muted"><T s={"· history → preliminary metrics → screen"} /></span></h2>
          <span className="text-xs text-muted">{cfg.candidateMaxPages} page(s) per candidate · SMIA_CANDIDATE_MAX_PAGES · fresh stored data (&lt; 6 h) is reused</span>
        </div>
        <p className="mb-3 text-xs text-muted">
          Rule set <code className="font-mono">qual-1</code>: {qualificationSummary(settings.qualification, QUAL_1_DEFAULTS)} (editable in Settings). Passing is a <strong><T s={"preliminary screen only — not a score"} /></strong> (scoring is M5). Partial history is labelled; a partial wallet that falls short is &ldquo;insufficient observed data&rdquo;, never &ldquo;weak&rdquo;. Highest priority (processing order only) goes first.
        </p>
        <InvestigateQueue queued={counts.queued} disabledReason={!live ? "Demo mode: live history is never fetched into synthetic data." : !cfg.heliusKey ? "HELIUS_API_KEY is not configured on the server." : null} />
        {decided.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left text-xs">
              <thead className="text-muted"><tr><th className="py-1.5 pr-2"><T s={"Wallet"} /></th><th className="py-1.5 pr-2"><T s={"Status"} /></th><th className="py-1.5 pr-2"><T s={"Code"} /></th><th className="py-1.5"><T s={"Reason (metric values + coverage)"} /></th></tr></thead>
              <tbody>
                {decided.map(({ c, address }) => (
                  <tr key={c.id} className="border-t border-line align-top">
                    <td className="py-1 pr-2 font-mono">{address ? <Link href={`/search?q=${address}`} className="text-accent hover:underline">{shortAddress(address)}</Link> : "—"}</td>
                    <td className="py-1 pr-2"><Badge tone={c.status === "qualified" ? "good" : "warn"}>{c.status === "qualified" ? "preliminary screen passed" : "rejected"}</Badge></td>
                    <td className="py-1 pr-2">{c.reasonCode ?? "—"}</td>
                    <td className="py-1 text-muted">{c.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="card card-pad mt-3" aria-labelledby="rej-h">
        <h2 id="rej-h" className="mb-2 text-sm font-semibold">Recent rejections <span className="font-normal text-muted"><T s={"· before a wallet record exists"} /></span></h2>
        {rejections.length === 0 ? (
          <EmptyState title={<T s={"No rejections yet"} />}><T s={"Invalid addresses, known entities and entries without evidence are logged here with a reason code."} /></EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-xs">
              <thead className="text-muted"><tr><th className="py-1.5 pr-2"><T s={"When"} /></th><th className="py-1.5 pr-2"><T s={"Entry"} /></th><th className="py-1.5 pr-2"><T s={"Source"} /></th><th className="py-1.5 pr-2"><T s={"Code"} /></th><th className="py-1.5"><T s={"Reason"} /></th></tr></thead>
              <tbody>
                {rejections.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="py-1 pr-2 whitespace-nowrap tabular-nums">{formatDateTime(r.seenAt)}</td>
                    <td className="py-1 pr-2 font-mono">{r.rawAddress.length > 12 ? shortAddress(r.rawAddress.slice(0, 64)) : r.rawAddress}</td>
                    <td className="py-1 pr-2">{r.source}</td>
                    <td className="py-1 pr-2"><Badge tone="warn">{r.reasonCode}</Badge></td>
                    <td className="py-1 text-muted">{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
