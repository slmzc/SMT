import { describe, expect, it } from "vitest";
import {
  CHILD_TAG, MAIN_TAG, MemoryWalletRepository, SOL_MINT, buildOperators, checkMainWallets, finalizeEdge, newlyFunded, saveFundedWallet, serviceLikeSenders, syntheticAddress, traceMain,
  type NewActivityEvent, type RelationshipEdge, type Trade,
} from "../src";

const addr = (s: string) => syntheticAddress(`ft-${s}`);
const MAIN = addr("main"), A = addr("a"), B = addr("b"), RELAY = addr("relay");
const edge = (from: string, to: string, sol: number, at: string, type: RelationshipEdge["type"] = "funding") =>
  finalizeEdge({ chain: "solana", from, to, type, isSynthetic: true }, [{ signature: `s-${from.slice(0, 5)}-${to.slice(0, 5)}`, blockTime: at, asset: SOL_MINT, amount: sol, direction: "forward", note: "" }], { viaInfrastructure: false });
const T = "2026-11-10T12:00:00.000Z", BUY = "2026-11-10T13:00:00.000Z";

describe("money trail to a main wallet", () => {
  it("finds who paid a wallet before it bought", () => {
    expect(traceMain(A, [edge(MAIN, A, 5, T)], { before: BUY })).toMatchObject({ main: MAIN, path: [MAIN, A], sol: 5 });
  });
  it("ignores money that came after the buy, long before it, or is dust", () => {
    expect(traceMain(A, [edge(MAIN, A, 5, "2026-11-10T14:00:00.000Z")], { before: BUY })).toBeNull();
    expect(traceMain(A, [edge(MAIN, A, 5, "2026-10-01T00:00:00.000Z")], { before: BUY })).toBeNull();
    expect(traceMain(A, [edge(MAIN, A, 0.01, T)], { before: BUY })).toBeNull();
  });
  it("looks one step further past a pass-through wallet only", () => {
    const edges = [edge(MAIN, RELAY, 5, "2026-11-10T11:00:00.000Z"), edge(RELAY, A, 5, T)];
    expect(traceMain(A, edges, { before: BUY })?.main).toBe(RELAY);
    expect(traceMain(A, edges, { before: BUY, isRelay: (a) => a === RELAY })).toMatchObject({ main: MAIN, path: [MAIN, RELAY, A] });
  });
  it("never treats a service, or an address that pays very many wallets, as a main wallet", () => {
    expect(traceMain(A, [edge(MAIN, A, 5, T)], { isService: (a) => a === MAIN })).toBeNull();
    const many = Array.from({ length: 30 }, (_, i) => edge(MAIN, addr(`n${i}`), 1, T));
    expect(serviceLikeSenders(many).has(MAIN)).toBe(true);
    expect(traceMain(addr("n1"), many)).toBeNull();
  });
});

const trade = (mint: string, side: "buy" | "sell", sol: number, n: number): Trade => ({
  signature: `${mint}${side}${n}`, blockTime: new Date(Date.parse(BUY) + n * 3_600_000).toISOString(), source: "x", side, tokenMint: mint, tokenAmount: 100, quoteMint: SOL_MINT, quoteAmount: sol, quoteKind: "SOL",
});
const win = (mint: string, n = 0) => [trade(mint, "buy", 1, n), trade(mint, "sell", 4, n + 1)];

describe("judging a main wallet with the wallets it paid", () => {
  const trails = new Map([A, B].map((a) => [a, { main: MAIN, path: [MAIN, a], sol: 5, at: T, firstMoney: true }]));
  it("calls a single win possible luck, even when two of its wallets share it", () => {
    const [op] = buildOperators([A, B], trails, (a) => (a === A || a === B ? win("m1") : []));
    expect(op).toMatchObject({ main: MAIN, proof: "one-off", tokensWon: ["m1"] });
    expect(op!.funded.map((f) => f.address)).toEqual([A, B]);
  });
  it("adds up wins on different tokens across the wallets", () => {
    const trades: Record<string, Trade[]> = { [A]: [...win("m1"), ...win("m2")], [B]: win("m3") };
    expect(buildOperators([A, B], trails, (a) => trades[a] ?? [])[0]).toMatchObject({ proof: "proven", closed: 3 });
  });
  it("says so when the whole record loses money", () => {
    const trades = [...win("m1"), trade("m2", "buy", 50, 5), trade("m2", "sell", 1, 6)];
    expect(buildOperators([A], new Map(), () => trades)[0]!.proof).toBe("losing");
  });
});

const send = (from: string, to: string, sol: number, at: number, signature = `tx-${to.slice(0, 6)}-${at}`) => ({
  signature, timestamp: at, feePayer: from, nativeTransfers: [{ fromUserAccount: from, toUserAccount: to, amount: sol * 1e9 }],
});
const NOW = new Date("2026-12-02T00:00:00Z");
const ago = (min: number) => Math.floor(NOW.getTime() / 1000) - min * 60;

