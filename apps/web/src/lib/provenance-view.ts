import type { CandidateRecord, CandidateStatusChange, DiscoveryEvent } from "@smia/shared";
import { candidateStatusView, priorityText, type CandidateStatusView } from "./candidate-view";

/**
 * View-models for the wallet profile (M4.9e): why a wallet was discovered (evidence) and how its candidate moved.
 * Pure and defensive: older rows or hand-written metadata never throw, and a missing piece is shown as "not recorded"
 * rather than guessed.
 */

export const NO_EVIDENCE_TEXT = "Evidence not recorded";
export const USER_SUPPLIED_TEXT = "User-supplied, not observed on-chain";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const isSignature = (s: string) => s.length >= 60 && s.length <= 100 && BASE58.test(s);
const isMint = (s: string) => s.length >= 20 && s.length <= 100 && BASE58.test(s);

export interface EvidenceItemView {
  signature: string | null;
  /** Explorer link, only for a well-formed Solana signature. */
  signatureUrl: string | null;
  mint: string | null;
  mintUrl: string | null;
  time: string | null;
  amount: number | null;
  note: string | null;
}

export type EvidenceKind = "observed" | "user_supplied" | "synthetic" | "none";

export interface ProvenanceView {
  id: string;
  source: string;
  reason: string;
  seenAt: string;
  kind: EvidenceKind;
  /** Text next to the badge when the kind is not plain "observed". */
  kindText: string | null;
  evidence: EvidenceItemView[];
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function parseEvidence(metadata: Record<string, unknown> | null | undefined, chain = "solana"): EvidenceItemView[] {
  const raw = (metadata as { evidence?: unknown } | null | undefined)?.evidence;
  if (!Array.isArray(raw)) return [];
  const solana = chain === "solana";
  return raw.flatMap((e): EvidenceItemView[] => {
    if (!e || typeof e !== "object") return [];
    const o = e as Record<string, unknown>;
    const signature = str(o.signature);
    const mint = str(o.mint);
    const time = str(o.time) && Number.isFinite(Date.parse(String(o.time))) ? String(o.time) : null;
    const amount = typeof o.amount === "number" && Number.isFinite(o.amount) ? o.amount : null;
    const note = str(o.note);
    if (!signature && !mint && !time && amount === null && !note) return [];
    return [
      {
        signature,
        signatureUrl: solana && signature && isSignature(signature) ? `https://solscan.io/tx/${signature}` : null,
        mint,
        mintUrl: solana && mint && isMint(mint) ? `https://solscan.io/token/${mint}` : null,
        time,
        amount,
        note,
      },
    ];
  });
}

export function toProvenanceView(e: DiscoveryEvent, opts: { synthetic?: boolean; chain?: string } = {}): ProvenanceView {
  const evidence = parseEvidence(e.metadata, opts.chain);
  const seed = (e.metadata as { reasonCode?: unknown } | undefined)?.reasonCode === "seed_list" || e.source.startsWith("seed:");
  let kind: EvidenceKind;
  let kindText: string | null = null;
  if (evidence.length === 0) {
    kind = "none";
    kindText = NO_EVIDENCE_TEXT;
  } else if (seed) {
    kind = "user_supplied";
    kindText = USER_SUPPLIED_TEXT;
  } else if (opts.synthetic) {
    kind = "synthetic";
    kindText = "Synthetic demo evidence";
  } else {
    kind = "observed";
  }
  return { id: e.id, source: e.source, reason: e.reason, seenAt: e.seenAt, kind, kindText, evidence };
}

// ---- candidate summary + history ----------------------------------------------------------------------------------

export interface CandidateSummaryView {
  status: CandidateStatusView;
  priorityText: string;
  qualificationVersion: string | null;
  reasonCode: string | null;
  reason: string | null;
}

export function toCandidateSummary(c: CandidateRecord): CandidateSummaryView {
  return {
    status: candidateStatusView(c.status),
    priorityText: priorityText(c.priority),
    qualificationVersion: c.qualificationVersion,
    reasonCode: c.reasonCode,
    reason: c.reason,
  };
}

export interface StatusChangeView {
  id: number;
  /** "created" for the first row (from = null). */
  from: string;
  to: string;
  transition: string;
  reasonCode: string | null;
  reason: string | null;
  actor: string;
  /** user / automation, for display only. */
  actorKind: "user" | "automation";
  at: string;
}

/** Oldest first, ties broken by id. */
export function toStatusHistory(rows: readonly CandidateStatusChange[]): StatusChangeView[] {
  return [...rows]
    .sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id)
    .map((r) => ({
      id: r.id,
      from: r.from ?? "created",
      to: r.to,
      transition: r.from ? `${r.from} → ${r.to}` : `created → ${r.to}`,
      reasonCode: r.reasonCode,
      reason: r.reason,
      actor: r.actor,
      actorKind: r.actor === "user" || r.actor.startsWith("user:") ? "user" : "automation",
      at: r.at,
    }));
}
