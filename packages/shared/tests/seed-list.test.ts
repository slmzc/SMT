import { beforeEach, describe, expect, it } from "vitest";
import {
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  SeedImportRefusedError,
  importSeedList,
  parseSeedList,
  previewSeedList,
  seedDedupeKey,
  seedToRawCandidates,
  slugifySeedName,
} from "../src";

const LETTERS = "abcdefghijkmnopqrstuvwxyz";
const addr = (n: number) => `Ab${LETTERS[Math.floor(n / 25)]}${LETTERS[n % 25]}${"x".repeat(40)}`;
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const clock = new Date("2026-11-29T00:00:00Z");

let wallets: MemoryWalletRepository;
let disc: MemoryDiscoveryRepository;
beforeEach(() => {
  wallets = new MemoryWalletRepository(() => clock);
  disc = new MemoryDiscoveryRepository({ now: () => clock, wallets });
});
const list = (n: number, from = 0) => Array.from({ length: n }, (_, i) => addr(from + i)).join("\n");
const live = { dataMode: "live" as const, now: () => clock };

describe("slugifySeedName", () => {
  it("makes a safe source slug and refuses an empty one", () => {
    expect(slugifySeedName("  Alpha Callers #1 ")).toBe("alpha-callers-1");
    expect(slugifySeedName("x".repeat(100))).toHaveLength(40);
    expect(() => slugifySeedName("!!! ???")).toThrow(/at least one letter/);
  });
});

