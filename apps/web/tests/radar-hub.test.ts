import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { QUAL_1_DEFAULTS } from "@smia/shared";
import { RADAR_NAV, isDiscoveryStale, qualificationSummary } from "../src/lib/radar-nav";

const NOW = new Date("2026-11-30T12:00:00Z");

describe("radar nav + stale rule (M4.9j)", () => {
  it("nav links every section once each (SMR 2.0 adds tokens, clusters, campaigns)", () => {
    expect(RADAR_NAV.map((n) => n.href)).toEqual(["/radar", "/radar/candidates", "/tokens", "/clusters", "/campaigns", "/radar/history", "/radar/settings"]);
    expect(new Set(RADAR_NAV.map((n) => n.key)).size).toBe(RADAR_NAV.length);
  });
  it("stale when no run, unparsable, or older than 24h; fresh otherwise (boundary inclusive of 24h)", () => {
    expect(isDiscoveryStale(null, NOW)).toBe(true);
    expect(isDiscoveryStale("nope", NOW)).toBe(true);
    expect(isDiscoveryStale("2026-11-29T12:00:00Z", NOW)).toBe(false); // exactly 24h
    expect(isDiscoveryStale("2026-11-29T11:59:00Z", NOW)).toBe(true);
    expect(isDiscoveryStale("2026-11-30T06:00:00Z", NOW)).toBe(false);
  });
  it("qualification summary uses saved values over defaults", () => {
    expect(qualificationSummary({}, QUAL_1_DEFAULTS)).toBe("at least 10 swaps, 3 distinct tokens and 3 active days");
    expect(qualificationSummary({ minSwaps: 4 }, QUAL_1_DEFAULTS)).toContain("at least 4 swaps, 3 distinct");
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("label audit (AGENTS.md 9 / 10, D4)", () => {
  const ui = [...files(join(__dirname, "../src/app")), ...files(join(__dirname, "../src/components"))];
  const code = (p: string) => readFileSync(p, "utf8");
  it("no UI source says 'profitable' or 'guaranteed'", () => {
    const hits = ui.filter((p) => /profitable|guaranteed/i.test(code(p)));
    expect(hits).toEqual([]);
  });
  it("'smart money' appears only in the product tagline, the radar warning Notice/title and the layout description", () => {
    const hits = ui.filter((p) => /smart money/i.test(code(p))).map((p) => p.replace(/^.*src\//, ""));
    expect(hits.sort()).toEqual(["app/layout.tsx", "app/page.tsx", "app/radar/page.tsx", "components/shell.tsx"]);
  });
  it("discovery reason texts built in shared never contain 'profitable'", () => {
    const shared = files(join(__dirname, "../../../packages/shared/src"));
    const noComments = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const bad = shared.filter((p) => /["'`][^"'`\n]*profitable[^"'`\n]*["'`]/i.test(noComments(code(p))));
    expect(bad).toEqual([]);
  });
});
