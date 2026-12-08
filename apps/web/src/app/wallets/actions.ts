"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  chainSchema,
  isEvmChain,
  type TransferHistoryProvider,
  manualAddSchema,
  noteSchema,
  tagSchema,
  type WalletStatus,
  parseDomain,
  parseImportLines,
  saveWalletName,
  isValidAddress,
  normalizeAddress,
  RefreshRefusedError,
  refreshWalletHistory,
  TraceRefusedError,
  runTrace,
  utcDay,
  buildEntityIndex,
  ENTITY_KINDS,
  LIFECYCLE_STATES,
  LIFECYCLE_LABELS,
  MIN_OVERRIDE_NOTE_LENGTH,
  LifecycleError,
  overrideWalletLifecycle,
  clearLifecycleOverride,
} from "@smia/shared";
import { AlchemyProvider } from "@/lib/alchemy";
import { refreshEvmWallet } from "@/lib/evm-history";
import { EvmTransferProvider } from "@/lib/evm-transfers";
import { getConfig, getRepository, getWalletLifecycleRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { HeliusProvider } from "@/lib/helius";
import { logger } from "@/lib/logger";
import { addWebhookAddresses, isWebhookManageable } from "@/lib/helius-webhook";
import { detectWalletName, domainNotice, lookupDomain } from "@/lib/sns";

export interface ActionState {
  ok: boolean;
  message: string;
  walletId?: string;
  at: number;
}

const idSchema = z.string().min(1).max(64);

function refresh(id?: string) {
  revalidatePath("/wallets");
  revalidatePath("/watchlists");
  revalidatePath("/");
  if (id) revalidatePath(`/wallets/${id}`);
}

/** Manual add: goes through the same idempotent ingestion as automated discovery. */
export async function addWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const parsed = manualAddSchema.safeParse({
    chain: formData.get("chain"),
    address: formData.get("address"),
    reason: (formData.get("reason") as string) || undefined,
    tag: (formData.get("tag") as string) || undefined,
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input", at: Date.now() };
  const { chain, reason, tag } = parsed.data;
  let { address } = parsed.data;

  // A domain name instead of an address: look the owner up here, on the server.
  const domain = parseDomain(address);
  let named: string | null = null;
  if (domain) {
    if (chain !== "solana") return { ok: false, message: ".sol / .sns names are Solana wallets: choose chain solana.", at: Date.now() };
    const found = await lookupDomain(domain);
    if (!found.ok) return { ok: false, message: found.message, at: Date.now() };
    // A preview sends the address it showed, so what is saved is what the person saw.
    const shown = formData.get("expected");
    if (shown && shown !== found.address) return { ok: false, message: "The owner of this name changed since it was shown. Search it again.", at: Date.now() };
    address = found.address;
    named = found.domain;
  }
  // Validate up front so a bad address is a normal form error, not an exception.
  let normalized: string;
  try {
    normalized = normalizeAddress(chain, address);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Invalid address", at: Date.now() };
  }
  try {
    const repo = await getRepository();
    const res = await repo.ingestDiscovery({
      chain,
      address: normalized,
      source: "manual",
      reason: reason || "Added manually",
      // A deliberate manual add is a distinct event each time it carries a different reason.
      dedupeKey: `manual|${reason ?? ""}`,
    });
    if (tag) await repo.addTag(res.walletId, tag);
    if (named) await saveWalletName(repo, normalized, named);
    else if (chain === "solana") await detectWalletName(normalized);
    // Auto-add Solana wallets to the Helius webhook (best-effort, never blocks the add).
    if (chain === "solana" && res.walletCreated && isWebhookManageable()) {
      addWebhookAddresses([normalized]).catch((e) => logger.warn("auto-webhook-add failed", { error: e instanceof Error ? e.message : String(e) }));
    }
    refresh(res.walletId);
    const note =
      res.status !== "active"
        ? ` It is ${res.status}; it was NOT reactivated — open it to change status explicitly.`
        : "";
    return {
      ok: true,
      walletId: res.walletId,
      message: res.walletCreated ? (named ? `Wallet added for ${named}. ${domainNotice(domain!)}`.trim() : "Wallet added.") : `Already in the database — provenance ${res.eventAdded ? "merged" : "unchanged"}.${note}`,
      at: Date.now(),
    };
  } catch (e) {
    logger.error("addWalletAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not save the wallet. Check the server logs.", at: Date.now() };
  }
}

async function changeStatus(formData: FormData, status: WalletStatus): Promise<ActionState> {
  try {
    const id = idSchema.parse(formData.get("id"));
    const reason = ((formData.get("reason") as string) || "").slice(0, 300) || undefined;
    await (await getRepository()).setStatus(id, status, reason);
    refresh(id);
    return { ok: true, message: `Wallet ${status === "active" ? "reactivated" : status}.`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed to change status.", at: Date.now() };
  }
}

// One action per status: a submit button's name/value is not reliably included in FormData
// for function actions, so the target status is bound to the action itself.
export async function reactivateWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  return changeStatus(formData, "active");
}
export async function archiveWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  return changeStatus(formData, "archived");
}
export async function excludeWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  return changeStatus(formData, "excluded");
}

