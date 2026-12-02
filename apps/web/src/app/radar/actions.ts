"use server";

import { revalidatePath } from "next/cache";
import { TokenSettingsError } from "@smia/shared";
import { parseTokenSettingsForm } from "@/lib/token-settings-form";
import { getTokenQualificationSettingsRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { z } from "zod";
import {
  CHAINS,
  CandidateNotFoundError,
  INTERNAL_SOURCE_DEFS,
  InvalidAddressError,
  LARGE_HOLDER_SOURCE_DEF,
  RECURRENCE_SOURCE_DEF,
  SourceConfigError,
  TOKEN_SOURCE_DEFS,
  UnknownSourceError,
  LargeHolderScanRefusedError,
  ProviderError,
  SeedImportRefusedError,
  TargetMintRefusedError,
  TokenScanRefusedError,
  importSeedList,
  leaseBudget,
  utcDay,
  previewSeedList,
  processQueue,
  runDiscovery,
  type DiscoveryRunRecord,
  runInternalSources,
  scanAndIngestHolders,
  scanToken,
  type HolderIngestReport,
  type InternalRunReport,
  type ProcessQueueSummary,
  type SeedPreview,
  type TokenScanReport,
} from "@smia/shared";
import { HeliusProvider } from "@/lib/helius";
import { getConfig, getDiscoveryRepository, getRepository } from "@/lib/repository";
import { logger } from "@/lib/logger";
import { parseSourceForm, type EditableField } from "@/lib/source-settings";
import { parseQualificationForm, type QualField } from "@/lib/qualification-settings";
import { QualificationRulesError } from "@smia/shared";
import {
  ACTION_TRANSITION,
  actionErrorMessage,
  isActionAllowed,
  parseActionForm,
  type CandidateActionKind,
} from "@/lib/candidate-actions";

/** Pasted text is capped far above 200 addresses so an oversized paste is reported ("too many"), not silently cut. */
const MAX_TEXT = 40_000;

const seedSchema = z.object({
  chain: z.enum(CHAINS),
  name: z.string().trim().min(1, "Give the list a name").max(60, "Name is too long (max 60 characters)"),
  text: z.string().max(MAX_TEXT, "The pasted text is too large"),
});

export interface SeedPreviewState {
  ok: boolean;
  message: string;
  preview?: SeedPreview;
}
export interface SeedImportState {
  ok: boolean;
  message: string;
}
export interface InternalRunState {
  ok: boolean;
  message: string;
  reports?: InternalRunReport[];
}

export interface TargetActionState {
  ok: boolean;
  message: string;
}

export interface TokenScanState {
  ok: boolean;
  message: string;
  report?: TokenScanReport;
}

const parseSeed = (formData: FormData) => seedSchema.safeParse({ chain: formData.get("chain"), name: formData.get("name"), text: formData.get("text") ?? "" });
/**
 * Manual provider actions obey the same rules as the scheduled run: the emergency pause is honoured and every call is
 * reserved ATOMICALLY (no read-then-add overshoot when a tick runs at the same time). Returns an error message or null.
 */
async function manualGuard(): Promise<string | null> {
  if ((await (await getDiscoveryRepository()).getSettings()).pausedAt) return "Discovery is paused (emergency stop). Resume it first.";
  return null;
}
const dataMode = () => (getConfig().mode === "live" ? "live" : "demo") as "live" | "demo";

/** Dry run: reads the registry and existing wallets, writes NOTHING, calls NO provider. */
export async function previewSeedAction(_prev: SeedPreviewState | null, formData: FormData): Promise<SeedPreviewState> {
  const parsed = parseSeed(formData);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
  try {
    const preview = await previewSeedList(await getRepository(), parsed.data);
    if (preview.tooMany) return { ok: false, message: `Too many entries: ${preview.total} (max 200 per list). Nothing was imported — split the list.`, preview };
    if (preview.total === 0) return { ok: false, message: "The list is empty." };
    return { ok: true, message: "Preview only — nothing is saved until you confirm.", preview };
  } catch (e) {
    if (e instanceof Error && /Seed list name/.test(e.message)) return { ok: false, message: e.message };
    logger.error("seed preview failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Preview failed. Check the server logs." };
  }
}

export async function confirmSeedAction(_prev: SeedImportState | null, formData: FormData): Promise<SeedImportState> {
  const parsed = parseSeed(formData);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
  if (getConfig().mode !== "live") {
    return { ok: false, message: "Demo mode holds synthetic data only. Real addresses are never mixed into it, so a seed list can only be imported in a live database." };
  }
  try {
    const res = await importSeedList(await getRepository(), await getDiscoveryRepository(), { ...parsed.data, ingest: { dataMode: "live", actor: "user:seed" } });
    revalidatePath("/radar");
    revalidatePath("/wallets");
    const s = res.stats;
    return {
      ok: true,
      message:
        `Imported "${res.preview.source}": ${s.created} new candidate(s), ${s.alreadyKnown} already in the database (provenance ${s.provenanceAdded > 0 ? "merged" : "unchanged"}), ` +
        `${s.invalid + s.knownEntity + s.noEvidence + s.isolation} rejected, ${s.dropped} dropped (candidate cap), ${s.archivedSkipped + s.cooldownSkipped} skipped. API calls: 0.`,
    };
  } catch (e) {
    if (e instanceof SeedImportRefusedError) return { ok: false, message: e.message };
    logger.error("seed import failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Import failed. Check the server logs." };
  }
}

/** Runs the zero-cost internal sources once (manual). The scheduled tick arrives in M4.8. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function runInternalSourcesAction(_prev: InternalRunState | null, _formData: FormData): Promise<InternalRunState> {
  try {
    const cfg = await getRuntimeConfig();
    const { reports } = await runInternalSources(await getRepository(), await getDiscoveryRepository(), { ingest: { dataMode: dataMode(), actor: "user:radar" } });
    revalidatePath("/radar");
    revalidatePath("/wallets");
    const created = reports.reduce((n, r) => n + r.stats.created, 0);
    return { ok: true, reports, message: `Internal sources finished: ${created} new candidate(s). API calls: 0.${cfg.mode === "demo" ? " (Demo mode: synthetic data only.)" : ""}` };
  } catch (e) {
    logger.error("internal sources failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Run failed. Check the server logs." };
  }
}

const targetSchema = z.object({
  mint: z.string().trim().min(1, "Enter a Solana token mint address").max(100, "Mint address is too long"),
  label: z.string().trim().max(80, "Label is too long (max 80 chars)").optional(),
});

const targetIdSchema = z.string().trim().min(1).max(64);

/** M4.4: add or update a Solana token target (validates mint & refuses SOL/USDC/USDT ignore-list). */
export async function addTokenTargetAction(_prev: TargetActionState | null, formData: FormData): Promise<TargetActionState> {
  const parsed = targetSchema.safeParse({
    mint: formData.get("mint") ?? "",
    label: (formData.get("label") as string) || undefined,
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid token target" };
  try {
    const discovery = await getDiscoveryRepository();
    const target = await discovery.upsertTarget({ chain: "solana", mint: parsed.data.mint, label: parsed.data.label }, "user:radar");
    revalidatePath("/radar");
    return { ok: true, message: `Saved token target ${target.label ? `${target.label} (${target.mint})` : target.mint}.` };
  } catch (e) {
    if (e instanceof InvalidAddressError || e instanceof TargetMintRefusedError) return { ok: false, message: e.message };
    logger.error("addTokenTargetAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not save token target. Check the server logs." };
  }
}

export async function toggleTokenTargetAction(formData: FormData) {
  const id = targetIdSchema.safeParse(formData.get("id"));
  if (!id.success) return;
  const enabled = formData.get("enabled") === "true";
  await (await getDiscoveryRepository()).setTargetEnabled(id.data, enabled, "user:radar");
  revalidatePath("/radar");
}

export async function deleteTokenTargetAction(formData: FormData) {
  const id = targetIdSchema.safeParse(formData.get("id"));
  if (!id.success) return;
  await (await getDiscoveryRepository()).deleteTarget(id.data, "user:radar");
  revalidatePath("/radar");
}

const scanSchema = z.object({
  mint: z.string().trim().min(1).max(100),
  maxPages: z.coerce.number().int().min(1).max(50).default(10),
});

/** M4.4: scan a token mint once to populate early buyers, launch participants and top traders. */
export async function scanTokenAction(_prev: TokenScanState | null, formData: FormData): Promise<TokenScanState> {
  const parsed = scanSchema.safeParse({
    mint: formData.get("mint") ?? "",
    maxPages: formData.get("maxPages") || 10,
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid scan parameters" };
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live") {
    return { ok: false, message: "Token scanning is disabled in demo mode so live chain data never mixes into synthetic data." };
  }
  if (!cfg.heliusKey) {
    return { ok: false, message: "HELIUS_API_KEY is not configured on the server." };
  }
  try {
    const paused = await manualGuard();
    if (paused) return { ok: false, message: paused };
    const wallets = await getRepository();
    const provider = new HeliusProvider(cfg.heliusKey);
    const lease = await leaseBudget(wallets, { provider: provider.id, day: utcDay(new Date()), calls: parsed.data.maxPages, dailyCap: cfg.dailyApiCap });
    if (lease.granted === 0) return { ok: false, message: `Daily API budget reached (cap ${cfg.dailyApiCap} calls). Raise SMIA_DAILY_API_CAP or wait until 05:30 am.` };
    let report: TokenScanReport;
    try {
      report = await scanToken(lease.wallets(wallets), await getDiscoveryRepository(), provider, {
        chain: "solana",
        mint: parsed.data.mint,
        maxPages: lease.granted,
        dailyCap: lease.granted,
        ingest: { dataMode: "live", actor: "user:token-scan" },
      });
    } finally {
      await lease.release();
    }
    revalidatePath("/radar");
    revalidatePath("/wallets");
    const created = report.sources.reduce((n, s) => n + s.stats.created, 0);
    return {
      ok: true,
      report,
      message: `Scan finished (${report.pagesFetched} page(s), ${report.earlyBuyersLabel}): ${created} new candidate(s). API usage today: ${report.dailyUsed}/${report.dailyCap}.`,
    };
  } catch (e) {
    if (e instanceof TokenScanRefusedError || e instanceof ProviderError) return { ok: false, message: e.message };
    logger.error("scanTokenAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Token scan failed. Check the server logs." };
  }
}

export interface HolderScanState {
  ok: boolean;
  message: string;
  report?: HolderIngestReport;
}

const holderScanSchema = z.object({
  mint: z.string().trim().min(1).max(100),
});

/** M4.5: scan top holders of a token mint and ingest non-infrastructure holders as candidates. */
export async function scanHoldersAction(_prev: HolderScanState | null, formData: FormData): Promise<HolderScanState> {
  const parsed = holderScanSchema.safeParse({ mint: formData.get("mint") ?? "" });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid mint address" };
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live") {
    return { ok: false, message: "Holder scanning is disabled in demo mode so live chain data never mixes into synthetic data." };
  }
  if (!cfg.heliusKey) {
    return { ok: false, message: "HELIUS_API_KEY is not configured on the server." };
  }
  try {
    const paused = await manualGuard();
    if (paused) return { ok: false, message: paused };
    const wallets = await getRepository();
    const provider = new HeliusProvider(cfg.heliusKey);
    const lease = await leaseBudget(wallets, { provider: provider.id, day: utcDay(new Date()), calls: 1, dailyCap: cfg.dailyApiCap });
    if (lease.granted === 0) return { ok: false, message: `Daily API budget reached (cap ${cfg.dailyApiCap} calls; resets 05:30 am).` };
    let report: HolderIngestReport;
    try {
      report = await scanAndIngestHolders(lease.wallets(wallets), await getDiscoveryRepository(), provider, {
        chain: "solana",
        mint: parsed.data.mint,
        dailyCap: lease.granted,
        ingest: { dataMode: "live", actor: "user:holder-scan" },
      });
    } finally {
      await lease.release();
    }
    revalidatePath("/radar");
    revalidatePath("/wallets");
    return {
      ok: true,
      report,
      message: `Holder scan finished: ${report.ingest.created} new candidate(s), ${report.ingest.alreadyKnown} already known (${report.suppressed} infra/entity excluded${report.partial ? ", partial list" : ""}).`,
    };
  } catch (e) {
    if (e instanceof LargeHolderScanRefusedError || e instanceof TargetMintRefusedError || e instanceof ProviderError) {
      return { ok: false, message: e.message };
    }
    logger.error("scanHoldersAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Holder scan failed. Check the server logs." };
  }
}

export interface InvestigateState {
  ok: boolean;
  message: string;
  summary?: ProcessQueueSummary;
}

const STOP_TEXT: Record<string, string> = {
  empty: "queue is empty",
  max: "reached the per-run limit",
  time_budget: "time budget used up",
  rate_limited: "stopped: provider rate limit (candidate requeued with backoff)",
  auth_error: "stopped: provider rejected the API key — check HELIUS_API_KEY (attempt not counted)",
  daily_budget: "stopped: daily API budget reached (candidates stay queued)",
};

/**
 * M4.7: investigate queued candidates (bounded: 5 candidates, 25 s). Fetches trade history (SMIA_CANDIDATE_MAX_PAGES pages,
 * counted against SMIA_DAILY_API_CAP), reuses fresh stored snapshots with no API call, then qualifies or rejects.
 * The scheduled tick arrives in M4.8.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function investigateQueueAction(_prev: InvestigateState | null, _formData: FormData): Promise<InvestigateState> {
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live") {
    return { ok: false, message: "Investigation fetches live trade history, so it is disabled in demo mode (live data never mixes into synthetic data)." };
  }
  if (!cfg.heliusKey) return { ok: false, message: "HELIUS_API_KEY is not configured on the server." };
  try {
    const paused = await manualGuard();
    if (paused) return { ok: false, message: paused };
    const wallets = await getRepository();
    const discovery = await getDiscoveryRepository();
    const provider = new HeliusProvider(cfg.heliusKey);
    const lease = await leaseBudget(wallets, { provider: provider.id, day: utcDay(new Date()), calls: 5 * cfg.candidateMaxPages, dailyCap: cfg.dailyApiCap });
    if (lease.granted === 0) return { ok: false, message: `Daily API budget reached (cap ${cfg.dailyApiCap} calls; resets 05:30 am). Candidates stay queued.` };
    let summary: ProcessQueueSummary;
    try {
      summary = await processQueue(
        { wallets: lease.wallets(wallets), discovery, provider },
        {
          maxPages: cfg.candidateMaxPages,
          dailyCap: lease.granted,
          max: 5,
          timeBudgetMs: 25_000,
          actor: "worker:radar",
          shouldStop: async () => Boolean((await discovery.getSettings()).pausedAt),
        },
      );
    } finally {
      await lease.release();
    }
    revalidatePath("/radar");
    revalidatePath("/wallets");
    const note = STOP_TEXT[summary.stopped] ?? summary.stopped;
    return {
      ok: summary.stopped !== "auth_error",
      summary,
      message:
        `Investigated ${summary.claimed} candidate(s): ${summary.qualified} passed the preliminary screen, ${summary.rejected} rejected, ` +
        `${summary.retryScheduled + summary.deferred} waiting to retry, ${summary.retryExhausted} out of retries. ` +
        `API calls: ${summary.apiCalls}${summary.reusedSnapshots ? ` (${summary.reusedSnapshots} reused stored data)` : ""} — ${note}.`,
    };
  } catch (e) {
    logger.error("investigateQueueAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Investigation failed. Check the server logs." };
  }
}

// ---- M4.8: automation settings, emergency pause, manual discovery run ------------------------------------------------

/** Enable / disable the scheduled tick. Audited. The tick also needs SMIA_CRON_SECRET and an external scheduler (docs/discovery.md). */
export async function setAutomationAction(formData: FormData) {
  const enabled = formData.get("enabled") === "true";
  await (await getDiscoveryRepository()).updateSettings({ enabled }, "user:radar");
  revalidatePath("/radar");
}

/** Emergency stop / resume. While paused the tick returns immediately and a running run stops between sources. Audited. */
export async function setPausedAction(formData: FormData) {
  const paused = formData.get("paused") === "true";
  await (await getDiscoveryRepository()).updateSettings({ paused }, "user:radar");
  revalidatePath("/radar");
}

export interface RunDiscoveryState {
  ok: boolean;
  message: string;
  run?: DiscoveryRunRecord;
}

/** Manual discovery run over all registered sources (cadence is respected; budget caps and the pause flag always apply). */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function runDiscoveryNowAction(_prev: RunDiscoveryState | null, _formData: FormData): Promise<RunDiscoveryState> {
  const cfg = await getRuntimeConfig();
  try {
    const res = await runDiscovery(
      { wallets: await getRepository(), discovery: await getDiscoveryRepository(), provider: cfg.mode === "live" && cfg.heliusKey ? new HeliusProvider(cfg.heliusKey) : null },
      { trigger: "manual", actor: "user:radar", dailyCap: cfg.dailyApiCap, automationShare: cfg.automationShare, dataMode: dataMode() },
    );
    revalidatePath("/radar");
    revalidatePath("/wallets");
    if (res.refused === "paused") return { ok: false, message: "Discovery is paused (emergency stop). Resume it first." };
    if (res.refused === "locked") return { ok: false, message: "Another discovery run is in progress. Try again in a moment." };
    const created = res.run.sourceStats.reduce((n, s) => n + s.created, 0);
    return { ok: res.run.status !== "failed", run: res.run, message: `Run ${res.run.status}: ${created} new candidate(s), ${res.run.apiCalls} API call(s).` };
  } catch (e) {
    logger.error("runDiscoveryNowAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Run failed. Check the server logs." };
  }
}

// ---- M4.9c: manual candidate actions ----------------------------------------------------------------------------------

export interface CandidateActionState {
  ok: boolean;
  message: string;
}

/**
 * One shared implementation behind the five named actions. The candidate's CURRENT status is read on the server and the
 * same `isActionAllowed` rule the UI uses is enforced here, then the move is guarded with `expectedFrom` (optimistic
 * check). `actor` is always "user": restore and re-evaluation are user-only moves (M4.1) and must never be run by automation.
 * No provider call is made.
 */
async function runCandidateAction(kind: CandidateActionKind, formData: FormData): Promise<CandidateActionState> {
  const parsed = parseActionForm(kind, formData);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  try {
    const discovery = await getDiscoveryRepository();
    const candidate = await discovery.getCandidate(parsed.id);
    if (!candidate) return { ok: false, message: actionErrorMessage(new CandidateNotFoundError(parsed.id)) };
    if (!isActionAllowed(candidate.status, kind)) {
      return { ok: false, message: `${kind} is not available for a ${candidate.status} candidate.` };
    }
    if (kind === "watchlist") {
      await (await getRepository()).setFlags(candidate.walletId, { isWatchlisted: true }, "user");
    } else {
      const t = ACTION_TRANSITION[kind];
      await discovery.transitionCandidate(candidate.id, t.to, {
        actor: "user",
        reasonCode: t.reasonCode,
        reason: kind === "reject" ? parsed.reason : kind === "archive" ? "Archived by the user" : kind === "restore" ? "Restored by the user" : "Requeued by the user",
        expectedFrom: candidate.status,
      });
    }
    revalidatePath("/radar/candidates");
    revalidatePath("/radar");
    if (kind === "watchlist") revalidatePath("/wallets");
    return { ok: true, message: { requeue: "Requeued.", reject: "Rejected.", archive: "Archived.", restore: "Restored (status: new).", watchlist: "Added to the watchlist." }[kind] };
  } catch (e) {
    logger.error("candidate action failed", { kind, error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: actionErrorMessage(e) };
  }
}

export async function requeueCandidateAction(_prev: CandidateActionState | null, formData: FormData) {
  return runCandidateAction("requeue", formData);
}
export async function rejectCandidateAction(_prev: CandidateActionState | null, formData: FormData) {
  return runCandidateAction("reject", formData);
}
export async function archiveCandidateAction(_prev: CandidateActionState | null, formData: FormData) {
  return runCandidateAction("archive", formData);
}
export async function restoreCandidateAction(_prev: CandidateActionState | null, formData: FormData) {
  return runCandidateAction("restore", formData);
}
export async function watchlistCandidateAction(_prev: CandidateActionState | null, formData: FormData) {
  return runCandidateAction("watchlist", formData);
}

// ---- M4.9h: source configuration -----------------------------------------------------------------------------------------

export interface SourceConfigState {
  ok: boolean;
  message: string;
  /** Field-level messages (shown next to the input). */
  errors?: Partial<Record<EditableField | "form", string>>;
}

/**
 * Saves enable + cadence + limits for ONE source. The form is parsed against the same bounds the repository enforces; only
 * changed parts are sent, and `updateSource` writes the audit entry (nothing is written twice here). A blank number
 * restores the default; keys this form does not edit stay as stored.
 */
export async function updateSourceAction(_prev: SourceConfigState | null, formData: FormData): Promise<SourceConfigState> {
  const id = String(formData.get("id") ?? "").trim();
  try {
    const discovery = await getDiscoveryRepository();
    const defs = [...INTERNAL_SOURCE_DEFS, ...TOKEN_SOURCE_DEFS, LARGE_HOLDER_SOURCE_DEF, RECURRENCE_SOURCE_DEF];
    const def = defs.find((d) => d.id === id);
    let row = (await discovery.listSources()).find((r) => r.id === id);
    if (!row && def) {
      await discovery.ensureSources([{ id: def.id, label: def.label }]);
      row = (await discovery.listSources()).find((r) => r.id === id);
    }
    if (!row) return { ok: false, message: "Unknown source.", errors: { form: "Unknown source." } };
    const parsed = parseSourceForm(id, formData, row);
    if (!parsed.ok) return { ok: false, message: parsed.message, errors: parsed.errors };
    if (!parsed.changed) return { ok: true, message: "No changes." };
    await discovery.updateSource(id, parsed.patch, "user:radar");
    revalidatePath("/radar");
    revalidatePath("/radar/settings");
    revalidatePath("/radar/history");
    return { ok: true, message: "Saved." };
  } catch (e) {
    if (e instanceof SourceConfigError || e instanceof UnknownSourceError) return { ok: false, message: e.message, errors: { form: e.message } };
    logger.error("update source failed", { id, error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not save. Try again." };
  }
}

export interface QualificationState {
  ok: boolean;
  message: string;
  errors?: Partial<Record<QualField | "form", string>>;
}

/** Saves the qual-1 thresholds (M4.9i-2). Validation: pure parser + the repository's own strict schema; audited by updateSettings. */
export async function saveQualificationAction(_prev: QualificationState | null, formData: FormData): Promise<QualificationState> {
  try {
    const discovery = await getDiscoveryRepository();
    const current = (await discovery.getSettings()).qualification;
    const parsed = parseQualificationForm(formData, current);
    if (!parsed.ok) return { ok: false, message: parsed.message, errors: parsed.errors };
    if (!parsed.changed) return { ok: true, message: "No changes." };
    await discovery.updateSettings({ qualification: parsed.rules }, "user:radar");
    revalidatePath("/radar/settings");
    revalidatePath("/radar/history");
    return { ok: true, message: "Saved. Applies to candidates processed from now on; earlier decisions are not re-evaluated." };
  } catch (e) {
    if (e instanceof QualificationRulesError) return { ok: false, message: e.message, errors: { form: e.message } };
    logger.error("save qualification failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not save. Try again." };
  }
}

export interface TokenQualificationFormState {
  ok: boolean;
  message: string;
  errors?: Record<string, string>;
}

/** Saves token-qualification thresholds (SMR-M4). Pure parser + the repository's own cross-field validation; every save is audited. */
export async function saveTokenQualificationAction(_prev: TokenQualificationFormState | null, formData: FormData): Promise<TokenQualificationFormState> {
  try {
    const repo = await getTokenQualificationSettingsRepository();
    const parsed = parseTokenSettingsForm(formData, await repo.get());
    if (!parsed.ok) return { ok: false, message: parsed.message, errors: parsed.errors as Record<string, string> };
    if (!parsed.changed) return { ok: true, message: "No changes." };
    await repo.save(parsed.values, "user:radar");
    revalidatePath("/radar/settings");
    revalidatePath("/tokens");
    return { ok: true, message: "Saved. Applies to tokens evaluated from now on; earlier results are not re-evaluated." };
  } catch (e) {
    if (e instanceof TokenSettingsError) return { ok: false, message: e.message, errors: e.errors };
    logger.error("save token qualification settings failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not save. Try again." };
  }
}
