import { describe, expect, it } from "vitest";
import { MemoryTokenCandidateQueueRepository } from "../src/memory-token-candidate-queue";
import { enqueueQualifiedToken } from "../src/token-candidate-queue";

const MINT = "So11111111111111111111111111111111111111112";

describe("SMR-M5a qualified-token queue", () => {
  it("enqueues only pass qualifications", async () => {
    const queue = new MemoryTokenCandidateQueueRepository();
    expect((await enqueueQualifiedToken(queue, { tokenId: "t1", chain: "solana", address: MINT, qualificationStatus: "unknown" })).queued).toBe(false);
    expect((await enqueueQualifiedToken(queue, { tokenId: "t1", chain: "solana", address: MINT, qualificationStatus: "pass" })).queued).toBe(true);
  });
  it("claims, completes and counts queue items", async () => {
    const queue = new MemoryTokenCandidateQueueRepository();
    await enqueueQualifiedToken(queue, { tokenId: "t1", chain: "solana", address: MINT, qualificationStatus: "pass" });
    const item = await queue.claimNext();
    expect(item?.status).toBe("processing");
    await queue.complete(item!.id);
    const counts = await queue.countByStatus();
    expect(counts.done).toBe(1);
  });
  it("requeues a failed token", async () => {
    const queue = new MemoryTokenCandidateQueueRepository();
    await enqueueQualifiedToken(queue, { tokenId: "t1", chain: "solana", address: MINT, qualificationStatus: "pass" });
    const item = await queue.claimNext();
    await queue.fail(item!.id, "provider unavailable");
    const again = await enqueueQualifiedToken(queue, { tokenId: "t1", chain: "solana", address: MINT, qualificationStatus: "pass" });
    expect(again.queued).toBe(true);
  });
});
