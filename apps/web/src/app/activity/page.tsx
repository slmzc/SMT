import { TradeTimeline } from "@/components/viz/trade-timeline";
import { LiveRefresh } from "@/components/live-refresh";
import type { Metadata } from "next";
import Link from "next/link";
import { lifecycleStatesFor, monitorHealth, shortAddress, MONITOR_TIER_LABELS } from "@smia/shared";
import { getConfig, getRepository, getWalletLifecycleRepository, getWalletMonitorRepository } from "@/lib/repository";
import { getMonitorSettings } from "@/lib/runtime-settings";
import { TokenLabel } from "@/components/token-label";
import { getTokenNames } from "@/lib/token-names";
import { describeEvent, summarizeMonitor } from "@/lib/activity-view";
import { formatDateTime, timeAgo } from "@/lib/format";
import { Badge, EmptyState, Notice, PageHeader, Stat } from "@/components/ui";
import { muteWalletAction, retryWalletAction, runMonitorNowAction, setMonitoringPausedAction } from "./actions";
import { T } from "@/components/t";
import { EvmActivity } from "@/components/evm-activity";

export const metadata: Metadata = { title: "Live activity" };
export const dynamic = "force-dynamic";

const HEALTH_TONE = { ok: "good", gap: "warn", failing: "warn", suspended: "bad", muted: "neutral" } as const;

