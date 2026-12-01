import { describe, expect, it } from "vitest";
import { MemoryTokenRepository } from "../src/memory-token-repository";
import { discoverAndIngestTokens, type NewTokenDiscoveryProvider, type RawDiscoveredToken } from "../src/token-discovery";

const MINT = "So11111111111111111111111111111111111111112";

class FakeProvider implements NewTokenDiscoveryProvider {
  readonly id = "fake";
  constructor(private rows: RawDiscoveredToken[]) {}
  async fetchLatestTokens(opts: { limit: number }) {
    return this.rows.slice(0, opts.limit);
  }
}

describe("SMR-M2b automatic token discovery", () => {
  it("creates token records from a provider and never wallet records", async () => {
    const tokens = new MemoryTokenRepository();
    const provider = new FakeProvider([{ chain: "solana", address: MINT, symbol: "TEST", source: "fake", seenAt: new Date().toISOString() }]);
    const res = await discoverAndIngestTokens({ tokens, provider }, { limit: 10 });
    expect(res.created).toBe(1);
    expect(res.invalid).toBe(0);
    const page = await tokens.listTokens({});
    expect(page.items[0]!.address).toBe(MINT);
  });
  it("is idempotent for the same source and address", async () => {
    const tokens = new MemoryTokenRepository();
    const provider = new FakeProvider([{ chain: "solana", address: MINT, source: "fake", seenAt: new Date().toISOString() }]);
    await discoverAndIngestTokens({ tokens, provider }, { limit: 10 });
    const second = await discoverAndIngestTokens({ tokens, provider }, { limit: 10 });
    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
  });
  it("returns a no-provider result without calling the registry", async () => {
    const tokens = new MemoryTokenRepository();
    const res = await discoverAndIngestTokens({ tokens, provider: null }, { limit: 10 });
    expect(res.provider).toBeNull();
    expect(res.considered).toBe(0);
  });
  it("limits provider results", async () => {
    const tokens = new MemoryTokenRepository();
    const rows: RawDiscoveredToken[] = Array.from({ length: 5 }, (_, i) => ({ chain: "solana", address: MINT, source: "fake", seenAt: new Date().toISOString(), metadata: { i } }));
    const res = await discoverAndIngestTokens({ tokens, provider: new FakeProvider(rows) }, { limit: 2 });
    expect(res.considered).toBe(2);
    expect(res.limited).toBe(true);
  });
});
