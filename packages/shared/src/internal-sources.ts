import { formatLKDate } from "./lk-time";
import { buildEntityIndex, type EntityIndex } from "./known-entities";
import { ingestCandidates, emptyIngestStats, type IngestContext, type IngestStats } from "./discovery-ingest";
import type { DiscoveryRepository } from "./discovery-repository";
import type { CandidateEvidence, DiscoveryReasonCode, RawCandidate } from "./discovery-types";
import type { EvidenceRecord, RelationshipEdge } from "./relationships";
import { shortAddress } from "./address";
import { resolveSourceConfig, type DiscoverySourceKind, type ResolvedSourceConfig, type SourceConfigInput } from "./source-config";
import type { WalletRepository } from "./repository";
import type { Chain, WalletRecord } from "./types";

/**
 * M4.3 internal-data discovery sources. They read ONLY data SMIA already stored (M3 relationships, wallet flags, candidates).
 * By construction they have no provider argument, so they cannot spend API budget (provider_usage is never touched).
 *
 * Rules carried from the plan:
 *  - D7: inference edges (shared_counterparty / shared_token) are never a discovery source unless `includeInference` is set;
 *    even then M4.3 ships no inference adapter, so the flag is accepted and ignored here.
 *  - An edge that touches infrastructure (known entity / detected hub: `viaInfrastructure`) never yields a candidate.
 *  - A transfer or a funding event is not proof of common ownership; the reason text says so.
 */

export interface SourceDef {
  kind: DiscoverySourceKind;
  /** Row id in `discovery_sources`. Seed lists use `seed:<slug>` per list and are registered when imported. */
  id: string;
  label: string;
  /** Always 0 for M4.3 sources. */
  apiCalls: 0;
  available: boolean;
  /** Shown instead of results while `available` is false. */
  unavailableNote?: string;
  description: string;
}

/** Sources that M4.3 can run with zero provider calls. Order = display order. */
export const INTERNAL_SOURCE_DEFS: readonly SourceDef[] = [
  {
    kind: "monitored-counterparties",
    id: "monitored-counterparties",
    label: "Monitored-wallet counterparties",
    apiCalls: 0,
    available: true,
    description: "Wallets that exchanged value with a monitored or watchlisted wallet in stored M3 transfer evidence (observed, not via infrastructure).",
  },
  {
    kind: "funders",
    id: "funders",
    label: "Funders of monitored / qualified wallets",
    apiCalls: 0,
    available: true,
    description: "Earliest observed funder of a monitored, watchlisted or qualified wallet (M3 funding edges). Funding is not control.",
  },
  {
    kind: "cluster-members",
    id: "cluster-members",
    label: "Cluster members",
    apiCalls: 0,
    available: false,
    unavailableNote: "Available after M6 (clusters). Nothing is generated until then.",
    description: "Members of evidence-backed clusters. Registered now so the source list is complete; it never produces candidates before M6.",
  },
];

export const INTERNAL_SOURCE_KINDS = INTERNAL_SOURCE_DEFS.map((d) => d.kind);
export const getSourceDef = (kind: DiscoverySourceKind) => INTERNAL_SOURCE_DEFS.find((d) => d.kind === kind);

/** Registers the internal sources in `discovery_sources` (idempotent; never overwrites a user's enabled / config). */
export async function registerInternalSources(discovery: Pick<DiscoveryRepository, "ensureSources">): Promise<void> {
  await discovery.ensureSources(INTERNAL_SOURCE_DEFS.map((d) => ({ id: d.id, label: d.label })));
}

// ---------------------------------------------------------------------------------------------------------------------

const MAX_ROOT_WALLETS = 500;
const EVIDENCE_PER_REASON = 3;

const toEvidence = (e: EvidenceRecord): CandidateEvidence => ({ signature: e.signature, mint: e.asset, time: e.blockTime, amount: e.amount });
const firstEvidence = (edge: RelationshipEdge) => edge.evidence.slice(0, EVIDENCE_PER_REASON).map(toEvidence);

async function listAll(wallets: WalletRepository, flag: "monitored" | "watchlisted"): Promise<WalletRecord[]> {
  const out: WalletRecord[] = [];
  for (let page = 1; out.length < MAX_ROOT_WALLETS; page++) {
    const res = await wallets.listWallets({ status: "active", page, pageSize: 100, ...(flag === "monitored" ? { monitored: true } : { watchlisted: true }) });
    out.push(...res.items);
    if (page >= res.pageCount) break;
  }
  return out;
}

/** Monitored + watchlisted active wallets of the right data mode (synthetic roots only in demo, live roots only in live). */
async function rootWallets(wallets: WalletRepository, chain: Chain, synthetic: boolean): Promise<WalletRecord[]> {
  const byId = new Map<string, WalletRecord>();
  for (const flag of ["monitored", "watchlisted"] as const) for (const w of await listAll(wallets, flag)) byId.set(w.id, w);
  return [...byId.values()].filter((w) => w.chain === chain && w.isSynthetic === synthetic).slice(0, MAX_ROOT_WALLETS);
}

