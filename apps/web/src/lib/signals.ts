import "server-only";
import {
  computeConsensus, effectiveQualification, syncSignals,
  type ConsensusInput, type ConsensusWallet, type SignalRisk, type SignalSyncResult,
} from "@smia/shared";
import {
  getClusterRepository, getRepository, getSignalRepository, getTokenQualificationRepository, getTokenRepository,
  getWalletLifecycleRepository, getWalletMonitorRepository,
} from "./repository";
import { getConsensusSettings } from "./runtime-settings";

const EVENT_LIMIT = 500;
const WALLET_LIMIT = 500;
/** An automatic token screen older than this counts as unknown. */
const SCREEN_MAX_AGE_MS = 24 * 3_600_000;

async function riskFor(mint: string, now: Date): Promise<SignalRisk> {
  const page = await (await getTokenRepository()).listTokens({ chain: "solana", status: "all", q: mint, pageSize: 5 });
  const token = page.items.find((t) => t.address === mint);
  if (!token) return "not_screened";
  if (token.status === "excluded") return "fail";
  const repo = await getTokenQualificationRepository();
  const [computed, override] = await Promise.all([repo.latest(token.id), repo.latestOverride(token.id)]);
  const eff = effectiveQualification(computed, override);
  if (eff.source === "override") return eff.status;
  if (!computed) return "not_screened";
  if (eff.status === "pass" && now.getTime() - Date.parse(computed.evaluatedAt) > SCREEN_MAX_AGE_MS) return "unknown";
  return eff.status;
}

/** Recomputes signals from stored monitoring events. Spends no provider calls and sends no notifications. */
export async function recomputeSignals(now: Date = new Date()): Promise<SignalSyncResult> {
  const [monitor, lifecycle, wallets, clusters, signals] = await Promise.all([
    getWalletMonitorRepository(), getWalletLifecycleRepository(), getRepository(), getClusterRepository(), getSignalRepository(),
  ]);
  const config = await getConsensusSettings();
  const from = now.getTime() - config.windowMinutes * 60_000;
  const [events, records, run, groups, active] = await Promise.all([
    monitor.listEvents({ limit: EVENT_LIMIT }), lifecycle.listByStates(["elite", "qualified"], WALLET_LIMIT),
    clusters.latestRun("solana"), clusters.listClusters("solana", { includeDismissed: false }), signals.listActive(),
  ]);
  const truncated = records.length === WALLET_LIMIT || (events.length === EVENT_LIMIT && events.every((e) => Date.parse(e.blockTime) >= from));
  const relevant = new Set([...events.filter((e) => Date.parse(e.blockTime) >= from).map((e) => e.walletId), ...active.flatMap((s) => s.evidence.map((x) => x.walletId))]);
  const qualified = records.filter((r) => relevant.has(r.walletId));
  const states = new Map((await monitor.getStates(qualified.map((r) => r.walletId))).map((s) => [s.walletId, s]));
  const clusterOf = new Map(groups.flatMap((c) => c.members.map((address) => [address, c.key] as const)));

  const eligible: ConsensusWallet[] = [];
  for (const r of qualified) {
    const w = await wallets.getWallet(r.walletId);
    if (!w || w.status !== "active" || w.chain !== "solana") continue;
    const s = states.get(r.walletId);
    eligible.push({
      walletId: w.id, address: w.address, tier: r.state === "elite" ? "elite" : "qualified", clusterKey: clusterOf.get(w.address) ?? null,
      hasGap: Boolean(s && (s.suspended || s.consecutiveFailures > 0 || (s.lastGapAt && Date.parse(s.lastGapAt) >= from))),
    });
  }

  const base: ConsensusInput = { events, wallets: eligible, risk: new Map(), clustersChecked: run !== null, truncated, now, config };
  const risk = new Map<string, SignalRisk>();
  for (const c of computeConsensus(base)) risk.set(c.mint, await riskFor(c.mint, now));
  const input = { ...base, risk };
  return syncSignals(signals, computeConsensus(input), input);
}
