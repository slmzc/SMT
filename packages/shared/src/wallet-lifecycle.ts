import type { ScoreV2Tier } from "./score-v2";

/**
 * SMR-M7 — wallet qualification lifecycle (spec states: Discovered, Investigating, Emerging, Qualified, Elite, Watch,
 * Rejected, Excluded). Pure rules + a small service over a repository interface; no I/O of its own.
 *
 * Design rules (AGENTS.md / spec):
 *  - Automation moves a wallet at most ONE rung per evaluation and never promotes past what the score-v2 sample gates allow.
 *  - Hysteresis: promotion needs `promote[x]`; an already-promoted wallet only drops when the score falls below
 *    `promote[x] - hysteresis`, so a wallet near a threshold does not oscillate.
 *  - Evidence gates (tier cap, minimum confidence) are NOT smoothed by hysteresis: losing the evidence loses the tier.
 *  - `rejected` and `excluded` are never set back by automation; `excluded` is user-only. Rejection by automation needs a
 *    sufficient sample of completed outcomes.
 *  - A manual override needs a user actor and an audit note, pins the state (automation stops moving it) and is append-only
 *    in history. Clearing the pin is also recorded.
 *  - A state is a research classification, never a promise of future results and never proof of "smart money".
 */

export const LIFECYCLE_STATES = ["discovered", "investigating", "emerging", "qualified", "elite", "watch", "rejected", "excluded"] as const;
export type LifecycleState = (typeof LIFECYCLE_STATES)[number];

export const LIFECYCLE_LABELS: Readonly<Record<LifecycleState, string>> = {
  discovered: "Discovered",
  investigating: "Investigating",
  emerging: "Emerging",
  qualified: "Qualified",
  elite: "Elite",
  watch: "Watch",
  rejected: "Rejected",
  excluded: "Excluded",
};

/** Ladder positions used for one-rung moves. `watch` sits at the investigating rung (it can be promoted back up). */
const LADDER = ["discovered", "investigating", "emerging", "qualified", "elite"] as const;
type LadderState = (typeof LADDER)[number];
const rungOf = (s: LifecycleState): number => (s === "watch" ? 1 : (LADDER as readonly string[]).indexOf(s));

export interface LifecycleConfig {
  /** Minimum score to ENTER each tier. */
  promote: { emerging: number; qualified: number; elite: number };
  /** Points below the entry threshold at which an already-promoted wallet drops one rung. */
  hysteresis: number;
  /** Minimum confidence (0..1) to ENTER or KEEP the tier. */
  minConfidence: { qualified: number; elite: number };
  /** Automation may reject only when score < rejectBelow AND at least rejectMinResults completed outcomes exist. */
  rejectBelow: number;
  rejectMinResults: number;
}

export const DEFAULT_LIFECYCLE_CONFIG: Readonly<LifecycleConfig> = {
  promote: { emerging: 40, qualified: 60, elite: 80 },
  hysteresis: 8,
  minConfidence: { qualified: 0.4, elite: 0.6 },
  rejectBelow: 20,
  rejectMinResults: 10,
};

export class LifecycleConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LifecycleConfigError";
  }
}

export function validateLifecycleConfig(cfg: LifecycleConfig): LifecycleConfig {
  const { promote, hysteresis, minConfidence, rejectBelow, rejectMinResults } = cfg;
  const nums = [promote.emerging, promote.qualified, promote.elite, hysteresis, minConfidence.qualified, minConfidence.elite, rejectBelow, rejectMinResults];
  if (nums.some((n) => !Number.isFinite(n))) throw new LifecycleConfigError("Lifecycle config values must be finite numbers");
  if (!(promote.emerging < promote.qualified && promote.qualified < promote.elite && promote.elite <= 100)) {
    throw new LifecycleConfigError("Promotion thresholds must be strictly ascending and at most 100");
  }
  if (hysteresis < 0 || hysteresis >= promote.qualified - promote.emerging) {
    throw new LifecycleConfigError("Hysteresis must be >= 0 and smaller than the gap between tier thresholds");
  }
  if (minConfidence.qualified < 0 || minConfidence.elite > 1 || minConfidence.qualified > minConfidence.elite) {
    throw new LifecycleConfigError("Confidence minimums must satisfy 0 <= qualified <= elite <= 1");
  }
  if (rejectBelow < 0 || rejectBelow >= promote.emerging) throw new LifecycleConfigError("rejectBelow must be >= 0 and below the emerging threshold");
  if (rejectMinResults < 1) throw new LifecycleConfigError("rejectMinResults must be at least 1");
  return cfg;
}

