import { afterEach, describe, expect, it, vi } from "vitest";
import { log } from "@/lib/logger";

afterEach(() => vi.restoreAllMocks());
describe("logger", () => {
  it("redacts sensitive keys (keys, secrets, seed phrases) in nested context", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    log("info", "x", { apiKey: "AAA", nested: { seedPhrase: "word word", ok: 1 }, password: "p" });
    const out = String(spy.mock.calls[0]?.[0]);
    expect(out).not.toContain("AAA");
    expect(out).not.toContain("word word");
    expect(out).toContain('"ok":1');
  });
});
