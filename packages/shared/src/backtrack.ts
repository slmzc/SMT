import { z } from "zod";
import { computePortfolio, type Position, type Trade } from "./analytics";
import { leaseBudget } from "./budget";
import type { DiscoveryRepository } from "./discovery-repository";
import { runEarlyBuyerExtraction } from "./early-buyer-extraction";
import type { EarlyBuyerRepository, StoredEarlyBuyer } from "./early-buyers";
import type { ExtractionProgressRepository } from "./extraction-progress";
import { MAX_STORED_TRADES, RefreshRefusedError, refreshWalletHistory } from "./history-service";
import type { TokenActivityProvider, TradeHistoryProvider } from "./providers";
import type { WalletRepository } from "./repository";
import { TokenScanRefusedError } from "./token-scan";
import { utcDay } from "./trace-service";
import type { Chain, WalletDetail } from "./types";

/**
 * SMR-M9: reverse discovery from historical winner tokens.
 *   phase extract     : early buyers of each source token (resumable extraction, SMR-M5)
 *   phase investigate : each candidate's other trades (history refresh), outcome counts, then the SMR-M7 gates
 * One "step" is one source token or one wallet. State is saved after every step, so a campaign can always be resumed.
 * Nothing here sets a tier: only the injected M7 evaluation does. A result never proves insider status.
 */
export const BACKTRACK_STATUSES = ["draft", "paused", "completed", "budget_exhausted"] as const;
export type BacktrackStatus = (typeof BACKTRACK_STATUSES)[number];
export type BacktrackPhase = "extract" | "investigate" | "done";
export type BacktrackItemStatus = "pending" | "done" | "failed" | "skipped";

export const BACKTRACK_LIMITS = { maxTokens: 10, maxWallets: 50, maxApiCalls: 500, maxStepsPerRun: 20, maxAttempts: 3 } as const;

export const backtrackSettingsSchema = z.object({
  maxWallets: z.coerce.number().int().min(1).max(BACKTRACK_LIMITS.maxWallets).default(20),
  /** Early buyers read per source token (chronological). */
  buyersPerToken: z.coerce.number().int().min(1).max(100).default(20),
  /** A wallet is investigated only if it is an early buyer of at least this many source tokens. */
  minSourceTokens: z.coerce.number().int().min(1).max(BACKTRACK_LIMITS.maxTokens).default(2),
  /** Total provider calls the whole campaign may spend. */
  maxApiCalls: z.coerce.number().int().min(1).max(BACKTRACK_LIMITS.maxApiCalls).default(100),
  pagesPerToken: z.coerce.number().int().min(1).max(50).default(10),
  pagesPerWallet: z.coerce.number().int().min(1).max(20).default(3),
});
export type BacktrackSettings = z.infer<typeof backtrackSettingsSchema>;

export interface BacktrackSourceToken { tokenId: string; chain: Chain; mint: string; symbol: string | null }

export const backtrackCreateSchema = z
  .object({
    name: z.string().trim().min(3, "Campaign name must be at least 3 characters").max(80, "Campaign name is too long"),
    tokens: z
      .array(z.object({ tokenId: z.string().min(1), chain: z.literal("solana", { errorMap: () => ({ message: "Only Solana tokens are supported" }) }), mint: z.string().min(32).max(44), symbol: z.string().max(24).nullable() }))
      .min(1, "Select at least one source token")
      .max(BACKTRACK_LIMITS.maxTokens, `At most ${BACKTRACK_LIMITS.maxTokens} source tokens`),
    settings: backtrackSettingsSchema,
  })
  .refine((v) => new Set(v.tokens.map((t) => t.tokenId)).size === v.tokens.length, { message: "A source token is selected twice" })
  .refine((v) => v.settings.minSourceTokens <= v.tokens.length, { message: "Minimum repeat count is larger than the number of selected tokens" });
export interface BacktrackCreateInput { name: string; tokens: BacktrackSourceToken[]; settings?: Partial<BacktrackSettings> }

