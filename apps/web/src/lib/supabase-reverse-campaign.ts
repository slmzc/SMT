import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { CreateReverseCampaignInput, ReverseCampaign, ReverseCampaignRepository } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toCampaign(r: Row): ReverseCampaign {
  return { id: r.id, name: r.name, status: r.status, seedCount: Number(r.seed_count ?? 0), checkpoint: r.checkpoint ?? {}, createdAt: r.created_at, startedAt: r.started_at ?? null, completedAt: r.completed_at ?? null, updatedAt: r.updated_at };
}

export class SupabaseReverseCampaignRepository implements ReverseCampaignRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async createCampaign(input: CreateReverseCampaignInput): Promise<ReverseCampaign> {
    const { data, error } = await this.db.from("reverse_campaigns").insert({ name: input.name, seed_count: input.seedWalletIds.length }).select("*").single();
    fail(error, "create campaign");
    const campaign = toCampaign(data as Row);
    if (input.seedWalletIds.length) {
      const { error: seedError } = await this.db.from("reverse_campaign_seeds").insert(input.seedWalletIds.map((walletId) => ({ campaign_id: campaign.id, wallet_id: walletId })));
      fail(seedError, "add campaign seeds");
    }
    return campaign;
  }
  async getCampaign(id: string): Promise<ReverseCampaign | null> {
    const { data, error } = await this.db.from("reverse_campaigns").select("*").eq("id", id).maybeSingle();
    fail(error, "get campaign");
    return data ? toCampaign(data as Row) : null;
  }
  async listCampaigns(limit = 20): Promise<ReverseCampaign[]> {
    const { data, error } = await this.db.from("reverse_campaigns").select("*").order("created_at", { ascending: false }).limit(limit);
    fail(error, "list campaigns");
    return ((data ?? []) as Row[]).map(toCampaign);
  }
  async startCampaign(id: string): Promise<ReverseCampaign> {
    const { data, error } = await this.db.from("reverse_campaigns").update({ status: "running", started_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
    fail(error, "start campaign");
    return toCampaign(data as Row);
  }
  async completeCampaign(id: string, checkpoint: Record<string, unknown>): Promise<ReverseCampaign> {
    const { data, error } = await this.db.from("reverse_campaigns").update({ status: "completed", completed_at: new Date().toISOString(), checkpoint, updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
    fail(error, "complete campaign");
    return toCampaign(data as Row);
  }
  async failCampaign(id: string, reason: string): Promise<ReverseCampaign> {
    const { data, error } = await this.db.from("reverse_campaigns").update({ status: "failed", completed_at: new Date().toISOString(), checkpoint: { error: reason.slice(0, 500) }, updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
    fail(error, "fail campaign");
    return toCampaign(data as Row);
  }
}