export async function toggleFlagAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const id = idSchema.parse(formData.get("id"));
    const flag = z.enum(["watchlist", "monitor"]).parse(formData.get("flag"));
    const value = formData.get("value") === "true";
    await (await getRepository()).setFlags(id, flag === "watchlist" ? { isWatchlisted: value } : { isMonitored: value });
    refresh(id);
    const label = flag === "watchlist" ? (value ? "Added to watchlist." : "Removed from watchlist.") : (value ? "Monitoring started." : "Monitoring stopped.");
    return { ok: true, message: label, at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed.", at: Date.now() };
  }
}

export async function addTagAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const id = idSchema.parse(formData.get("id"));
    const tag = tagSchema.safeParse(formData.get("tag"));
    if (!tag.success) return { ok: false, message: tag.error.issues[0]?.message ?? "Invalid tag.", at: Date.now() };
    await (await getRepository()).addTag(id, tag.data);
    refresh(id);
    return { ok: true, message: `Tag "${tag.data}" added.`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed.", at: Date.now() };
  }
}

export async function removeTagAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const id = idSchema.parse(formData.get("id"));
    const tag = tagSchema.parse(formData.get("tag"));
    await (await getRepository()).removeTag(id, tag);
    refresh(id);
    return { ok: true, message: `Tag "${tag}" removed.`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed.", at: Date.now() };
  }
}

export async function addNoteAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const id = idSchema.parse(formData.get("id"));
    const note = noteSchema.safeParse(formData.get("body"));
    if (!note.success) return { ok: false, message: note.error.issues[0]?.message ?? "Invalid note.", at: Date.now() };
    await (await getRepository()).addNote(id, note.data);
    refresh(id);
    return { ok: true, message: "Note added.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed.", at: Date.now() };
  }
}

export async function setLabelAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const id = idSchema.parse(formData.get("id"));
    const label = ((formData.get("label") as string) || "").slice(0, 80) || null;
    await (await getRepository()).setLabel(id, label);
    refresh(id);
    return { ok: true, message: label ? `Label set to "${label}".` : "Label cleared.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed.", at: Date.now() };
  }
}

// ---- M2: trade history refresh -------------------------------------------------------------


export async function refreshHistoryAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return { ok: false, message: "Invalid wallet.", at: Date.now() };
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live") return { ok: false, message: "Live trade history is unavailable in demo mode (no provider connected).", at: Date.now() };
  try {
    const repo = await getRepository();
    const wallet = await repo.getWallet(id.data);
    if (!wallet) return { ok: false, message: "Wallet not found.", at: Date.now() };
    if (isEvmChain(wallet.chain)) {
      const res = await refreshEvmWallet(repo, wallet, wallet.chain, cfg);
      if (res.ok) refresh(id.data);
      return { ...res, at: Date.now() };
    }
    if (!cfg.heliusKey) return { ok: false, message: "HELIUS_API_KEY is not set on the server. Add it in your hosting environment variables and redeploy.", at: Date.now() };
    const day = utcDay(new Date());
    const used = await repo.getProviderUsage("helius", day);
    if (used >= cfg.dailyApiCap) return { ok: false, message: `Daily API budget reached (${used}/${cfg.dailyApiCap} calls today). It resets at 05:30 am; try again then or raise SMIA_DAILY_API_CAP.`, at: Date.now() };
    const res = await refreshWalletHistory(repo, new HeliusProvider(cfg.heliusKey), wallet, { maxPages: Math.min(cfg.heliusMaxPages, cfg.dailyApiCap - used) });
    await repo.addProviderUsage("helius", day, res.pagesFetched);
    refresh(id.data);
    return {
      ok: true,
      message:
        `Fetched ${res.transactionsFetched} swap transaction(s) in ${res.pagesFetched} page(s); ${res.tradesInserted} new trade(s) stored.` +
        (res.historyComplete ? "" : " History is PARTIAL — see coverage below.") +
        (res.unparsed > 0 ? ` ${res.unparsed} swap(s) could not be interpreted.` : ""),
      at: Date.now(),
    };
  } catch (e) {
    if (e instanceof RefreshRefusedError) return { ok: false, message: e.message, at: Date.now() };
    // ProviderError messages are written to be safe (no URL/key). Anything else is logged, not shown.
    if (e instanceof Error && e.name === "ProviderError") {
      logger.warn("history refresh failed", { error: e.message });
      return { ok: false, message: e.message, at: Date.now() };
    }
    logger.error("history refresh crashed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Refresh failed. Check the server logs.", at: Date.now() };
  }
}


