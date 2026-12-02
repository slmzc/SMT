import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { assertValidTokenSettings, type TokenQualificationSettingsHistoryRow, type TokenQualificationSettingsPatch, type TokenQualificationSettingsRepository } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** Supabase store for token-qualification threshold overrides. History is written first (append-only), then the current row. */
export class SupabaseTokenQualificationSettingsRepository implements TokenQualificationSettingsRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async get(): Promise<TokenQualificationSettingsPatch> {
    const { data, error } = await this.db.from("token_qualification_settings").select("overrides").eq("id", 1).maybeSingle();
    fail(error, "read token qualification settings");
    return ((data as Row | null)?.overrides ?? {}) as TokenQualificationSettingsPatch;
  }
  async save(values: TokenQualificationSettingsPatch, actor: string, now = new Date().toISOString()): Promise<void> {
    assertValidTokenSettings(values);
    const h = await this.db.from("token_qualification_settings_history").insert({ overrides: values, actor, created_at: now });
    fail(h.error, "audit token qualification settings");
    const { error } = await this.db.from("token_qualification_settings").upsert({ id: 1, overrides: values, updated_at: now, updated_by: actor });
    fail(error, "save token qualification settings");
  }
  async history(limit = 20): Promise<TokenQualificationSettingsHistoryRow[]> {
    const { data, error } = await this.db.from("token_qualification_settings_history").select("*").order("created_at", { ascending: false }).limit(limit);
    fail(error, "list token qualification settings history");
    return ((data ?? []) as Row[]).map((r) => ({ id: r.id, values: r.overrides ?? {}, actor: r.actor, createdAt: r.created_at }));
  }
}
