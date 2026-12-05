import "server-only";
import {
  TraceRefusedError, runScheduler, runTick, runTrace, utcDay,
  type JobHandlers, type JobId, type JobOutcome, type SchedulerResult,
} from "@smia/shared";
import { resumeNextBacktrackCampaign } from "./backtrack";
import { rebuildClusters } from "./clusters";
import { HeliusProvider } from "./helius";
import { HELIUS, automationRemaining, leaseHelius } from "./provider-budget";
import {
  getDiscoveryRepository, getJobRepository, getRepository, getTokenQualificationRepository, getTokenRepository,
} from "./repository";
import { getRuntimeConfig, getSchedulerSettings } from "./runtime-settings";
import { recomputeSignals } from "./signals";
import { runBtcScan } from "./bitcoin";
import { runPerpScan } from "./perps";
import { runTrendScan } from "./trending";
import { queueQualifiedTokens } from "./token-candidate-queue";
import { runTokenDiscovery } from "./token-discovery";
import { extractNextQueuedToken } from "./token-extraction";
import { evaluateTokenQualificationById } from "./token-qualification";
import { refreshTokenResearchById } from "./token-research";
import { reevaluateDueWallets } from "./wallet-lifecycle";
import { runWalletMonitor } from "./wallet-monitor";

const skip = (message: string): JobOutcome => ({ status: "skipped", message });
const ok = (message: string): JobOutcome => ({ message });

const SCREEN_MAX_AGE_MS = 24 * 3_600_000;
const SCREEN_PER_RUN = 5;
const SCREEN_CALLS_PER_TOKEN = 4;
const REEVALUATE_PER_RUN = 25;
const TRACE_AGAIN_MS = 7 * 24 * 3_600_000;
const TRACE_CALLS = 20;

async function liveConfig() {
  const cfg = await getRuntimeConfig();
  return cfg.mode === "live" && cfg.heliusKey ? { ...cfg, heliusKey: cfg.heliusKey } : null;
}
const NEEDS_LIVE = "Needs a connected database and HELIUS_API_KEY.";

/** Screens active tokens that have no screening result from the last 24 hours, then queues the ones that pass. */
async function screenTokens(): Promise<JobOutcome> {
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live") return skip("Needs live mode.");
  const [tokens, qualifications] = await Promise.all([getTokenRepository(), getTokenQualificationRepository()]);
  const page = await tokens.listTokens({ status: "active", pageSize: 100 });
  const due: { id: string; at: number }[] = [];
  for (const t of page.items) {
    const latest = await qualifications.latest(t.id);
    const at = latest ? Date.parse(latest.evaluatedAt) : 0;
    if (Date.now() - at >= SCREEN_MAX_AGE_MS) due.push({ id: t.id, at });
  }
  due.sort((a, b) => a.at - b.at);
  let screened = 0, failed = 0, budgetStop = false;
  const started = Date.now();
  for (const t of due.slice(0, SCREEN_PER_RUN)) {
    if (cfg.heliusKey && (await automationRemaining()) < SCREEN_CALLS_PER_TOKEN) { budgetStop = true; break; }
    if (Date.now() - started > 20_000) break;
    try {
      await refreshTokenResearchById(t.id, "tick");
      await evaluateTokenQualificationById(t.id, "tick");
      screened += 1;
    } catch {
      failed += 1;
    }
  }
  if (failed > 0 && screened === 0) throw new Error(`Screening failed for all ${failed} attempted tokens.`);
  const { queued } = await queueQualifiedTokens();
  return ok(`${screened} screened, ${failed} failed, ${queued} queued, ${Math.max(0, due.length - screened)} still due${budgetStop ? " (automation budget used up)" : ""}.`);
}

/** Traces one active monitored wallet that has not been traced in the last 7 days. */
async function traceOne(): Promise<JobOutcome> {
  const cfg = await liveConfig();
  if (!cfg) return skip(NEEDS_LIVE);
  const wallets = await getRepository();
  const recent = new Set((await wallets.listTraceRuns({ limit: 500 })).filter((r) => Date.now() - Date.parse(r.finishedAt) < TRACE_AGAIN_MS).map((r) => r.walletId));
  const page = await wallets.listWallets({ status: "active", monitored: true, chain: "solana", pageSize: 100, page: 1 });
  const target = page.items.find((w) => !recent.has(w.id));
  if (!target) return skip("No monitored wallet is due for tracing.");
  const lease = await leaseHelius(TRACE_CALLS, "tick");
  if (lease.granted === 0) return skip("The automation share of today's provider budget is used up.");
  try {
    const summary = await runTrace(lease.wallets(wallets), new HeliusProvider(cfg.heliusKey), target, { dailyCap: lease.granted, actor: "system:scheduler" });
    return ok(`Traced one wallet using ${summary.result.apiCalls} calls.`);
  } catch (e) {
    if (e instanceof TraceRefusedError) return skip(e.message);
    throw e;
  } finally {
    await lease.release();
  }
}