export default async function ActivityPage({ searchParams }: { searchParams?: Promise<{ side?: string }> }) {
  const sp = (await searchParams) ?? {};
  const side = sp.side === "buy" || sp.side === "sell" ? sp.side : undefined;
  const cfg = getConfig();
  const mcfg = await getMonitorSettings();
  const [monitor, lifecycle, wallets] = await Promise.all([getWalletMonitorRepository(), getWalletLifecycleRepository(), getRepository()]);
  const [control, states, events, runs, eligible] = await Promise.all([
    monitor.getControl(), monitor.listStates(500), monitor.listEvents({ side, limit: 100 }), monitor.listRuns(10), lifecycle.listByStates(lifecycleStatesFor(mcfg), 500),
  ]);
  const summary = summarizeMonitor(states);
  const rows = events.map((e) => describeEvent(e, mcfg));
  const tokens = await getTokenNames(rows.map((r) => r.tokenMint));
  const problems = states.filter((s) => monitorHealth(s) !== "ok").slice(0, 50);
  const live = cfg.mode === "live" && Boolean(cfg.heliusKey);
  const addr = new Map<string, string>();
  for (const s of problems) {
    const w = await wallets.getWallet(s.walletId).catch(() => null);
    if (w) addr.set(s.walletId, w.address);
  }
  const last = runs[0];

  return (
    <>
      <PageHeader
        title={<T s={"Live activity"} />}
        subtitle={<T s={"New buys and sells by followed, Qualified and Elite wallets, found by polling or pushed by webhook. Research only: nothing here places a trade, and an observed buy is not a recommendation."} />}
        actions={
          <>
            <LiveRefresh />
            <form action={setMonitoringPausedAction}>
              <input type="hidden" name="paused" value={control.paused ? "false" : "true"} />
              <button type="submit" className={`btn ${control.paused ? "btn-primary" : ""}`}>{control.paused ? <T s={"Start monitoring"} /> : <T s={"Pause monitoring"} />}</button>
            </form>
            <form action={runMonitorNowAction}>
              <button type="submit" className="btn" disabled={!live && !(cfg.mode === "live" && Object.values(cfg.alchemyKeys).some(Boolean))}><T s={"Run now"} /></button>
            </form>
          </>
        }
      />
      <div className="space-y-4">
        {!live ? <Notice tone="warn" title={<T s={"Live monitoring is not available"} />}>It needs a connected database and HELIUS_API_KEY. This page is empty in demo mode.</Notice> : null}
        {control.paused ? (
          <Notice tone="info" title={<T s={"Monitoring is paused"} />}><T s={"Scheduled runs do nothing while paused, and spend no provider calls. A wallet is only watched from the moment monitoring first sees it; earlier trades are history, not live activity."} /></Notice>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={<T s={"Eligible wallets"} />} value={eligible.length} hint={`Elite and Qualified${mcfg.lowTierEnabled ? " + Emerging / Watch" : ""}`} />
          <Stat label={<T s={"Being watched"} />} value={summary.enrolled} hint={`${summary.byTier.priority} priority · ${summary.byTier.standard} standard · ${summary.byTier.low} low`} />
          <Stat label={<T s={"Need attention"} />} value={summary.byHealth.failing + summary.byHealth.suspended + summary.byHealth.gap} hint={`${summary.byHealth.suspended} suspended · ${summary.byHealth.failing} failing · ${summary.byHealth.gap} with gaps`} />
          <Stat label={<T s={"Last run"} />} value={last ? timeAgo(last.finishedAt ?? last.startedAt) : "never"} hint={last ? `${last.status} · ${last.newEvents} new · ${last.callsUsed} calls` : undefined} />
        </div>

        <div className="card card-pad text-sm text-muted">
          Poll interval: Elite every {mcfg.intervalMinutes.priority} min, Qualified every {mcfg.intervalMinutes.standard} min{mcfg.lowTierEnabled ? `, Emerging / Watch every ${mcfg.intervalMinutes.low} min` : " (Emerging / Watch are not monitored)"}.
          At most {mcfg.maxWalletsPerRun} wallets and {mcfg.maxPagesPerWallet} provider page{mcfg.maxPagesPerWallet === 1 ? "" : "s"} per wallet per run, within the daily API budget. Events are seen up to one interval after they happen.
        </div>

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold"><T s={"Activity feed"} /></h2>
            <div className="flex gap-2 text-sm">
              <Link className={`btn ${!side ? "btn-primary" : ""}`} href="/activity"><T s={"All"} /></Link>
              <Link className={`btn ${side === "buy" ? "btn-primary" : ""}`} href="/activity?side=buy"><T s={"Buys"} /></Link>
              <Link className={`btn ${side === "sell" ? "btn-primary" : ""}`} href="/activity?side=sell"><T s={"Sells"} /></Link>
            </div>
          </div>
          {events.length ? (
            <div className="card card-pad">
              <TradeTimeline title="Recent activity of monitored wallets" points={events.map((e) => ({ at: e.blockTime, side: e.side, sol: e.quoteKind === "SOL" ? e.quoteAmount : null, label: `${shortAddress(e.walletAddress, 4, 4)} · ${tokens.get(e.tokenMint)?.symbol ?? shortAddress(e.tokenMint, 4, 4)}`, href: `/wallets/${e.walletId}` }))} />
            </div>
          ) : null}
          {rows.length === 0 ? (
            <EmptyState title={<T s={"No activity recorded yet"} />}><T s={"Events appear after monitoring has enrolled a Qualified or Elite wallet and that wallet trades."} /></EmptyState>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted">
                  <tr><th className="p-2"><T s={"Time (swap)"} /></th><th className="p-2"><T s={"Wallet"} /></th><th className="p-2"><T s={"Side"} /></th><th className="p-2"><T s={"Token"} /></th><th className="p-2"><T s={"Paid / received"} /></th><th className="p-2"><T s={"Source"} /></th><th className="p-2"><T s={"Seen after"} /></th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-line">
                      <td className="p-2 whitespace-nowrap">{formatDateTime(r.blockTime)}</td>
                      <td className="p-2"><Link className="underline" href={`/wallets/${r.walletId}`}>{r.walletShort}</Link></td>
                      <td className="p-2"><Badge tone={r.side === "buy" ? "good" : "warn"}>{r.side}</Badge></td>
                      <td className="p-2"><TokenLabel mint={r.tokenMint} tokens={tokens} compact /></td>
                      <td className="p-2">{r.priced ? r.quoteText : <Badge tone="neutral" title="Token-for-token swap: no SOL or USD price"><T s={"unpriced"} /></Badge>}</td>
                      <td className="p-2 text-muted">{r.source}</td>
                      <td className="p-2 whitespace-nowrap">{r.delay} {r.late ? <Badge tone="warn" title="Detected much later than it happened: not fresh"><T s={"late"} /></Badge> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold"><T s={"Wallets needing attention"} /></h2>
          {problems.length === 0 ? (
            <div className="text-sm text-muted"><T s={"No suspended, failing or muted wallets, and no recorded gaps."} /></div>
          ) : (
            <div className="space-y-2">
              {problems.map((s) => {
                const h = monitorHealth(s);
                const a = addr.get(s.walletId);
                return (
                  <div key={s.walletId} className="card card-pad flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-medium">
                        <Link className="underline" href={`/wallets/${s.walletId}`}>{a ? shortAddress(a, 5, 5) : s.walletId.slice(0, 8)}</Link>
                        <Badge tone={HEALTH_TONE[h]}>{h}</Badge>
                        <Badge>{MONITOR_TIER_LABELS[s.tier]}</Badge>
                      </div>
                      <div className="mt-1 text-xs text-muted">
                        {s.lastError ? `${s.lastError} · ` : ""}{s.consecutiveFailures > 0 ? `${s.consecutiveFailures} failed poll(s) in a row · ` : ""}
                        {s.gapCount > 0 ? `${s.gapCount} gap(s), last ${timeAgo(s.lastGapAt)} (activity between polls may be missing) · ` : ""}last good poll {timeAgo(s.lastSuccessAt)}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {s.suspended || s.consecutiveFailures > 0 ? (
                        <form action={retryWalletAction}><input type="hidden" name="walletId" value={s.walletId} /><button type="submit" className="btn"><T s={"Retry"} /></button></form>
                      ) : null}
                      <form action={muteWalletAction}>
                        <input type="hidden" name="walletId" value={s.walletId} />
                        <input type="hidden" name="muted" value={s.muted ? "false" : "true"} />
                        <button type="submit" className="btn">{s.muted ? <T s={"Unmute"} /> : <T s={"Mute"} />}</button>
                      </form>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold"><T s={"Recent runs"} /></h2>
          {runs.length === 0 ? (
            <div className="text-sm text-muted"><T s={"No runs yet."} /></div>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted">
                  <tr><th className="p-2"><T s={"Started"} /></th><th className="p-2"><T s={"Trigger"} /></th><th className="p-2"><T s={"Status"} /></th><th className="p-2"><T s={"Due"} /></th><th className="p-2"><T s={"Polled"} /></th><th className="p-2"><T s={"Enrolled"} /></th><th className="p-2"><T s={"New"} /></th><th className="p-2"><T s={"Gaps"} /></th><th className="p-2"><T s={"Failed"} /></th><th className="p-2"><T s={"Calls"} /></th><th className="p-2"><T s={"Note"} /></th></tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="border-t border-line">
                      <td className="p-2 whitespace-nowrap">{formatDateTime(r.startedAt)}</td><td className="p-2">{r.trigger}</td>
                      <td className="p-2"><Badge tone={r.status === "ok" || r.status === "idle" ? "good" : r.status === "error" ? "bad" : "warn"}>{r.status}</Badge></td>
                      <td className="p-2">{r.walletsDue}</td><td className="p-2">{r.walletsPolled}</td><td className="p-2">{r.walletsEnrolled}</td><td className="p-2">{r.newEvents}</td>
                      <td className="p-2">{r.gaps}</td><td className="p-2">{r.failures}</td><td className="p-2">{r.callsUsed}</td><td className="p-2 text-muted">{r.stoppedReason ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      <EvmActivity />
    </>
  );
}
