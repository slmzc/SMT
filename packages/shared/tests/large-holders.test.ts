import { describe, expect, it } from "vitest";
import {
  HOLDER_INFRA_MIN_TOKENS,
  LargeHolderScanRefusedError,
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  SOL_MINT,
  TargetMintRefusedError,
  USDC_MINT,
  USDT_MINT,
  buildEntityIndex,
  normalizeHolders,
  scanAndIngestHolders,
  scanHolders,
  type LargeHolderProvider,
  type RawHolderPage,
} from "../src";

const MINT = "TokenMintTarget1111111111111111111111111111";
const W1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const W2 = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const W3 = "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG";
const JUP6 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"; // built-in known entity

describe("normalizeHolders (M4.5)", () => {
  it("filters known entities and >=3-mint infra wallets, respects holdersN, and never claims 'profitable'", () => {
    const entities = buildEntityIndex();
    const walletMintCounts = new Map<string, number>([
      [W3, HOLDER_INFRA_MIN_TOKENS], // 3 mints -> infra suppressed
      [W1, 2], // 2 mints -> NOT suppressed
    ]);
    const rows = [
      { address: "ta-jup", owner: JUP6, amount: "999999000000", decimals: 6 },
      { address: "ta-w3", owner: W3, amount: "888888000000", decimals: 6 },
      { address: "ta-w1", owner: W1, amount: "500000000", decimals: 6 },
      { address: "ta-w2", owner: W2, amount: "250000000", decimals: 6 },
    ];
    const res = normalizeHolders(rows, MINT, {
      chain: "solana",
      entities,
      walletMintCounts,
      holdersN: 10,
      seenAt: "2026-11-29T12:00:00.000Z",
    });

    expect(res.suppressedKnownEntity).toBe(1);
    expect(res.suppressedInfra).toBe(1);
    expect(res.candidates.map((c) => c.address)).toEqual([W1, W2]);
    for (const c of res.candidates) {
      expect(c.source).toBe("large-holders");
      expect(c.reasonCode).toBe("large_holder");
      expect(c.reason.toLowerCase()).not.toContain("profitable");
      expect(c.reason).toContain("NOT an indicator of skill");
      expect(c.evidence[0]?.mint).toBe(MINT);
    }
  });
});

describe("scanHolders & scanAndIngestHolders (M4.5)", () => {
  const mkProvider = (page: RawHolderPage): LargeHolderProvider => ({
    id: "helius",
    async fetchTopHolders() {
      return page;
    },
  });

  it("refuses ignore-list mints (SOL/USDC/USDT) and non-solana chains with 0 API calls", async () => {
    const wallets = new MemoryWalletRepository();
    let calls = 0;
    const prov: LargeHolderProvider = {
      id: "helius",
      async fetchTopHolders() {
        calls++;
        return { holders: [], complete: true, rateLimited: false };
      },
    };
    for (const bad of [SOL_MINT, USDC_MINT, USDT_MINT]) {
      await expect(scanHolders(wallets, prov, { mint: bad, dailyCap: 100 })).rejects.toThrow(TargetMintRefusedError);
    }
    await expect(
      scanHolders(wallets, prov, { chain: "base", mint: "0xabcdef0123456789abcdef0123456789abcdef01", dailyCap: 100 }),
    ).rejects.toThrow(LargeHolderScanRefusedError);
    expect(calls).toBe(0);
  });

  it("enforces daily API cap and records usage", async () => {
    const wallets = new MemoryWalletRepository();
    const prov = mkProvider({
      holders: [{ address: "ta-1", owner: W1, amount: "1000000", decimals: 6 }],
      complete: true,
      rateLimited: false,
    });
    const r1 = await scanHolders(wallets, prov, { mint: MINT, dailyCap: 1, seenAt: "2026-11-29T12:00:00.000Z" });
    expect(r1.candidates).toHaveLength(1);
    expect(await wallets.getProviderUsage("helius", "2026-11-29")).toBe(1);

    await expect(
      scanHolders(wallets, prov, { mint: MINT, dailyCap: 1, seenAt: "2026-11-29T13:00:00.000Z" }),
    ).rejects.toThrow(LargeHolderScanRefusedError);
  });

  it("scanAndIngestHolders registers source and ingests candidates idempotently", async () => {
    const wallets = new MemoryWalletRepository();
    const discovery = new MemoryDiscoveryRepository({ wallets });
    const prov = mkProvider({
      holders: [
        { address: "ta-1", owner: W1, amount: "1000000000", decimals: 6 },
        { address: "ta-jup", owner: JUP6, amount: "500000000", decimals: 6 },
      ],
      complete: true,
      rateLimited: false,
    });

    const first = await scanAndIngestHolders(wallets, discovery, prov, {
      mint: MINT,
      dailyCap: 10,
      seenAt: "2026-11-29T12:00:00.000Z",
      ingest: { dataMode: "live", actor: "user:test" },
    });
    expect(first.suppressedKnownEntity).toBe(1);
    expect(first.ingest.created).toBe(1);

    const sources = await discovery.listSources();
    expect(sources.some((s) => s.id === "large-holders")).toBe(true);

    // Second run: same wallet, already known -> created=0
    const second = await scanAndIngestHolders(wallets, discovery, prov, {
      mint: MINT,
      dailyCap: 10,
      seenAt: "2026-11-29T12:05:00.000Z",
      ingest: { dataMode: "live", actor: "user:test" },
    });
    expect(second.ingest.created).toBe(0);
    expect(second.ingest.alreadyKnown).toBe(1);
  });
});