// ---- M3: relationship tracing -----------------------------------------------------------------

const traceSchema = z.object({
  id: idSchema,
  maxHops: z.coerce.number().int().min(1).max(3).default(2),
  allowDepth3: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  maxWallets: z.coerce.number().int().min(1).max(50).default(12),
  windowDays: z.coerce.number().int().min(1).max(730).default(180),
});

function refreshRel(id?: string) {
  revalidatePath("/relationships");
  revalidatePath("/wallets");
  if (id) revalidatePath(`/wallets/${id}`);
}

export async function traceRelationshipsAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const parsed = traceSchema.safeParse({
    id: formData.get("id"),
    maxHops: formData.get("maxHops") || undefined,
    allowDepth3: formData.get("allowDepth3"),
    maxWallets: formData.get("maxWallets") || undefined,
    windowDays: formData.get("windowDays") || undefined,
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input", at: Date.now() };
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live") return { ok: false, message: "Live tracing is unavailable in demo mode (no provider connected).", at: Date.now() };
  try {
    const repo = await getRepository();
    const wallet = await repo.getWallet(parsed.data.id);
    if (!wallet) return { ok: false, message: "Wallet not found.", at: Date.now() };
    const { id, ...limits } = parsed.data;
    let provider: TransferHistoryProvider;
    if (isEvmChain(wallet.chain)) {
      const key = cfg.alchemyKeys[wallet.chain];
      if (!key) return { ok: false, message: `No Alchemy key is set for ${wallet.chain} on the server. Add it in your hosting environment variables and redeploy.`, at: Date.now() };
      // The tracer counts its own calls against the cap; the extra margin covers contract and block-time checks.
      provider = new EvmTransferProvider(wallet.chain, new AlchemyProvider(wallet.chain, key, { maxCalls: 400 }));
    } else {
      if (!cfg.heliusKey) return { ok: false, message: "HELIUS_API_KEY is not set on the server. Add it in your hosting environment variables and redeploy.", at: Date.now() };
      provider = new HeliusProvider(cfg.heliusKey);
    }
    const s = await runTrace(repo, provider, wallet, { limits, dailyCap: cfg.dailyApiCap });
    refreshRel(id);
    const r = s.result;
    const parts = [
      r.status === "failed" ? "Trace FAILED." : r.status === "partial" ? "Trace finished PARTIALLY." : "Trace complete.",
      `${r.walletsExpanded} wallet(s) fetched with ${r.apiCalls} API call(s); ${r.edges.length} relationship(s), ${s.evidenceAdded} new evidence record(s).`,
      `Budget today: ${s.dailyUsed}/${s.dailyCap}.`,
      ...r.limitNotes,
      ...r.partialReasons,
      ...r.errors,
    ];
    return { ok: r.status !== "failed", message: parts.join(" "), at: Date.now() };
  } catch (e) {
    if (e instanceof TraceRefusedError) return { ok: false, message: e.message, at: Date.now() };
    logger.error("trace crashed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Trace failed. Check the server logs.", at: Date.now() };
  }
}

const entitySchema = z.object({
  address: z.string().min(1).max(64),
  kind: z.enum(ENTITY_KINDS),
  label: z.string().trim().min(1, "Label is required").max(80),
});

/** Registry changes are audited by the repository (audit_log). */
export async function addKnownEntityAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const chain = chainSchema.catch("solana").parse(formData.get("chain") ?? "solana");
    const parsed = entitySchema.safeParse({ address: formData.get("address"), kind: formData.get("kind"), label: formData.get("label") });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input.", at: Date.now() };
    let address: string;
    try {
      address = normalizeAddress(chain, parsed.data.address);
    } catch {
      return { ok: false, message: "Invalid address.", at: Date.now() };
    }
    await (await getRepository()).upsertKnownEntity({ chain, address, kind: parsed.data.kind, label: parsed.data.label, source: "manual" });
    refreshRel();
    return { ok: true, message: `Entity "${parsed.data.label}" added.`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed.", at: Date.now() };
  }
}