/** Reason codes written to history. Stable strings: tests and UI rely on them. */
export type LifecycleReasonCode =
  | "first_evaluation"
  | "promoted_score_and_evidence"
  | "demoted_score_below_hysteresis"
  | "demoted_evidence_gate"
  | "demoted_to_watch"
  | "recovered_from_watch"
  | "rejected_low_score_sufficient_sample"
  | "manual_override"
  | "override_cleared";

export interface LifecycleEvaluationInput {
  current: LifecycleState;
  score: number;
  confidence: number;
  /** Highest tier the score-v2 sample/win-concentration gates allow. */
  maxTier: ScoreV2Tier;
  /** Completed (realized) outcomes behind the score. */
  sampleResults: number;
}

export interface LifecycleDecision {
  next: LifecycleState;
  changed: boolean;
  /** Set only when `changed`. */
  reasonCode: LifecycleReasonCode | null;
  /** Human-readable explanation of what was decided (also when unchanged, e.g. "held by hysteresis"). */
  explanation: string;
}

const TIER_RUNG: Record<ScoreV2Tier, number> = { insufficient: 1, emerging: 2, qualified: 3, elite: 4 };

/** Highest rung the evidence supports right now (ignoring hysteresis and the one-rung rule). */
function earnedRung(i: LifecycleEvaluationInput, cfg: LifecycleConfig): number {
  let rung = 1; // investigating
  if (i.score >= cfg.promote.emerging && TIER_RUNG[i.maxTier] >= 2) rung = 2;
  if (i.score >= cfg.promote.qualified && TIER_RUNG[i.maxTier] >= 3 && i.confidence >= cfg.minConfidence.qualified) rung = 3;
  if (i.score >= cfg.promote.elite && TIER_RUNG[i.maxTier] >= 4 && i.confidence >= cfg.minConfidence.elite) rung = 4;
  return rung;
}

/**
 * Pure automatic decision. Does not know about pinning (the service checks that first).
 * `excluded` and `rejected` are returned unchanged.
 */
export function evaluateLifecycle(input: LifecycleEvaluationInput, config: LifecycleConfig = DEFAULT_LIFECYCLE_CONFIG): LifecycleDecision {
  const cfg = validateLifecycleConfig(config);
  const cur = input.current;
  const keep = (explanation: string): LifecycleDecision => ({ next: cur, changed: false, reasonCode: null, explanation });
  const move = (next: LifecycleState, reasonCode: LifecycleReasonCode, explanation: string): LifecycleDecision => ({ next, changed: true, reasonCode, explanation });

  if (cur === "excluded") return keep("Excluded wallets are only changed by a user action.");
  if (cur === "rejected") return keep("Rejected wallets are only reopened by a user action.");
  if (!Number.isFinite(input.score) || !Number.isFinite(input.confidence)) return keep("Score or confidence is not a finite number; no change.");

  if (cur === "discovered") return move("investigating", "first_evaluation", "A score was computed, so the wallet is now Investigating.");

  const rung = rungOf(cur);
  const earned = earnedRung(input, cfg);

  // Evidence-gate demotion (not smoothed): the tier cap or confidence no longer supports the current rung.
  const ladderName = (r: number): LadderState => LADDER[r] as LadderState;
  if (rung >= 3) {
    const capOk = TIER_RUNG[input.maxTier] >= rung;
    const confOk = rung === 3 ? input.confidence >= cfg.minConfidence.qualified : input.confidence >= cfg.minConfidence.elite;
    if (!capOk || !confOk) {
      return move(ladderName(rung - 1), "demoted_evidence_gate", `Evidence no longer supports ${LIFECYCLE_LABELS[cur]} (${!capOk ? `tier cap is ${input.maxTier}` : `confidence ${input.confidence.toFixed(2)} too low`}).`);
    }
  } else if (rung === 2 && TIER_RUNG[input.maxTier] < 2) {
    return move("watch", "demoted_to_watch", `Sample gate no longer supports Emerging (tier cap is ${input.maxTier}).`);
  }

  if (earned > rung) {
    const next = ladderName(rung + 1);
    const code: LifecycleReasonCode = cur === "watch" ? "recovered_from_watch" : "promoted_score_and_evidence";
    return move(next, code, `Score ${input.score} with confidence ${input.confidence.toFixed(2)} supports ${LIFECYCLE_LABELS[next]}.`);
  }

  // Score-based demotion with hysteresis (rungs 2..4 only; rung 1 handled below).
  if (rung >= 2) {
    const entry = rung === 2 ? cfg.promote.emerging : rung === 3 ? cfg.promote.qualified : cfg.promote.elite;
    if (input.score < entry - cfg.hysteresis) {
      if (rung === 2) return move("watch", "demoted_to_watch", `Score ${input.score} fell below ${entry - cfg.hysteresis} (entry ${entry} minus hysteresis ${cfg.hysteresis}).`);
      return move(ladderName(rung - 1), "demoted_score_below_hysteresis", `Score ${input.score} fell below ${entry - cfg.hysteresis} (entry ${entry} minus hysteresis ${cfg.hysteresis}).`);
    }
    if (input.score < entry) return keep(`Score ${input.score} is below the entry threshold ${entry} but inside the hysteresis band; holding ${LIFECYCLE_LABELS[cur]}.`);
    return keep(`Evidence still supports ${LIFECYCLE_LABELS[cur]}.`);
  }

  // rung 1: investigating / watch
  if (input.score < cfg.rejectBelow && input.sampleResults >= cfg.rejectMinResults) {
    return move("rejected", "rejected_low_score_sufficient_sample", `Score ${input.score} is below ${cfg.rejectBelow} with ${input.sampleResults} completed outcomes.`);
  }
  if (cur === "investigating" && input.score < cfg.rejectBelow) return keep("Low score but too few completed outcomes to reject; keep investigating.");
  return keep(cur === "watch" ? "Still on Watch; evidence does not yet support Emerging." : "Still investigating; evidence does not yet support Emerging.");
}

