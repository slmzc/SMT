import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  TOKEN_INTAKE_REASON,
  type ResolvedTokenIdentity,
  type TokenIntakeEvent,
  type TokenIntakeInput,
  type TokenIntakeRepository,
  type TokenIntakeResult,
  type TokenPage,
  type TokenQuery,
  type TokenRecord,
} from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toToken(r: Row): TokenRecord {
  return {
    id: r.id,
    chain: r.chain,
    address: r.address,
    symbol: r.symbol ?? null,
    name: r.name ?? null,
    decimals: r.decimals ?? null,
    logoUrl: r.logo_url ?? null,
    description: r.description ?? null,
    tags: r.tags ?? [],
    status: r.status,
    source: r.source,
    intakeCount: Number(r.intake_count ?? 1),
    metadata: r.metadata ?? {},
    groupId: r.group_id ?? null,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toEvent(r: Row): TokenIntakeEvent {
  return {
    id: r.id,
    tokenId: r.token_id,
    source: r.source,
    reason: r.reason,
    dedupeKey: r.dedupe_key,
    actor: r.actor,
    seenAt: r.seen_at,
    metadata: r.metadata ?? {},
  };
}

/** Supabase/Postgres token registry. Server-side service-role access only; RLS denies client roles. */
export class SupabaseTokenRepository implements TokenIntakeRepository {
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async applyResolvedIdentity(tokenId: string, identity: ResolvedTokenIdentity): Promise<TokenRecord | null> {
    const { data: existing, error } = await this.db.from("tokens").select("*").eq("id", tokenId).maybeSingle();
    fail(error, "find token");
    if (!existing) return null;
    const patch: Row = {};
    if (!existing.name && identity.name) patch.name = identity.name;
    if (!existing.symbol && identity.symbol) patch.symbol = identity.symbol;
    if (existing.decimals === null && identity.decimals !== undefined) patch.decimals = identity.decimals;
    if (!existing.logo_url && identity.logoUrl) patch.logo_url = identity.logoUrl;
    if (!existing.description && identity.description) patch.description = identity.description;
    if (Object.keys(patch).length === 0) return toToken(existing as Row);
    patch.updated_at = new Date().toISOString();
    const { data, error: upError } = await this.db.from("tokens").update(patch).eq("id", tokenId).select("*").single();
    fail(upError, "apply token identity");
    return toToken(data as Row);
  }

  async intakeToken(input: TokenIntakeInput): Promise<TokenIntakeResult> {
    const now = input.seenAt ?? new Date().toISOString();
    const { data: existing, error: findError } = await this.db
      .from("tokens")
      .select("*")
      .eq("chain", input.chain)
      .eq("address", input.address)
      .maybeSingle();
    fail(findError, "find token");
    let token: TokenRecord;
    let created = false;
    if (!existing) {
      const { data, error } = await this.db
        .from("tokens")
        .insert({
          chain: input.chain,
          address: input.address,
          symbol: input.symbol ?? null,
          name: input.name ?? null,
          decimals: input.decimals ?? null,
          status: "active",
          source: input.source ?? "manual",
          intake_count: 1,
          metadata: input.metadata ?? {},
          first_seen_at: now,
          last_seen_at: now,
        })
        .select("*")
        .single();
      fail(error, "create token");
      token = toToken(data as Row);
      created = true;
    } else {
      const patch: Row = { intake_count: Number(existing.intake_count ?? 1) + 1, last_seen_at: now, updated_at: now };
      if (input.symbol) patch.symbol = input.symbol;
      if (input.name) patch.name = input.name;
      if (input.decimals !== undefined) patch.decimals = input.decimals;
      if (input.metadata) patch.metadata = { ...(existing.metadata ?? {}), ...input.metadata };
      const { data, error } = await this.db.from("tokens").update(patch).eq("id", existing.id).select("*").single();
      fail(error, "update token");
      token = toToken(data as Row);
    }
    const dedupeKey = input.dedupeKey ?? `${input.source ?? "manual"}|${input.reason ?? TOKEN_INTAKE_REASON}`;
    const { error: eventError } = await this.db.from("token_intake_events").upsert(
      {
        token_id: token.id,
        source: input.source ?? "manual",
        reason: input.reason ?? TOKEN_INTAKE_REASON,
        dedupe_key: dedupeKey,
        actor: input.actor ?? "user",
        seen_at: now,
        metadata: input.metadata ?? {},
      },
      { onConflict: "token_id,source,dedupe_key", ignoreDuplicates: true },
    );
    fail(eventError, "record token intake");
    const { count, error: countError } = await this.db
      .from("token_intake_events")
      .select("id", { count: "exact", head: true })
      .eq("token_id", token.id)
      .eq("source", input.source ?? "manual")
      .eq("dedupe_key", dedupeKey);
    fail(countError, "count token intake");
    return { token, tokenCreated: created, eventAdded: Boolean(count) };
  }

  async getToken(id: string): Promise<TokenRecord | null> {
    const { data, error } = await this.db.from("tokens").select("*").eq("id", id).maybeSingle();
    fail(error, "get token");
    return data ? toToken(data as Row) : null;
  }

  async removeToken(id: string): Promise<"removed" | "in_use" | "not_found"> {
    const { data, error } = await this.db.from("tokens").delete().eq("id", id).select("id");
    // 23503 = a foreign key without cascade (campaign evidence).
    if (error?.code === "23503") return "in_use";
    fail(error, "remove token");
    return data?.length ? "removed" : "not_found";
  }

  async listTokens(query: TokenQuery = {}): Promise<TokenPage> {
    const pageSize = Math.min(Math.max(1, query.pageSize ?? 25), 100);
    const page = Math.max(1, query.page ?? 1);
    let q = this.db.from("tokens").select("*", { count: "exact" });
    if (query.chain) q = q.eq("chain", query.chain);
    if (query.status && query.status !== "all") q = q.eq("status", query.status);
    const text = query.q?.replace(/[^A-Za-z0-9 _:.\-]/g, "").trim();
    if (text) q = q.or(`address.ilike.%${text}%,symbol.ilike.%${text}%,name.ilike.%${text}%`);
    q = q.order("last_seen_at", { ascending: false }).order("id");
    const from = (page - 1) * pageSize;
    const { data, error, count } = await q.range(from, from + pageSize - 1);
    fail(error, "list tokens");
    return {
      items: ((data ?? []) as Row[]).map(toToken),
      total: count ?? 0,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil((count ?? 0) / pageSize)),
    };
  }

  async listIntakeEvents(tokenId: string, limit = 50): Promise<TokenIntakeEvent[]> {
    const { data, error } = await this.db
      .from("token_intake_events")
      .select("*")
      .eq("token_id", tokenId)
      .order("seen_at", { ascending: false })
      .limit(limit);
    fail(error, "list token intake events");
    return ((data ?? []) as Row[]).map(toEvent);
  }
}
