import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PROOF_TEXT, riskWarnings } from "@smia/shared";
import { describe, expect, it } from "vitest";
import { ago, translator, warningText } from "../src/lib/lang";
import { MODULES } from "../src/lib/modules";
import { TA } from "../src/lib/ta";

const src = join(__dirname, "../src");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : /\.tsx?$/.test(n) ? [join(dir, n)] : []));
const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe("Tamil interface", () => {
  it("has a translation for every text passed to t() and every menu title", () => {
    const used = files(src).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/\bt\(\s*("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string));
    // <T s="…" /> is the same thing written as an element.
    used.push(...files(src).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/<T(?:Option value="[^"]*")? s=\{("(?:[^"\\]|\\.)*")\}/g)].map((m) => JSON.parse(m[1]!) as string)));
    const missing = [...new Set([...used, ...MODULES.flatMap((m) => [m.title, m.group])])].filter((k) => !Object.hasOwn(TA, k));
    expect(used.length).toBeGreaterThan(100);
    expect(missing).toEqual([]);
  });
  it("keeps the same placeholders as the English", () => {
    expect(Object.entries(TA).filter(([en, ta]) => holes(en).join() !== holes(ta).join())).toEqual([]);
  });
  it("translates warnings and keeps their figure; unknown text stays English", () => {
    const t = translator("ta");
    const all = riskWarnings({ mintAuthority: "active", freezeAuthority: "active", top10HolderPct: 62 }).map((w) => warningText(t, w));
    expect(all.every((w) => /[஀-௿]/.test(w))).toBe(true);
    expect(all[2]).toContain("62%");
    expect(t(PROOF_TEXT["one-off"].label)).not.toBe(PROOF_TEXT["one-off"].label);
    expect(t("something new")).toBe("something new");
    expect(t("constructor")).toBe("constructor");
    expect(translator("en")("{n} left", { n: 3 })).toBe("3 left");
    expect(ago(t, new Date(0).toISOString(), 120_000)).toBe("2 நிமிடம் முன்");
  });
});
