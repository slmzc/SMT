import { describe, expect, it, vi } from "vitest";
import type { TickResult } from "@smia/shared";
import { handleTick, secretsMatch, TICK_SECRET_HEADER } from "@/lib/tick";

const SECRET = "s".repeat(32);
const req = (secret?: string) => new Request("http://x/api/discovery/tick", { method: "POST", headers: secret === undefined ? {} : { [TICK_SECRET_HEADER]: secret } });
const ran = (): Promise<TickResult> => Promise.resolve({ status: "ran" });

describe("tick endpoint (M4.8)", () => {
  it("answers 404 and runs nothing when SMIA_CRON_SECRET is not configured", async () => {
    const run = vi.fn(ran);
    const res = await handleTick(req(SECRET), { cronSecret: undefined, run });
    expect(res.status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });

  it("answers 401 and runs nothing for a missing, empty or wrong secret", async () => {
    const run = vi.fn(ran);
    for (const r of [req(), req(""), req("wrong"), req(SECRET + "x"), req(SECRET.slice(1))]) {
      const res = await handleTick(r, { cronSecret: SECRET, run });
      expect(res.status).toBe(401);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("runs on the right secret and returns only a coarse status (no data, no counts, no secret)", async () => {
    const run = vi.fn(async (): Promise<TickResult> => ({ status: "ran", queue: { claimed: 3 } as never }));
    const res = await handleTick(req(SECRET), { cronSecret: SECRET, run });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: true, status: "ran" });
    expect(text).not.toContain(SECRET);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(run).toHaveBeenCalledOnce();
  });

  it.each(["disabled", "paused", "busy"] as const)("reports %s without error", async (status) => {
    const res = await handleTick(req(SECRET), { cronSecret: SECRET, run: async () => ({ status }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status });
  });

  it("a failing run returns 500 with no detail and reports the error only to the logger callback", async () => {
    const onError = vi.fn();
    const res = await handleTick(req(SECRET), { cronSecret: SECRET, run: async () => { throw new Error("db password=hunter2"); }, onError });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("hunter2");
    expect(onError).toHaveBeenCalledOnce();
  });

  it("compares secrets in constant time on equal-length digests (different lengths do not throw)", () => {
    expect(secretsMatch(SECRET, SECRET)).toBe(true);
    expect(secretsMatch("a", SECRET)).toBe(false);
    expect(secretsMatch("", SECRET)).toBe(false);
  });
});
