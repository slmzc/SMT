import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { TokenGroup, TokenGroupMember, TokenGroupRepository, TokenGroupWithMembers } from "@smia/shared";
import type { Chain } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toGroup(r: Row): TokenGroup {
  return {
    id: r.id,
    symbol: r.symbol,
    name: r.name ?? null,
    logoUrl: r.logo_url ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toMember(r: Row): TokenGroupMember {
  return {
    tokenId: r.id,
    chain: r.chain as Chain,
    address: r.address,
    symbol: r.symbol ?? null,
    name: r.name ?? null,
    logoUrl: r.logo_url ?? null,
  };
}

export class SupabaseTokenGroupRepository implements TokenGroupRepository {
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async createGroup(symbol: string, name: string | null, logoUrl: string | null): Promise<TokenGroup> {
    const { data, error } = await this.db
      .from("token_groups")
      .insert({ symbol, name, logo_url: logoUrl })
      .select("*")
      .single();
    fail(error, "create token group");
    return toGroup(data as Row);
  }

  async getGroup(id: string): Promise<TokenGroupWithMembers | null> {
    const { data, error } = await this.db.from("token_groups").select("*").eq("id", id).maybeSingle();
    fail(error, "get token group");
    if (!data) return null;
    const { data: members, error: mErr } = await this.db
      .from("tokens")
      .select("id, chain, address, symbol, name, logo_url")
      .eq("group_id", id)
      .order("chain");
    fail(mErr, "get group members");
    return { ...toGroup(data as Row), members: (members ?? []).map(toMember) };
  }

  async addToGroup(groupId: string, tokenId: string): Promise<void> {
    const { error } = await this.db.from("tokens").update({ group_id: groupId, updated_at: new Date().toISOString() }).eq("id", tokenId);
    fail(error, "add token to group");
  }

  async removeFromGroup(tokenId: string): Promise<void> {
    const { error } = await this.db.from("tokens").update({ group_id: null, updated_at: new Date().toISOString() }).eq("id", tokenId);
    fail(error, "remove token from group");
  }

  async listGroups(): Promise<TokenGroupWithMembers[]> {
    const { data, error } = await this.db.from("token_groups").select("*").order("symbol");
    fail(error, "list token groups");
    if (!data || data.length === 0) return [];
    const groupIds = data.map((g: Row) => g.id);
    const { data: allMembers, error: mErr } = await this.db
      .from("tokens")
      .select("id, chain, address, symbol, name, logo_url, group_id")
      .in("group_id", groupIds)
      .order("chain");
    fail(mErr, "list group members");
    const memberMap = new Map<string, TokenGroupMember[]>();
    for (const m of allMembers ?? []) {
      const gid = (m as Row).group_id;
      if (!memberMap.has(gid)) memberMap.set(gid, []);
      memberMap.get(gid)!.push(toMember(m as Row));
    }
    return data.map((g: Row) => ({ ...toGroup(g), members: memberMap.get(g.id) ?? [] }));
  }

  async findGroupByToken(tokenId: string): Promise<TokenGroupWithMembers | null> {
    const { data, error } = await this.db.from("tokens").select("group_id").eq("id", tokenId).maybeSingle();
    fail(error, "find group by token");
    if (!data || !data.group_id) return null;
    return this.getGroup(data.group_id);
  }

  async deleteGroup(id: string): Promise<void> {
    // Set all members' group_id to null first (the FK has ON DELETE SET NULL, but be explicit)
    const { error: clearErr } = await this.db.from("tokens").update({ group_id: null }).eq("group_id", id);
    fail(clearErr, "clear group members");
    const { error } = await this.db.from("token_groups").delete().eq("id", id);
    fail(error, "delete token group");
  }
}
