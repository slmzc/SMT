import { InvalidAddressError, normalizeAddress } from "./address";
import { buildEntityIndex, type EntityIndex } from "./known-entities";
import { DISCOVERY_DEFAULTS, DISCOVERY_HARD_MAX } from "./source-config";
import type { DiscoveryRepository } from "./discovery-repository";
import type { CandidateEvidence, PreWalletRejectionCode, RawCandidate } from "./discovery-types";
import type { WalletRepository } from "./repository";
import type { Chain } from "./types";
import type { WalletLookup } from "./relationships";
import { computePriority, priorityInputFromRaw, sourceKindOf } from "./priority";

export interface IngestContext {
  /** Recorded in candidate history. Must NOT be "user"/"user:*" for automated ingestion. */
  actor?: string;
  runId?: string | null;
  /** Which database this is. Synthetic input never enters a live DB and live input never enters a demo DB. */
  dataMode: "live" | "demo";
  /** True when the batch comes from the offline synthetic adapter. */
  synthetic?: boolean;
  /** Max candidates in status new + queued (default 200, hard max 1000). */
  queueCap?: number;
  /** A rejected candidate is only re-discovered after this many days AND a new distinct source (default 30). */
  rejectedCooldownDays?: number;
  now?: () => Date;
  /** Extra infrastructure addresses (e.g. detected hubs), as plain addresses of the batch's chain. */
  hubAddresses?: ReadonlySet<string>;
  entities?: EntityIndex;
}

export interface IngestStats {
  received: number;
  /** Not a valid address for its chain. Logged in discovery_rejections. */
  invalid: number;
  /** No usable evidence (seed lists are exempt: their evidence is the user's list). Logged. */
  noEvidence: number;
  /** Exact repeat inside the same batch (same chain, address, source, dedupeKey). */
  duplicates: number;
  /** Known entity, built-in program or hub. Logged. */
  knownEntity: number;
  /** Synthetic/live mix refused. Logged. */
  isolation: number;
  /** The wallet already existed before this call (provenance may still have been merged). */
  alreadyKnown: number;
  /** New candidate rows that entered the workflow (status new, or requeued after re-discovery). */
  created: number;
  /** Discovery events added to wallets that already existed. */
  provenanceAdded: number;
  /** Wallet excluded/archived: provenance recorded, candidate kept/set archived, never reactivated. */
  archivedSkipped: number;
  /** Rejected candidate seen again inside the cooldown (or without a new distinct source): provenance only. */
  cooldownSkipped: number;
  /** Not created because the candidate cap (new + queued) was reached (dropped_queue_full). */
  dropped: number;
}

export function emptyIngestStats(): IngestStats {
  return { received: 0, invalid: 0, noEvidence: 0, duplicates: 0, knownEntity: 0, isolation: 0, alreadyKnown: 0, created: 0, provenanceAdded: 0, archivedSkipped: 0, cooldownSkipped: 0, dropped: 0 };
}

const DAY_MS = 86_400_000;

/** Evidence must be a traceable fact: a valid time plus a signature, a mint or a note. */
export function hasUsableEvidence(raw: Pick<RawCandidate, "evidence" | "reasonCode">): boolean {
  if (raw.reasonCode === "seed_list") return true; // exemption: evidence = the user's list
  if (!Array.isArray(raw.evidence) || raw.evidence.length === 0) return false;
  return raw.evidence.every((e) => Number.isFinite(Date.parse(e?.time)) && Boolean(e.signature?.trim() || e.mint?.trim() || e.note?.trim()));
}

function evidenceFor(raw: RawCandidate): CandidateEvidence[] {
  if (raw.evidence?.length) return raw.evidence;
  return [{ time: raw.seenAt, note: "user seed list" }]; // only reachable for seed_list
}

/** Swap count from the newest stored metrics snapshot (defensive: unknown shapes count as 0). */
function storedTradeCount(detail: { metricsSnapshots?: readonly { capturedAt: string; metrics: unknown }[] } | null): number {
  const snaps = [...(detail?.metricsSnapshots ?? [])].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const total = (snaps[0]?.metrics as { trades?: { total?: unknown } } | undefined)?.trades?.total;
  return typeof total === "number" && Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
}

/** Distinct mints seen across a wallet's stored discovery events (for corroboration). */
function mintsFromEvents(events: readonly { metadata: Record<string, unknown> }[]): number {
  const mints = new Set<string>();
  for (const e of events) {
    const ev = (e.metadata as { evidence?: { mint?: string }[] }).evidence;
    if (Array.isArray(ev)) for (const x of ev) if (x?.mint) mints.add(x.mint);
  }
  return mints.size;
}

