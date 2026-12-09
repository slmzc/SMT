import { describe, expect, it } from "vitest";
import {
  POOL_SELECTORS, POOL_TOPICS, addressTopic, classifyLp, compareReadings, decodeCreatedLog, factoriesFor, liquidityChange, parseReserves, parseSqrtPrice,
  poolHealth, uniquePools, v2Price, v2PoolUsd, v3Price,
} from "../src/pool-analysis";

/** Small Keccak-256 (not SHA3) so the constants are checked, not trusted. */
function keccak256(input: string): string {
  const RC = [0x1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n, 0x8000000000008009n, 0x8an, 0x88n, 0x80008009n, 0x8000000an, 0x8000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x80000001n, 0x8000000080008008n];
  const ROT = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]];
  const M = (1n << 64n) - 1n;
  const rol = (x: bigint, n: number) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M);
  const s: bigint[][] = Array.from({ length: 5 }, () => Array<bigint>(5).fill(0n));
  const bytes = [...Buffer.from(input, "utf8")];
  bytes.push(0x01);
  while (bytes.length % 136) bytes.push(0);
  bytes[bytes.length - 1]! |= 0x80;
  const f = () => {
    for (let r = 0; r < 24; r++) {
      const C = [0, 1, 2, 3, 4].map((x) => s[x]![0]! ^ s[x]![1]! ^ s[x]![2]! ^ s[x]![3]! ^ s[x]![4]!);
      for (let x = 0; x < 5; x++) { const D = C[(x + 4) % 5]! ^ rol(C[(x + 1) % 5]!, 1); for (let y = 0; y < 5; y++) s[x]![y] = s[x]![y]! ^ D; }
      const B: bigint[][] = Array.from({ length: 5 }, () => Array<bigint>(5).fill(0n));
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y]![(2 * x + 3 * y) % 5] = rol(s[x]![y]!, ROT[x]![y]!);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) s[x]![y] = B[x]![y]! ^ (~B[(x + 1) % 5]![y]! & M & B[(x + 2) % 5]![y]!);
      s[0]![0] = s[0]![0]! ^ RC[r]!;
    }
  };
  for (let o = 0; o < bytes.length; o += 136) {
    for (let i = 0; i < 17; i++) { let w = 0n; for (let b = 7; b >= 0; b--) w = (w << 8n) | BigInt(bytes[o + i * 8 + b]!); s[i % 5]![Math.floor(i / 5)] = s[i % 5]![Math.floor(i / 5)]! ^ w; }
    f();
  }
  let out = "";
  for (let i = 0; i < 4; i++) { const w = s[i % 5]![Math.floor(i / 5)]!; for (let b = 0; b < 8; b++) out += ((w >> BigInt(8 * b)) & 0xffn).toString(16).padStart(2, "0"); }
  return out;
}

describe("constants", () => {
  it("keccak helper is right", () => expect(keccak256("")).toBe("c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"));
  it("event topics", () => {
    expect(`0x${keccak256("PairCreated(address,address,address,uint256)")}`).toBe(POOL_TOPICS.pairCreated);
    expect(`0x${keccak256("PoolCreated(address,address,uint24,int24,address)")}`).toBe(POOL_TOPICS.poolCreated);
  });
  it("selectors", () => {
    const sig: Record<keyof typeof POOL_SELECTORS, string> = { token0: "token0()", token1: "token1()", getReserves: "getReserves()", slot0: "slot0()", liquidity: "liquidity()", fee: "fee()", totalSupply: "totalSupply()", balanceOf: "balanceOf(address)", decimals: "decimals()", factory: "factory()" };
    for (const k of Object.keys(sig) as (keyof typeof sig)[]) expect(`0x${keccak256(sig[k]).slice(0, 8)}`).toBe(POOL_SELECTORS[k]);
  });
  it("factories exist for the three scanned networks", () => {
    for (const c of ["ethereum", "base", "bnb"]) expect(factoriesFor(c).map((f) => f.kind).sort()).toEqual(["v2", "v3"]);
  });
});

const T0 = "0x" + "11".repeat(20);
const T1 = "0x" + "22".repeat(20);
const POOL = "0x" + "ab".repeat(20);
const pad = (a: string) => addressTopic(a);

