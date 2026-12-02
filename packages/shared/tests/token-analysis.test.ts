import { describe, expect, it } from "vitest";
import {
  MemoryEarlyBuyerRepository, MemoryWalletRepository, DEV_SOURCE, devRecords, SOL_MINT, SyntheticTokenProvider, TokenAnalysisRefusedError, WINNER_SOURCE,
  analyzeBuyer, buildNetwork, finalizeEdge, findEarlyBuyers, normalizeHeliusSwap, normalizeTokenBuyers, pendingBuyers,
  swapFromBalances, syntheticAddress, tokenResults, type RelationshipEdge, type Trade,
} from "../src";

const MINT = syntheticAddress("a-mint");
const W = syntheticAddress("a-wallet");
const balanceTx = (type: string, sol: number, tokens: number) => ({
  signature: "s1", type, timestamp: 1_700_000_000, feePayer: W, events: {},
  accountData: [
    { account: W, nativeBalanceChange: Math.round(sol * 1e9), tokenBalanceChanges: [] },
    { account: "ata", nativeBalanceChange: 0, tokenBalanceChanges: [{ userAccount: W, mint: MINT, rawTokenAmount: { tokenAmount: String(tokens * 1e6), decimals: 6 } }] },
  ],
});

describe("swaps without a swap summary", () => {
  it("reads a buy from balance changes, and not a transfer or an airdrop", () => {
    expect(swapFromBalances(balanceTx("UNKNOWN", -2, 500), W)).toMatchObject({ side: "buy", quoteAmount: 2, tokenAmount: 500 });
    expect(swapFromBalances(balanceTx("TRANSFER", -0.000005, -500), W)).toBeNull();
    expect(swapFromBalances(balanceTx("UNKNOWN", 0, 500), W)).toBeNull();
    expect(normalizeTokenBuyers([balanceTx("UNKNOWN", -2, 500)], MINT).events).toHaveLength(1);
    expect(normalizeHeliusSwap(balanceTx("SWAP", 3, -500), W)).toMatchObject({ status: "parsed", trades: [{ side: "sell", quoteAmount: 3 }] });
  });
});

const trade = (side: "buy" | "sell", sol: number, n: number, mint = MINT): Trade => ({
  signature: `t${n}`, blockTime: new Date(1_700_000_000_000 + n * 1000).toISOString(), source: "x", side, tokenMint: mint, tokenAmount: 100, quoteMint: SOL_MINT, quoteAmount: sol, quoteKind: "SOL",
});

describe("token verdicts", () => {
  it("needs both a high percentage and a real amount to call a winner", () => {
    const verdict = (...t: Trade[]) => tokenResults(t)[0]!.verdict;
    expect(verdict(trade("buy", 1, 1), trade("sell", 3, 2))).toBe("winner");
    expect(verdict(trade("buy", 0.01, 1), trade("sell", 0.05, 2))).toBe("gain");
    expect(verdict(trade("buy", 10, 1), trade("sell", 11, 2))).toBe("gain");
    expect(verdict(trade("buy", 1, 1), trade("sell", 0.5, 2))).toBe("loss");
    expect(verdict(trade("buy", 1, 1))).toBe("holding");
    expect(verdict(trade("sell", 1, 1))).toBe("unknown");
  });
});

