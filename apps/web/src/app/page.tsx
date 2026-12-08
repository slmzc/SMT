import Link from "next/link";
import { CANDIDATE_STATUSES, RADAR_WINDOWS, type RadarWindow } from "@smia/shared";
import { BuyRadarPanel } from "@/components/buy-radar-panel";
import { loadBuyRadar, loadRadarExtras } from "@/lib/buy-radar";
import { loadEvmRadar } from "@/lib/evm-radar";
import { EvmRadarPanel } from "@/components/evm-radar-panel";
import { LiveRefresh } from "@/components/live-refresh";
import { PulsePanel } from "@/components/pulse-panel";
import { SellPanel } from "@/components/sell-panel";
import { loadHealth } from "@/lib/health";
import {
  getClusterRepository,
  getConfig,
  getDiscoveryRepository,
  getRepository,
  getReverseCampaignRepository,
  getTokenQualificationRepository,
  getTokenQueueRepository,
  getTokenRepository,
} from "@/lib/repository";
import { SMR_MILESTONES, summarizeSmr, type SmrStatus } from "@/lib/smr-milestones";
import { PRODUCT, getVersion } from "@/lib/version";
import { formatInt, timeAgo } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { Badge, Notice, Stat } from "@/components/ui";
import { SearchBox } from "@/components/search-box";
import { describeEvent } from "@/lib/activity-view";
import { getWalletMonitorRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { getMonitorSettings } from "@/lib/runtime-settings";
import { T } from "@/components/t";
import { DashboardHero } from "@/components/dashboard-hero";
import { StatusStrip } from "@/components/status-strip";
import { QuickNav } from "@/components/quick-nav";
import { ActivityTicker } from "@/components/activity-ticker";
import { ChainDistribution, ScoreTiers, CoverageGrid } from "@/components/dashboard-stats";

export const dynamic = "force-dynamic";

/** One failing data source must never blank the whole dashboard: it shows "unavailable" instead. */
async function safe<T>(label: string, run: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; label: string; error: string }> {
  try {
    return { ok: true, value: await run() };
  } catch (e) {
    return { ok: false, label, error: e instanceof Error ? e.message : String(e) };
  }
}

const STATUS_TONE: Record<SmrStatus, "good" | "warn" | "neutral"> = { done: "good", partial: "warn", planned: "neutral" };
const STATUS_TEXT: Record<SmrStatus, string> = { done: "implemented", partial: "partial", planned: "not started" };

export const maxDuration = 60;

export default async function OverviewPage({ searchParams }: { searchParams?: Promise<{ w?: string | string[]; bots?: string }> }) {
  const asked = await searchParams;
  const t = await getT();
  const w = asked?.w;
  const hideBots = asked?.bots === "hide";
  const radarWindow: RadarWindow = typeof w === "string" && w in RADAR_WINDOWS ? (w as RadarWindow) : "6h";
  const radar = await safe("Buy radar", () => loadBuyRadar(radarWindow, { hideBots }));
  const extras = radar.ok ? await safe("Radar details", () => loadRadarExtras(radar.value, radarWindow)) : null;
  const evmRadar = await safe("EVM buy radar", () => loadEvmRadar(radarWindow));
  const health = await safe("Status", () => loadHealth());
  const cfg = getConfig();
  const v = getVersion();

  const [walletStats, tokens, queue, quals, clusters, campaigns, candidates, runs] = await Promise.all([
    safe("Wallet database", async () => (await getRepository()).stats()),
    safe("Token registry", async () => (await getTokenRepository()).listTokens({ pageSize: 1, status: "all" })),
    safe("Token queue", async () => (await getTokenQueueRepository()).countByStatus()),
    safe("Token qualification", async () => {
      const repo = await getTokenQualificationRepository();
      const tokenRepo = await getTokenRepository();
      const page = await tokenRepo.listTokens({ pageSize: 50, status: "active" });
      const latest = await Promise.all(page.items.map((t) => repo.latest(t.id).catch(() => null)));
      const tally = { pass: 0, fail: 0, unknown: 0, notEvaluated: 0 };
      for (const q of latest) {
        if (!q) tally.notEvaluated += 1;
        else tally[q.status] += 1;
      }
      return { ...tally, sampled: page.items.length, total: page.total };
    }),
    safe("Clusters", async () => (await getClusterRepository()).listClusters(undefined, { includeDismissed: false })),
    safe("Campaigns", async () => (await getReverseCampaignRepository()).listCampaigns(50)),
    safe("Candidate queue", async () => (await getDiscoveryRepository()).countByStatus()),
    safe("Discovery runs", async () => (await getDiscoveryRepository()).listRuns({ limit: 1 })),
  ]);

  const sum = summarizeSmr();
  const recent = await safe("Live activity", async () => (await getWalletMonitorRepository()).listEvents({ limit: 8 }));
  const mcfg = await getMonitorSettings();
  const rows = recent.ok ? recent.value.map((e) => describeEvent(e, mcfg)) : [];
  const tokenNames = await getTokenNames(rows.map((r) => r.tokenMint));
  const failures = [walletStats, tokens, queue, quals, clusters, campaigns, candidates, runs].filter((r) => !r.ok);
  const num = <T,>(r: { ok: true; value: T } | { ok: false }, pick: (v: T) => number) => (r.ok ? formatInt(pick(r.value)) : "—");
  const lastRun = runs.ok ? runs.value[0]?.startedAt ?? null : null;

  /* ── Hero metrics ── */
  const heroMetrics = [
    { label: t("Wallets"), value: num(walletStats, (s) => s.total), sub: walletStats.ok ? `${walletStats.value.active} ${t("active")}` : undefined, tone: "accent" as const },
    { label: t("Monitored"), value: num(walletStats, (s) => s.monitored), tone: "good" as const },
    { label: t("Tokens"), value: num(tokens, (t) => t.total), tone: "info" as const },
    { label: t("Clusters"), value: num(clusters, (c) => c.length), tone: "accent" as const },
    { label: t("Candidates"), value: candidates.ok ? formatInt(CANDIDATE_STATUSES.reduce((n, s) => n + (candidates.value[s] ?? 0), 0)) : "—", sub: candidates.ok ? `${candidates.value.qualified ?? 0} ${t("qualified")}` : undefined, tone: "warn" as const },
    { label: t("Campaigns"), value: num(campaigns, (c) => c.length), tone: "info" as const },
  ];

  const pipeline: Array<{ step: string; title: string; value: string; hint: string; href: string; status: SmrStatus }> = [
    { step: "M2", title: "Token intake", value: num(tokens, (t) => t.total), hint: "manual + automatic", href: "/tokens", status: "done" },
    { step: "M4", title: "Qualified tokens", value: quals.ok ? formatInt(quals.value.pass) : "—", hint: quals.ok ? `${quals.value.unknown} unknown · ${quals.value.fail} fail · ${quals.value.notEvaluated} not evaluated` : "unavailable", href: "/tokens", status: "done" },
    { step: "M4", title: "Extraction queue", value: queue.ok ? formatInt(queue.value.queued + queue.value.processing) : "—", hint: queue.ok ? `${queue.value.done} done · ${queue.value.failed} failed` : "unavailable", href: "/radar", status: "done" },
    { step: "M5", title: "Wallet candidates", value: candidates.ok ? formatInt(CANDIDATE_STATUSES.reduce((n, s) => n + (candidates.value[s] ?? 0), 0)) : "—", hint: candidates.ok ? `${candidates.value.qualified ?? 0} qualified · ${candidates.value.investigating ?? 0} investigating` : "unavailable", href: "/radar/candidates", status: "done" },
    { step: "M8", title: "Wallet database", value: num(walletStats, (s) => s.total), hint: walletStats.ok ? `${walletStats.value.active} active · ${walletStats.value.monitored} monitored` : "unavailable", href: "/wallets", status: "done" },
    { step: "M10", title: "Clusters", value: num(clusters, (c) => c.length), hint: "inference only · decisions kept", href: "/clusters", status: "done" },
  ];

  return (
    <>
      {/* ── Hero section with animated metrics ── */}
      <DashboardHero
        title={`${PRODUCT} · Autonomous Smart Money Radar`}
        subtitle={t("Look up a Solana or EVM wallet or token, see who it trades and who it sends money to, and follow the wallets you care about. Research only: no trading.")}
        metrics={heroMetrics}
        live={cfg.mode === "live"}
        liveActions={<LiveRefresh seconds={60} />}
      />

      {/* ── Status strip ── */}
      {health.ok ? <StatusStrip health={health.value} /> : null}

      {/* ── Search ── */}
      <section className="card-glass card-pad mb-5 animate-fade-in" aria-label={t("Search")}>
        <SearchBox id="home-search" />
        <p className="mt-2 text-xs text-muted">{t("Paste a wallet or token address, or type a name the app already knows.")}</p>
      </section>

      {/* ── Database insights ── */}
      {walletStats.ok ? (
        <section className="card-glass card-pad mb-5 animate-fade-in" aria-labelledby="insights-h">
          <h2 id="insights-h" className="mb-4 text-sm font-bold">{t("Database insights")}</h2>
          <div className="grid gap-5 lg:grid-cols-2">
            <ChainDistribution byChain={walletStats.value.byChain} />
            <ScoreTiers tiers={[
              { label: t("Elite (90+)"), count: walletStats.value.scoreTiers.elite, tone: "bg-good" },
              { label: t("Strong (70–89)"), count: walletStats.value.scoreTiers.strong, tone: "bg-accent" },
              { label: t("Medium (50–69)"), count: walletStats.value.scoreTiers.medium, tone: "bg-info" },
              { label: t("Weak (30–49)"), count: walletStats.value.scoreTiers.weak, tone: "bg-warn" },
              { label: t("Low (<30)"), count: walletStats.value.scoreTiers.low, tone: "bg-bad/60" },
            ]} />
          </div>
          <div className="mt-4">
            <CoverageGrid items={[
              { label: t("Scored"), value: formatInt(walletStats.value.scored), hint: `${walletStats.value.total > 0 ? Math.round((walletStats.value.scored / walletStats.value.total) * 100) : 0}% ${t("of total")}` },
              { label: t("Monitored"), value: formatInt(walletStats.value.monitored), tone: "text-good" },
              { label: t("Watchlisted"), value: formatInt(walletStats.value.watchlisted), tone: "text-accent" },
              { label: t("Last seen"), value: walletStats.value.lastDiscoveryAt ? timeAgo(walletStats.value.lastDiscoveryAt) : t("never") },
            ]} />
          </div>
        </section>
      ) : null}

      {/* ── Radar panels ── */}
      {radar.ok ? <BuyRadarPanel data={radar.value} window={radarWindow} extras={extras?.ok ? extras.value : null} hideBots={hideBots} /> : <div className="mb-5"><Notice tone="warn" title={t("The buy radar is unavailable")}>{radar.error}</Notice></div>}
      {extras?.ok ? <SellPanel data={extras.value} window={radarWindow} /> : null}
      {evmRadar.ok ? <EvmRadarPanel view={evmRadar.value} window={radarWindow} /> : null}

      {/* ── Pulse: whales + bitcoin ── */}
      <PulsePanel />

      {/* ── Activity ticker ── */}
      <ActivityTicker rows={rows} tokenNames={tokenNames} hasData={recent.ok} />

      {/* ── Quick navigation ── */}
      <QuickNav />

      {/* ── Errors ── */}
      {failures.length > 0 ? (
        <div className="mb-5">
          <Notice tone="warn" title={`${failures.length} data source${failures.length === 1 ? "" : "s"} unavailable`}>
            {failures.map((f) => (f.ok ? "" : `${f.label}: ${f.error}`)).join(" · ")}. If this is a new deployment, apply every migration in <code>supabase/migrations</code> (0001–0017).
          </Notice>
        </div>
      ) : null}

      {/* ── Collapsible system details ── */}
      <details className="card card-pad mb-5">
        <summary className="cursor-pointer text-sm font-bold transition-colors hover:text-accent">{t("System status and project progress")}</summary>
        <div className="mt-5">
          <section aria-label="Pipeline" className="stagger grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {pipeline.map((p, i) => (
              <Link key={p.title} href={p.href} className="card card-pad group relative block overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-br from-accent/[0.03] to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
                <div className="relative">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-muted">{i + 1}. {p.step}</span>
                    <Badge tone={STATUS_TONE[p.status]}>{STATUS_TEXT[p.status]}</Badge>
                  </div>
                  <div className="mt-2 text-[11px] font-semibold uppercase tracking-wider text-muted">{p.title}</div>
                  <div className="stat-value mt-1">{p.value}</div>
                  <div className="mt-1.5 text-xs text-muted">{p.hint}</div>
                </div>
              </Link>
            ))}
          </section>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <section className="card card-pad lg:col-span-2" aria-labelledby="cands-h">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 id="cands-h" className="text-sm font-bold"><T s={"Wallet candidate queue"} /></h2>
                <Link href="/radar/candidates" className="btn"><T s={"Review candidates →"} /></Link>
              </div>
              {candidates.ok ? (
                <div className="stagger grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  {CANDIDATE_STATUSES.map((s) => (
                    <div key={s} className="rounded-xl border border-line/50 bg-raised/40 px-3 py-2.5 transition-colors hover:border-accent/30">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{s}</div>
                      <div className="stat-value text-lg">{formatInt(candidates.value[s] ?? 0)}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted"><T s={"Candidate counts are unavailable."} /></p>
              )}
              <p className="mt-3 text-xs text-muted">Last discovery run: {lastRun ? timeAgo(lastRun) : "none yet"}. A candidate is a lead to investigate, never a recommendation.</p>
              <div className="stagger mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label={<T s={"Campaigns"} />} value={num(campaigns, (c) => c.length)} hint={<T s={"reverse discovery"} />} />
                <Stat label={<T s={"Wallets"} />} value={num(walletStats, (s) => s.total)} hint={walletStats.ok ? `${walletStats.value.scored} scored` : "unavailable"} />
                <Stat label={<T s={"Watchlisted"} />} value={num(walletStats, (s) => s.watchlisted)} />
                <Stat label={<T s={"Archived"} />} value={num(walletStats, (s) => s.archived)} />
              </div>
            </section>

            <section className="card card-pad" aria-labelledby="sys-h">
              <h2 id="sys-h" className="mb-3 text-sm font-bold"><T s={"System status"} /></h2>
              <dl className="space-y-2.5 text-sm">
                <Row k="Product"><Badge tone="accent">{PRODUCT} · {v.fullLabel}</Badge></Row>
                <Row k="Data mode"><Badge tone={cfg.mode === "live" ? "good" : cfg.mode === "demo" ? "bad" : "warn"}>{cfg.mode}</Badge></Row>
                <Row k="Environment"><span className="text-fg/80">{cfg.env}</span></Row>
                <Row k="Access password"><Badge tone={cfg.hasAccessPassword ? "good" : "warn"}>{cfg.hasAccessPassword ? "enabled" : "not set"}</Badge></Row>
                <Row k="Helius (trades, transfers)"><Badge tone={cfg.heliusKey ? "good" : "warn"}>{cfg.heliusKey ? "key set" : "no key"}</Badge></Row>
                <Row k="Market data"><Badge tone={cfg.marketProvider === "none" ? "warn" : "info"}>{cfg.marketProvider}</Badge></Row>
                <Row k="Token metadata"><Badge tone="info">{cfg.tokenMetadataProvider}</Badge></Row>
                <Row k="Health">{/* eslint-disable-next-line @next/next/no-html-link-for-pages -- API route, not a page */}
