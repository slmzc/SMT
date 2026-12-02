import type { BacktrackCampaign, BacktrackRepository, BacktrackSettings, BacktrackSourceToken, BacktrackTokenItem, BacktrackWalletItem } from "./backtrack";

const copy = <T>(v: T): T => structuredClone(v);

export class MemoryBacktrackRepository implements BacktrackRepository {
  private campaigns = new Map<string, BacktrackCampaign>();
  private tokens = new Map<string, BacktrackTokenItem[]>();
  private wallets = new Map<string, BacktrackWalletItem[]>();
  private leases = new Map<string, { holder: string; until: string }>();

  async create(input: { name: string; settings: BacktrackSettings; tokens: BacktrackSourceToken[] }) {
    const now = new Date().toISOString();
    const c: BacktrackCampaign = {
      id: globalThis.crypto.randomUUID(), name: input.name, status: "draft", phase: "extract", settings: copy(input.settings),
      apiCallsUsed: 0, belowMinimum: 0, overCap: 0, note: null, createdAt: now, updatedAt: now,
    };
    this.campaigns.set(c.id, c);
    this.tokens.set(c.id, input.tokens.map((t) => ({ ...t, campaignId: c.id, status: "pending", attempts: 0, pagesUsed: 0, buyersFound: 0, launchReached: false, note: null })));
    this.wallets.set(c.id, []);
    return copy(c);
  }
  async get(id: string) {
    const c = this.campaigns.get(id);
    return c ? copy(c) : null;
  }
  async list(limit = 20) {
    return [...this.campaigns.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(copy);
  }
  async save(campaign: BacktrackCampaign) {
    this.campaigns.set(campaign.id, copy(campaign));
  }
  async listTokens(id: string) {
    return copy(this.tokens.get(id) ?? []);
  }
  async saveToken(item: BacktrackTokenItem) {
    this.tokens.set(item.campaignId, (this.tokens.get(item.campaignId) ?? []).map((t) => (t.tokenId === item.tokenId ? copy(item) : t)));
  }
  async listWallets(id: string) {
    return copy(this.wallets.get(id) ?? []);
  }
  async addWallets(items: readonly BacktrackWalletItem[]) {
    for (const item of items) {
      const list = this.wallets.get(item.campaignId) ?? [];
      if (!list.some((w) => w.address === item.address)) list.push(copy(item));
      this.wallets.set(item.campaignId, list);
    }
  }
  async saveWallet(item: BacktrackWalletItem) {
    this.wallets.set(item.campaignId, (this.wallets.get(item.campaignId) ?? []).map((w) => (w.address === item.address ? copy(item) : w)));
  }
  async acquireLease(id: string, holder: string, nowIso: string, untilIso: string) {
    const cur = this.leases.get(id);
    if (cur && cur.until > nowIso) return false;
    this.leases.set(id, { holder, until: untilIso });
    return true;
  }
  async releaseLease(id: string, holder: string) {
    if (this.leases.get(id)?.holder === holder) this.leases.delete(id);
  }
}