// ---- manual override & audit ---------------------------------------------------------------

export const MIN_OVERRIDE_NOTE_LENGTH = 10;

export type LifecycleErrorCode = "user_action_required" | "note_required" | "invalid_state" | "no_change" | "not_pinned";

export class LifecycleError extends Error {
  constructor(
    public readonly code: LifecycleErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LifecycleError";
  }
}

export function isLifecycleState(v: unknown): v is LifecycleState {
  return typeof v === "string" && (LIFECYCLE_STATES as readonly string[]).includes(v);
}

const isUser = (actor: string) => actor === "user" || actor.startsWith("user:");

export interface WalletLifecycleRecord {
  walletId: string;
  state: LifecycleState;
  /** true after a manual override: automation does not move a pinned wallet. */
  pinned: boolean;
  since: string;
  updatedAt: string;
}

export interface LifecycleHistoryEntry {
  id: string;
  walletId: string;
  fromState: LifecycleState | null;
  toState: LifecycleState;
  /** "system" for automation, "user" / "user:<name>" for manual actions. */
  actor: string;
  reasonCode: LifecycleReasonCode;
  note: string | null;
  scoreVersion: string | null;
  score: number | null;
  confidence: number | null;
  createdAt: string;
}

/** Persistence contract. `save` must write the record and append the history entry together (or fail). */
export interface WalletLifecycleRepository {
  get(walletId: string): Promise<WalletLifecycleRecord | null>;
  /** Upserts the record; appends `entry` when given. History is append-only. */
  save(record: WalletLifecycleRecord, entry: Omit<LifecycleHistoryEntry, "id" | "createdAt"> | null): Promise<void>;
  listHistory(walletId: string, limit?: number): Promise<LifecycleHistoryEntry[]>;
  /** SMR-M12: wallets currently in any of `states` (oldest `since` first, bounded). Read-only. */
  listByStates(states: readonly LifecycleState[], limit?: number): Promise<WalletLifecycleRecord[]>;
}

export interface LifecycleScoreSnapshot {
  scoreVersion: string;
  score: number;
  confidence: number;
  maxTier: ScoreV2Tier;
  sampleResults: number;
}

const nowIso = () => new Date().toISOString();

export interface EvaluateResult {
  record: WalletLifecycleRecord;
  decision: LifecycleDecision;
  skippedBecausePinned: boolean;
}

/** Automatic evaluation after a score is recorded. Never overrides a pinned wallet. */
export async function evaluateWalletLifecycle(
  repo: WalletLifecycleRepository,
  walletId: string,
  snapshot: LifecycleScoreSnapshot,
  config: LifecycleConfig = DEFAULT_LIFECYCLE_CONFIG,
  now: () => string = nowIso,
): Promise<EvaluateResult> {
  const existing = (await repo.get(walletId)) ?? { walletId, state: "discovered" as LifecycleState, pinned: false, since: now(), updatedAt: now() };
  if (existing.pinned) {
    return { record: existing, decision: { next: existing.state, changed: false, reasonCode: null, explanation: "State is pinned by a manual override; automation did not change it." }, skippedBecausePinned: true };
  }
  const decision = evaluateLifecycle({ current: existing.state, score: snapshot.score, confidence: snapshot.confidence, maxTier: snapshot.maxTier, sampleResults: snapshot.sampleResults }, config);
  if (!decision.changed) return { record: existing, decision, skippedBecausePinned: false };
  const at = now();
  const record: WalletLifecycleRecord = { ...existing, state: decision.next, since: at, updatedAt: at };
  await repo.save(record, {
    walletId,
    fromState: existing.state,
    toState: decision.next,
    actor: "system",
    reasonCode: decision.reasonCode as LifecycleReasonCode,
    note: decision.explanation,
    scoreVersion: snapshot.scoreVersion,
    score: snapshot.score,
    confidence: snapshot.confidence,
  });
  return { record, decision, skippedBecausePinned: false };
}

