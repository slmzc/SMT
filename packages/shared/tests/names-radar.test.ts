import { describe, expect, it } from "vitest";
import {
  MemoryWalletMonitorRepository, MemoryWalletRepository, SyntheticTokenProvider, buildBuyRadar, parseDomain, parseImportLines,
  parsePrimaryResponse, parseResolveResponse, pushedActivity, runMonitor, saveWalletName, syntheticAddress, type WalletActivityEvent,
} from "../src";

const A = syntheticAddress("a"), B = syntheticAddress("b"), MINT = syntheticAddress("m");

describe("domain names", () => {
  it("looks a .sol name up as .sns and rejects things that are not names", () => {
    expect(parseDomain(" Paul.SOL ")).toMatchObject({ input: "paul.sol", lookup: "paul.sns", fromSol: true, unusual: false });
    expect(parseDomain("paul.sns")).toMatchObject({ lookup: "paul.sns", fromSol: false });
    expect(parseDomain("pаul.sol")?.unusual).toBe(true); // Cyrillic a
    for (const bad of ["paul", "paul.eth", "a b.sol", "x/y.sol", "?.sol", "a.b.c.sol", ".sol"]) expect(parseDomain(bad)).toBeNull();
  });
  it("accepts only well-formed answers and ignores a stale primary name", () => {
    expect(parseResolveResponse({ s: "ok", result: A })).toBe(A);
    expect(parseResolveResponse({ s: "error", result: "Unsupported TLD" })).toBeNull();
    expect(parseResolveResponse({ s: "ok", result: "nope" })).toBeNull();
    expect(parsePrimaryResponse({ s: "ok", result: { reverse: "paul", stale: false } })).toBe("paul.sns");
    expect(parsePrimaryResponse({ s: "ok", result: { reverse: "paul", stale: true } })).toBeNull();
    expect(parsePrimaryResponse({ s: "ok", result: null })).toBeNull();
  });
  it("saves the name without replacing the person's own label", async () => {
    const repo = new MemoryWalletRepository();
    const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "manual", reason: "x", dedupeKey: "x" });
    await saveWalletName(repo, A, "paul.sns");
    expect((await repo.getWallet(walletId))!.displayLabel).toBe("paul.sns");
    await repo.setLabel(walletId, "mine");
    await saveWalletName(repo, A, "other.sns");
    expect((await repo.getWallet(walletId))!.displayLabel).toBe("mine");
  });
  it("reads import lines", () => {
    expect(parseImportLines(`# list\n paul.sol , Paul\n\n${A}\n${B}`, 2)).toMatchObject({ lines: [{ value: "paul.sol", label: "Paul" }, { value: A, label: null }], dropped: 1 });
  });
});

const now = new Date("2026-12-02T12:00:00Z");
const ev = (walletId: string, side: "buy" | "sell", minsAgo: number, mint = MINT, tokens = 10): WalletActivityEvent => ({
  id: `${walletId}${side}${minsAgo}`, walletId, chain: "solana", walletAddress: walletId, signature: `${walletId}-${side}-${minsAgo}-${mint}`, tokenMint: mint, side,
  blockTime: new Date(now.getTime() - minsAgo * 60_000).toISOString(), tokenAmount: tokens, quoteMint: "q", quoteAmount: 1, quoteKind: "SOL", source: "x", tier: "standard", detectedAt: now.toISOString(),
});

describe("buy radar", () => {
  it("ranks by independent buyers, counts a cluster once and drops those who sold", () => {
    const events = [ev("a", "buy", 5), ev("b", "buy", 50), ev("c", "buy", 10), ev("d", "buy", 20), ev("d", "sell", 2), ev("a", "buy", 3, "OTHER"), ev("a", "buy", 900)];
    const [first, second] = buildBuyRadar(events, { now, windowMinutes: 60, clusterOf: new Map([["a", "k"], ["b", "k"]]) });
    expect(first).toMatchObject({ mint: MINT, holders: 3, independent: 2, exited: 1, level: "pair", fresh: 2, boughtSol: 3 });
    expect(second).toMatchObject({ mint: "OTHER", level: "single" });
  });
});

describe("followed wallets", () => {
  it("are polled even without any lifecycle state", async () => {
    const wallets = new MemoryWalletRepository();
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: A, source: "manual", reason: "x", dedupeKey: "x" });
    const monitor = new MemoryWalletMonitorRepository();
    const r = await runMonitor(
      { monitor, wallets, lifecycle: { listByStates: async () => [] }, followed: async () => [walletId], provider: new SyntheticTokenProvider(MINT), reserveCalls: async (n) => n },
      { trigger: "manual", force: true },
    );
    expect(r).toMatchObject({ walletsCandidates: 1, walletsEnrolled: 1 });
  });
  it("turn pushed transactions into events only for followed fee payers", () => {
    const tx = (payer: string) => ({
      signature: `s-${payer.slice(0, 4)}`, type: "SWAP", source: "x", timestamp: 1_800_000_000, feePayer: payer,
      events: { swap: { nativeInput: { account: payer, amount: "1000000000" }, tokenOutputs: [{ userAccount: payer, mint: MINT, rawTokenAmount: { tokenAmount: "5000000", decimals: 6 } }] } },
    });
    const out = pushedActivity([tx(A), tx(B), null, "junk"], new Map([[A, { walletId: "w1" }]]), now);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ walletId: "w1", side: "buy", tokenMint: MINT, quoteAmount: 1 });
  });
});
