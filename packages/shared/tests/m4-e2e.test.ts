import { describe, expect, it } from "vitest";
import {
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  QUALIFICATION_VERSION,
  importSeedList,
  processQueue,
  runDiscovery,
  type DiscoveryProvider,
  type RawHistoryPage,
  type RawHolderPage,
  type TradeHistoryProvider,
} from "../src";

// M4.10b: one scenario that walks the whole M4 pipeline with mock providers (no network, no production code change).
//   seed list (3 valid + 1 invalid + 1 known entity) + token scan -> ingest -> queue -> processQueue -> qualified / rejected
//   -> run discovery again -> nothing new (idempotent). Also: synthetic isolation in a demo DB.

const L = "ABCDEFGHJKMNPQRSTUVWXYZ";
const addr = (n: number) => `9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYd${L[n]}`;
const MINT = "TokenMintTarget1111111111111111111111111111";
const W1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"; // in the seed list AND found by the token scan
const W2 = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK"; // token scan only
const W3 = "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG"; // token scan only
const SEED_B = addr(1); // seed only
const SEED_C = addr(2); // seed only
const SYSTEM_PROGRAM = "11111111111111111111111111111111"; // built-in known entity
const DAY = 86_400;
const T0 = Date.parse("2026-11-30T10:00:00Z");
const TS = Math.floor(T0 / 1000) - 3600;
const BASE_TS = Math.floor(T0 / 1000) - 20 * DAY;
const DAY_KEY = "2026-11-30";
const DAILY_CAP = 500;

// ---- mock token-scan provider (same shape as discovery-run.test.ts) ---------------------------------------------------
const tokenLeg = (w: string, mint: string) => ({ userAccount: w, tokenAccount: "t", mint, rawTokenAmount: { tokenAmount: "1000000", decimals: 6 } });
const tokenBuy = (sig: string, w: string, ts: number) => ({
  signature: sig, timestamp: ts, type: "SWAP", source: "JUPITER",
  events: { swap: { nativeInput: { account: w, amount: "1000000000" }, tokenOutputs: [tokenLeg(w, MINT)] } },
});
class ScanProvider implements DiscoveryProvider {
  readonly id = "helius";
  swapCalls = 0;
  holderCalls = 0;
  async fetchTokenSwapHistory(_mint: string, opts: { maxPages: number }): Promise<RawHistoryPage> {
    this.swapCalls++;
    return { transactions: [tokenBuy("s1", W1, TS), tokenBuy("s2", W2, TS + 5), tokenBuy("s3", W3, TS + 9)], pagesFetched: Math.min(1, opts.maxPages), reachedEnd: true, rateLimited: false };
  }
  async fetchTopHolders(): Promise<RawHolderPage> {
    this.holderCalls++;
    return { holders: [], complete: true, rateLimited: false };
  }
}

// ---- mock wallet-history provider (same shape as investigation.test.ts) ------------------------------------------------
const histLeg = (w: string, mint: string) => ({ userAccount: w, tokenAccount: "t", mint, rawTokenAmount: { tokenAmount: "100", decimals: 0 } });
const histBuy = (w: string, sig: string, ts: number, mint: string) => ({
  signature: sig, timestamp: ts, type: "SWAP", source: "JUPITER",
  events: { swap: { nativeInput: { account: w, amount: "1000000000" }, tokenOutputs: [histLeg(w, mint)] } },
});
const mintOf = (n: number) => `TokenMint${L[n]}`.padEnd(44, "1");
/** `swaps` swaps over `tokens` mints and `days` distinct days. Signatures are unique per wallet. */
const history = (w: string, swaps: number, tokens: number, days: number) =>
  Array.from({ length: swaps }, (_, i) => histBuy(w, `${w.slice(-6)}-s${i}`, BASE_TS + (i % days) * DAY + i * 10, mintOf(i % tokens)));

