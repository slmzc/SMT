import { z } from "zod";

export const CAMPAIGN_STATUSES = ["draft", "running", "completed", "failed"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export interface ReverseCampaign {
  id: string;
  name: string;
  status: CampaignStatus;
  seedCount: number;
  checkpoint: Record<string, unknown>;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface CreateReverseCampaignInput {
  name: string;
  seedWalletIds: string[];
}

export const reverseCampaignSchema = z.object({
  name: z.string().trim().min(3, "Campaign name must be at least 3 characters").max(80, "Campaign name is too long"),
  seedWalletIds: z.array(z.string().min(1).max(64)).min(1, "Select at least one seed wallet").max(50, "At most 50 seed wallets"),
});

export interface ReverseCampaignRepository {
  createCampaign(input: CreateReverseCampaignInput): Promise<ReverseCampaign>;
  getCampaign(id: string): Promise<ReverseCampaign | null>;
  listCampaigns(limit?: number): Promise<ReverseCampaign[]>;
  startCampaign(id: string): Promise<ReverseCampaign>;
  completeCampaign(id: string, checkpoint: Record<string, unknown>): Promise<ReverseCampaign>;
  failCampaign(id: string, error: string): Promise<ReverseCampaign>;
}

/** Creates a reverse-discovery campaign from historical winners. Seeds are wallet IDs, never new wallets. */
export async function createReverseCampaign(repo: ReverseCampaignRepository, input: CreateReverseCampaignInput): Promise<ReverseCampaign> {
  const parsed = reverseCampaignSchema.parse(input);
  return repo.createCampaign(parsed);
}
