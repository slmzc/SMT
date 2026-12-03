import type { Chain } from "./types";
import { isNativeAsset } from "./analytics";
import { nativeSymbol } from "./evm";

/**
 * M3 relationship model.
 *
 * RULES (roadmap section 8 / AGENTS.md):
 *  - Every edge carries traceable transaction evidence (signature, time, asset, amount, direction). An edge with no evidence is invalid.
 *  - A transfer, a funding event, a shared counterparty or a shared token is NEVER proof of common ownership. `confidence` here means
 *    "how strongly the evidence supports that this relationship exists / is meaningful", never "these wallets share an owner".
 *  - Observed facts (transfers) and inferences (shared counterparty/token) are kept distinct via `type` and `basis`.
 */

export const RELATIONSHIP_TYPES = ["transfer", "funding", "shared_counterparty", "shared_token"] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

/** forward = value moved from -> to. from_leg / to_leg = the tx belongs to the edge's from / to wallet (shared_* types). */
export type EvidenceDirection = "forward" | "from_leg" | "to_leg";

export interface EvidenceRecord {
  signature: string;
  blockTime: string; // ISO
  /** Mint address; SOL_MINT for native SOL, "native" for an EVM chain's coin. */
  asset: string;
  amount: number;
  direction: EvidenceDirection;
  /** For shared_* types: the shared counterparty address or token mint. */
  note: string;
}

export interface RelationshipEdge {
  chain: Chain;
  from: string;
  to: string;
  type: RelationshipType;
  /** false for shared_* (symmetric); endpoints are then stored in sorted order. */
  directed: boolean;
  firstSeen: string;
  lastSeen: string;
  evidenceCount: number;
  distinctDays: number;
  /** Sum of native-SOL evidence; null when there is no native-SOL evidence (token-only). */
  totalSol: number | null;
  /** Evidence strength 0..1. Always shown separately from any wallet score. */
  confidence: number;
  basis: "observed" | "inference";
  caveat: string;
  /** An endpoint is a known entity or a detected hub; confidence is cut and the edge must never seed a cluster. */
  viaInfrastructure: boolean;
  evidence: EvidenceRecord[];
  isSynthetic: boolean;
}

export const CAVEATS: Record<RelationshipType, string> = {
  transfer: "Value moved between these addresses. This does not prove that one person or entity controls both.",
  funding: "The earliest observed funder can be an exchange, a gift or an unrelated party. Funding is not proof of common ownership.",
  shared_counterparty: "Inference: both wallets dealt with the same address. This is common for unrelated wallets and is not proof of a relationship.",
  shared_token: "Inference: both wallets traded the same tokens. This is common and is not evidence of coordination.",
};

const PARAMS: Record<RelationshipType, { base: number; cap: number; basis: "observed" | "inference"; directed: boolean }> = {
  transfer: { base: 0.2, cap: 0.7, basis: "observed", directed: true },
  funding: { base: 0.3, cap: 0.6, basis: "observed", directed: true },
  shared_counterparty: { base: 0.12, cap: 0.45, basis: "inference", directed: false },
  shared_token: { base: 0.08, cap: 0.3, basis: "inference", directed: false },
};

export const INFRASTRUCTURE_CONFIDENCE_FACTOR = 0.3;

export const isDirected = (t: RelationshipType) => PARAMS[t].directed;

/**
 * Deterministic evidence-strength score. Grows with the number of independent transactions and the number of distinct days,
 * is capped per type (an inference can never out-rank direct observation) and is cut hard when an endpoint is shared infrastructure.
 */
export function edgeConfidence(input: { type: RelationshipType; evidenceCount: number; distinctDays: number; viaInfrastructure?: boolean }): number {
  const p = PARAMS[input.type];
  const n = Math.max(0, input.evidenceCount);
  if (n === 0) return 0;
  const volume = Math.min(1, (Math.min(n, 10) - 1) / 9);
  const spread = Math.min(Math.max(input.distinctDays, 1), 5) / 5;
  const strength = 0.6 * volume + 0.4 * spread;
  let c = p.base + (p.cap - p.base) * strength;
  if (input.viaInfrastructure) c *= INFRASTRUCTURE_CONFIDENCE_FACTOR;
  return Math.round(Math.min(p.cap, c) * 100) / 100;
}

export const evidenceKey = (e: Pick<EvidenceRecord, "signature" | "asset" | "direction" | "note">) =>
  `${e.signature}|${e.asset}|${e.direction}|${e.note}`;

export const edgeKey = (e: Pick<RelationshipEdge, "chain" | "from" | "to" | "type">) => `${e.chain}|${e.from}|${e.to}|${e.type}`;

/** Canonical endpoint order: directed edges keep their direction, symmetric edges are sorted. */
export function canonicalEnds(type: RelationshipType, a: string, b: string): [string, string] {
  if (isDirected(type)) return [a, b];
  return a <= b ? [a, b] : [b, a];
}

export class EdgeWithoutEvidenceError extends Error {
  constructor(key: string) {
    super(`Relationship ${key} has no evidence; an edge without traceable transactions is invalid.`);
    this.name = "EdgeWithoutEvidenceError";
  }
}

