import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { TokenIdentity, TokenIdentityRepository } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (r: Row): TokenIdentity => ({ mint: r.mint, symbol: r.symbol, name: r.name, logoUrl: r.logo_url, source: r.source, fetchedAt: r.fetched_at });

/** Supabase adapter for migration 0029. Unverified against a live project (SQL is tested on PGlite). */
export class SupabaseTokenIdentityRepository implements TokenIdentityRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async getMany(mints: readonly string[]) {
    const out: TokenIdentity[] = [];
    for (let i = 0; i < mints.length; i += 100) {
      const { data, error } = await this.db.from("token_identities").select("*").in("mint", mints.slice(i, i + 100));
      if (error) throw new Error(`read token_identities: ${error.message}`);
      out.push(...(data ?? []).map(read));
    }
    return out;
  }
  async upsertMany(items: readonly TokenIdentity[]) {
    const rows = items.map((t) => ({ mint: t.mint, symbol: t.symbol, name: t.name, logo_url: t.logoUrl, source: t.source, fetched_at: t.fetchedAt }));
    const { error } = await this.db.from("token_identities").upsert(rows);
    if (error) throw new Error(`save token_identities: ${error.message}`);
  }
  async search(text: string, limit = 20) {
    // Only characters that cannot change the PostgREST filter syntax or act as wildcards.
    const q = text.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/_/g, "\\_").trim();
    if (!q) return [];
    const { data, error } = await this.db.from("token_identities").select("*").or(`symbol.ilike."%${q}%",name.ilike."%${q}%"`).limit(limit);
    if (error) throw new Error(`search token_identities: ${error.message}`);
    return (data ?? []).map(read);
  }
}