interface Script { txs?: unknown[]; reachedEnd?: boolean }
class HistoryProvider implements TradeHistoryProvider {
  readonly id = "helius";
  calls = 0;
  pagesRequested: number[] = [];
  constructor(private scripts: Record<string, Script>) {}
  async fetchSwapHistory(address: string, opts: { maxPages: number }): Promise<RawHistoryPage> {
    this.calls++;
    this.pagesRequested.push(opts.maxPages);
    const s = this.scripts[address] ?? { txs: [] };
    return { transactions: s.txs ?? [], pagesFetched: 1, reachedEnd: s.reachedEnd ?? true, rateLimited: false };
  }
}

async function setup(mode: "live" | "demo" = "live") {
  const now = () => new Date(T0);
  const wallets = new MemoryWalletRepository(now);
  const scoreCalls: unknown[] = [];
  const origRecordScore = wallets.recordScore.bind(wallets);
  wallets.recordScore = async (...a) => { scoreCalls.push(a); return origRecordScore(...a); };
  const discovery = new MemoryDiscoveryRepository({ now, wallets });
  const ingest = { dataMode: mode, now } as const;
  return { now, wallets, discovery, scoreCalls, ingest };
}

const SEED_TEXT = [W1, SEED_B, SEED_C, "this-is-not-an-address", SYSTEM_PROGRAM].join("\n");
const runOpts = (now: () => Date) => ({
  trigger: "manual" as const, actor: "user:e2e", dailyCap: DAILY_CAP, automationShare: 70, dataMode: "live" as const, now, force: true,
  sources: ["early-buyers", "launch-participants", "top-traders"] as const,
});