/** The existing pipelines, unchanged. Everything that spends provider calls here draws from the automation share. */
export const JOB_HANDLERS: JobHandlers = {
  monitoring: async () => {
    const r = await runWalletMonitor("tick");
    if ("reason" in r) return skip(r.reason);
    if (r.status === "error") throw new Error(r.stoppedReason ?? "Monitoring run failed.");
    if (!r.ran) return skip(r.status === "paused" ? "Monitoring itself is paused (Live Activity page)." : (r.stoppedReason ?? r.status));
    return ok(`${r.walletsPolled} wallets polled, ${r.newEvents} new events, ${r.failures} failures${r.stoppedReason ? ` (${r.stoppedReason})` : ""}.`);
  },
  signals: async () => {
    const r = await recomputeSignals();
    return ok(`${r.created} new, ${r.updated} updated, ${r.expired} expired, ${r.withdrawn} withdrawn.`);
  },
  trending: async () => {
    const cfg = await getRuntimeConfig();
    if (cfg.mode !== "live") return skip(NEEDS_LIVE);
    const r = await runTrendScan();
    if (!r.read) return skip("No pool list was read (GeckoTerminal switched off or not answering).");
    return ok(`${r.read} chains read, ${r.starting} starting to move, ${r.sent} alerts sent.`);
  },
  bitcoin: async () => {
    const cfg = await getRuntimeConfig();
    if (cfg.mode !== "live") return skip(NEEDS_LIVE);
    const r = await runBtcScan();
    if (!r.checked && !r.failed) return skip("No Bitcoin wallets are followed yet (Bitcoin wallets page).");
    if (r.failed && !r.checked) throw new Error("The Bitcoin explorer could not be read for any wallet.");
    return ok(`${r.checked} wallets read, ${r.newTxs} new transactions, ${r.failed} failed, ${r.sent} alerts sent.`);
  },
  perps: async () => {
    const cfg = await getRuntimeConfig();
    if (cfg.mode !== "live") return skip(NEEDS_LIVE);
    const r = await runPerpScan();
    if (r.problem && !r.checked) return skip(r.problem);
    if (!r.checked && !r.failed) return skip("No traders are followed yet (Top position holders page).");
    if (r.failed && !r.checked) throw new Error("Hyperliquid could not be read for any trader.");
    return ok(`${r.checked} traders read, ${r.events} changes, ${r.failed} failed, ${r.sent} alerts sent.`);
  },
  token_discovery: async () => {
    const r = await runTokenDiscovery();
    if (!r.provider) return skip("No token discovery source (needs live mode).");
    return ok(`${r.considered} considered, ${r.created} new, ${r.updated} updated${r.limited ? " (provider limited the result)" : ""}.`);
  },
  token_screening: screenTokens,
  extraction: async () => {
    const r = await extractNextQueuedToken("tick");
    if (r.skipped) return skip(r.skipped);
    if (!r.processed) return skip("Nothing queued or resumable.");
    if (r.error) throw new Error(r.error);
    return ok(r.summary ?? "One extraction step done.");
  },
  discovery: async () => {
    const cfg = await liveConfig();
    if (!cfg) return skip(NEEDS_LIVE);
    const r = await runTick(
      { wallets: await getRepository(), discovery: await getDiscoveryRepository(), provider: new HeliusProvider(cfg.heliusKey) },
      { dailyCap: cfg.dailyApiCap, automationShare: cfg.automationShare, candidateMaxPages: cfg.candidateMaxPages, dataMode: "live" },
    );
    return r.status === "ran" ? ok("Discovery tick ran (details in Radar history).") : skip(`Discovery automation is ${r.status} (Radar page).`);
  },
  campaigns: async () => {
    const r = await resumeNextBacktrackCampaign();
    if (!r) return skip("No paused campaign to resume.");
    return r.ran ? ok(r.message) : skip(r.message);
  },
  reevaluation: async () => {
    const r = await reevaluateDueWallets(REEVALUATE_PER_RUN);
    if (r.total === 0) return skip("No monitored wallets.");
    if (r.evaluated === 0 && r.failed > 0) throw new Error(`Re-evaluation failed for all ${r.failed} wallets.`);
    return ok(`${r.evaluated} of ${r.total} re-evaluated, ${r.changed} tier changes, ${r.failed} failed.`);
  },
  tracing: traceOne,
  clusters: async () => {
    const r = await rebuildClusters();
    return ok(`Run ${r.run.version}: ${r.clusters} clusters from ${r.wallets} wallets.`);
  },
};

export async function runJobs(trigger: "tick" | "manual", only?: JobId): Promise<SchedulerResult> {
  const [jobs, wallets, settings] = await Promise.all([getJobRepository(), getRepository(), getSchedulerSettings()]);
  return runScheduler(
    { jobs, handlers: JOB_HANDLERS, callsToday: () => wallets.getProviderUsage(HELIUS, utcDay(new Date())) },
    { trigger, only, maintenance: settings.maintenance, maxFailures: settings.maxFailures },
  );
}