export interface AdapterContext {
  chain?: Chain;
  /** true = demo database (synthetic edges only), false = live. Mixed data is never produced. */
  synthetic: boolean;
  config?: SourceConfigInput;
  now?: () => Date;
  entities?: EntityIndex;
}

export interface AdapterResult {
  kind: DiscoverySourceKind;
  raws: RawCandidate[];
  /** Edges looked at / skipped, for the run report. Nothing here is a claim about the candidates' skill. */
  considered: number;
  skippedInfrastructure: number;
  skippedBelowThreshold: number;
  /** Candidates cut by the per-run cap (maxCandidatesPerRun). */
  capped: number;
  unavailable?: string;
}

const emptyResult = (kind: DiscoverySourceKind): AdapterResult => ({ kind, raws: [], considered: 0, skippedInfrastructure: 0, skippedBelowThreshold: 0, capped: 0 });

function other(edge: RelationshipEdge, root: string) {
  return edge.from === root ? edge.to : edge.from;
}

/**
 * monitored-counterparties: observed transfer edges with at least `minEvidenceCount` transactions (default 3) and
 * confidence >= `minConfidence` (default 0.4), one end a monitored/watchlisted wallet. Evidence = the first 3 signatures.
 */
export async function monitoredCounterpartyCandidates(wallets: WalletRepository, ctx: AdapterContext): Promise<AdapterResult> {
  const chain = ctx.chain ?? "solana";
  const cfg = resolveSourceConfig("monitored-counterparties", ctx.config);
  const entities = ctx.entities ?? buildEntityIndex(await wallets.listKnownEntities(chain));
  const res = emptyResult("monitored-counterparties");
  const roots = await rootWallets(wallets, chain, ctx.synthetic);
  const rootAddresses = new Set(roots.map((r) => r.address));
  const best = new Map<string, { edge: RelationshipEdge; root: string }>();
  for (const root of roots) {
    const edges = await wallets.listRelationships({ chain, address: root.address, type: "transfer", limit: 500 });
    for (const edge of edges) {
      res.considered++;
      if (edge.basis !== "observed" || edge.type !== "transfer" || edge.isSynthetic !== ctx.synthetic) continue; // D7: observed only
      const cp = other(edge, root.address);
      if (edge.viaInfrastructure || entities.has(chain, cp)) { res.skippedInfrastructure++; continue; }
      if (rootAddresses.has(cp)) continue; // already monitored: nothing to discover
      if (edge.evidenceCount < cfg.minEvidenceCount || edge.confidence < cfg.minConfidence) { res.skippedBelowThreshold++; continue; }
      const prev = best.get(cp);
      if (!prev || edge.confidence > prev.edge.confidence) best.set(cp, { edge, root: root.address });
    }
  }
  const ranked = [...best.entries()].sort((a, b) => b[1].edge.confidence - a[1].edge.confidence || a[0].localeCompare(b[0]));
  res.capped = Math.max(0, ranked.length - cfg.maxCandidatesPerRun);
  const now = (ctx.now ?? (() => new Date()))().toISOString();
  for (const [address, { edge, root }] of ranked.slice(0, cfg.maxCandidatesPerRun)) {
    res.raws.push({
      chain,
      address,
      source: "monitored-counterparties",
      reasonCode: "monitored_counterparty" satisfies DiscoveryReasonCode,
      reason: `Observed ${edge.evidenceCount} transfer(s) with monitored wallet ${shortAddress(root)} between ${formatLKDate(edge.firstSeen)} and ${formatLKDate(edge.lastSeen)} (evidence confidence ${Math.round(edge.confidence * 100)}%). A transfer is not proof of common ownership.`,
      dedupeKey: `cp:${root}:${address}`,
      seenAt: now,
      evidence: firstEvidence(edge),
      hints: { rootWallet: root, evidenceCount: edge.evidenceCount, edgeConfidence: edge.confidence },
    });
  }
  return res;
}

/**
 * funders: observed funding edges INTO a monitored, watchlisted or qualified wallet; the candidate is the funder.
 * Wording follows M3: "earliest observed funding" - never "first" - and funding is not control.
 */