<a className="text-accent hover:underline transition-colors" href="/api/health">/api/health</a></Row>
              </dl>
              <p className="mt-3 text-xs text-muted"><T s={"Provider adapters are fixture-tested only; verify against live APIs before relying on them."} /></p>
            </section>
          </div>

          <section className="card card-pad mt-4" aria-labelledby="ms-h">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="ms-h" className="text-sm font-bold"><T s={"SMR 2.0 milestones (M0–M18)"} /></h2>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge tone="good">{sum.done} implemented</Badge>
                <Badge tone="warn">{sum.partial} partial</Badge>
                <Badge tone="neutral">{sum.planned} not started</Badge>
              </div>
            </div>
            <ol className="stagger grid gap-2 md:grid-cols-2">
              {SMR_MILESTONES.map((m) => (
                <li key={m.id} className="rounded-xl border border-line/50 bg-raised/30 px-3 py-2.5 transition-all hover:border-accent/30 hover:bg-raised/60">
                  <div className="flex items-center gap-2 text-sm">
                    <Badge tone={STATUS_TONE[m.status]}>{STATUS_TEXT[m.status]}</Badge>
                    <span className="w-9 shrink-0 font-mono text-xs text-muted">{m.id}</span>
                    {m.href ? <Link href={m.href} className="font-medium hover:text-accent transition-colors">{m.title}</Link> : <span className="font-medium">{m.title}</span>}
                  </div>
                  {m.gap ? <p className="mt-1 pl-1 text-xs text-muted">Gap: {m.gap}</p> : null}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </details>

      {/* ── Disclaimer ── */}
      <div className="mb-4">
        <Notice tone="neutral" title={t("Signals are research indicators, not guarantees.")}>
          {t("A wallet address does not necessarily represent one person. Scores, clusters and labels are hypotheses backed by evidence and never prove insider status or future profit.")}
        </Notice>
      </div>
    </>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg px-1 py-0.5 transition-colors hover:bg-raised/50">
      <dt className="text-muted">{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}
