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
        title={`${PRODUCT} · Autonomous Smart Money Radar`}
        subtitle={t("Look up a Solana or EVM wallet or token, see who it trades and who it sends money to, and follow the wallets you care about. Research only: no trading.")}
        actions={<LiveRefresh seconds={60} />}
      />

      <section className="card card-pad mb-4" aria-label={t("Search")}>
        <SearchBox id="home-search" />
        <p className="mt-2 text-xs text-muted">{t("Paste a wallet or token address, or type a name the app already knows.")}</p>
      </section>

      {radar.ok ? <BuyRadarPanel data={radar.value} window={radarWindow} extras={extras?.ok ? extras.value : null} hideBots={hideBots} /> : <div className="mb-4"><Notice tone="warn" title={t("The buy radar is unavailable")}>{radar.error}</Notice></div>}
      {extras?.ok ? <SellPanel data={extras.value} window={radarWindow} /> : null}
      {evmRadar.ok ? <EvmRadarPanel view={evmRadar.value} window={radarWindow} /> : null}
      {health.ok ? <HealthCard health={health.value} /> : null}

      <PulsePanel />

      <section aria-label={t("What do you want to do?")} className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {TASKS.map((task) => (
          <Link key={task.href} href={task.href} className="card card-pad block transition hover:border-accent/60">
            <div aria-hidden className="text-2xl">{task.icon}</div>
            <div className="mt-2 font-semibold">{t(task.title)}</div>
            <p className="mt-1 text-sm text-muted">{t(task.text)}</p>
          </Link>
        ))}
      </section>

      <section className="card card-pad mb-4" aria-labelledby="recent-h">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="recent-h" className="text-sm font-semibold">{t("Latest trades by followed wallets")}</h2>
          <Link href="/activity" className="btn">{t("All activity")} →</Link>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-muted">{recent.ok ? t("Nothing yet. Start monitoring on the Live Activity page to see trades here.") : t("Activity is unavailable.")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <Link href={`/wallets/${r.walletId}`} className="font-mono underline">{r.walletShort}</Link>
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
        <div className="mb-4">
          <Notice tone="warn" title={`${failures.length} data source${failures.length === 1 ? "" : "s"} unavailable`}>
            {failures.map((f) => (f.ok ? "" : `${f.label}: ${f.error}`)).join(" · ")}. If this is a new deployment, apply every migration in <code>supabase/migrations</code> (0001–0017).
          </Notice>
        </div>
      ) : null}

      <details className="card card-pad">
        <summary className="cursor-pointer text-sm font-semibold">{t("System status and project progress")}</summary>
        <div className="mt-4">
      <section aria-label="Pipeline" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {pipeline.map((p, i) => (
          <Link key={p.title} href={p.href} className="card card-pad block transition hover:border-accent/50">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] text-muted">{i + 1}. {p.step}</span>
              <Badge tone={STATUS_TONE[p.status]}>{STATUS_TEXT[p.status]}</Badge>
            </div>
            <div className="mt-2 text-xs font-medium uppercase tracking-wide text-muted">{p.title}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{p.value}</div>
            <div className="mt-1 text-xs text-muted">{p.hint}</div>
          </Link>
        ))}
      </section>

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <section className="card card-pad lg:col-span-2" aria-labelledby="cands-h">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="cands-h" className="text-sm font-semibold"><T s={"Wallet candidate queue"} /></h2>
            <Link href="/radar/candidates" className="btn"><T s={"Review candidates →"} /></Link>
          </div>
          {candidates.ok ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {CANDIDATE_STATUSES.map((s) => (
                <div key={s} className="rounded-lg border border-line px-3 py-2">
                  <div className="text-xs text-muted">{s}</div>
                  <div className="text-lg font-semibold tabular-nums">{formatInt(candidates.value[s] ?? 0)}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted"><T s={"Candidate counts are unavailable."} /></p>
          )}
          <p className="mt-3 text-xs text-muted">Last discovery run: {lastRun ? timeAgo(lastRun) : "none yet"}. A candidate is a lead to investigate, never a recommendation.</p>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={<T s={"Campaigns"} />} value={num(campaigns, (c) => c.length)} hint={<T s={"reverse discovery"} />} />
            <Stat label={<T s={"Wallets"} />} value={num(walletStats, (s) => s.total)} hint={walletStats.ok ? `${walletStats.value.scored} scored` : "unavailable"} />
            <Stat label={<T s={"Watchlisted"} />} value={num(walletStats, (s) => s.watchlisted)} />
            <Stat label={<T s={"Archived"} />} value={num(walletStats, (s) => s.archived)} />
          </div>
        </section>

        <section className="card card-pad" aria-labelledby="sys-h">
          <h2 id="sys-h" className="mb-3 text-sm font-semibold"><T s={"System status"} /></h2>
          <dl className="space-y-2 text-sm">
            <Row k="Product"><Badge tone="accent">{PRODUCT} · {v.fullLabel}</Badge></Row>
            <Row k="Data mode"><Badge tone={cfg.mode === "live" ? "good" : cfg.mode === "demo" ? "bad" : "warn"}>{cfg.mode}</Badge></Row>
            <Row k="Environment"><span>{cfg.env}</span></Row>
            <Row k="Access password"><Badge tone={cfg.hasAccessPassword ? "good" : "warn"}>{cfg.hasAccessPassword ? "enabled" : "not set"}</Badge></Row>
            <Row k="Helius (trades, transfers)"><Badge tone={cfg.heliusKey ? "good" : "warn"}>{cfg.heliusKey ? "key set" : "no key"}</Badge></Row>
            <Row k="Market data"><Badge tone={cfg.marketProvider === "none" ? "warn" : "info"}>{cfg.marketProvider}</Badge></Row>
            <Row k="Token metadata"><Badge tone="info">{cfg.tokenMetadataProvider}</Badge></Row>
            <Row k="Health">{/* eslint-disable-next-line @next/next/no-html-link-for-pages -- API route, not a page */}
<a className="text-accent underline" href="/api/health">/api/health</a></Row>
          </dl>
          <p className="mt-3 text-xs text-muted"><T s={"Provider adapters are fixture-tested only; verify against live APIs before relying on them."} /></p>
        </section>
      </div>

      <section className="card card-pad mt-3" aria-labelledby="ms-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="ms-h" className="text-sm font-semibold"><T s={"SMR 2.0 milestones (M0–M18)"} /></h2>
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge tone="good">{sum.done} implemented</Badge>
            <Badge tone="warn">{sum.partial} partial</Badge>
            <Badge tone="neutral">{sum.planned} not started</Badge>
          </div>
        </div>
        <ol className="grid gap-2 md:grid-cols-2">
          {SMR_MILESTONES.map((m) => (
            <li key={m.id} className="rounded-lg border border-line px-3 py-2">
              <div className="flex items-center gap-2 text-sm">
                <Badge tone={STATUS_TONE[m.status]}>{STATUS_TEXT[m.status]}</Badge>
                <span className="w-9 shrink-0 font-mono text-xs text-muted">{m.id}</span>
                {m.href ? <Link href={m.href} className="font-medium hover:underline">{m.title}</Link> : <span className="font-medium">{m.title}</span>}
              </div>
              {m.gap ? <p className="mt-1 pl-1 text-xs text-muted">Gap: {m.gap}</p> : null}
            </li>
          ))}
        </ol>
      </section>

        </div>
      </details>

      <div className="mt-3">
        <Notice tone="neutral" title={t("Signals are research indicators, not guarantees.")}>
          {t("A wallet address does not necessarily represent one person. Scores, clusters and labels are hypotheses backed by evidence and never prove insider status or future profit.")}
        </Notice>
      </div>
    </>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}