describe("factory logs", () => {
  it("decodes v2 PairCreated", () => {
    const log = { topics: [POOL_TOPICS.pairCreated, pad(T0), pad(T1)], data: "0x" + "0".repeat(24) + "ab".repeat(20) + "0".repeat(63) + "1", blockNumber: "0x10", transactionHash: "0xfeed" };
    expect(decodeCreatedLog("v2", log)).toEqual({ kind: "v2", token0: T0, token1: T1, pool: POOL, fee: null, block: 16, tx: "0xfeed" });
  });
  it("decodes v3 PoolCreated with fee", () => {
    const log = { topics: [POOL_TOPICS.poolCreated, pad(T0), pad(T1), "0x" + "0".repeat(60) + "0bb8"], data: "0x" + "0".repeat(63) + "a" + "0".repeat(24) + "ab".repeat(20) };
    const r = decodeCreatedLog("v3", log);
    expect(r?.pool).toBe(POOL);
    expect(r?.fee).toBe(3000);
  });
  it("rejects other logs and short data", () => {
    expect(decodeCreatedLog("v2", { topics: ["0x1234"], data: "0x" })).toBeNull();
    expect(decodeCreatedLog("v2", { topics: [POOL_TOPICS.pairCreated, pad(T0), pad(T1)], data: "0x00" })).toBeNull();
    expect(decodeCreatedLog("v3", { topics: [POOL_TOPICS.pairCreated, pad(T0), pad(T1)], data: "0x" })).toBeNull();
  });
  it("addressTopic validates", () => {
    expect(() => addressTopic("0x12")).toThrow();
    expect(pad(T0)).toHaveLength(66);
  });
  it("uniquePools drops repeats", () => {
    const p = { kind: "v2" as const, token0: T0, token1: T1, pool: POOL, fee: null, block: 1, tx: null };
    expect(uniquePools([p, { ...p, block: 2 }])).toHaveLength(1);
  });
});

describe("prices", () => {
  it("v2 price both orders", () => {
    const r = { reserve0: 1000n * 10n ** 18n, reserve1: 2000n * 10n ** 6n };
    expect(v2Price(r, 18, 6, true)).toBeCloseTo(2, 6);
    expect(v2Price(r, 18, 6, false)).toBeCloseTo(0.5, 6);
    expect(v2Price({ reserve0: 0n, reserve1: 1n }, 18, 6, true)).toBeNull();
  });
  it("v3 price from sqrt", () => {
    // price token1/token0 = 4 (same decimals) → sqrt = 2 * 2^96
    const sqrt = 2n * 2n ** 96n;
    expect(v3Price(sqrt, 18, 18, true)).toBeCloseTo(4, 6);
    expect(v3Price(sqrt, 18, 18, false)).toBeCloseTo(0.25, 6);
    expect(v3Price(0n, 18, 18, true)).toBeNull();
  });
  it("parsers", () => {
    expect(parseReserves("0x" + "0".repeat(63) + "5" + "0".repeat(63) + "7" + "0".repeat(64))).toEqual({ reserve0: 5n, reserve1: 7n });
    expect(parseReserves("0x")).toBeNull();
    expect(parseSqrtPrice("0x" + "0".repeat(63) + "9")).toBe(9n);
  });
  it("pool value", () => {
    const r = { reserve0: 10n ** 18n, reserve1: 100n * 10n ** 6n };
    expect(v2PoolUsd(r, 18, 6, null, 1)).toBeCloseTo(200, 6);
    expect(v2PoolUsd(r, 18, 6, 100, 1)).toBeCloseTo(200, 6);
    expect(v2PoolUsd(r, 18, 6, null, null)).toBeNull();
  });
  it("compareReadings", () => {
    expect(compareReadings(1, 1.03).status).toBe("match");
    expect(compareReadings(1, 1.2)).toMatchObject({ status: "differs" });
    expect(compareReadings(null, 1).status).toBe("unknown");
    expect(compareReadings(0, 1).status).toBe("unknown");
  });
});

