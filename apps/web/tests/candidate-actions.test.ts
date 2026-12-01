import { describe, expect, it } from "vitest";
import { CANDIDATE_STATUSES, CandidateNotFoundError, CandidateTransitionError, type CandidateStatus } from "@smia/shared";
import { CANDIDATE_ACTION_KINDS, actionErrorMessage, availableActions, isActionAllowed, parseActionForm } from "../src/lib/candidate-actions";

const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });

describe("action x status table", () => {
  const expected: Record<CandidateStatus, string[]> = {
    new: ["requeue", "reject", "archive", "watchlist"],
    queued: ["reject", "archive", "watchlist"],
    investigating: ["watchlist"],
    qualified: ["archive", "watchlist"],
    rejected: ["requeue", "archive", "watchlist"],
    archived: ["restore", "watchlist"],
  };
  for (const s of CANDIDATE_STATUSES) {
    it(`${s}`, () => expect(availableActions(s)).toEqual(expected[s]));
  }
  it("covers every status and action", () => {
    expect(Object.keys(expected).sort()).toEqual([...CANDIDATE_STATUSES].sort());
    for (const k of CANDIDATE_ACTION_KINDS) expect(CANDIDATE_STATUSES.some((s) => isActionAllowed(s, k))).toBe(true);
  });
  it("restore only from archived", () => {
    for (const s of CANDIDATE_STATUSES) expect(isActionAllowed(s, "restore")).toBe(s === "archived");
  });
});

describe("parseActionForm", () => {
  it("requires an id", () => {
    expect(parseActionForm("requeue", form({}))).toMatchObject({ ok: false });
    expect(parseActionForm("archive", form({ id: "  " }))).toMatchObject({ ok: false });
    expect(parseActionForm("archive", form({ id: "c1" }))).toEqual({ ok: true, id: "c1", reason: null });
  });
  it("reject needs a 3..300 character reason", () => {
    expect(parseActionForm("reject", form({ id: "c1" }))).toMatchObject({ ok: false });
    expect(parseActionForm("reject", form({ id: "c1", reason: " ab " }))).toMatchObject({ ok: false });
    expect(parseActionForm("reject", form({ id: "c1", reason: "x".repeat(301) }))).toMatchObject({ ok: false });
    expect(parseActionForm("reject", form({ id: "c1", reason: "  looks like a bot " }))).toEqual({ ok: true, id: "c1", reason: "looks like a bot" });
    expect(parseActionForm("reject", form({ id: "c1", reason: "x".repeat(300) }))).toMatchObject({ ok: true });
  });
});

describe("actionErrorMessage", () => {
  it("maps typed errors, hides unknown ones", () => {
    expect(actionErrorMessage(new CandidateNotFoundError("c1"))).toMatch(/no longer exists/);
    expect(actionErrorMessage(new CandidateTransitionError("status_conflict", "x"))).toMatch(/changed in the meantime/);
    expect(actionErrorMessage(new CandidateTransitionError("invalid_transition", "x"))).toMatch(/not allowed/);
    expect(actionErrorMessage(new Error("secret db detail"))).toBe("The action failed. Try again.");
  });
});
