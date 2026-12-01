import { describe, expect, it } from "vitest";
import { MemoryReverseCampaignRepository } from "../src/memory-reverse-campaign";
import { createReverseCampaign, reverseCampaignSchema } from "../src/reverse-campaign";

describe("SMR-M9 reverse discovery campaigns", () => {
  it("creates a campaign with seeds", async () => {
    const repo = new MemoryReverseCampaignRepository();
    const campaign = await createReverseCampaign(repo, { name: "Historical winners", seedWalletIds: ["w1", "w2"] });
    expect(campaign.seedCount).toBe(2);
    expect(campaign.status).toBe("draft");
  });
  it("validates campaign input", () => {
    expect(reverseCampaignSchema.safeParse({ name: "ab", seedWalletIds: [] }).success).toBe(false);
    expect(reverseCampaignSchema.safeParse({ name: "Valid name", seedWalletIds: ["w1"] }).success).toBe(true);
  });
  it("starts and completes a campaign", async () => {
    const repo = new MemoryReverseCampaignRepository();
    const campaign = await createReverseCampaign(repo, { name: "Historical winners", seedWalletIds: ["w1"] });
    await repo.startCampaign(campaign.id);
    const done = await repo.completeCampaign(campaign.id, { runId: "r1" });
    expect(done.status).toBe("completed");
    expect(done.checkpoint).toEqual({ runId: "r1" });
  });
});