describe("parseSeedList", () => {
  it("ignores blank lines and # comments; reads labels after space, comma, semicolon or tab; handles CRLF", () => {
    const text = `# my list\r\n\r\n${addr(1)} Alice whale\r\n${addr(2)},Bob\n${addr(3)};Carol\n${addr(4)}\tDave\n${addr(5)}\n`;
    const r = parseSeedList("solana", text);
    expect(r.entryCount).toBe(5);
    expect(r.lines.map((l) => [l.line, l.status, l.label])).toEqual([
      [3, "valid", "Alice whale"],
      [4, "valid", "Bob"],
      [5, "valid", "Carol"],
      [6, "valid", "Dave"],
      [7, "valid", null],
    ]);
  });

  it("classifies invalid, duplicate and known-entity lines; never guesses", () => {
    const r = parseSeedList("solana", [addr(1), "not-an-address", addr(1), SYSTEM_PROGRAM, "0xabc"].join("\n"));
    expect(r.lines.map((l) => l.status)).toEqual(["valid", "invalid", "duplicate", "known_entity", "invalid"]);
    expect(r.lines[1]!.address).toBeNull();
    expect(r.lines[1]!.note).toMatch(/Solana/);
  });

  it("accepts exactly 200 entries and refuses 201 as a whole", () => {
    expect(parseSeedList("solana", list(200)).tooMany).toBe(false);
    const r = parseSeedList("solana", list(201));
    expect(r.tooMany).toBe(true);
    expect(r.entryCount).toBe(201);
  });

  it("blank lines do not count toward the limit", () => {
    expect(parseSeedList("solana", `${list(200)}\n\n\n# end\n`).tooMany).toBe(false);
  });

  it("EVM addresses are lower-cased for evm chains", () => {
    const r = parseSeedList("base", "0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD");
    expect(r.lines[0]).toMatchObject({ status: "valid", address: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd" });
  });

  it("strips control characters from labels and caps their length", () => {
    const r = parseSeedList("solana", `${addr(1)} a\u0007b${"z".repeat(200)}`);
    expect(r.lines[0]!.label!.length).toBeLessThanOrEqual(80);
    expect(r.lines[0]!.label).not.toMatch(/[\u0000-\u001f]/);
  });
});

describe("previewSeedList (dry run)", () => {
  it("200-address list: counts are right and NOTHING is stored or spent", async () => {
    const text = [list(189), "junk", "also-junk", addr(0), addr(1), SYSTEM_PROGRAM, "", "#c", addr(500 % 600), "bad", "bad2", "bad3", "bad4", "bad5"].join("\n");
    const p = await previewSeedList(wallets, { chain: "solana", name: "Test List", text });
    expect(p.source).toBe("seed:test-list");
    expect(p.tooMany).toBe(false);
    expect(p.total).toBe(200);
    expect(p.valid).toBe(189 + 1);
    expect(p.invalid).toBe(2 + 5);
    expect(p.duplicate).toBe(2);
    expect(p.knownEntity).toBe(1);
    expect(p.valid + p.invalid + p.duplicate + p.knownEntity).toBe(p.total);
    // acceptance: nothing saved before confirm, API calls 0
    expect((await wallets.listWallets({ status: "all" })).total).toBe(0);
    expect((await disc.listCandidates()).total).toBe(0);
    expect(await disc.listRejections()).toHaveLength(0);
    expect(await disc.listSources()).toHaveLength(0);
    expect(await wallets.getProviderUsage("helius", "2026-11-29")).toBe(0);
  });

  it("reports wallets already in the database without creating anything", async () => {
    await wallets.ingestDiscovery({ chain: "solana", address: addr(1), source: "manual", reason: "x" });
    const p = await previewSeedList(wallets, { chain: "solana", name: "a", text: `${addr(1)}\n${addr(2)}` });
    expect(p).toMatchObject({ valid: 2, alreadyInDatabase: 1 });
    expect((await wallets.listWallets({ status: "all" })).total).toBe(1);
  });

  it("respects user-added known entities", async () => {
    await wallets.upsertKnownEntity({ chain: "solana", address: addr(7), kind: "exchange", label: "CEX hot wallet", source: "manual" });
    const p = await previewSeedList(wallets, { chain: "solana", name: "a", text: addr(7) });
    expect(p).toMatchObject({ valid: 0, knownEntity: 1 });
  });

  it("an oversized paste is flagged, not truncated", async () => {
    const p = await previewSeedList(wallets, { chain: "solana", name: "big", text: list(201) });
    expect(p.tooMany).toBe(true);
    expect(p.total).toBe(201);
  });
});

describe("seedToRawCandidates", () => {
  it("source seed:<slug>, dedupeKey seed:<slug>:<address>, evidence = the user's list; only valid lines", async () => {
    const p = await previewSeedList(wallets, { chain: "solana", name: "Alpha", text: `${addr(1)} Whale\nbad\n${addr(1)}` });
    const raws = seedToRawCandidates("solana", p.slug, p.lines, clock);
    expect(raws).toHaveLength(1);
    expect(raws[0]).toMatchObject({ source: "seed:alpha", reasonCode: "seed_list", dedupeKey: seedDedupeKey("alpha", addr(1)), hints: { label: "Whale" } });
    expect(raws[0]!.evidence[0]!.note).toMatch(/user seed list alpha/);
    expect(raws[0]!.reason).toMatch(/not observed on-chain/);
  });
});

describe("importSeedList (confirm)", () => {
  it("imports 200 addresses as 200 wallets + 200 candidates (status queued) with provenance; API calls 0", async () => {
    const res = await importSeedList(wallets, disc, { chain: "solana", name: "alpha", text: list(200), ingest: live });
    expect(res.stats).toMatchObject({ received: 200, created: 200, dropped: 0, invalid: 0 });
    expect(res.apiCalls).toBe(0);
    expect((await disc.countByStatus()).queued).toBe(200);
    const w = await wallets.findWallet("solana", addr(3));
    expect(w?.provenance[0]).toMatchObject({ source: "seed:alpha", dedupeKey: seedDedupeKey("alpha", addr(3)) });
    expect(w?.provenance[0]!.metadata).toMatchObject({ reasonCode: "seed_list" });
    expect(await wallets.getProviderUsage("helius", "2026-11-29")).toBe(0);
    expect((await disc.listSources()).map((s) => s.id)).toContain("seed:alpha");
  });

  it("is idempotent: importing the same list again creates nothing", async () => {
    await importSeedList(wallets, disc, { chain: "solana", name: "alpha", text: list(20), ingest: live });
    const again = await importSeedList(wallets, disc, { chain: "solana", name: "alpha", text: list(20), ingest: live });
    expect(again.stats).toMatchObject({ created: 0, provenanceAdded: 0, alreadyKnown: 20 });
    expect((await wallets.listWallets({ status: "all" })).total).toBe(20);
    expect((await disc.listCandidates()).total).toBe(20);
  });

  it("the same address in two lists: one wallet, one candidate, provenance from both lists", async () => {
    await importSeedList(wallets, disc, { chain: "solana", name: "one", text: addr(1), ingest: live });
    await importSeedList(wallets, disc, { chain: "solana", name: "two", text: addr(1), ingest: live });
    expect((await wallets.listWallets({ status: "all" })).total).toBe(1);
    expect((await disc.listCandidates()).total).toBe(1);
    expect((await wallets.findWallet("solana", addr(1)))!.provenance.map((p) => p.source).sort()).toEqual(["seed:one", "seed:two"]);
  });

  it("refuses 201 addresses and stores nothing", async () => {
    await expect(importSeedList(wallets, disc, { chain: "solana", name: "big", text: list(201), ingest: live })).rejects.toBeInstanceOf(SeedImportRefusedError);
    expect((await wallets.listWallets({ status: "all" })).total).toBe(0);
    expect((await disc.listCandidates()).total).toBe(0);
  });

  it("refuses a list with no valid address", async () => {
    await expect(importSeedList(wallets, disc, { chain: "solana", name: "x", text: "junk\n" + SYSTEM_PROGRAM, ingest: live })).rejects.toThrow(/no valid addresses/);
  });

  it("does not import a known entity (known-entity count is also visible in the preview)", async () => {
    const res = await importSeedList(wallets, disc, { chain: "solana", name: "x", text: `${addr(1)}\n${SYSTEM_PROGRAM}`, ingest: live });
    expect(res.preview.knownEntity).toBe(1);
    expect(await wallets.findWallet("solana", SYSTEM_PROGRAM)).toBeNull();
  });

  it("an archived wallet stays archived; the candidate is archived, never reactivated", async () => {
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: addr(1), source: "manual", reason: "x" });
    await wallets.setStatus(walletId, "archived", "no longer interesting");
    await importSeedList(wallets, disc, { chain: "solana", name: "a", text: addr(1), ingest: live });
    expect((await wallets.getWallet(walletId))!.status).toBe("archived");
    expect((await disc.getCandidateByWallet(walletId))?.status).toBe("archived");
  });

  it("sets a label only on an unlabelled wallet", async () => {
    const a = await wallets.ingestDiscovery({ chain: "solana", address: addr(1), source: "manual", reason: "x" });
    await wallets.setLabel(a.walletId, "mine");
    const res = await importSeedList(wallets, disc, { chain: "solana", name: "a", text: `${addr(1)} theirs\n${addr(2)} Fresh`, ingest: live });
    expect(res.labelsSet).toBe(1);
    expect((await wallets.getWallet(a.walletId))!.displayLabel).toBe("mine");
    expect((await wallets.findWallet("solana", addr(2)))!.displayLabel).toBe("Fresh");
  });

  it("live addresses never enter a demo database (isolation)", async () => {
    const res = await importSeedList(wallets, disc, { chain: "solana", name: "a", text: list(3), ingest: { dataMode: "demo", now: () => clock } });
    expect(res.stats).toMatchObject({ isolation: 3, created: 0 });
    expect((await wallets.listWallets({ status: "all" })).total).toBe(0);
    expect((await disc.listRejections()).every((r) => r.reasonCode === "synthetic_isolation")).toBe(true);
  });

  it("queue cap: stops creating at the cap and counts the rest as dropped", async () => {
    const res = await importSeedList(wallets, disc, { chain: "solana", name: "a", text: list(10), ingest: { ...live, queueCap: 4 } });
    expect(res.stats).toMatchObject({ created: 4, dropped: 6 });
  });
});
