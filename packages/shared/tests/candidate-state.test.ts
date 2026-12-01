import { describe, expect, it } from "vitest";
import {
  CANDIDATE_STATUSES,
  CANDIDATE_TRANSITIONS,
  CandidateNotFoundError,
  CandidateTransitionError,
  canTransition,
  isUserActor,
  mapTransitionDbError,
  validateTransition,
  type CandidateStatus,
} from "../src";

// The exact table from the M4 plan (M4.1). Written out independently of CANDIDATE_TRANSITIONS on purpose.
const ALLOWED = new Set([
  "new>queued", "new>rejected", "new>archived",
  "queued>investigating", "queued>rejected", "queued>archived",
  "investigating>qualified", "investigating>rejected", "investigating>queued", "investigating>archived",
  "qualified>archived", "qualified>investigating",
  "rejected>queued", "rejected>archived",
  "archived>new",
]);

describe("canTransition: full 6x6 matrix", () => {
  for (const from of CANDIDATE_STATUSES) {
    for (const to of CANDIDATE_STATUSES) {
      const expected = ALLOWED.has(`${from}>${to}`);
      it(`${from} -> ${to} is ${expected ? "allowed" : "rejected"}`, () => {
        expect(canTransition(from, to)).toBe(expected);
      });
    }
  }

  it("has exactly 15 allowed transitions and no self-transitions", () => {
    const total = Object.values(CANDIDATE_TRANSITIONS).reduce((n, v) => n + v.length, 0);
    expect(total).toBe(15);
    for (const s of CANDIDATE_STATUSES) expect(canTransition(s, s)).toBe(false);
  });
});

describe("validateTransition", () => {
  const ok = (from: CandidateStatus, to: CandidateStatus, extra: { actor?: string; reasonCode?: string | null } = {}) =>
    validateTransition(from, to, { actor: extra.actor ?? "system:test", reasonCode: extra.reasonCode });

  it("accepts an allowed move by automation", () => {
    expect(ok("new", "queued")).toBeNull();
  });

  it("rejects a disallowed move with invalid_transition", () => {
    const e = ok("new", "qualified");
    expect(e).toBeInstanceOf(CandidateTransitionError);
    expect(e?.code).toBe("invalid_transition");
  });

  it("restore (archived -> new) and manual re-evaluation need an explicit user actor", () => {
    expect(ok("archived", "new", { actor: "system:ingest" })?.code).toBe("user_action_required");
    expect(ok("qualified", "investigating", { actor: "system:worker" })?.code).toBe("user_action_required");
    expect(ok("archived", "new", { actor: "user" })).toBeNull();
    expect(ok("archived", "new", { actor: "user:alice" })).toBeNull();
  });

  it("treats unknown actors as automation (never as a user)", () => {
    expect(isUserActor("user")).toBe(true);
    expect(isUserActor("user:bob")).toBe(true);
    expect(isUserActor("username")).toBe(false);
    expect(isUserActor("tick")).toBe(false);
    expect(isUserActor("")).toBe(false);
  });

  it("rejected requires a non-blank reason code", () => {
    expect(ok("queued", "rejected")?.code).toBe("reason_code_required");
    expect(ok("queued", "rejected", { reasonCode: "  " })?.code).toBe("reason_code_required");
    expect(ok("queued", "rejected", { reasonCode: "manual" })).toBeNull();
  });

  it("expectedFrom guards against a stale view of the status", () => {
    const e = validateTransition("queued", "investigating", { actor: "system:w", expectedFrom: "new" });
    expect(e?.code).toBe("status_conflict");
  });
});

describe("mapTransitionDbError", () => {
  it("maps SQL exception prefixes to typed errors", () => {
    expect(mapTransitionDbError("candidate_not_found: abc", "abc")).toBeInstanceOf(CandidateNotFoundError);
    const c = mapTransitionDbError("status_conflict: expected new but found queued", "abc") as CandidateTransitionError;
    expect(c.code).toBe("status_conflict");
    expect((mapTransitionDbError("invalid_transition: new -> qualified", "abc") as CandidateTransitionError).code).toBe("invalid_transition");
    expect((mapTransitionDbError("reason_code_required: x", "abc") as CandidateTransitionError).code).toBe("reason_code_required");
    expect(mapTransitionDbError("something else", "abc")).not.toBeInstanceOf(CandidateTransitionError);
  });
});
