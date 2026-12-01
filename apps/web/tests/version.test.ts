import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getVersion, MILESTONE, SUB_MILESTONE } from "@/lib/version";

const root = join(__dirname, "../../..");
const json = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8"));

describe("app version", () => {
  const v = getVersion();
  it("is MAJOR.MINOR.PATCH and rendered as v-prefixed label", () => {
    expect(v.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(v.label).toBe(`v${v.version}`);
  });
  it("matches every package.json and the lockfile", () => {
    for (const f of ["package.json", "apps/web/package.json", "packages/shared/package.json"]) expect(json(f).version).toBe(v.version);
    const lock = json("package-lock.json");
    expect(lock.version).toBe(v.version);
    for (const k of ["", "apps/web", "packages/shared"]) expect(lock.packages[k].version).toBe(v.version);
  });
  it("is the newest CHANGELOG entry", () => {
    const log = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    expect([...log.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)][0]?.[1]).toBe(v.version);
  });
  it("milestone follows the 0.<milestone>.<patch> scheme", () => {
    expect(`M${v.version.split(".")[1]}`).toBe(MILESTONE);
  });
  it("includes commit only when the host provides one", () => {
    expect(v.commit === null || /^[0-9a-f]{7}$/i.test(v.commit)).toBe(true);
  });
  it("sub-milestone is null, M<next> or M<next>.<n>, shown in the label, and documented under CHANGELOG [Unreleased]", () => {
    if (SUB_MILESTONE === null) {
      expect(v.fullLabel).toBe(v.label);
      return;
    }
    const m = /^M(\d+)(?:\.(\d+))?$/.exec(SUB_MILESTONE);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(Number(v.version.split(".")[1]) + 1); // in progress toward the NEXT milestone
    expect(v.fullLabel).toBe(`${v.label} · ${SUB_MILESTONE}`);
    expect(v.subMilestone).toBe(SUB_MILESTONE);
    const log = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    const unreleased = log.slice(log.indexOf("## [Unreleased]"), log.search(/^## \[\d/m));
    expect(unreleased).toContain(`### ${SUB_MILESTONE} `);
  });
});