/**
 * Source-independent pipeline (M4.2): normalize -> evidence -> batch dedupe -> eligibility -> canonical wallet
 * (ingestDiscovery, provenance merges) -> one candidate row. Idempotent: the same input again adds nothing.
 * It never changes wallet status and never writes scores. Order of checks (first failure is recorded):
 * invalid address; no evidence; known entity / program / hub; synthetic isolation; wallet excluded/archived;
 * rejected + cooldown; queue cap.
 */
export async function ingestCandidates(
  wallets: WalletRepository,
  discovery: DiscoveryRepository,
  raws: readonly RawCandidate[],
  ctx: IngestContext,
): Promise<IngestStats> {
  const stats = emptyIngestStats();
  stats.received = raws.length;
  const now = ctx.now ?? (() => new Date());
  const actor = ctx.actor ?? "system:ingest";
  const synthetic = ctx.synthetic ?? false;
  const cap = Math.min(Math.max(1, Math.floor(ctx.queueCap ?? DISCOVERY_DEFAULTS.candidateCap)), DISCOVERY_HARD_MAX.candidateCap);
  const cooldownMs = Math.max(0, ctx.rejectedCooldownDays ?? DISCOVERY_DEFAULTS.rejectedCooldownDays) * DAY_MS;

  const reject = async (r: RawCandidate, address: string, code: PreWalletRejectionCode, reason: string) => {
    await discovery.recordRejection({ chain: r.chain, rawAddress: address, source: r.source, reasonCode: code, reason, runId: ctx.runId ?? null, seenAt: now().toISOString() });
  };

  // 1) normalize, evidence, batch dedupe
  interface Item { raw: RawCandidate; address: string }
  const items: Item[] = [];
  const seenKeys = new Set<string>();
  for (const raw of raws) {
    let address: string;
    try {
      address = normalizeAddress(raw.chain, raw.address);
    } catch (e) {
      stats.invalid++;
      await reject(raw, String(raw.address ?? ""), "invalid_address", e instanceof InvalidAddressError ? e.message : "invalid address");
      continue;
    }
    if (!hasUsableEvidence(raw)) {
      stats.noEvidence++;
      await reject(raw, address, "missing_evidence", "No traceable evidence (signature / mint / time); a discovery without evidence is not recorded");
      continue;
    }
    const key = `${raw.chain}|${address}|${raw.source}|${raw.dedupeKey}`;
    if (seenKeys.has(key)) {
      stats.duplicates++;
      continue;
    }
    seenKeys.add(key);
    items.push({ raw, address });
  }
  if (items.length === 0) return stats;

  // 2) shared lookups (one per chain)
  const chains = [...new Set(items.map((i) => i.raw.chain))] as Chain[];
  const entities = new Map<Chain, EntityIndex>();
  const known = new Map<string, WalletLookup>();
  for (const chain of chains) {
    entities.set(chain, ctx.entities ?? buildEntityIndex(await wallets.listKnownEntities(chain)));
    const found = await wallets.lookupWallets(chain, items.filter((i) => i.raw.chain === chain).map((i) => i.address));
    for (const [a, w] of found) known.set(`${chain}|${a}`, w);
  }
  const counts = await discovery.countByStatus();
  let open = counts.new + counts.queued;

  // 3) eligibility + persistence, in input order
  for (const { raw, address } of items) {
    const lookupKey = `${raw.chain}|${address}`;

    if (entities.get(raw.chain)!.has(raw.chain, address)) {
      stats.knownEntity++;
      await reject(raw, address, "known_entity", "Known entity / built-in program (exchange, router, LP, service ...)");
      continue;
    }
    if (ctx.hubAddresses?.has(address)) {
      stats.knownEntity++;
      await reject(raw, address, "hub_infrastructure", "Detected hub / shared infrastructure");
      continue;
    }

    const existing = known.get(lookupKey);
    const mixed = (ctx.dataMode === "live" && synthetic) || (ctx.dataMode === "demo" && !synthetic) || (existing !== undefined && existing.isSynthetic !== synthetic);
    if (mixed) {
      stats.isolation++;
      await reject(raw, address, "synthetic_isolation", "Synthetic and live data are never mixed");
      continue;
    }

    // State needed BEFORE ingestion: was a rejected candidate's source new to this wallet?
    let priorSources: Set<string> | null = null;
    let candidate = existing ? await discovery.getCandidateByWallet(existing.id) : null;
    if (existing && candidate?.status === "rejected") {
      const detail = await wallets.getWallet(existing.id);
      priorSources = new Set((detail?.provenance ?? []).map((p) => p.source));
    }

    // Brand-new wallet and no room: create nothing (not even the wallet).
    if (!existing && open >= cap) {
      stats.dropped++;
      continue;
    }

    const seenAt = Number.isFinite(Date.parse(raw.seenAt)) ? raw.seenAt : now().toISOString();
    const res = await wallets.ingestDiscovery({
      chain: raw.chain,
      address,
      source: raw.source,
      reason: raw.reason,
      dedupeKey: raw.dedupeKey,
      seenAt,
      metadata: { reasonCode: raw.reasonCode, evidence: evidenceFor(raw), ...(raw.hints ? { hints: raw.hints } : {}) },
      isSynthetic: synthetic,
    });
    if (res.walletCreated) known.set(lookupKey, { id: res.walletId, displayLabel: null, status: res.status, isSynthetic: synthetic });
    else {
      stats.alreadyKnown++;
      if (res.eventAdded) stats.provenanceAdded++;
    }
    candidate ??= await discovery.getCandidateByWallet(res.walletId);

    // Excluded / archived wallets: provenance is recorded (M1 behaviour) but nothing is ever reactivated.
    if (res.status !== "active") {
      const code = res.status === "excluded" ? "wallet_excluded" : "wallet_archived";
      if (!candidate) candidate = (await discovery.createCandidate({ walletId: res.walletId, reasonCode: raw.reasonCode, reason: raw.reason, actor, at: now().toISOString() })).candidate;
      if (candidate.status !== "archived") {
        if (candidate.status === "new" || candidate.status === "queued") open--;
        await discovery.transitionCandidate(candidate.id, "archived", { actor, reasonCode: code, reason: `Wallet is ${res.status}; candidate archived, wallet left unchanged` });
      }
      stats.archivedSkipped++;
      continue;
    }

    if (!candidate) {
      if (open >= cap) {
        stats.dropped++; // wallet already existed; provenance was kept
        continue;
      }
      // M4.6: deterministic priority (processing order only), then enqueue new -> queued.
      // data_avail (prio-1): a wallet that already existed may have stored trade history.
      const storedTrades = res.walletCreated ? 0 : storedTradeCount(await wallets.getWallet(res.walletId));
      const pr = computePriority(priorityInputFromRaw(raw, { storedTrades, now: now().toISOString() }));
      const created = (
        await discovery.createCandidate({
          walletId: res.walletId,
          reasonCode: raw.reasonCode,
          reason: raw.reason,
          priority: pr.priority,
          priorityVersion: pr.version,
          priorityComponents: pr.components,
          actor,
          at: now().toISOString(),
        })
      ).candidate;
      await discovery.transitionCandidate(created.id, "queued", { actor, reason: "Enqueued for investigation", expectedFrom: "new" });
      open++;
      stats.created++;
      continue;
    }

    if (candidate.status === "rejected") {
      const withinCooldown = now().getTime() - Date.parse(candidate.statusChangedAt) < cooldownMs;
      const newSource = priorSources !== null && !priorSources.has(raw.source);
      if (withinCooldown || !newSource) {
        stats.cooldownSkipped++;
      } else if (open >= cap) {
        stats.dropped++;
      } else {
        await discovery.transitionCandidate(candidate.id, "queued", { actor, reasonCode: "re_discovered", reason: `Seen again from a new source (${raw.source}) after the cooldown` });
        const pr = computePriority(priorityInputFromRaw(raw, { previouslyRejected: true, now: now().toISOString() }));
        await discovery.updateCandidatePriority(candidate.id, { priority: pr.priority, priorityVersion: pr.version, priorityComponents: pr.components });
        open++;
        stats.created++;
      }
    } else if ((candidate.status === "new" || candidate.status === "queued") && res.eventAdded) {
      // M4.6: new provenance for a waiting candidate -> recompute priority with corroboration.
      const detail = await wallets.getWallet(res.walletId);
      const kinds = new Set((detail?.provenance ?? []).map((p) => sourceKindOf(p.source)));
      kinds.delete(sourceKindOf(raw.source));
      const pr = computePriority(
        priorityInputFromRaw(raw, { corroboratorSources: [...kinds], distinctMints: Math.max(1, mintsFromEvents(detail?.provenance ?? [])), now: now().toISOString() }),
      );
      await discovery.updateCandidatePriority(candidate.id, { priority: pr.priority, priorityVersion: pr.version, priorityComponents: pr.components });
    }
    // any other status: provenance merged above, nothing else to do (idempotent)
  }
  return stats;
}