export interface BacktrackCampaign {
  id: string;
  name: string;
  status: BacktrackStatus;
  phase: BacktrackPhase;
  settings: BacktrackSettings;
  apiCallsUsed: number;
  /** Candidates left out by the repeat minimum / wallet cap (counted, never silent). */
  belowMinimum: number;
  overCap: number;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BacktrackTokenItem extends BacktrackSourceToken {
  campaignId: string;
  status: BacktrackItemStatus;
  attempts: number;
  pagesUsed: number;
  buyersFound: number;
  /** false = the buyers are the earliest OBSERVED, not necessarily the first ever. */
  launchReached: boolean;
  note: string | null;
}

/** Why a wallet is a candidate: one early buy of one source token. */
export interface BacktrackEvidence {
  tokenId: string;
  mint: string;
  symbol: string | null;
  firstBuyAt: string;
  signature: string;
  rank: number | null;
  launchReached: boolean;
}

export interface BacktrackOutcomes {
  /** Other (non-source) tokens traded in the fetched history. */
  otherTokens: number;
  successful: number;
  failed: number;
  /** No matched SOL/USD sell, break-even, or SOL and USD results disagree. */
  unresolved: number;
}

export interface BacktrackWalletItem {
  campaignId: string;
  address: string;
  chain: Chain;
  walletId: string | null;
  status: BacktrackItemStatus;
  attempts: number;
  evidence: BacktrackEvidence[];
  outcomes: BacktrackOutcomes | null;
  historyComplete: boolean | null;
  score: number | null;
  confidence: number | null;
  lifecycleState: string | null;
  note: string | null;
}

export interface BacktrackRepository {
  create(input: { name: string; settings: BacktrackSettings; tokens: BacktrackSourceToken[] }): Promise<BacktrackCampaign>;
  get(id: string): Promise<BacktrackCampaign | null>;
  list(limit?: number): Promise<BacktrackCampaign[]>;
  save(campaign: BacktrackCampaign): Promise<void>;
  listTokens(campaignId: string): Promise<BacktrackTokenItem[]>;
  saveToken(item: BacktrackTokenItem): Promise<void>;
  listWallets(campaignId: string): Promise<BacktrackWalletItem[]>;
  /** Insert rows that do not exist yet; existing (campaign, address) rows are left untouched. */
  addWallets(items: readonly BacktrackWalletItem[]): Promise<void>;
  saveWallet(item: BacktrackWalletItem): Promise<void>;
  /** Atomic: false while another run holds an unexpired lease. */
  acquireLease(campaignId: string, holder: string, nowIso: string, untilIso: string): Promise<boolean>;
  releaseLease(campaignId: string, holder: string): Promise<void>;
}

export async function createBacktrackCampaign(repo: BacktrackRepository, input: BacktrackCreateInput): Promise<BacktrackCampaign> {
  const parsed = backtrackCreateSchema.parse({ ...input, settings: input.settings ?? {} });
  return repo.create(parsed);
}

/** Dedupes buyers across source tokens; most repeated first, then best rank, then address (deterministic). */
export function selectCandidates(
  tokens: readonly BacktrackSourceToken[],
  buyers: ReadonlyMap<string, readonly StoredEarlyBuyer[]>,
  settings: Pick<BacktrackSettings, "maxWallets" | "minSourceTokens">,
): { selected: { address: string; chain: Chain; evidence: BacktrackEvidence[] }[]; belowMinimum: number; overCap: number } {
  const byAddress = new Map<string, { address: string; chain: Chain; evidence: BacktrackEvidence[] }>();
  for (const t of tokens) {
    for (const b of buyers.get(t.tokenId) ?? []) {
      if (b.excluded || b.side !== "buy") continue;
      const c = byAddress.get(b.walletAddress) ?? { address: b.walletAddress, chain: t.chain, evidence: [] };
      if (c.evidence.some((e) => e.tokenId === t.tokenId)) continue;
      c.evidence.push({ tokenId: t.tokenId, mint: t.mint, symbol: t.symbol, firstBuyAt: b.firstBuyAt, signature: b.signature, rank: b.rank, launchReached: b.launchReached });
      byAddress.set(b.walletAddress, c);
    }
  }
  const all = [...byAddress.values()];
  const eligible = all.filter((c) => c.evidence.length >= settings.minSourceTokens);
  const best = (c: (typeof all)[number]) => Math.min(...c.evidence.map((e) => e.rank ?? Number.MAX_SAFE_INTEGER));
  eligible.sort((a, b) => b.evidence.length - a.evidence.length || best(a) - best(b) || a.address.localeCompare(b.address));
  const selected = eligible.slice(0, settings.maxWallets);
  return { selected, belowMinimum: all.length - eligible.length, overCap: eligible.length - selected.length };
}

/** Realized results per token, excluding the source tokens (they were picked as winners, so they would bias the count). */
export function countOutcomes(trades: readonly Trade[], sourceMints: ReadonlySet<string>): BacktrackOutcomes {
  const { positions } = computePortfolio(trades);
  const out: BacktrackOutcomes = { otherTokens: 0, successful: 0, failed: 0, unresolved: 0 };
  for (const p of positions as Position[]) {
    if (sourceMints.has(p.tokenMint)) continue;
    out.otherTokens++;
    const pnl = [p.realized.SOL, p.realized.USD].filter((r) => r.cost > 0).map((r) => r.pnl);
    if (pnl.length && pnl.every((v) => v > 0)) out.successful++;
    else if (pnl.length && pnl.every((v) => v < 0)) out.failed++;
    else out.unresolved++;
  }
  return out;
}

export interface BacktrackEvaluation { score: number | null; confidence: number | null; lifecycleState: string | null }

export interface BacktrackDeps {
  campaigns: BacktrackRepository;
  wallets: WalletRepository;
  discovery: DiscoveryRepository;
  provider: TokenActivityProvider & TradeHistoryProvider;
  earlyBuyers: EarlyBuyerRepository;
  progress: ExtractionProgressRepository;
  /** SMR-M7: score + lifecycle gates. The only place a wallet state can change. */
  evaluate: (walletId: string) => Promise<BacktrackEvaluation>;
}

export interface BacktrackRunOptions {
  dailyCap: number;
  /** Set for scheduled runs. */
  automationShare?: number;
  maxSteps?: number;
  dataMode: "live" | "demo";
  now?: () => Date;
}

export interface BacktrackRunResult { ran: boolean; steps: number; callsUsed: number; message: string; campaign: BacktrackCampaign | null }

const LEASE_MS = 5 * 60_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/** `stop` ends this run; the campaign stays resumable. */
type StepResult = { calls: number; stop?: string };

/** Runs up to `maxSteps` units of work for one campaign. Safe to call repeatedly. */
export async function runBacktrackStep(deps: BacktrackDeps, campaignId: string, opts: BacktrackRunOptions): Promise<BacktrackRunResult> {
  const now = opts.now ?? (() => new Date());
  const idle = (msg: string, campaign: BacktrackCampaign | null): BacktrackRunResult => ({ ran: false, steps: 0, callsUsed: 0, message: msg, campaign });
  const found = await deps.campaigns.get(campaignId);
  if (!found) return idle("Campaign not found.", null);
  if (found.status === "completed") return idle("Campaign is already completed.", found);
  const holder = globalThis.crypto.randomUUID();
  if (!(await deps.campaigns.acquireLease(campaignId, holder, now().toISOString(), new Date(now().getTime() + LEASE_MS).toISOString()))) {
    return idle("Another run of this campaign is in progress.", found);
  }
  try {
    // Re-read under the lease so counters are not based on a stale row.
    const campaign = { ...(await deps.campaigns.get(campaignId))! };
    const maxSteps = Math.min(Math.max(1, Math.floor(opts.maxSteps ?? 3)), BACKTRACK_LIMITS.maxStepsPerRun);
    let steps = 0, callsUsed = 0;
    let stop: string | null = null;
    while (steps < maxSteps && campaign.phase !== "done" && !stop) {
      const tokens = await deps.campaigns.listTokens(campaignId);
      if (campaign.phase === "extract") {
        const item = tokens.find((t) => t.status === "pending");
        if (!item) {
          await startInvestigation(deps, campaign, tokens);
          continue;
        }
        const r = await extractToken(deps, campaign, item, opts, now);
        callsUsed += r.calls;
        if (r.calls > 0 || !r.stop) steps++;
        stop = r.stop ?? null;
      } else {
        const item = (await deps.campaigns.listWallets(campaignId)).find((w) => w.status === "pending");
        if (!item) {
          campaign.phase = "done";
          continue;
        }
        const r = await investigateWallet(deps, campaign, item, new Set(tokens.map((t) => t.mint)), opts, now);
        callsUsed += r.calls;
        if (r.calls > 0 || !r.stop) steps++;
        stop = r.stop ?? null;
      }
    }
    // Finish in the same run when the last unit of work was just processed.
    if (campaign.phase === "extract" && !stop) {
      const tokens = await deps.campaigns.listTokens(campaignId);
      if (!tokens.some((t) => t.status === "pending")) await startInvestigation(deps, campaign, tokens);
    }
    if (campaign.phase === "investigate" && !(await deps.campaigns.listWallets(campaignId)).some((w) => w.status === "pending")) campaign.phase = "done";

    const exhausted = campaign.phase !== "done" && campaign.apiCallsUsed >= campaign.settings.maxApiCalls;
    campaign.status = campaign.phase === "done" ? "completed" : exhausted ? "budget_exhausted" : "paused";
    const summary =
      campaign.phase === "done" ? "Campaign completed."
        : exhausted ? `Campaign API budget used up (${campaign.apiCallsUsed}/${campaign.settings.maxApiCalls}). Add budget to continue.`
          : (stop ?? "Step limit reached. Run again to continue.");
    campaign.note = summary;
    campaign.updatedAt = now().toISOString();
    await deps.campaigns.save(campaign);
    return { ran: true, steps, callsUsed, message: summary, campaign };
  } finally {
    await deps.campaigns.releaseLease(campaignId, holder);
  }
}

/** Raises the campaign budget (never above the hard maximum) so an exhausted campaign can resume. */
export async function addBacktrackBudget(repo: BacktrackRepository, campaignId: string, extra: number): Promise<BacktrackCampaign> {
  const c = await repo.get(campaignId);
  if (!c) throw new Error("Campaign not found");
  if (c.status === "completed") throw new Error("Campaign is already completed");
  if (!Number.isInteger(extra) || extra < 1) throw new Error("Extra budget must be a positive whole number");
  const maxApiCalls = Math.min(BACKTRACK_LIMITS.maxApiCalls, c.settings.maxApiCalls + extra);
  const next: BacktrackCampaign = {
    ...c,
    settings: { ...c.settings, maxApiCalls },
    status: c.status === "budget_exhausted" && maxApiCalls > c.apiCallsUsed ? "paused" : c.status,
    updatedAt: new Date().toISOString(),
  };
  await repo.save(next);
  return next;
}

/**
 * Reserves calls from the campaign budget (persisted first, so a crash cannot reset it) and the daily provider budget,
 * runs `work`, then returns what was not used.
 */
async function withBudget(
  deps: BacktrackDeps, campaign: BacktrackCampaign, wanted: number, opts: BacktrackRunOptions, now: () => Date,
  work: (lease: Awaited<ReturnType<typeof leaseBudget>>) => Promise<StepResult | void>,
): Promise<StepResult> {
  const left = campaign.settings.maxApiCalls - campaign.apiCallsUsed;
  if (left <= 0) return { calls: 0, stop: "Campaign API budget used up." };
  const lease = await leaseBudget(deps.wallets, {
    provider: deps.provider.id, day: utcDay(now()), calls: Math.min(wanted, left), dailyCap: opts.dailyCap,
    ...(opts.automationShare === undefined ? {} : { automationShare: opts.automationShare }),
  });
  if (lease.granted === 0) return { calls: 0, stop: "The daily provider budget is used up. Resume after 05:30 am (Sri Lanka time)." };
  const before = campaign.apiCallsUsed;
  campaign.apiCallsUsed = before + lease.granted;
  await deps.campaigns.save(campaign);
  let result: StepResult | void;
  try {
    result = await work(lease);
  } finally {
    await lease.release();
    campaign.apiCallsUsed = before + lease.used;
    await deps.campaigns.save(campaign);
  }
  return { calls: lease.used, stop: result?.stop };
}

async function extractToken(deps: BacktrackDeps, campaign: BacktrackCampaign, item: BacktrackTokenItem, opts: BacktrackRunOptions, now: () => Date): Promise<StepResult> {
  const s = campaign.settings;
  const finish = async (status: BacktrackItemStatus, note: string | null, launchReached: boolean) => {
    const { ranked } = await deps.earlyBuyers.countForToken(item.tokenId);
    await deps.campaigns.saveToken({ ...item, status, note, launchReached, buyersFound: Math.min(ranked, s.buyersPerToken) });
  };

  // An earlier finished extraction is reused without spending any calls.
  const stored = await deps.progress.get(item.tokenId);
  if (stored && (stored.status === "complete" || stored.status === "capped")) {
    await finish("done", stored.status === "complete" ? "Reused stored extraction." : `Reused partial extraction: ${stored.stopReason}`, stored.launchReached);
    return { calls: 0 };
  }

  return withBudget(deps, campaign, s.pagesPerToken - item.pagesUsed, opts, now, async (lease) => {
    try {
      const run = await runEarlyBuyerExtraction(
        { wallets: lease.wallets(deps.wallets), discovery: deps.discovery, provider: deps.provider, earlyBuyers: deps.earlyBuyers, progress: deps.progress },
        {
          tokenId: item.tokenId, chain: item.chain, mint: item.mint, dailyCap: lease.granted, now,
          ingest: { dataMode: opts.dataMode, actor: `campaign:${campaign.id}`, runId: null, now },
          settings: { topN: s.buyersPerToken }, limits: { maxPagesPerRun: lease.granted },
        },
      );
      item.pagesUsed += run.report?.pagesFetched ?? 0;
      const status = run.progress.status;
      if (status === "complete") await finish("done", null, true);
      else if (status === "failed") await finish("failed", run.progress.stopReason, false);
      else if (status === "capped") await finish("done", run.progress.stopReason, false);
      else if (item.pagesUsed >= s.pagesPerToken) await finish("done", `Campaign page limit for this token reached (${item.pagesUsed}); launch was not reached.`, false);
      else await finish("pending", "Partially extracted; will continue from the saved cursor.", false);
      if (run.report?.rateLimited) return { calls: 0, stop: "The provider rate-limited the request. Resume later." };
    } catch (e) {
      item.attempts++;
      const refused = e instanceof TokenScanRefusedError;
      await finish(refused || item.attempts >= BACKTRACK_LIMITS.maxAttempts ? "failed" : "pending", message(e), false);
      if (!refused) return { calls: 0, stop: `Extraction failed: ${message(e)}` };
    }
  });
}

async function startInvestigation(deps: BacktrackDeps, campaign: BacktrackCampaign, tokens: readonly BacktrackTokenItem[]): Promise<void> {
  const buyers = new Map<string, readonly StoredEarlyBuyer[]>();
  // Failed tokens still contribute whatever was stored before they failed.
  for (const t of tokens) buyers.set(t.tokenId, await deps.earlyBuyers.listForToken(t.tokenId, { limit: campaign.settings.buyersPerToken }));
  const picked = selectCandidates(tokens, buyers, campaign.settings);
  await deps.campaigns.addWallets(
    picked.selected.map((c) => ({
      campaignId: campaign.id, address: c.address, chain: c.chain, walletId: null, status: "pending", attempts: 0, evidence: c.evidence,
      outcomes: null, historyComplete: null, score: null, confidence: null, lifecycleState: null, note: null,
    })),
  );
  campaign.belowMinimum = picked.belowMinimum;
  campaign.overCap = picked.overCap;
  campaign.phase = picked.selected.length ? "investigate" : "done";
  await deps.campaigns.save(campaign);
}

/** Canonical wallet for a candidate, with the source-token evidence recorded as provenance (idempotent). */
async function linkWallet(deps: BacktrackDeps, campaign: BacktrackCampaign, item: BacktrackWalletItem): Promise<WalletDetail | null> {
  let walletId: string | null = null;
  for (const e of item.evidence) {
    const res = await deps.wallets.ingestDiscovery({
      chain: item.chain, address: item.address, source: "reverse-campaign",
      reason: `Early buyer of source token ${e.symbol ?? e.mint} in campaign "${campaign.name}"`,
      dedupeKey: `${campaign.id}:${e.tokenId}`, seenAt: e.firstBuyAt,
      metadata: { campaignId: campaign.id, mint: e.mint, signature: e.signature, firstBuyAt: e.firstBuyAt, rank: e.rank, launchReached: e.launchReached },
    });
    walletId = res.walletId;
  }
  return walletId ? deps.wallets.getWallet(walletId) : null;
}

async function investigateWallet(
  deps: BacktrackDeps, campaign: BacktrackCampaign, item: BacktrackWalletItem, sourceMints: ReadonlySet<string>,
  opts: BacktrackRunOptions, now: () => Date,
): Promise<StepResult> {
  const known = (await deps.wallets.lookupWallets(item.chain, [item.address])).get(item.address);
  if (known && known.isSynthetic !== (opts.dataMode === "demo")) {
    await deps.campaigns.saveWallet({ ...item, status: "skipped", note: "Synthetic and live data are never mixed." });
    return { calls: 0 };
  }
  const wallet = await linkWallet(deps, campaign, item);
  if (!wallet) {
    await deps.campaigns.saveWallet({ ...item, status: "failed", note: "The wallet record could not be created." });
    return { calls: 0 };
  }
  item.walletId = wallet.id;
  if (wallet.status === "excluded" || wallet.status === "archived") {
    await deps.campaigns.saveWallet({ ...item, status: "skipped", note: `Wallet is ${wallet.status}; no calls spent.` });
    return { calls: 0 };
  }

  return withBudget(deps, campaign, campaign.settings.pagesPerWallet, opts, now, async (lease) => {
    const fail = async (note: string): Promise<StepResult> => {
      item.attempts++;
      await deps.campaigns.saveWallet({ ...item, status: item.attempts >= BACKTRACK_LIMITS.maxAttempts ? "failed" : "pending", note });
      return { calls: 0, stop: note };
    };
    const leased = lease.wallets(deps.wallets);
    try {
      try {
        const r = await refreshWalletHistory(deps.wallets, deps.provider, wallet, { maxPages: lease.granted, now });
        await leased.addProviderUsage(deps.provider.id, lease.day, r.pagesFetched);
        if (r.rateLimited && r.pagesFetched === 0) return fail("The provider rate-limited the request. Resume later.");
        item.historyComplete = r.historyComplete;
      } catch (e) {
        if (!(e instanceof RefreshRefusedError)) throw e;
        if (e.reason !== "cooldown") {
          await deps.campaigns.saveWallet({ ...item, status: "skipped", note: e.message });
          return;
        }
        // Refreshed moments ago: use the stored history.
        item.historyComplete = wallet.metricsSnapshots.find((m) => m.source === deps.provider.id)?.coverage?.historyComplete === true;
      }
    } catch (e) {
      // A request that was made and failed still counts.
      await leased.addProviderUsage(deps.provider.id, lease.day, 1);
      return fail(`History request failed: ${message(e)}`);
    }

    item.outcomes = countOutcomes(await deps.wallets.listTrades(wallet.id, MAX_STORED_TRADES), sourceMints);
    let note: string | null = item.historyComplete ? null : "History is partial; counts may be incomplete.";
    try {
      const ev = await deps.evaluate(wallet.id);
      item.score = ev.score;
      item.confidence = ev.confidence;
      item.lifecycleState = ev.lifecycleState;
    } catch (e) {
      note = `M7 evaluation failed: ${message(e)}`;
    }
    await deps.campaigns.saveWallet({ ...item, status: "done", note });
  });
}

export function summarizeBacktrack(tokens: readonly BacktrackTokenItem[], wallets: readonly BacktrackWalletItem[]) {
  const count = <T extends { status: BacktrackItemStatus }>(xs: readonly T[], s: BacktrackItemStatus) => xs.filter((x) => x.status === s).length;
  return {
    tokens: { total: tokens.length, done: count(tokens, "done"), failed: count(tokens, "failed"), partial: tokens.filter((t) => t.status === "done" && !t.launchReached).length },
    wallets: { total: wallets.length, done: count(wallets, "done"), pending: count(wallets, "pending"), failed: count(wallets, "failed"), skipped: count(wallets, "skipped"), repeat: wallets.filter((w) => w.evidence.length >= 2).length },
  };
}
