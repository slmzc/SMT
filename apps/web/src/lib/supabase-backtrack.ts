import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BacktrackCampaign, BacktrackRepository, BacktrackSettings, BacktrackSourceToken, BacktrackTokenItem, BacktrackWalletItem } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const iso = (v: unknown) => new Date(v as string).toISOString();

const toCampaign = (r: Row): BacktrackCampaign => ({
  id: r.id, name: r.name, status: r.status, phase: r.phase, settings: r.settings, apiCallsUsed: r.api_calls_used,
  belowMinimum: r.below_minimum, overCap: r.over_cap, note: r.note ?? null, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
});
const toToken = (r: Row): BacktrackTokenItem => ({
  campaignId: r.campaign_id, tokenId: r.token_id, chain: r.chain, mint: r.mint, symbol: r.symbol ?? null, status: r.status, attempts: r.attempts,
  pagesUsed: r.pages_used, buyersFound: r.buyers_found, launchReached: r.launch_reached, note: r.note ?? null,
});
const toWallet = (r: Row): BacktrackWalletItem => ({
  campaignId: r.campaign_id, address: r.address, chain: r.chain, walletId: r.wallet_id ?? null, status: r.status, attempts: r.attempts,
  evidence: r.evidence, outcomes: r.outcomes ?? null, historyComplete: r.history_complete ?? null, score: num(r.score), confidence: num(r.confidence),
  lifecycleState: r.lifecycle_state ?? null, note: r.note ?? null,
});
const walletColumns = (w: BacktrackWalletItem): Row => ({
  wallet_id: w.walletId, status: w.status, attempts: w.attempts, evidence: w.evidence, outcomes: w.outcomes, history_complete: w.historyComplete,
  score: w.score, confidence: w.confidence, lifecycle_state: w.lifecycleState, note: w.note,
});

/** Supabase adapter for migration 0026. Server-side service-role access only. Unverified against a live project (SQL is tested on PGlite). */
export class SupabaseBacktrackRepository implements BacktrackRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async create(input: { name: string; settings: BacktrackSettings; tokens: BacktrackSourceToken[] }) {
    const { data, error } = await this.db.from("backtrack_campaigns").insert({ name: input.name, settings: input.settings }).select("*").single();
    fail(error, "create backtrack campaign");
    const campaign = toCampaign(data as Row);
    const { error: e2 } = await this.db.from("backtrack_campaign_tokens").insert(
      input.tokens.map((t, position) => ({ campaign_id: campaign.id, token_id: t.tokenId, position, chain: t.chain, mint: t.mint, symbol: t.symbol })),
    );
    if (e2) await this.db.from("backtrack_campaigns").delete().eq("id", campaign.id); // never leave a campaign without its source tokens
    fail(e2, "add campaign source tokens");
    return campaign;
  }
  async get(id: string) {
    const { data, error } = await this.db.from("backtrack_campaigns").select("*").eq("id", id).maybeSingle();
    fail(error, "get backtrack campaign");
    return data ? toCampaign(data as Row) : null;
  }
  async list(limit = 20) {
    const { data, error } = await this.db.from("backtrack_campaigns").select("*").order("created_at", { ascending: false }).limit(limit);
    fail(error, "list backtrack campaigns");
    return (data ?? []).map((r) => toCampaign(r as Row));
  }
  async save(c: BacktrackCampaign) {
    // Lease columns are deliberately not written here.
    const { error } = await this.db.from("backtrack_campaigns").update({
      status: c.status, phase: c.phase, settings: c.settings, api_calls_used: c.apiCallsUsed, below_minimum: c.belowMinimum, over_cap: c.overCap,
      note: c.note, updated_at: c.updatedAt,
    }).eq("id", c.id);
    fail(error, "save backtrack campaign");
  }
  async listTokens(campaignId: string) {
    const { data, error } = await this.db.from("backtrack_campaign_tokens").select("*").eq("campaign_id", campaignId).order("position");
    fail(error, "list campaign tokens");
    return (data ?? []).map((r) => toToken(r as Row));
  }
  async saveToken(t: BacktrackTokenItem) {
    const { error } = await this.db.from("backtrack_campaign_tokens").update({
      status: t.status, attempts: t.attempts, pages_used: t.pagesUsed, buyers_found: t.buyersFound, launch_reached: t.launchReached, note: t.note,
    }).eq("campaign_id", t.campaignId).eq("token_id", t.tokenId);
    fail(error, "save campaign token");
  }
  async listWallets(campaignId: string) {
    const { data, error } = await this.db.from("backtrack_campaign_wallets").select("*").eq("campaign_id", campaignId).order("position");
    fail(error, "list campaign wallets");
    return (data ?? []).map((r) => toWallet(r as Row));
  }
  async addWallets(items: readonly BacktrackWalletItem[]) {
    if (!items.length) return;
    const { error } = await this.db.from("backtrack_campaign_wallets").upsert(
      items.map((w, position) => ({ campaign_id: w.campaignId, address: w.address, position, chain: w.chain, ...walletColumns(w) })),
      { onConflict: "campaign_id,address", ignoreDuplicates: true },
    );
    fail(error, "add campaign wallets");
  }
  async saveWallet(w: BacktrackWalletItem) {
    const { error } = await this.db.from("backtrack_campaign_wallets").update(walletColumns(w)).eq("campaign_id", w.campaignId).eq("address", w.address);
    fail(error, "save campaign wallet");
  }
  async acquireLease(campaignId: string, holder: string, nowIso: string, untilIso: string) {
    const { data, error } = await this.db.from("backtrack_campaigns").update({ lease_holder: holder, lease_until: untilIso })
      .eq("id", campaignId).or(`lease_until.is.null,lease_until.lte."${nowIso}"`).select("id");
    fail(error, "acquire campaign lease");
    return (data ?? []).length === 1;
  }
  async releaseLease(campaignId: string, holder: string) {
    const { error } = await this.db.from("backtrack_campaigns").update({ lease_holder: null, lease_until: null }).eq("id", campaignId).eq("lease_holder", holder);
    fail(error, "release campaign lease");
  }
}