describe("watching a main wallet", () => {
  it("lists new receivers of real money only", () => {
    const airdrop = { signature: "air", timestamp: ago(5), nativeTransfers: Array.from({ length: 30 }, (_, i) => ({ fromUserAccount: MAIN, toUserAccount: addr(`d${i}`), amount: 1e9 })) };
    const rows = [send(MAIN, A, 2, ago(10)), send(MAIN, B, 0.001, ago(9)), send(A, MAIN, 2, ago(8)), send(MAIN, addr("old"), 2, ago(5000)), airdrop];
    expect(newlyFunded(rows, MAIN, { since: new Date(NOW.getTime() - 86_400_000).toISOString() }).map((f) => f.address)).toEqual([A]);
  });

  it("follows a newly paid wallet and records what it bought since", async () => {
    const wallets = new MemoryWalletRepository();
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: MAIN, source: "manual", reason: "t", dedupeKey: "m", seenAt: NOW.toISOString() });
    await wallets.addTag(walletId, MAIN_TAG, "user");
    const mint = addr("mint");
    const buy = (at: number) => ({
      signature: `buy${at}`, type: "SWAP", source: "X", timestamp: at, feePayer: A,
      events: { swap: { nativeInput: { account: A, amount: "1000000000" }, tokenOutputs: [{ userAccount: A, mint, rawTokenAmount: { tokenAmount: "5000000", decimals: 6 } }] } },
    });
    const page = (transactions: unknown[]) => ({ transactions, pagesFetched: 1, reachedEnd: true, rateLimited: false, nextCursor: null });
    const stored: NewActivityEvent[] = [];
    const deps = {
      wallets, dailyCap: 100, now: () => NOW, insertEvents: async (e: NewActivityEvent[]) => stored.push(...e),
      provider: { id: "p", fetchTransferHistory: async () => page([send(MAIN, A, 3, ago(30))]), fetchSwapHistory: async () => page([buy(ago(20)), buy(ago(60))]) },
    };
    expect(await checkMainWallets(deps, 0)).toMatchObject({ checked: 1, found: 1, buys: 1 });
    expect(stored.map((e) => e.signature)).toEqual([`buy${ago(20)}`]);
    const child = await wallets.findWallet("solana", A);
    expect(child?.isMonitored).toBe(true);
    expect(child?.tags.map((t) => t.tag)).toContain(CHILD_TAG);
    // The same payment is not reported twice.
    expect(await checkMainWallets(deps, 1)).toMatchObject({ found: 0, buys: 0 });
  });

  it("spends nothing when no budget is left", async () => {
    const wallets = new MemoryWalletRepository();
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: MAIN, source: "manual", reason: "t", dedupeKey: "m", seenAt: NOW.toISOString() });
    await wallets.addTag(walletId, MAIN_TAG, "user");
    const fail = async () => { throw new Error("should not be called"); };
    const res = await checkMainWallets({ wallets, dailyCap: 0, insertEvents: fail, provider: { id: "p", fetchTransferHistory: fail, fetchSwapHistory: fail } }, 0);
    expect(res).toMatchObject({ checked: 0, found: 0 });
    expect(res.stoppedReason).toBeTruthy();
  });

  it("later reads the buys of a wallet the webhook saved", async () => {
    const wallets = new MemoryWalletRepository();
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: MAIN, source: "manual", reason: "t", dedupeKey: "m", seenAt: NOW.toISOString() });
    await wallets.addTag(walletId, MAIN_TAG, "user");
    const paid = new Date(NOW.getTime() - 30 * 60_000);
    await saveFundedWallet(wallets, MAIN, { address: A, sol: 2, at: paid.toISOString(), signature: "p" });
    const at = Math.floor(paid.getTime() / 1000) + 60;
    const tx = { signature: "b1", type: "SWAP", source: "X", timestamp: at, feePayer: A, events: { swap: { nativeInput: { account: A, amount: "1000000000" }, tokenOutputs: [{ userAccount: A, mint: addr("mint2"), rawTokenAmount: { tokenAmount: "5000000", decimals: 6 } }] } } };
    const page = (transactions: unknown[]) => ({ transactions, pagesFetched: 1, reachedEnd: true, rateLimited: false, nextCursor: null });
    const stored: NewActivityEvent[] = [];
    const deps = { wallets, dailyCap: 100, now: () => NOW, insertEvents: async (e: NewActivityEvent[]) => stored.push(...e), provider: { id: "p", fetchTransferHistory: async () => page([]), fetchSwapHistory: async () => page([tx]) } };
    expect(await checkMainWallets(deps, 0)).toMatchObject({ found: 0, buys: 1 });
    expect(await checkMainWallets(deps, 1)).toMatchObject({ buys: 0 });
    expect(stored).toHaveLength(1);
  });
});
