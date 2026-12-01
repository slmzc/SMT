import { describe, expect, it } from "vitest";
import {
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  ProviderError,
  SOL_MINT,
  TokenScanRefusedError,
  USDC_MINT,
  USDT_MINT,
  buildEntityIndex,
  extractTokenScanCandidates,
  normalizeTokenBuyers,
  scanToken,
  type RawHistoryPage,
  type TokenActivityProvider,
} from "../src";

const MINT = "TokenMintTarget1111111111111111111111111111";
const OTHER_MINT = "OtherTokenMint22222222222222222222222222222";
const W1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const W2 = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const W3 = "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG";
const W4 = "6bTmXn3c2vQ5oE8yLr4uHq9sAj7dKf1wZp2GxCiN8VtM";
const W5 = "7cUnYo4d3wR6pF9zMs5vIr0tBk8eLg2xAq3HyDjO9WuN";
const W6 = "8dVoZp5e4xS7qG0aNt6wJs1uCl9fMh3yBr4IzEkP0XvO";
const HUB = "9eWpAq6f5yT8rH1bOu7xKt2vDm0gNi4zCs5JaFlQ1YwP";

const T0 = 1_795_000_000; // unix seconds

const tokLeg = (userAccount: string, mint: string, rawAmt: string, decimals = 6) => ({
  userAccount,
  tokenAccount: `ta-${userAccount.slice(0, 4)}`,
  mint,
  rawTokenAmount: { tokenAmount: rawAmt, decimals },
});

const buySolTx = (sig: string, wallet: string, ts: number, solLamports: string, tokRaw = "1000000") => ({
  signature: sig,
  timestamp: ts,
  type: "SWAP",
  source: "JUPITER",
  events: {
    swap: {
      nativeInput: { account: wallet, amount: solLamports },
      tokenOutputs: [tokLeg(wallet, MINT, tokRaw)],
    },
  },
});

const sellSolTx = (sig: string, wallet: string, ts: number, solLamports: string, tokRaw = "1000000") => ({
  signature: sig,
  timestamp: ts,
  type: "SWAP",
  source: "RAYDIUM",
  events: {
    swap: {
      tokenInputs: [tokLeg(wallet, MINT, tokRaw)],
      nativeOutput: { account: wallet, amount: solLamports },
    },
  },
});

const buyUsdTx = (sig: string, wallet: string, ts: number, usdcRaw: string, tokRaw = "1000000") => ({
  signature: sig,
  timestamp: ts,
  type: "SWAP",
  source: "JUPITER",
  events: {
    swap: {
      tokenInputs: [tokLeg(wallet, USDC_MINT, usdcRaw, 6)],
      tokenOutputs: [tokLeg(wallet, MINT, tokRaw, 6)],
    },
  },
});

