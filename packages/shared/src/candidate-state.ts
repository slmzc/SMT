import { CANDIDATE_STATUSES, type CandidateStatus } from "./discovery-types";

/** Allowed transitions (M4 plan M4.1). Anything not listed is rejected. */
export const CANDIDATE_TRANSITIONS: Readonly<Record<CandidateStatus, readonly CandidateStatus[]>> = {
  new: ["queued", "rejected", "archived"],
  queued: ["investigating", "rejected", "archived"],
  investigating: ["qualified", "rejected", "queued", "archived"],
  qualified: ["archived", "investigating"],
  rejected: ["queued", "archived"],
  archived: ["new"],
};

/** Pure. */
export function canTransition(from: CandidateStatus, to: CandidateStatus): boolean {
  return CANDIDATE_TRANSITIONS[from].includes(to);
}

/**
 * Transitions that only an explicit user action may perform (never ingestion or a worker):
 * archived -> new (restore) and qualified -> investigating (manual re-evaluation).
 */
export const USER_ONLY_TRANSITIONS: ReadonlySet<string> = new Set(["archived>new", "qualified>investigating"]);

export function isUserActor(actor: string): boolean {
  return actor === "user" || actor.startsWith("user:");
}

export class CandidateNotFoundError extends Error {
  constructor(id: string) {
    super(`Candidate not found: ${id}`);
    this.name = "CandidateNotFoundError";
  }
}

export type TransitionErrorCode = "invalid_transition" | "user_action_required" | "reason_code_required" | "status_conflict";

export class CandidateTransitionError extends Error {
  constructor(
    public readonly code: TransitionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CandidateTransitionError";
  }
}

/** Shared validation used by every repository before it writes (the SQL function re-checks the matrix). Returns an error or null. */
export function validateTransition(
  from: CandidateStatus,
  to: CandidateStatus,
  opts: { actor: string; reasonCode?: string | null; expectedFrom?: CandidateStatus },
): CandidateTransitionError | null {
  if (opts.expectedFrom && opts.expectedFrom !== from) {
    return new CandidateTransitionError("status_conflict", `Expected ${opts.expectedFrom} but candidate is ${from}`);
  }
  if (!canTransition(from, to)) {
    return new CandidateTransitionError("invalid_transition", `Transition ${from} -> ${to} is not allowed`);
  }
  if (USER_ONLY_TRANSITIONS.has(`${from}>${to}`) && !isUserActor(opts.actor)) {
    return new CandidateTransitionError("user_action_required", `${from} -> ${to} requires an explicit user action`);
  }
  if (to === "rejected" && !opts.reasonCode?.trim()) {
    return new CandidateTransitionError("reason_code_required", "A rejected candidate needs a reason code");
  }
  return null;
}

export function isCandidateStatus(v: unknown): v is CandidateStatus {
  return typeof v === "string" && (CANDIDATE_STATUSES as readonly string[]).includes(v);
}

/** Map a Postgres error message from transition_candidate() back to a typed error. */
export function mapTransitionDbError(message: string, id: string): Error {
  const m = /^(candidate_not_found|status_conflict|invalid_transition|reason_code_required|user_action_required)/.exec(message);
  switch (m?.[1]) {
    case "candidate_not_found":
      return new CandidateNotFoundError(id);
    case "status_conflict":
    case "invalid_transition":
    case "reason_code_required":
    case "user_action_required":
      return new CandidateTransitionError(m[1], message);
    default:
      return new Error(message);
  }
}