export async function removeKnownEntityAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const address = z.string().min(1).max(64).parse(formData.get("address"));
    const chain = chainSchema.catch("solana").parse(formData.get("chain") ?? "solana");
    await (await getRepository()).removeKnownEntity(chain, address);
    refreshRel();
    return { ok: true, message: "Entity removed.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed.", at: Date.now() };
  }
}

/** Adds a traced counterparty to the wallet database (explicit user action; tracing itself never adds wallets). */
export async function addCounterpartyAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const chain = chainSchema.catch("solana").parse(formData.get("chain") ?? "solana");
    const address = normalizeAddress(chain, String(formData.get("address") ?? ""));
    const from = String(formData.get("from") ?? "").slice(0, 44);
    const repo = await getRepository();
    const known = buildEntityIndex(await repo.listKnownEntities(chain));
    if (known.has(chain, address)) return { ok: false, message: "Infrastructure address: not added.", at: Date.now() };
    await repo.ingestDiscovery({
      chain,
      address,
      source: "trace:counterparty",
      reason: `Counterparty found by a relationship trace${from ? ` of ${from.slice(0, 4)}…${from.slice(-4)}` : ""} (not evidence of common ownership)`,
      dedupeKey: `trace|${from}`,
    });
    refreshRel();
    return { ok: true, message: "Counterparty added to wallet database.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Failed.", at: Date.now() };
  }
}

// ---- M8: bulk status actions -------------------------------------------------------------------------------

const bulkStatusSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(100),
  status: z.enum(["active", "archived", "excluded"]),
  reason: z.string().max(300).optional(),
});

export async function bulkWalletStatusAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const ids = formData.getAll("ids").map(String).filter(Boolean);
    const status = z.enum(["active", "archived", "excluded"]).parse(formData.get("status"));
    const reason = ((formData.get("reason") as string) || "").slice(0, 300) || undefined;
    const parsed = bulkStatusSchema.safeParse({ ids, status, reason });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input.", at: Date.now() };
    const repo = await getRepository();
    let done = 0;
    for (const id of parsed.data.ids) {
      try {
        await repo.setStatus(id, parsed.data.status, parsed.data.reason);
        done++;
      } catch (e) {
        logger.error("bulkWalletStatusAction failed for wallet", { walletId: id, error: e instanceof Error ? e.message : String(e) });
      }
    }
    refresh();
    return { ok: true, message: `${done} of ${parsed.data.ids.length} wallet(s) ${status}.`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Bulk action failed.", at: Date.now() };
  }
}

// ---- M8: scheduled re-evaluation -----------------------------------------------------------

export async function reevaluateWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const id = idSchema.parse(formData.get("id"));
    const { reevaluateWallet } = await import("@/lib/wallet-lifecycle");
    await reevaluateWallet(id);
    refresh(id);
    return { ok: true, message: "Wallet re-evaluated.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Re-evaluation failed.", at: Date.now() };
  }
}

// ---- M7: lifecycle manual override (user action + audit note) --------------------------------

const lifecycleOverrideSchema = z.object({
  id: idSchema,
  state: z.enum(LIFECYCLE_STATES),
  note: z.string().trim().min(MIN_OVERRIDE_NOTE_LENGTH, `Audit note must be at least ${MIN_OVERRIDE_NOTE_LENGTH} characters`).max(500),
});