describe("M4 end-to-end (mock providers)", () => {
  it("seed + token scan -> queue -> process -> qualified / rejected -> second run adds nothing", async () => {
    const s = await setup();
    await s.discovery.upsertTarget({ chain: "solana", mint: MINT });

    // 1) seed list: 3 valid, 1 invalid, 1 known entity; zero API calls
    const seed = await importSeedList(s.wallets, s.discovery, { chain: "solana", name: "e2e seed", text: SEED_TEXT, ingest: s.ingest });
    expect(seed.preview).toMatchObject({ valid: 3, invalid: 1, knownEntity: 1 });
    expect(seed.stats.created).toBe(3);
    expect(seed.apiCalls).toBe(0);

    // 2) token scan through runDiscovery (mock provider)
    const scan = new ScanProvider();
    const first = await runDiscovery({ wallets: s.wallets, discovery: s.discovery, provider: scan }, runOpts(s.now));
    expect(first.refused).toBeNull();
    const run1 = first.run!;
    expect(run1.apiCalls).toBeGreaterThan(0);
    expect(run1.apiCalls).toBeLessThanOrEqual(15); // token scan <= 10 pages + holders <= 5 (source-config defaults)
    expect(scan.swapCalls).toBe(1); // one swap fetch feeds all three token sources

    // provenance merge: W1 came from the seed list AND the token scan, but it is ONE wallet / ONE candidate
    const w1 = (await s.wallets.findWallet("solana", W1))!;
    const w1Sources = (await s.wallets.getWallet(w1.id))!.provenance.map((p) => p.source);
    expect(w1Sources).toContain("seed:e2e-seed");
    expect(w1Sources).toContain("early-buyers");

    // 5 candidates in total (W1, SEED_B, SEED_C, W2, W3), all waiting in the queue
    const counts = await s.discovery.countByStatus();
    expect(counts.queued).toBe(5);
    expect(counts.new).toBe(0);

    // 3) investigate the queue with a mock history provider
    const hist = new HistoryProvider({
      [W1]: { txs: history(W1, 12, 4, 5) }, //                       complete + enough  -> qualified
      [SEED_B]: { txs: history(SEED_B, 12, 4, 5) }, //               complete + enough  -> qualified
      [W2]: { txs: history(W2, 4, 1, 1) }, //                        complete + low     -> insufficient_activity
      [W3]: { txs: [] }, //                                          complete + empty   -> no_trade_history
      [SEED_C]: { txs: history(SEED_C, 4, 1, 1), reachedEnd: false }, // partial + low   -> insufficient_observed_data
    });
    const sum = await processQueue({ wallets: s.wallets, discovery: s.discovery, provider: hist }, { dailyCap: DAILY_CAP, now: s.now, max: 10 });
    expect(sum).toMatchObject({ claimed: 5, qualified: 2, rejected: 3, stopped: "empty" });
    expect(Math.max(...hist.pagesRequested)).toBeLessThanOrEqual(2); // SMIA_CANDIDATE_MAX_PAGES default

    const statusOf = async (address: string) => {
      const w = (await s.wallets.findWallet("solana", address))!;
      return (await s.discovery.getCandidateByWallet(w.id))!;
    };
    expect(await statusOf(W1)).toMatchObject({ status: "qualified", qualificationVersion: QUALIFICATION_VERSION });
    expect(await statusOf(SEED_B)).toMatchObject({ status: "qualified" });
    expect(await statusOf(W2)).toMatchObject({ status: "rejected", reasonCode: "insufficient_activity" });
    expect(await statusOf(W3)).toMatchObject({ status: "rejected", reasonCode: "no_trade_history" });
    const partial = await statusOf(SEED_C);
    expect(partial).toMatchObject({ status: "rejected", reasonCode: "insufficient_observed_data" });
    expect(partial.reason).toContain("PARTIAL"); // a partial history is never reported as a weak wallet
    expect((await statusOf(W1)).reason).toContain("not a score");

    // status history: every candidate has creation -> queued -> final, written by the system (never by "user")
    for (const a of [W1, SEED_B, W2, W3, SEED_C]) {
      const c = await statusOf(a);
      const rows = await s.discovery.listStatusHistory(c.id);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      expect(rows[rows.length - 1]!.to).toBe(c.status);
      expect(rows.every((r) => !r.actor.startsWith("user"))).toBe(true);
    }

    // no score is ever written; provider usage matches what was actually spent and stays under the cap
    expect(s.scoreCalls).toHaveLength(0);
    expect((await s.wallets.stats()).scored).toBe(0);
    const usage = await s.wallets.getProviderUsage("helius", DAY_KEY);
    expect(usage).toBe(run1.apiCalls + sum.apiCalls);
    expect(usage).toBeLessThanOrEqual(DAILY_CAP);

    // 4) idempotency: the same seed list and the same scan again create nothing new
    const before = await s.discovery.countByStatus();
    const w2 = (await s.wallets.findWallet("solana", W2))!;
    const w2EventsBefore = (await s.wallets.getWallet(w2.id))!.provenance.length;

    const seed2 = await importSeedList(s.wallets, s.discovery, { chain: "solana", name: "e2e seed", text: SEED_TEXT, ingest: s.ingest });
    expect(seed2.stats.created).toBe(0);

    const second = await runDiscovery({ wallets: s.wallets, discovery: s.discovery, provider: new ScanProvider() }, runOpts(s.now));
    const created = (second.run!.sourceStats as Array<{ created: number }>).reduce((n, st) => n + st.created, 0);
    expect(created).toBe(0);
    expect(await s.discovery.countByStatus()).toEqual(before);
    expect((await s.wallets.getWallet(w2.id))!.provenance).toHaveLength(w2EventsBefore); // no duplicate discovery events
    expect(s.scoreCalls).toHaveLength(0);
  });

  it("synthetic isolation: a demo database refuses live addresses and logs a rejection for each", async () => {
    const s = await setup("demo");
    const res = await importSeedList(s.wallets, s.discovery, { chain: "solana", name: "live paste", text: [W1, SEED_B, SEED_C].join("\n"), ingest: s.ingest });
    expect(res.stats.isolation).toBe(3);
    expect(res.stats.created).toBe(0);
    expect(await s.discovery.listRejections({ reasonCode: "synthetic_isolation" })).toHaveLength(3);
    const counts = await s.discovery.countByStatus();
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(0);
    expect(await s.wallets.findWallet("solana", W1)).toBeNull();
  });
});