export async function funderCandidates(wallets: WalletRepository, discovery: DiscoveryRepository, ctx: AdapterContext): Promise<AdapterResult> {
  const chain = ctx.chain ?? "solana";
  const cfg = resolveSourceConfig("funders", ctx.config);
  const entities = ctx.entities ?? buildEntityIndex(await wallets.listKnownEntities(chain));
  const res = emptyResult("funders");
  const roots = await rootWallets(wallets, chain, ctx.synthetic);
  // qualified candidates are roots too (preliminary screen passed; NOT a score)
  const qualified = await discovery.listCandidates({ status: "qualified", pageSize: 100 });
  const seenRoot = new Set(roots.map((r) => r.id));
  for (const c of qualified.items) {
    if (seenRoot.has(c.walletId)) continue;
    const w = await wallets.getWallet(c.walletId);
    if (w && w.status === "active" && w.chain === chain && w.isSynthetic === ctx.synthetic) {
      roots.push(w);
      seenRoot.add(w.id);
    }
  }
  const rootAddresses = new Set(roots.map((r) => r.address));
  const best = new Map<string, { edge: RelationshipEdge; root: string }>();
  for (const root of roots) {
    const edges = await wallets.listRelationships({ chain, address: root.address, type: "funding", limit: 500 });
    for (const edge of edges) {
      res.considered++;
      if (edge.basis !== "observed" || edge.type !== "funding" || edge.to !== root.address || edge.isSynthetic !== ctx.synthetic) continue; // funder -> root only
      if (edge.viaInfrastructure || entities.has(chain, edge.from)) { res.skippedInfrastructure++; continue; }
      if (rootAddresses.has(edge.from)) continue;
      const prev = best.get(edge.from);
      if (!prev || edge.confidence > prev.edge.confidence) best.set(edge.from, { edge, root: root.address });
    }
  }
  const ranked = [...best.entries()].sort((a, b) => b[1].edge.confidence - a[1].edge.confidence || a[0].localeCompare(b[0]));
  res.capped = Math.max(0, ranked.length - cfg.maxCandidatesPerRun);
  const now = (ctx.now ?? (() => new Date()))().toISOString();
  for (const [address, { edge, root }] of ranked.slice(0, cfg.maxCandidatesPerRun)) {
    res.raws.push({
      chain,
      address,
      source: "funders",
      reasonCode: "funder",
      reason: `Earliest observed funding of ${shortAddress(root)} came from this address (${formatLKDate(edge.firstSeen)}). Earlier funding may be outside the fetched history; funding is not proof of control.`,
      dedupeKey: `fund:${address}:${root}`,
      seenAt: now,
      evidence: firstEvidence(edge),
      hints: { fundedWallet: root, evidenceCount: edge.evidenceCount },
    });
  }
  return res;
}

/** cluster-members is registered but disabled until M6: no candidates, no invented data. */
export function clusterMemberCandidates(): AdapterResult {
  return { ...emptyResult("cluster-members"), unavailable: getSourceDef("cluster-members")!.unavailableNote };
}

// ---------------------------------------------------------------------------------------------------------------------

export interface InternalRunReport {
  kind: DiscoverySourceKind;
  label: string;
  available: boolean;
  unavailable?: string;
  candidates: number;
  considered: number;
  skippedInfrastructure: number;
  skippedBelowThreshold: number;
  capped: number;
  stats: IngestStats;
}

/** Runs the internal adapters and feeds ONE ingestion pipeline. Provider/API calls: 0 (no provider is reachable from here). */
export async function runInternalSources(
  wallets: WalletRepository,
  discovery: DiscoveryRepository,
  opts: { kinds?: readonly DiscoverySourceKind[]; ingest: IngestContext; chain?: Chain; configs?: Partial<Record<DiscoverySourceKind, SourceConfigInput>> },
): Promise<{ reports: InternalRunReport[]; apiCalls: 0 }> {
  const synthetic = opts.ingest.dataMode === "demo";
  const kinds = opts.kinds ?? INTERNAL_SOURCE_KINDS;
  const reports: InternalRunReport[] = [];
  await registerInternalSources(discovery);
  const entities = opts.ingest.entities ?? buildEntityIndex(await wallets.listKnownEntities(opts.chain ?? "solana"));
  for (const kind of kinds) {
    const def = getSourceDef(kind);
    if (!def) continue; // not an internal source
    const base = { label: def.label, available: def.available };
    if (!def.available) {
      reports.push({ ...base, kind, unavailable: def.unavailableNote, candidates: 0, considered: 0, skippedInfrastructure: 0, skippedBelowThreshold: 0, capped: 0, stats: emptyIngestStats() });
      continue;
    }
    const actx: AdapterContext = { chain: opts.chain, synthetic, config: opts.configs?.[kind], now: opts.ingest.now, entities };
    const r = kind === "funders" ? await funderCandidates(wallets, discovery, actx) : await monitoredCounterpartyCandidates(wallets, actx);
    const stats = r.raws.length ? await ingestCandidates(wallets, discovery, r.raws, { ...opts.ingest, entities, synthetic, actor: opts.ingest.actor ?? `system:${kind}` }) : emptyIngestStats();
    reports.push({ ...base, kind, candidates: r.raws.length, considered: r.considered, skippedInfrastructure: r.skippedInfrastructure, skippedBelowThreshold: r.skippedBelowThreshold, capped: r.capped, stats });
  }
  return { reports, apiCalls: 0 };
}

export type { ResolvedSourceConfig };
