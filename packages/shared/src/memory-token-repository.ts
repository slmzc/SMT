import type { Chain } from "./types";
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
} from "./token-intake";

/** Web-standard UUID (no node: import, so the shared index stays bundle-safe for client components). */
const randomUUID = (): string => globalThis.crypto.randomUUID();

/** In-memory token registry for demo mode and tests. Never mixes synthetic tokens into a live database. */
export class MemoryTokenRepository implements TokenIntakeRepository {
  private tokens = new Map<string, TokenRecord>();
  private events = new Map<string, TokenIntakeEvent>();

  async intakeToken(input: TokenIntakeInput): Promise<TokenIntakeResult> {
    const now = input.seenAt ?? new Date().toISOString();
    const key = `${input.chain}|${input.address}`;
    let token = this.tokens.get(key);
    let created = false;
    if (!token) {
      created = true;
      token = {
        id: randomUUID(),
        chain: input.chain,
        address: input.address,
        symbol: input.symbol ?? null,
        name: input.name ?? null,
        decimals: input.decimals ?? null,
        logoUrl: null,
        description: null,
        tags: [],
        status: "active",
        source: input.source ?? "manual",
        intakeCount: 1,
        metadata: input.metadata ?? {},
        groupId: null,
        firstSeenAt: now,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      };
      this.tokens.set(key, token);
    } else {
      token.intakeCount += 1;
      token.lastSeenAt = now;
      token.updatedAt = now;
      if (input.symbol) token.symbol = input.symbol;
      if (input.name) token.name = input.name;
      if (input.decimals !== undefined) token.decimals = input.decimals;
      if (input.metadata) token.metadata = { ...token.metadata, ...input.metadata };
    }
    const dedupeKey = input.dedupeKey ?? `${input.source ?? "manual"}|${input.reason ?? TOKEN_INTAKE_REASON}`;
    const eventKey = `${token.id}|${input.source ?? "manual"}|${dedupeKey}`;
    let eventAdded = false;
    if (!this.events.has(eventKey)) {
      eventAdded = true;
      this.events.set(eventKey, {
        id: randomUUID(),
        tokenId: token.id,
        source: input.source ?? "manual",
        reason: input.reason ?? TOKEN_INTAKE_REASON,
        dedupeKey,
        actor: input.actor ?? "user",
        seenAt: now,
        metadata: input.metadata ?? {},
      });
    }
    return { token, tokenCreated: created, eventAdded };
  }

  async applyResolvedIdentity(tokenId: string, identity: ResolvedTokenIdentity): Promise<TokenRecord | null> {
    const token = [...this.tokens.values()].find((t) => t.id === tokenId);
    if (!token) return null;
    if (!token.name && identity.name) token.name = identity.name;
    if (!token.symbol && identity.symbol) token.symbol = identity.symbol;
    if (token.decimals === null && identity.decimals !== undefined) token.decimals = identity.decimals;
    if (!token.logoUrl && identity.logoUrl) token.logoUrl = identity.logoUrl;
    if (!token.description && identity.description) token.description = identity.description;
    token.updatedAt = new Date().toISOString();
    return token;
  }

  async getToken(id: string): Promise<TokenRecord | null> {
    return [...this.tokens.values()].find((t) => t.id === id) ?? null;
  }

  async removeToken(id: string): Promise<"removed" | "in_use" | "not_found"> {
    const found = [...this.tokens.entries()].find(([, t]) => t.id === id);
    if (!found) return "not_found";
    this.tokens.delete(found[0]);
    for (const [key, e] of this.events) if (e.tokenId === id) this.events.delete(key);
    return "removed";
  }

  async listTokens(query: TokenQuery = {}): Promise<TokenPage> {
    const pageSize = Math.min(Math.max(1, query.pageSize ?? 25), 100);
    const page = Math.max(1, query.page ?? 1);
    let items = [...this.tokens.values()];
    if (query.chain) items = items.filter((t) => t.chain === query.chain);
    if (query.status && query.status !== "all") items = items.filter((t) => t.status === query.status);
    const q = query.q?.trim().toLowerCase();
    if (q) items = items.filter((t) => [t.address, t.symbol, t.name].some((v) => v?.toLowerCase().includes(q)));
    items.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
    const total = items.length;
    const start = (page - 1) * pageSize;
    return { items: items.slice(start, start + pageSize), total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async listIntakeEvents(tokenId: string, limit = 50): Promise<TokenIntakeEvent[]> {
    return [...this.events.values()]
      .filter((e) => e.tokenId === tokenId)
      .sort((a, b) => b.seenAt.localeCompare(a.seenAt))
      .slice(0, limit);
  }
}
