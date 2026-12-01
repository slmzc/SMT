import { describe, expect, it } from "vitest";
import { MODULES } from "../src/lib/modules";
import { SMR_MILESTONES, summarizeSmr } from "../src/lib/smr-milestones";

describe("SMR 2.0 milestone tracker", () => {
  it("lists M0..M18 exactly once, in order", () => {
    expect(SMR_MILESTONES.map((m) => m.id)).toEqual(Array.from({ length: 19 }, (_, i) => `M${i}`));
  });
  it("every non-done milestone that is partial explains its gap", () => {
    for (const m of SMR_MILESTONES) if (m.status === "partial") expect(m.gap, m.id).toBeTruthy();
  });
  it("summary counts add up", () => {
    const s = summarizeSmr();
    expect(s.done + s.partial + s.planned).toBe(s.total);
  });
  it("tracker links only point at routes that exist as live modules or known pages", () => {
    const live = new Set(MODULES.filter((m) => m.status === "live").map((m) => `/${m.slug}`));
    const extra = new Set(["/api/health", "/radar/settings", "/radar/candidates"]);
    for (const m of SMR_MILESTONES) if (m.href) expect(live.has(m.href) || extra.has(m.href) || m.href === "/", `${m.id} -> ${m.href}`).toBe(true);
  });
});
