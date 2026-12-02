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
  it("claims higher-priority tokens first, then oldest first within a priority", async () => {
    const queue = new MemoryTokenCandidateQueueRepository();
    await enqueueQualifiedToken(queue, { tokenId: "low-old", chain: "solana", address: MINT, qualificationStatus: "pass", priority: 1 });
    await enqueueQualifiedToken(queue, { tokenId: "high", chain: "solana", address: MINT, qualificationStatus: "pass", priority: 2 });
    await enqueueQualifiedToken(queue, { tokenId: "low-new", chain: "solana", address: MINT, qualificationStatus: "pass", priority: 1 });
    expect((await queue.claimNext())?.tokenId).toBe("high");
    expect((await queue.claimNext())?.tokenId).toBe("low-old");
    expect((await queue.claimNext())?.tokenId).toBe("low-new");
  });
  it("re-enqueue never lowers priority and never duplicates a queued token", async () => {
    const queue = new MemoryTokenCandidateQueueRepository();
    await enqueueQualifiedToken(queue, { tokenId: "t", chain: "solana", address: MINT, qualificationStatus: "pass", priority: 2 });
    expect((await enqueueQualifiedToken(queue, { tokenId: "t", chain: "solana", address: MINT, qualificationStatus: "pass", priority: 0 })).queued).toBe(false);
    expect((await queue.list())[0]?.priority).toBe(2);
    expect((await queue.list())).toHaveLength(1);
  });
});
