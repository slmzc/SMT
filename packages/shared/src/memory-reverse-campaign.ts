import type { CreateReverseCampaignInput, ReverseCampaign, ReverseCampaignRepository } from "./reverse-campaign";

/** Web-standard UUID (no node: import, so the shared index stays bundle-safe for client components). */
const randomUUID = (): string => globalThis.crypto.randomUUID();

export class MemoryReverseCampaignRepository implements ReverseCampaignRepository {
  private rows = new Map<string, ReverseCampaign>();

  async createCampaign(input: CreateReverseCampaignInput): Promise<ReverseCampaign> {
    const now = new Date().toISOString();
    const row: ReverseCampaign = {
      id: randomUUID(),
      name: input.name,
      status: "draft",
      seedCount: input.seedWalletIds.length,
      checkpoint: {},
      createdAt: now,
      startedAt: null,
      completedAt: null,
      updatedAt: now,
    };
    this.rows.set(row.id, row);
    return row;
  }

  async getCampaign(id: string): Promise<ReverseCampaign | null> {
    return this.rows.get(id) ?? null;
  }

  async listCampaigns(limit = 20): Promise<ReverseCampaign[]> {
    return [...this.rows.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }

  async startCampaign(id: string): Promise<ReverseCampaign> {
    const row = this.rows.get(id);
    if (!row) throw new Error("Campaign not found");
    row.status = "running";
    row.startedAt = new Date().toISOString();
    row.updatedAt = row.startedAt;
    return row;
  }

  async completeCampaign(id: string, checkpoint: Record<string, unknown>): Promise<ReverseCampaign> {
    const row = this.rows.get(id);
    if (!row) throw new Error("Campaign not found");
    row.status = "completed";
    row.completedAt = new Date().toISOString();
    row.checkpoint = checkpoint;
    row.updatedAt = row.completedAt;
    return row;
  }

  async failCampaign(id: string, error: string): Promise<ReverseCampaign> {
    const row = this.rows.get(id);
    if (!row) throw new Error("Campaign not found");
    row.status = "failed";
    row.completedAt = new Date().toISOString();
    row.checkpoint = { error: error.slice(0, 500) };
    row.updatedAt = row.completedAt;
    return row;
  }
}