/** Manual change: user actor + audit note required. Pins the state. */
export async function overrideWalletLifecycle(
  repo: WalletLifecycleRepository,
  walletId: string,
  target: LifecycleState,
  opts: { actor: string; note: string; snapshot?: LifecycleScoreSnapshot | null },
  now: () => string = nowIso,
): Promise<WalletLifecycleRecord> {
  if (!isUser(opts.actor)) throw new LifecycleError("user_action_required", "A manual override requires an explicit user action.");
  if (!isLifecycleState(target)) throw new LifecycleError("invalid_state", `Unknown lifecycle state: ${String(target)}`);
  const note = opts.note?.trim() ?? "";
  if (note.length < MIN_OVERRIDE_NOTE_LENGTH) throw new LifecycleError("note_required", `An audit note of at least ${MIN_OVERRIDE_NOTE_LENGTH} characters is required.`);
  const existing = await repo.get(walletId);
  const from = existing?.state ?? "discovered";
  if (existing && existing.state === target && existing.pinned) throw new LifecycleError("no_change", `Wallet is already pinned as ${LIFECYCLE_LABELS[target]}.`);
  if (!existing && target === "discovered") throw new LifecycleError("no_change", "Wallet is already Discovered.");
  const at = now();
  const record: WalletLifecycleRecord = { walletId, state: target, pinned: true, since: existing && existing.state === target ? existing.since : at, updatedAt: at };
  await repo.save(record, {
    walletId,
    fromState: existing ? from : null,
    toState: target,
    actor: opts.actor,
    reasonCode: "manual_override",
    note,
    scoreVersion: opts.snapshot?.scoreVersion ?? null,
    score: opts.snapshot?.score ?? null,
    confidence: opts.snapshot?.confidence ?? null,
  });
  return record;
}

/** Removes the pin so automation can move the wallet again. The state itself is unchanged; the action is recorded. */
export async function clearLifecycleOverride(
  repo: WalletLifecycleRepository,
  walletId: string,
  opts: { actor: string; note: string },
  now: () => string = nowIso,
): Promise<WalletLifecycleRecord> {
  if (!isUser(opts.actor)) throw new LifecycleError("user_action_required", "Clearing an override requires an explicit user action.");
  const note = opts.note?.trim() ?? "";
  if (note.length < MIN_OVERRIDE_NOTE_LENGTH) throw new LifecycleError("note_required", `An audit note of at least ${MIN_OVERRIDE_NOTE_LENGTH} characters is required.`);
  const existing = await repo.get(walletId);
  if (!existing || !existing.pinned) throw new LifecycleError("not_pinned", "This wallet has no manual override to clear.");
  const record: WalletLifecycleRecord = { ...existing, pinned: false, updatedAt: now() };
  await repo.save(record, {
    walletId,
    fromState: existing.state,
    toState: existing.state,
    actor: opts.actor,
    reasonCode: "override_cleared",
    note,
    scoreVersion: null,
    score: null,
    confidence: null,
  });
  return record;
}

/** In-memory repository (demo mode and tests). */
export class MemoryWalletLifecycleRepository implements WalletLifecycleRepository {
  private records = new Map<string, WalletLifecycleRecord>();
  private history: LifecycleHistoryEntry[] = [];
  private seq = 0;

  async get(walletId: string): Promise<WalletLifecycleRecord | null> {
    const r = this.records.get(walletId);
    return r ? { ...r } : null;
  }

  async save(record: WalletLifecycleRecord, entry: Omit<LifecycleHistoryEntry, "id" | "createdAt"> | null): Promise<void> {
    this.records.set(record.walletId, { ...record });
    if (entry) {
      this.seq += 1;
      this.history.push({ ...entry, id: `lh-${this.seq}`, createdAt: record.updatedAt });
    }
  }

  async listByStates(states: readonly LifecycleState[], limit = 500): Promise<WalletLifecycleRecord[]> {
    const wanted = new Set<string>(states);
    return [...this.records.values()]
      .filter((r) => wanted.has(r.state))
      .sort((a, b) => a.since.localeCompare(b.since) || a.walletId.localeCompare(b.walletId))
      .slice(0, Math.min(Math.max(1, limit), 1000))
      .map((r) => ({ ...r }));
  }

  async listHistory(walletId: string, limit = 50): Promise<LifecycleHistoryEntry[]> {
    return this.history
      .filter((h) => h.walletId === walletId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id, undefined, { numeric: true }))
      .slice(0, limit);
  }
}
