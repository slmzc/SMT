import type { StoredTokenOverride, TokenOverrideStatus, TokenQualificationResult, TokenQualificationStatus } from "./token-qualification";

/** Web-standard UUID (no node: import, so the shared index stays bundle-safe for client components). */
const randomUUID = (): string => globalThis.crypto.randomUUID();

export interface StoredTokenQualification {
  id: string;
  tokenId: string;
  version: string;
  status: TokenQualificationStatus;
  checks: unknown[];
  reasons: string[];
  evaluatedAt: string;
}

/** In-memory qualification store for demo mode and tests. */
export class MemoryTokenQualificationRepository {
  private rows = new Map<string, StoredTokenQualification>();

  async record(tokenId: string, result: TokenQualificationResult, evaluatedAt: string): Promise<StoredTokenQualification> {
    const row: StoredTokenQualification = {
      id: randomUUID(),
      tokenId,
      version: result.version,
      status: result.status,
      checks: result.checks,
      reasons: result.reasons,
      evaluatedAt,
    };
    this.rows.set(row.id, row);
    return row;
  }

  async latest(tokenId: string): Promise<StoredTokenQualification | null> {
    return [...this.rows.values()]
      .filter((r) => r.tokenId === tokenId)
      .sort((a, b) => b.evaluatedAt.localeCompare(a.evaluatedAt))[0] ?? null;
  }

  private overrides: StoredTokenOverride[] = [];

  /** Adds an override (the previous active one is superseded, history is kept). */
  async setOverride(tokenId: string, status: TokenOverrideStatus, note: string, createdAt: string): Promise<StoredTokenOverride> {
    const computed = await this.latest(tokenId);
    const row: StoredTokenOverride = { id: randomUUID(), tokenId, status, note, computedStatus: computed?.status ?? null, createdAt, revokedAt: null };
    this.overrides.push(row);
    return row;
  }

  async latestOverride(tokenId: string): Promise<StoredTokenOverride | null> {
    return [...this.overrides].filter((o) => o.tokenId === tokenId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  }

  async listOverrides(tokenId: string): Promise<StoredTokenOverride[]> {
    return this.overrides.filter((o) => o.tokenId === tokenId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async revokeOverride(tokenId: string, revokedAt: string): Promise<boolean> {
    const cur = await this.latestOverride(tokenId);
    if (!cur || cur.revokedAt) return false;
    cur.revokedAt = revokedAt;
    return true;
  }

  async countByStatus(): Promise<Record<TokenQualificationStatus, number>> {
    const out = { pass: 0, fail: 0, unknown: 0 };
    for (const r of this.rows.values()) out[r.status] += 1;
    return out;
  }
}
