import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_LABEL_SOURCE, type EntityLabelRecord, type HoldersData } from "@smia/shared";

vi.mock("server-only", () => ({}));

const store = vi.hoisted(() => ({ labels: [] as EntityLabelRecord[], applied: [] as EntityLabelRecord[][], settings: {} as Record<string, number> }));
vi.mock("@/lib/repository", () => ({
  getRepository: async () => ({
    listEntityLabels: async (o?: { includeRetracted?: boolean }) => store.labels.filter((r) => o?.includeRetracted || r.status === "active"),
    applyLabelChanges: async (c: { records: EntityLabelRecord[] }) => { store.applied.push([...c.records]); store.labels.push(...c.records); },
    listLabelHistory: async () => [],
    listKnownEntities: async () => [],
  }),
}));
vi.mock("@/lib/runtime-settings", () => ({ getSettingValues: async () => store.settings }));
vi.mock("@/lib/market-switches", () => ({ getMarketSwitches: async () => ({ dexscreener: false, geckoterminal: false, alchemy: false, goplus: false }) }));

const A = (n: number) => "0x" + String(n).repeat(40);
const holder = (n: number, o: Record<string, unknown> = {}) => ({ address: A(n), amount: 1, pct: 5, kind: "wallet" as const, locked: false, tag: null, accounts: 1, ...o });
const data = (holders: ReturnType<typeof holder>[]): HoldersData => ({ holders, source: "goplus", totalHolders: 100, listedPct: 50 });

beforeEach(() => { store.labels = []; store.applied = []; store.settings = {}; });

describe("naming and keeping holders", () => {
  it("saves a name found in a source tag at the lowest rank, keeps every pool and only N others", async () => {
    store.settings = { holdersShown: 2 };
    const { nameAndTrim } = await import("@/lib/holder-names");
    const out = await nameAndTrim("base", "0xtoken", data([holder(1, { tag: "Binance 14" }), holder(2), holder(3), holder(4), holder(5, { kind: "contract" })]));
    expect(out.holders.map((h) => h.address)).toEqual([A(1), A(2), A(3), A(5)]);
    expect(out.leftOut).toBe(1);
    expect(store.applied).toHaveLength(1);
    expect(store.applied[0]![0]).toMatchObject({ address: A(1), source: AUTO_LABEL_SOURCE, category: "exchange", sourceClass: "external", label: "Binance 14" });
  });

  it("does not bring back a name the person removed, nor overwrite an active name", async () => {
    const { nameAndTrim } = await import("@/lib/holder-names");
    const base = { chain: "base", category: "exchange", aliases: [], entityName: null, sourceClass: "external", confidence: 0.65, observedAt: null, evidence: null, licenseNote: null, updatedAt: "x" } as unknown as EntityLabelRecord;
    store.labels = [
      { ...base, address: A(1), label: "Binance 14", source: AUTO_LABEL_SOURCE, sourceId: "source-tag", status: "retracted" },
      { ...base, address: A(2), label: "OKX", sourceClass: "import", source: "my-import", sourceId: "", status: "active" },
    ] as EntityLabelRecord[];
    await nameAndTrim("base", "0xtoken", data([holder(1, { tag: "Binance 14" }), holder(2, { tag: "Binance 3" })]));
    expect(store.applied).toHaveLength(0);
  });

  it("names a holder from the strongest stored label", async () => {
    const { nameHolders } = await import("@/lib/holder-names");
    const base = { chain: "base", category: "exchange", aliases: [], entityName: null, confidence: 0.8, observedAt: null, evidence: null, licenseNote: null, updatedAt: "x", status: "active", address: A(1) } as unknown as EntityLabelRecord;
    store.labels = [
      { ...base, label: "Auto name", sourceClass: "external", source: AUTO_LABEL_SOURCE, sourceId: "source-tag" },
      { ...base, label: "My name", category: "team", sourceClass: "manual", source: "manual-holders", sourceId: "edit" },
    ] as EntityLabelRecord[];
    const [row] = await nameHolders("base", data([holder(1)]));
    expect(row).toMatchObject({ name: "My name", group: "holder", basis: "saved" });
  });

  it("falls back to the default limits", async () => {
    const { getListLimits } = await import("@/lib/holder-names");
    expect(await getListLimits()).toEqual({ holders: 10, buyers: 20 });
    store.settings = { holdersShown: 4, buyersShown: 7 };
    expect(await getListLimits()).toEqual({ holders: 4, buyers: 7 });
  });
});

describe("a removed name", () => {
  it("is not brought back by the source tag", async () => {
    const { nameHolders } = await import("@/lib/holder-names");
    store.labels = [{ chain: "base", address: A(1), category: "exchange", label: "Binance 14", aliases: [], entityName: null, sourceClass: "external", source: AUTO_LABEL_SOURCE, sourceId: "source-tag", confidence: 0.65, observedAt: null, evidence: null, licenseNote: null, status: "retracted", updatedAt: "x" }] as EntityLabelRecord[];
    const [row] = await nameHolders("base", data([holder(1, { tag: "Binance 14" })]));
    expect(row).toMatchObject({ group: "holder", name: null, basis: null });
  });
});
