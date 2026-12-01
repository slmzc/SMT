import { describe, expect, it } from "vitest";
import { MemoryTokenRepository } from "../src/memory-token-repository";
import { intakeToken, normalizeTokenAddress, tokenIntakeSchema } from "../src/token-intake";

const MINT = "So11111111111111111111111111111111111111112";

describe("SMR-M2 token intake", () => {
  it("validates a Solana mint and keeps it case-sensitive", () => {
    expect(normalizeTokenAddress("solana", MINT)).toBe(MINT);
    expect(() => normalizeTokenAddress("solana", "not-a-mint")).toThrow(/valid Solana address/);
  });
  it("creates a token record and never a wallet", async () => {
    const repo = new MemoryTokenRepository();
    const res = await intakeToken(repo, { chain: "solana", address: MINT, symbol: "WSOL", decimals: 9 });
    expect(res.tokenCreated).toBe(true);
    expect(res.token.address).toBe(MINT);
    expect(res.token.symbol).toBe("WSOL");
    const page = await repo.listTokens({});
    expect(page.items).toHaveLength(1);
  });
  it("deduplicates repeated intake events", async () => {
    const repo = new MemoryTokenRepository();
    const input = { chain: "solana" as const, address: MINT, dedupeKey: "manual|research" };
    const first = await intakeToken(repo, input);
    const second = await intakeToken(repo, input);
    expect(first.tokenCreated).toBe(true);
    expect(second.tokenCreated).toBe(false);
    expect(second.eventAdded).toBe(false);
    expect(second.token.intakeCount).toBe(2);
    expect(await repo.listIntakeEvents(first.token.id)).toHaveLength(1);
  });
  it("validates intake form fields", () => {
    expect(tokenIntakeSchema.safeParse({ chain: "solana", address: MINT }).success).toBe(true);
    expect(tokenIntakeSchema.safeParse({ chain: "solana", address: "" }).success).toBe(false);
    expect(tokenIntakeSchema.safeParse({ chain: "solana", address: MINT, decimals: "9" }).success).toBe(true);
  });
});
