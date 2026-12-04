import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const settings = vi.hoisted(() => ({ value: {} as Record<string, number> }));
vi.mock("@/lib/runtime-settings", () => ({ getSettingValues: async () => settings.value }));

beforeEach(() => { settings.value = {}; vi.resetModules(); });

describe("which reads a page starts", () => {
  it("reads by itself when auto-load is on, and only once while nothing came back", async () => {
    const { readAsk } = await import("@/lib/auto-read");
    expect(await readAsk({}, "holders", "k1")).toMatchObject({ read: true, again: false, explicit: false });
    expect(await readAsk({}, "holders", "k1")).toMatchObject({ read: false });
    expect(await readAsk({}, "holders", "k2")).toMatchObject({ read: true });
  });

  it("does nothing by itself when switched off, but still follows a link", async () => {
    settings.value = { autoLoadReads: 0 };
    const { readAsk } = await import("@/lib/auto-read");
    expect(await readAsk({}, "cross", "k")).toMatchObject({ read: false });
    expect(await readAsk({ cross: "1" }, "cross", "k")).toMatchObject({ read: true, again: false, explicit: true });
    expect(await readAsk({ cross: "again" }, "cross", "k")).toMatchObject({ read: true, again: true });
  });

  it("a refresh of one part never starts the other reads", async () => {
    const { readAsk, isLive } = await import("@/lib/auto-read");
    const flags = { live: "1", holders: "again" };
    expect(isLive(flags)).toBe(true);
    expect(await readAsk(flags, "holders", "k")).toMatchObject({ read: true, again: true });
    expect(await readAsk(flags, "buyers", "k")).toMatchObject({ read: false });
    expect(await readAsk(flags, "cross", "k")).toMatchObject({ read: false });
  });
});