describe("one-button token analysis", () => {
  const run = async (dailyCap = 500) => {
    const wallets = new MemoryWalletRepository();
    const deps = { wallets, earlyBuyers: new MemoryEarlyBuyerRepository(), provider: new SyntheticTokenProvider(MINT) };
    const input = { tokenId: "tok", mint: MINT, symbol: "DEMO", topN: 20, dailyCap, synthetic: true, now: () => new Date("2026-12-02T00:00:00Z") };
    return { wallets, deps, input };
  };
  it("finds buyers, saves winners with their tokens, and records money links", async () => {
    const { wallets, deps, input } = await run();
    expect(await findEarlyBuyers(deps, input)).toMatchObject({ buyers: 12, launchReached: true });
    const pending = await pendingBuyers(deps, input);
    // The 12 buyers, with the token's creator read first.
    const dev = syntheticAddress("demo-dev");
    expect(pending).toHaveLength(13);
    expect(pending[0]).toBe(dev);
    expect((await wallets.findWallet("solana", dev))?.tags.map((t) => t.tag)).toContain("token-dev");
    expect(devRecords(await wallets.listDiscoveryEvents({ sources: [DEV_SOURCE] }))).toMatchObject([{ mint: MINT, address: dev, basis: "mint-transaction" }]);
    for (const a of pending) await analyzeBuyer(deps, input, a);
    expect(await pendingBuyers(deps, input)).toEqual([]);
    const won = await wallets.listDiscoveryEvents({ sources: [WINNER_SOURCE] });
    expect(won.length).toBeGreaterThan(5);
    expect(new Set(won.map((w) => w.event.metadata?.mint)).size).toBeGreaterThan(1);
    expect(won.every((w) => w.isSynthetic)).toBe(true);
    expect((await wallets.listRelationships({ chain: "solana", limit: 100 })).length).toBeGreaterThan(0);
  });
  it("records wins for a second token even when its buyers were read recently", async () => {
    const { wallets, deps, input } = await run();
    await findEarlyBuyers(deps, input);
    for (const a of await pendingBuyers(deps, input)) await analyzeBuyer(deps, input, a);
    // A wallet's stored history already holds a won round trip; scanning another token must not lose it.
    const before = (await wallets.listDiscoveryEvents({ sources: [WINNER_SOURCE] })).length;
    const second = { ...input, tokenId: "tok2", mint: syntheticAddress("demo-token-1") };
    await findEarlyBuyers({ ...deps, provider: new SyntheticTokenProvider(second.mint) }, second);
    expect(await pendingBuyers(deps, second)).toEqual([]);
    const won = await wallets.listDiscoveryEvents({ sources: [WINNER_SOURCE] });
    expect(won.length).toBeGreaterThanOrEqual(before);
    expect(won.some((w) => w.event.metadata?.mint === second.mint)).toBe(true);
  });
  it("refuses when the daily budget is used up", async () => {
    const { deps, input } = await run(0);
    await expect(findEarlyBuyers(deps, input)).rejects.toThrow(TokenAnalysisRefusedError);
  });
});

const edge = (from: string, to: string, type: RelationshipEdge["type"] = "transfer") =>
  finalizeEdge({ chain: "solana", from, to, type, isSynthetic: true }, [{ signature: `synthetic-${from}-${to}`, blockTime: "2026-11-01T00:00:00Z", asset: SOL_MINT, amount: 1, direction: "forward", note: "" }], { viaInfrastructure: false });

describe("network picture", () => {
  const members = ["A", "B", "C", "D", "E"].map((address) => ({ address, firstBuyAt: address < "C" ? "t" : address }));
  it("groups through a shared funder but never through a service", () => {
    const n = buildNetwork(members, [edge("F", "A", "funding"), edge("F", "B", "funding"), edge("EX", "C"), edge("EX", "D"), edge("Z", "E")], { isService: (a) => a === "EX" });
    expect(n.groups).toHaveLength(1);
    expect(n.groups[0]).toMatchObject({ members: ["A", "B"], shared: ["F"] });
    expect(n.groups[0]!.sentences[0]).toContain("first observed funder of 2");
    expect(n.nodes.find((x) => x.address === "EX")!.kind).toBe("service");
    expect(n.nodes.some((x) => x.address === "Z")).toBe(false);
    expect(n.unlinked).toBe(3);
    expect(n.links.filter((l) => l.style === "same-time")).toHaveLength(1);
    for (const node of n.nodes) {
      expect(node.x).toBeGreaterThan(0);
      expect(node.y).toBeLessThan(n.height);
    }
  });
});
