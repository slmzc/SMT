import Link from "next/link";
import { CANDIDATE_STATUSES, RADAR_WINDOWS, type RadarWindow } from "@smia/shared";
import { BuyRadarPanel } from "@/components/buy-radar-panel";
import { loadBuyRadar, loadRadarExtras } from "@/lib/buy-radar";
import { loadEvmRadar } from "@/lib/evm-radar";
import { EvmRadarPanel } from "@/components/evm-radar-panel";
import { HealthCard } from "@/components/health-card";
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
import { ago } from "@/lib/lang";
import { getT } from "@/lib/lang-server";
import { Badge, Notice, PageHeader, Stat } from "@/components/ui";
import { SearchBox } from "@/components/search-box";
import { TokenLabel } from "@/components/token-label";
import { describeEvent } from "@/lib/activity-view";
import { getWalletMonitorRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { getMonitorSettings } from "@/lib/runtime-settings";
import { T } from "@/components/t";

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

const TASKS = [
  { href: "/wallets", icon: "👛", title: "Check a wallet", text: "Add an address, load its trades and see its connections as a picture." },
  { href: "/tokens", icon: "🪙", title: "Check a token", text: "Add a token: its early buyers and winning wallets are found for you." },
  { href: "/relationships", icon: "🕸️", title: "See who is connected", text: "A map of which address sent money to which." },
  { href: "/activity", icon: "📡", title: "Follow live trades", text: "Watch what your chosen wallets buy and sell." },
];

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
      <PageHeader
        title={<span className="gradient-text">{PRODUCT} · Autonomous Smart Money Radar</span>}
        subtitle={t("Look up a Solana or EVM wallet or token, see who it trades and who it sends money to, and follow the wallets you care about. Research only: no trading.")}
        actions={<LiveRefresh seconds={60} />}
      />

      <section className="card-glass card-pad mb-5 animate-fade-in" aria-label={t("Search")}>
        <SearchBox id="home-search" />
        <p className="mt-2 text-xs text-muted">{t("Paste a wallet or token address, or type a name the app already knows.")}</p>
      </section>

      {radar.ok ? <BuyRadarPanel data={radar.value} window={radarWindow} extras={extras?.ok ? extras.value : null} hideBots={hideBots} /> : <div className="mb-5"><Notice tone="warn" title={t("The buy radar is unavailable")}>{radar.error}</Notice></div>}
      {extras?.ok ? <SellPanel data={extras.value} window={radarWindow} /> : null}
      {evmRadar.ok ? <EvmRadarPanel view={evmRadar.value} window={radarWindow} /> : null}
      {health.ok ? <HealthCard health={health.value} /> : null}

      <PulsePanel />

      <section aria-label={t("What do you want to do?")} className="stagger mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {TASKS.map((task) => (
          <Link key={task.href} href={task.href} className="card card-pad group relative block overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-accent/[0.04] to-accent2/[0.02] opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
            <div className="relative">
              <div aria-hidden className="text-2xl transition-transform duration-200 group-hover:scale-110 inline-block">{task.icon}</div>
              <div className="mt-2 font-semibold text-fg">{t(task.title)}</div>
              <p className="mt-1 text-sm text-muted leading-relaxed">{t(task.text)}</p>
            </div>
          </Link>
        ))}
      </section>

      <section className="card card-pad mb-5 animate-fade-in" aria-labelledby="recent-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="recent-h" className="text-sm font-bold">{t("Latest trades by followed wallets")}</h2>
          <Link href="/activity" className="btn">{t("All activity")} →</Link>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-muted">{recent.ok ? t("Nothing yet. Start monitoring on the Live Activity page to see trades here.") : t("Activity is unavailable.")}</p>
        ) : (
          <ul className="divide-y divide-line/50">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm transition-colors hover:bg-raised/50 rounded-lg px-2 -mx-2">
                <Link href={`/wallets/${r.walletId}`} className="font-mono text-accent hover:underline">{r.walletShort}</Link>
                <Badge tone={r.side === "buy" ? "good" : "warn"}>{r.side === "buy" ? t("bought") : t("sold")}</Badge>
                <TokenLabel mint={r.tokenMint} tokens={tokenNames} compact />
                <span>{r.priced ? t("for {amount}", { amount: r.quoteText }) : t("(swapped for another token)")}</span>
                <span className="ml-auto text-xs text-muted">{ago(t, r.blockTime)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {failures.length > 0 ? (
        <div className="mb-5">
          <Notice tone="warn" title={`${failures.length} data source${failures.length === 1 ? "" : "s"} unavailable`}>
            {failures.map((f) => (f.ok ? "" : `${f.label}: ${f.error}`)).join(" · ")}. If this is a new deployment, apply every migration in <code>supabase/migrations</code> (0001–0017).
          </Notice>
        </div>
      ) : null}

      <details className="card card-pad">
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

      <div className="mt-4">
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