/**
 * Build an edge from raw evidence. Single place where aggregates + confidence are computed, so the tracer,
 * the in-memory repository and the SQL repository can never disagree.
 */
export function finalizeEdge(
  base: { chain: Chain; from: string; to: string; type: RelationshipType; isSynthetic?: boolean },
  evidence: readonly EvidenceRecord[],
  opts: { viaInfrastructure?: boolean } = {},
): RelationshipEdge {
  const [from, to] = canonicalEnds(base.type, base.from, base.to);
  const uniq = new Map<string, EvidenceRecord>();
  for (const e of evidence) if (!uniq.has(evidenceKey(e))) uniq.set(evidenceKey(e), { ...e });
  const list = [...uniq.values()].sort((a, b) => a.blockTime.localeCompare(b.blockTime) || a.signature.localeCompare(b.signature));
  if (list.length === 0) throw new EdgeWithoutEvidenceError(`${base.chain}|${from}|${to}|${base.type}`);
  const days = new Set(list.map((e) => e.blockTime.slice(0, 10)));
  const native = list.filter((e) => isNativeAsset(e.asset) && e.direction === "forward");
  const p = PARAMS[base.type];
  return {
    chain: base.chain,
    from,
    to,
    type: base.type,
    directed: p.directed,
    firstSeen: list[0]!.blockTime,
    lastSeen: list[list.length - 1]!.blockTime,
    evidenceCount: list.length,
    distinctDays: days.size,
    totalSol: native.length ? native.reduce((s, e) => s + e.amount, 0) : null,
    confidence: edgeConfidence({ type: base.type, evidenceCount: list.length, distinctDays: days.size, viaInfrastructure: opts.viaInfrastructure }),
    basis: p.basis,
    caveat: CAVEATS[base.type],
    viaInfrastructure: opts.viaInfrastructure === true,
    evidence: list,
    isSynthetic: base.isSynthetic ?? false,
  };
}

/** Human-readable evidence summary (roadmap: "relationship confidence and evidence summary"). */
export function summarizeEdge(e: RelationshipEdge): string {
  const parts: string[] = [];
  const what = e.type === "transfer" ? "transfer" : e.type === "funding" ? "funding transfer" : e.type === "shared_counterparty" ? "interaction with the shared address" : "shared-token trade";
  parts.push(`${e.evidenceCount} ${what}${e.evidenceCount === 1 ? "" : "s"}`);
  if (e.totalSol !== null) parts.push(`${e.totalSol >= 100 ? e.totalSol.toFixed(1) : e.totalSol.toFixed(3)} ${nativeSymbol(e.chain)}`);
  parts.push(`${e.distinctDays} day${e.distinctDays === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

// ---------------------------------------------------------------------------------------------------------------------
// Graph data model (visual graph arrives in M6; this is the stable data contract it will render).

export interface GraphNode {
  id: string; // address
  label: string | null;
  entityKind: string | null;
  degree: number;
}
export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  type: RelationshipType;
  directed: boolean;
  basis: "observed" | "inference";
  confidence: number;
  evidenceCount: number;
}
export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export function buildGraph(edges: readonly RelationshipEdge[], labelOf: (address: string) => { label: string | null; kind: string | null } = () => ({ label: null, kind: null })): GraphData {
  const nodes = new Map<string, GraphNode>();
  const touch = (a: string) => {
    let n = nodes.get(a);
    if (!n) {
      const l = labelOf(a);
      n = { id: a, label: l.label, entityKind: l.kind, degree: 0 };
      nodes.set(a, n);
    }
    n.degree++;
  };
  const out: GraphEdge[] = [];
  for (const e of edges) {
    touch(e.from);
    touch(e.to);
    out.push({ id: edgeKey(e), source: e.from, target: e.to, type: e.type, directed: e.directed, basis: e.basis, confidence: e.confidence, evidenceCount: e.evidenceCount });
  }
  return { nodes: [...nodes.values()].sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id)), edges: out };
}

// ---------------------------------------------------------------------------------------------------------------------
// Persistence-facing records

export type TraceStatus = "complete" | "partial" | "failed";

export interface TraceRunRecord {
  id: string;
  walletId: string;
  chain: Chain;
  rootAddress: string;
  startedAt: string;
  finishedAt: string;
  status: TraceStatus;
  actor: string;
  /** Limits actually applied (after clamping). */
  limits: Record<string, unknown>;
  stats: Record<string, unknown>;
  partialReasons: string[];
  errors: string[];
}

export const ENTITY_KINDS = ["exchange", "bridge", "router", "lp", "treasury", "faucet", "service"] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];

export interface KnownEntity {
  chain: Chain;
  address: string;
  kind: EntityKind;
  label: string;
  /** "builtin" (shipped seed), "manual" (added in the UI) or an import source. */
  source: string;
}

export interface WalletLookup {
  id: string;
  displayLabel: string | null;
  status: "active" | "archived" | "excluded";
  isSynthetic: boolean;
}

export interface RelationshipQuery {
  chain: Chain;
  /** Edges touching this address (either end). */
  address?: string;
  type?: RelationshipType;
  minConfidence?: number;
  limit?: number; // 1..500
}