describe("normalizeTokenBuyers (M4.4)", () => {
  it("normalizes SOL and USD buys/sells, merges wSOL, and ignores unrelated or failed txs", () => {
    const wsolBuy = {
      signature: "sig-wsol",
      timestamp: T0 + 10,
      type: "SWAP",
      source: "ORCA",
      events: {
        swap: {
          nativeInput: { account: W1, amount: "1000000000" },
          tokenInputs: [tokLeg(W1, SOL_MINT, "500000000", 9)],
          tokenOutputs: [tokLeg(W1, MINT, "1000000", 6)],
        },
      },
    };
    const otherTokenSwap = {
      signature: "sig-other",
      timestamp: T0 + 20,
      type: "SWAP",
      events: {
        swap: {
          nativeInput: { account: W2, amount: "1000000000" },
          tokenOutputs: [tokLeg(W2, OTHER_MINT, "5000000", 6)],
        },
      },
    };
    const failed = { ...buySolTx("sig-fail", W3, T0 + 30, "1000000000"), transactionError: { err: "failed" } };
    const transfer = { signature: "sig-xfer", timestamp: T0 + 40, type: "TRANSFER" };

    const res = normalizeTokenBuyers(
      [wsolBuy, sellSolTx("sig-sell", W2, T0 + 15, "2000000000"), buyUsdTx("sig-usd", W3, T0 + 25, "50000000"), otherTokenSwap, failed, transfer],
      MINT,
    );

    expect(res.parsed).toBe(3);
    expect(res.ignored).toBe(3);
    expect(res.unparsed).toBe(0);
    expect(res.events[0]).toMatchObject({ wallet: W1, side: "buy", quoteKind: "SOL", quoteAmount: 1.5, signature: "sig-wsol" });
    expect(res.events[1]).toMatchObject({ wallet: W2, side: "sell", quoteKind: "SOL", quoteAmount: 2, signature: "sig-sell" });
    expect(res.events[2]).toMatchObject({ wallet: W3, side: "buy", quoteKind: "USD", quoteAmount: 50, signature: "sig-usd" });
  });

  it("never crashes on malformed, incomplete or ambiguous provider rows; counts all as unparsed", () => {
    const ambiguous = {
      signature: "sig-ambig",
      timestamp: T0,
      type: "SWAP",
      events: {
        swap: {
          nativeInput: { account: W1, amount: "1000000000" },
          tokenOutputs: [tokLeg(W1, MINT, "10", 0), tokLeg(W2, MINT, "10", 0)],
          tokenInputs: [tokLeg(W2, USDC_MINT, "100", 0)],
        },
      },
    };
    const badInputs = [
      null,
      42,
      { type: "SWAP" },
      { signature: "s1", type: "SWAP", timestamp: 0 },
      { signature: "s2", type: "SWAP", timestamp: T0 },
      { signature: "s3", type: "SWAP", timestamp: T0, events: { swap: { nativeInput: { account: W1, amount: "-5" } } } },
      { signature: "s4", type: "SWAP", timestamp: T0, events: { swap: { tokenInputs: [{ userAccount: W1, mint: MINT }], tokenOutputs: [] } } },
      ambiguous,
    ];
    const res = normalizeTokenBuyers(badInputs, MINT);
    expect(res.parsed).toBe(0);
    expect(res.unparsed).toBe(badInputs.length);
    expect(Object.keys(res.unparsedReasons).length).toBeGreaterThanOrEqual(4);
  });
});

