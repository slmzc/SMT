import { describe, expect, it } from "vitest";
import { MemoryTokenRepository, MemoryWalletRepository } from "../src";

const address = "0x" + "a".repeat(40);

describe("explicit removal", () => {
  it("removes a wallet so the same address starts afresh", async () => {
    const repo = new MemoryWalletRepository();
    const first = await repo.ingestDiscovery({ chain: "base", address, source: "manual", reason: "x" });
    expect(await repo.removeWallet(first.walletId)).toBe(true);
    expect(await repo.getWallet(first.walletId)).toBeNull();
    expect(await repo.removeWallet(first.walletId)).toBe(false);
    expect((await repo.ingestDiscovery({ chain: "base", address, source: "manual", reason: "x" })).walletCreated).toBe(true);
  });
  it("removes a token", async () => {
    const repo = new MemoryTokenRepository();
    const { token } = await repo.intakeToken({ chain: "base", address });
    expect(await repo.removeToken(token.id)).toBe("removed");
    expect(await repo.getToken(token.id)).toBeNull();
    expect(await repo.removeToken(token.id)).toBe("not_found");
    expect((await repo.intakeToken({ chain: "base", address })).tokenCreated).toBe(true);
  });
});
