import { describe, expect, it } from "vitest";
import { MemoryTokenObservationRepository } from "../src/memory-token-observations";
import { summarizeScanObservation } from "../src/token-observations";

describe("SMR-M5b token extraction observations", () => {
  it("records and lists observations", async () => {
    const repo = new MemoryTokenObservationRepository();
    const row = await repo.record({ tokenId: "t1", chain: "solana", mint: "So11111111111111111111111111111111111111112", pagesFetched: 1, transactionsFetched: 50, reachedEnd: false, launchReached: false, rateLimited: false, candidatesCreated: 3, apiCalls: 1, sourceStats: [], notes: [] });
    expect(row.tokenId).toBe("t1");
    expect((await repo.listForToken("t1")).length).toBe(1);
  });
  it("labels partial extraction honestly", () => {
    expect(summarizeScanObservation({ transactionsFetched: 10, launchReached: false, rateLimited: false })).toContain("launch not reached");
    expect(summarizeScanObservation({ transactionsFetched: 10, launchReached: true, rateLimited: true })).toContain("Rate-limited");
    expect(summarizeScanObservation({ transactionsFetched: 25, launchReached: true, rateLimited: false })).toContain("Scan completed");
  });
});
