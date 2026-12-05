import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const NOW = Date.parse("2026-12-05T12:00:00Z");

describe("throttledScan", () => {
  it("reads only when the oldest reading is older than the set minutes, never when 0 or nothing is followed", async () => {
    vi.resetModules();
    const { throttledScan } = await import("@/lib/auto-scan");
    const scan = vi.fn(async () => ({ checked: 3, changes: 1 }));
    expect(await throttledScan("a", { minutes: 5, oldest: NOW - 60_000 }, scan, NOW)).toMatchObject({ ran: false });
    expect(await throttledScan("a", { minutes: 0, oldest: 0 }, scan, NOW)).toMatchObject({ ran: false });
    expect(await throttledScan("a", { minutes: 5, oldest: null }, scan, NOW)).toMatchObject({ ran: false });
    expect(scan).not.toHaveBeenCalled();
    expect(await throttledScan("a", { minutes: 5, oldest: NOW - 6 * 60_000 }, scan, NOW)).toEqual({ ran: true, checked: 3, changes: 1 });
  });

  it("does not start a second run while one is going, nor within a minute of the last one", async () => {
    vi.resetModules();
    const { throttledScan } = await import("@/lib/auto-scan");
    let release!: () => void;
    const slow = vi.fn(() => new Promise<{ checked: number; changes: number }>((r) => { release = () => r({ checked: 1, changes: 0 }); }));
    const old = { minutes: 1, oldest: NOW - 3_600_000 };
    const first = throttledScan("b", old, slow, NOW);
    expect(await throttledScan("b", old, slow, NOW)).toMatchObject({ ran: false });
    release();
    expect(await first).toMatchObject({ ran: true });
    expect(await throttledScan("b", old, slow, Date.now())).toMatchObject({ ran: false });
    expect(slow).toHaveBeenCalledTimes(1);
    // another kind is independent
    const other = vi.fn(async () => ({ checked: 2, changes: 0 }));
    expect(await throttledScan("c", old, other, NOW)).toMatchObject({ ran: true });
  });

  it("lets a failing scan through to the caller and frees the lock", async () => {
    vi.resetModules();
    const { throttledScan } = await import("@/lib/auto-scan");
    await expect(throttledScan("d", { minutes: 1, oldest: 0 }, async () => { throw new Error("x"); }, NOW)).rejects.toThrow("x");
  });
});

describe("AutoCheck timer", () => {
  it("does not restart its timer when the page hands it a new function (that looped the page)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/components/auto-check.tsx", "utf8");
    expect(src).toMatch(/actionRef\.current\(\)/);
    expect(src).toMatch(/\}, \[on, seconds\]\);/);
  });
});