export async function overrideLifecycleAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const parsed = lifecycleOverrideSchema.safeParse({ id: formData.get("id"), state: formData.get("state"), note: formData.get("note") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input", at: Date.now() };
  try {
    const lifecycle = await getWalletLifecycleRepository();
    await overrideWalletLifecycle(lifecycle, parsed.data.id, parsed.data.state, { actor: "user", note: parsed.data.note });
    refresh(parsed.data.id);
    return { ok: true, message: `State set to ${LIFECYCLE_LABELS[parsed.data.state]} and pinned.`, walletId: parsed.data.id, at: Date.now() };
  } catch (e) {
    if (e instanceof LifecycleError) return { ok: false, message: e.message, at: Date.now() };
    logger.error("overrideLifecycleAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not save the override.", at: Date.now() };
  }
}

const lifecycleClearSchema = z.object({ id: idSchema, note: lifecycleOverrideSchema.shape.note });

export async function clearLifecycleOverrideAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const parsed = lifecycleClearSchema.safeParse({ id: formData.get("id"), note: formData.get("note") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input", at: Date.now() };
  try {
    const lifecycle = await getWalletLifecycleRepository();
    await clearLifecycleOverride(lifecycle, parsed.data.id, { actor: "user", note: parsed.data.note });
    refresh(parsed.data.id);
    return { ok: true, message: "Override cleared; automatic evaluation can move this wallet again.", walletId: parsed.data.id, at: Date.now() };
  } catch (e) {
    if (e instanceof LifecycleError) return { ok: false, message: e.message, at: Date.now() };
    logger.error("clearLifecycleOverrideAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not clear the override.", at: Date.now() };
  }
}

export interface ImportState { message: string; results: { line: string; ok: boolean; note: string; walletId?: string }[] }

/** Many wallets at once: addresses or domain names, one per line. Each goes through the same path as a single add. */
export async function importWalletsAction(_prev: ImportState | null, formData: FormData): Promise<ImportState> {
  const { lines, dropped } = parseImportLines(String(formData.get("lines") ?? "").slice(0, 20_000));
  const follow = formData.get("follow") === "on";
  if (!lines.length) return { message: "Nothing to import.", results: [] };
  const repo = await getRepository();
  const results: ImportState["results"] = [];
  const started = Date.now();
  for (const line of lines) {
    // Leave time to answer before the serverless limit; the rest can be pasted again (adding twice is harmless).
    if (Date.now() - started > 45_000) { results.push({ line: line.raw, ok: false, note: "not processed (time limit): import it again" }); continue; }
    if (!parseDomain(line.value) && !isValidAddress("solana", line.value)) { results.push({ line: line.raw, ok: false, note: "not a Solana address or .sol / .sns name" }); continue; }
    const fd = new FormData();
    fd.set("chain", "solana");
    fd.set("address", line.value);
    fd.set("reason", "Imported from a list");
    const res = await addWalletAction(null, fd);
    if (!res.ok || !res.walletId) { results.push({ line: line.raw, ok: false, note: res.message }); continue; }
    try {
      if (line.label) await repo.setLabel(res.walletId, line.label);
      if (follow && (await repo.getWallet(res.walletId))?.status === "active") await repo.setFlags(res.walletId, { isMonitored: true, isWatchlisted: true });
      results.push({ line: line.raw, ok: true, note: res.message, walletId: res.walletId });
    } catch (e) {
      logger.error("import follow-up failed", { error: e instanceof Error ? e.message : String(e) });
      results.push({ line: line.raw, ok: false, note: "saved, but the label or follow setting failed", walletId: res.walletId });
    }
  }
  refresh();
  const done = results.filter((r) => r.ok).length;
  return { message: `${done} of ${lines.length} imported.${dropped ? ` ${dropped} lines over the limit of 50 were ignored.` : ""}`, results };
}

/** Looks up names for saved wallets that have none yet (bounded). */
export async function findWalletNamesAction(): Promise<void> {
  try {
    const repo = await getRepository();
    const page = await repo.listWallets({ chain: "solana", status: "active", pageSize: 100, sort: "last_seen" });
    // Invented demo wallets have invented names; never send them to the real service.
    const wanted = page.items.filter((w) => !w.displayLabel && w.isSynthetic === (getConfig().mode === "demo"));
    const started = Date.now();
    for (let i = 0; i < wanted.length && Date.now() - started < 45_000; i += 5) {
      await Promise.all(wanted.slice(i, i + 5).map((w) => detectWalletName(w.address)));
    }
  } catch (e) {
    logger.error("findWalletNamesAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  refresh();
}

// Plain server-action wrappers for use in server-component <form action={...}>.
// These call the ActionState-based functions but discard the return value.
export async function addKnownEntityPlain(formData: FormData): Promise<void> { await addKnownEntityAction(null, formData); }
export async function removeKnownEntityPlain(formData: FormData): Promise<void> { await removeKnownEntityAction(null, formData); }
export async function addCounterpartyPlain(formData: FormData): Promise<void> { await addCounterpartyAction(null, formData); }
export async function bulkWalletStatusPlain(formData: FormData): Promise<void> { await bulkWalletStatusAction(null, formData); }
