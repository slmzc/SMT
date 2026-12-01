import { z } from "zod";
import { CandidateNotFoundError, CandidateTransitionError, canTransition, type CandidateStatus } from "@smia/shared";

/**
 * Pure rules for the manual candidate actions (M4.9c). No I/O: the server actions and the UI both use these, so
 * "a button is hidden" and "the server refuses" can never disagree.
 */

export const CANDIDATE_ACTION_KINDS = ["requeue", "reject", "archive", "restore", "watchlist"] as const;
export type CandidateActionKind = (typeof CANDIDATE_ACTION_KINDS)[number];

export const REJECT_REASON_MIN = 3;
export const REJECT_REASON_MAX = 300;

/** Actions that move the candidate (watchlist only sets a flag on the wallet). */
export const ACTION_TRANSITION: Record<Exclude<CandidateActionKind, "watchlist">, { to: CandidateStatus; reasonCode: string }> = {
  requeue: { to: "queued", reasonCode: "requeued" },
  reject: { to: "rejected", reasonCode: "manual" },
  archive: { to: "archived", reasonCode: "manual" },
  restore: { to: "new", reasonCode: "restored" },
};

export const ACTION_LABEL: Record<CandidateActionKind, string> = {
  requeue: "Requeue",
  reject: "Reject",
  archive: "Archive",
  restore: "Restore",
  watchlist: "Add to watchlist",
};

/**
 * `investigating` is held by a worker lease (it leaves that state on its own, or when the lease expires), so the user
 * cannot act on it here. Every other status follows the state machine (`canTransition`).
 */
export function isActionAllowed(status: CandidateStatus, kind: CandidateActionKind): boolean {
  if (kind === "watchlist") return true;
  if (status === "investigating") return false;
  return canTransition(status, ACTION_TRANSITION[kind].to);
}

export function availableActions(status: CandidateStatus): CandidateActionKind[] {
  return CANDIDATE_ACTION_KINDS.filter((k) => isActionAllowed(status, k));
}

const idField = z.string().trim().min(1, "Missing candidate id").max(100, "Invalid candidate id");

export const candidateIdSchema = z.object({ id: idField });
export const rejectInputSchema = z.object({
  id: idField,
  reason: z
    .string()
    .trim()
    .min(REJECT_REASON_MIN, `Give a reason (at least ${REJECT_REASON_MIN} characters)`)
    .max(REJECT_REASON_MAX, `The reason is too long (max ${REJECT_REASON_MAX} characters)`),
});

export type ParsedAction = { ok: true; id: string; reason: string | null } | { ok: false; message: string };

/** FormData -> validated input. Only `reject` needs a reason. */
export function parseActionForm(kind: CandidateActionKind, form: { get(name: string): unknown }): ParsedAction {
  const raw = { id: form.get("id"), reason: form.get("reason") ?? "" };
  if (kind === "reject") {
    const r = rejectInputSchema.safeParse(raw);
    return r.success ? { ok: true, id: r.data.id, reason: r.data.reason } : { ok: false, message: r.error.issues[0]?.message ?? "Invalid input" };
  }
  const r = candidateIdSchema.safeParse(raw);
  return r.success ? { ok: true, id: r.data.id, reason: null } : { ok: false, message: r.error.issues[0]?.message ?? "Invalid input" };
}

/** Maps a repository error to a message the user can act on. Unknown errors stay generic (no internals leak). */
export function actionErrorMessage(e: unknown): string {
  if (e instanceof CandidateNotFoundError) return "This candidate no longer exists.";
  if (e instanceof CandidateTransitionError) {
    switch (e.code) {
      case "status_conflict":
        return "The candidate changed in the meantime. Reload the list and try again.";
      case "invalid_transition":
        return "This action is not allowed for the candidate's current status.";
      case "user_action_required":
        return "This move needs an explicit user action.";
      case "reason_code_required":
        return "A rejection needs a reason.";
    }
  }
  return "The action failed. Try again.";
}