describe("extractTokenScanCandidates (K / W / N, currencies, infra)", () => {
  it("extracts early buyers (K), launch participants (W) and separate SOL/USD top traders (N) from one dataset", () => {
    const events = normalizeTokenBuyers(
      [
        // Earliest activity at T0: W1 sells (launch participant, not an early buyer)
        sellSolTx("sig-0", W1, T0, "1000000000"),
        // T0 + 5m: W2 buys 3 SOL
        buySolTx("sig-1", W2, T0 + 300, "3000000000"),
        // T0 + 10m: W3 buys 1 SOL, then buys 100 USDC later
        buySolTx("sig-2", W3, T0 + 600, "1000000000"),
        buyUsdTx("sig-2b", W3, T0 + 900, "100000000"),
        // T0 + 20m: W4 buys 500 USDC (outside W=15m window if W=15, inside if W=60)
        buyUsdTx("sig-3", W4, T0 + 1200, "500000000"),
        // T0 + 120m: W5 buys 10 SOL (outside W=60m launch window, top SOL trader)
        buySolTx("sig-4", W5, T0 + 7200, "10000000000"),
      ],
      MINT,
    ).events;

    const out = extractTokenScanCandidates(events, {
      mint: MINT,
      launchReached: true,
      configs: {
        "early-buyers": { earlyBuyersK: 2 },
        "launch-participants": { launchWindowMinutes: 30 },
        "top-traders": { topTradersN: 2 },
      },
      seenAt: "2026-11-29T12:00:00.000Z",
    });

    expect(out.earlyBuyersLabel).toBe("Early buyers");
    const eb = out.batches.find((b) => b.kind === "early-buyers")!;
    const lp = out.batches.find((b) => b.kind === "launch-participants")!;
    const tt = out.batches.find((b) => b.kind === "top-traders")!;

    // First K=2 distinct buyers: W2, W3 (W1 only sold)
    expect(eb.raws.map((r) => r.address)).toEqual([W2, W3]);
    // Launch window 30m from T0 includes W1, W2, W3, W4 (W5 is at +120m)
    expect(lp.raws.map((r) => r.address)).toEqual([W1, W2, W3, W4]);
    // Top N=2 SOL: W5 (10 SOL), W2 (3 SOL); Top N=2 USD: W4 (500 USD), W3 (100 USD) — NEVER mixed!
    expect(tt.raws.map((r) => r.address)).toEqual([W5, W2, W4, W3]);

    // Every reason includes mint + signature + time
    for (const batch of out.batches) {
      for (const r of batch.raws) {
        expect(r.reason).toContain(MINT);
        expect(r.reason).toContain(r.evidence[0]!.signature!);
        expect(r.reason).toContain(r.evidence[0]!.time);
      }
    }
  });

  it("never labels 'early buyer' when launchReached is false", () => {
    const events = normalizeTokenBuyers([buySolTx("sig-p1", W1, T0, "2000000000")], MINT).events;
    const out = extractTokenScanCandidates(events, { mint: MINT, launchReached: false, rateLimited: false });
    expect(out.earlyBuyersLabel).toBe("Earliest observed (launch not reached)");
    const eb = out.batches.find((b) => b.kind === "early-buyers")!;
    expect(eb.raws[0]!.reason.toLowerCase()).not.toContain("early buyer");
    expect(eb.raws[0]!.reason).toContain("Earliest observed buyer");
    expect(eb.raws[0]!.reason).toContain("launch not reached");
  });

  it("excludes known entities and addresses appearing in >30% of scan txs", () => {
    // 10 transactions total: HUB appears in 4 (40% > 30%); JUP6 is a built-in known entity; W1..W5 appear once each
    const txs = [
      buySolTx("s1", HUB, T0 + 1, "1000000000"),
      sellSolTx("s2", HUB, T0 + 2, "1000000000"),
      buySolTx("s3", HUB, T0 + 3, "1000000000"),
      sellSolTx("s4", HUB, T0 + 4, "1000000000"),
      buySolTx("s5", "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", T0 + 5, "1000000000"),
      buySolTx("s6", W1, T0 + 6, "1000000000"),
      buySolTx("s7", W2, T0 + 7, "1000000000"),
      buySolTx("s8", W3, T0 + 8, "1000000000"),
      buySolTx("s9", W4, T0 + 9, "1000000000"),
      buySolTx("s10", W5, T0 + 10, "1000000000"),
    ];
    const events = normalizeTokenBuyers(txs, MINT).events;
    const out = extractTokenScanCandidates(events, { mint: MINT, launchReached: true, entities: buildEntityIndex() });
    expect(out.infrastructure).toMatchObject({ skippedTotal: 2, knownEntities: 1, highFrequency: 1, highFrequencyAddresses: [HUB] });
    for (const b of out.batches) {
      const addrs = b.raws.map((r) => r.address);
      expect(addrs).not.toContain(HUB);
      expect(addrs).not.toContain("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
    }
  });
});

describe("scanToken service (budget, cooldown, ignore-list, partial/rate-limit)", () => {
  const mkProvider = (page: RawHistoryPage): TokenActivityProvider => ({
    id: "helius",
    async fetchTokenSwapHistory() {
      return page;
    },
  });

  it("refuses ignore-list mints (SOL/USDC/USDT) and non-solana chains with 0 provider calls", async () => {
    const wallets = new MemoryWalletRepository();
    const discovery = new MemoryDiscoveryRepository({ wallets });
    let called = 0;
    const prov: TokenActivityProvider = {
      id: "helius",
      async fetchTokenSwapHistory() {
        called++;
        return { transactions: [], pagesFetched: 1, reachedEnd: true, rateLimited: false };
      },
    };
    for (const bad of [SOL_MINT, USDC_MINT, USDT_MINT]) {
      await expect(scanToken(wallets, discovery, prov, { mint: bad, dailyCap: 100, ingest: { dataMode: "live" } })).rejects.toThrow(TokenScanRefusedError);
    }
    await expect(
      scanToken(wallets, discovery, prov, { chain: "base", mint: "0xabcdef0123456789abcdef0123456789abcdef01", dailyCap: 100, ingest: { dataMode: "live" } }),
    ).rejects.toThrow(TokenScanRefusedError);
    expect(called).toBe(0);
  });

  it("enforces per-scan page cap, daily API cap, and target cooldown; handles rate-limit & idempotency", async () => {
    let nowMs = Date.parse("2026-11-29T10:00:00.000Z");
    const now = () => new Date(nowMs);
    const wallets = new MemoryWalletRepository(() => now());
    const discovery = new MemoryDiscoveryRepository({ wallets, now });

    const seenMaxPages: number[] = [];
    const prov: TokenActivityProvider = {
      id: "helius",
      async fetchTokenSwapHistory(_mint, opts) {
        seenMaxPages.push(opts.maxPages);
        return {
          transactions: [
            buySolTx("sig-a", W1, T0 + 1, "2000000000"),
            buyUsdTx("sig-b", W2, T0 + 2, "300000000"),
            { signature: "bad", timestamp: T0 + 3, type: "SWAP" },
          ],
          pagesFetched: opts.maxPages,
          reachedEnd: false,
          rateLimited: true,
        };
      },
    };

    // Requesting 25 pages when dailyCap remaining is 4 (and default config cap is 10) clamps to 4
    await wallets.addProviderUsage("helius", "2026-11-29", 96);
    const report = await scanToken(wallets, discovery, prov, {
      mint: MINT,
      maxPages: 25,
      dailyCap: 100,
      ingest: { dataMode: "live", now },
    });

    expect(seenMaxPages[0]).toBe(4);
    expect(report.pagesFetched).toBe(4);
    expect(report.dailyUsed).toBe(100);
    expect(report.launchReached).toBe(false);
    expect(report.rateLimited).toBe(true);
    expect(report.earlyBuyersLabel).toBe("Earliest observed (launch not reached)");
    expect(report.normalized).toMatchObject({ parsed: 2, unparsed: 1 });
    expect((await discovery.countByStatus()).queued).toBe(2);

    // Immediate re-scan is blocked by target cooldown (6h)
    await expect(
      scanToken(wallets, discovery, prov, { mint: MINT, dailyCap: 200, ingest: { dataMode: "live", now } }),
    ).rejects.toThrow(/scanned recently/i);

    // After 6h, daily budget exhaustion (100/100) still blocks
    nowMs += 361 * 60_000;
    await expect(
      scanToken(wallets, discovery, prov, { mint: MINT, dailyCap: 100, ingest: { dataMode: "live", now } }),
    ).rejects.toThrow(/Daily API budget reached/i);

    // Raising dailyCap allows re-scan; idempotent ingestion creates 0 new candidates
    const second = await scanToken(wallets, discovery, prov, { mint: MINT, dailyCap: 200, ingest: { dataMode: "live", now } });
    expect(second.sources.reduce((n, s) => n + s.stats.created, 0)).toBe(0);
    expect((await discovery.countByStatus()).queued).toBe(2);
  });

  it("propagates ProviderError (e.g. 401) without crashing or recording usage", async () => {
    const wallets = new MemoryWalletRepository();
    const discovery = new MemoryDiscoveryRepository({ wallets });
    const badProv: TokenActivityProvider = {
      id: "helius",
      async fetchTokenSwapHistory() {
        throw new ProviderError("Helius rejected the API key", 401);
      },
    };
    await expect(
      scanToken(wallets, discovery, badProv, { mint: MINT, dailyCap: 100, ingest: { dataMode: "live" } }),
    ).rejects.toThrow(ProviderError);
    expect(await wallets.getProviderUsage("helius", new Date().toISOString().slice(0, 10))).toBe(0);
    expect(await discovery.findTarget("solana", MINT)).toBeNull();
  });

  it("complete scan (reachedEnd=true) creates canonical wallets + provenance + candidates once", async () => {
    const wallets = new MemoryWalletRepository();
    const discovery = new MemoryDiscoveryRepository({ wallets });
    const prov = mkProvider({
      transactions: [
        buySolTx("sig-1", W1, T0 + 1, "5000000000"),
        buySolTx("sig-2", W2, T0 + 2, "1000000000"),
        buyUsdTx("sig-3", W3, T0 + 3, "250000000"),
      ],
      pagesFetched: 1,
      reachedEnd: true,
      rateLimited: false,
    });
    const r = await scanToken(wallets, discovery, prov, { mint: MINT, dailyCap: 50, ingest: { dataMode: "live" } });
    expect(r.launchReached).toBe(true);
    expect(r.earlyBuyersLabel).toBe("Early buyers");
    expect((await discovery.countByStatus()).queued).toBe(3);
    const w1 = await wallets.findWallet("solana", W1);
    expect(w1?.provenance.map((p) => p.source).sort()).toEqual(["early-buyers", "launch-participants", "top-traders"]);
  });
});