describe("LP safety", () => {
  const dead = "0x000000000000000000000000000000000000dEaD";
  const locker = "0x" + "cc".repeat(20);
  const W = "0x" + "dd".repeat(20);
  it("burned", () => expect(classifyLp([{ address: dead, balance: 95n }], 100n, new Set()).verdict).toBe("burned"));
  it("locked", () => expect(classifyLp([{ address: locker.toUpperCase().replace("0X", "0x"), balance: 92n }], 100n, new Set([locker])).verdict).toBe("locked"));
  it("burned and locked together", () => {
    const r = classifyLp([{ address: dead, balance: 50n }, { address: locker, balance: 45n }], 100n, new Set([locker]));
    expect(r.verdict).toBe("burned_or_locked");
    expect(r.burnedPct).toBe(50);
    expect(r.lockedPct).toBe(45);
  });
  it("one holder", () => {
    const r = classifyLp([{ address: W, balance: 80n }, { address: dead, balance: 1n }], 100n, new Set());
    expect(r.verdict).toBe("one_holder");
    expect(r.topHolder).toEqual({ address: W, pct: 80 });
  });
  it("not assessable when little was read, spread when enough", () => {
    expect(classifyLp([{ address: W, balance: 10n }], 100n, new Set()).verdict).toBe("not_assessable");
    expect(classifyLp([{ address: W, balance: 30n }, { address: "0x" + "ee".repeat(20), balance: 30n }], 100n, new Set()).verdict).toBe("spread");
    expect(classifyLp([], 0n, new Set()).verdict).toBe("not_assessable");
  });
  it("ignores duplicates and zero balances", () => {
    const r = classifyLp([{ address: dead, balance: 10n }, { address: dead.toLowerCase(), balance: 10n }, { address: W, balance: 0n }], 100n, new Set());
    expect(r.burnedPct).toBe(10);
  });
});

describe("liquidity change", () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 9, 12) - h * 3_600_000).toISOString();
  it("pull", () => expect(liquidityChange([{ at: at(10), liquidityUsd: 100_000 }, { at: at(0), liquidityUsd: 20_000 }])).toMatchObject({ flag: "pull", fromUsd: 100_000, toUsd: 20_000 }));
  it("drop", () => expect(liquidityChange([{ at: at(5), liquidityUsd: 100_000 }, { at: at(0), liquidityUsd: 70_000 }]).flag).toBe("drop"));
  it("surge", () => expect(liquidityChange([{ at: at(5), liquidityUsd: 10_000 }, { at: at(0), liquidityUsd: 25_000 }]).flag).toBe("surge"));
  it("stable", () => expect(liquidityChange([{ at: at(5), liquidityUsd: 100_000 }, { at: at(0), liquidityUsd: 98_000 }]).flag).toBe("stable"));
  it("unknown with one point, nulls or old data", () => {
    expect(liquidityChange([{ at: at(0), liquidityUsd: 5 }]).flag).toBe("unknown");
    expect(liquidityChange([{ at: at(1), liquidityUsd: null }, { at: at(0), liquidityUsd: 5 }]).flag).toBe("unknown");
    expect(liquidityChange([{ at: at(100), liquidityUsd: 100 }, { at: at(0), liquidityUsd: 1 }]).flag).toBe("unknown");
  });
});

describe("pool health", () => {
  it("flags", () => {
    expect(poolHealth({ buys24h: 40, sells24h: 0, volume24hUsd: 1000, liquidityUsd: 100_000 }).flags).toContain("no_sells");
    expect(poolHealth({ buys24h: 5, sells24h: 40, volume24hUsd: 1000, liquidityUsd: 100_000 }).flags).toContain("heavy_selling");
    expect(poolHealth({ buys24h: 40, sells24h: 5, volume24hUsd: 1000, liquidityUsd: 100_000 }).flags).toContain("heavy_buying");
    expect(poolHealth({ volume24hUsd: 3_000_000, liquidityUsd: 100_000 }).flags).toContain("very_high_turnover");
    expect(poolHealth({ volume24hUsd: 100, liquidityUsd: 1_000_000 }).flags).toContain("almost_no_trading");
    expect(poolHealth({ liquidityUsd: 2000 }).flags).toContain("thin_pool");
  });
  it("quiet when normal or unknown", () => {
    expect(poolHealth({ buys24h: 30, sells24h: 28, volume24hUsd: 50_000, liquidityUsd: 200_000 }).flags).toEqual([]);
    expect(poolHealth({})).toMatchObject({ buys: null, turnover: null, flags: [] });
  });
});
