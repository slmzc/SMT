import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { StoredTokenOverride, TokenOverrideStatus, TokenQualificationResult, TokenQualificationStatus } from "@smia/shared";
import type { StoredTokenQualification } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toRow(r: Row): StoredTokenQualification {
  return { id: r.id, tokenId: r.token_id, version: r.version, status: r.status, checks: r.checks ?? [], reasons: r.reasons ?? [], evaluatedAt: r.evaluated_at };
}

function toOverride(r: Row): StoredTokenOverride {
  return { id: r.id, tokenId: r.token_id, status: r.status, note: r.note, computedStatus: r.computed_status ?? null, createdAt: r.created_at, revokedAt: r.revoked_at ?? null };
}

/** Supabase qualification store. Server-side service-role access only. */
export class SupabaseTokenQualificationRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async record(tokenId: string, result: TokenQualificationResult, evaluatedAt: string): Promise<StoredTokenQualification> {
    const { data, error } = await this.db.from("token_qualifications").insert({
      token_id: tokenId, version: result.version, status: result.status, checks: result.checks, reasons: result.reasons, evaluated_at: evaluatedAt,
    }).select("*").single();
    fail(error, "record token qualification");
    return toRow(data as Row);
  }
  async latest(tokenId: string): Promise<StoredTokenQualification | null> {
    const { data, error } = await this.db.from("token_qualifications").select("*").eq("token_id", tokenId).order("evaluated_at", { ascending: false }).limit(1).maybeSingle();
    fail(error, "latest token qualification");
    return data ? toRow(data as Row) : null;
  }
  async setOverride(tokenId: string, status: TokenOverrideStatus, note: string, createdAt: string): Promise<StoredTokenOverride> {
    const computed = await this.latest(tokenId);
    const { data, error } = await this.db.from("token_qualification_overrides").insert({
      token_id: tokenId, status, note, computed_status: computed?.status ?? null, created_at: createdAt,
    }).select("*").single();
    fail(error, "set token override");
    return toOverride(data as Row);
  }
  async latestOverride(tokenId: string): Promise<StoredTokenOverride | null> {
    const { data, error } = await this.db.from("token_qualification_overrides").select("*").eq("token_id", tokenId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    fail(error, "latest token override");
    return data ? toOverride(data as Row) : null;
  }
  async listOverrides(tokenId: string): Promise<StoredTokenOverride[]> {
    const { data, error } = await this.db.from("token_qualification_overrides").select("*").eq("token_id", tokenId).order("created_at", { ascending: false }).limit(50);
    fail(error, "list token overrides");
    return (data ?? []).map((r) => toOverride(r as Row));
  }
  async revokeOverride(tokenId: string, revokedAt: string): Promise<boolean> {
    const cur = await this.latestOverride(tokenId);
    if (!cur || cur.revokedAt) return false;
    const { error } = await this.db.from("token_qualification_overrides").update({ revoked_at: revokedAt }).eq("id", cur.id);
    fail(error, "revoke token override");
    return true;
  }
  async countByStatus(): Promise<Record<TokenQualificationStatus, number>> {
    const out = { pass: 0, fail: 0, unknown: 0 };
    for (const status of ["pass", "fail", "unknown"] as const) {
      const { count, error } = await this.db.from("token_qualifications").select("id", { count: "exact", head: true }).eq("status", status);
      fail(error, `count ${status} qualifications`);
      out[status] = count ?? 0;
    }
    return out;
  }
}
