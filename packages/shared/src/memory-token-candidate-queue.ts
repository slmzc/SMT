import type { Chain } from "./types";
import type { EnqueueQualifiedTokenInput, TokenQueueItem, TokenQueueRepository, TokenQueueStatus } from "./token-candidate-queue";

/** Web-standard UUID (no node: import, so the shared index stays bundle-safe for client components). */
const randomUUID = (): string => globalThis.crypto.randomUUID();

export class MemoryTokenCandidateQueueRepository implements TokenQueueRepository {
  private rows = new Map<string, TokenQueueItem>();

  async enqueueQualifiedToken(input: EnqueueQualifiedTokenInput): Promise<{ queued: boolean }> {
    const existing = [...this.rows.values()].find((r) => r.tokenId === input.tokenId);
    const priority = Math.max(0, Math.min(10, Math.floor(input.priority ?? 1)));
    if (existing) {
      if (priority > existing.priority) existing.priority = priority;
      if (existing.status === "failed" || existing.status === "done") {
        existing.status = "queued";
        existing.lastError = null;
        existing.processedAt = null;
        existing.queuedAt = new Date().toISOString();
        return { queued: true };
      }
      return { queued: false };
    }
    const row: TokenQueueItem = {
      id: randomUUID(),
      tokenId: input.tokenId,
      chain: input.chain,
      address: input.address,
      status: "queued",
      attempts: 0,
      priority,
      lastError: null,
      queuedAt: new Date().toISOString(),
      processedAt: null,
    };
    this.rows.set(row.id, row);
    return { queued: true };
  }

  async claimNext(): Promise<TokenQueueItem | null> {
    const row = [...this.rows.values()]
      .filter((r) => r.status === "queued")
      .sort((a, b) => b.priority - a.priority || a.queuedAt.localeCompare(b.queuedAt))[0];
    if (!row) return null;
    row.status = "processing";
    row.attempts += 1;
    return row;
  }

  async complete(id: string): Promise<void> {
    const row = this.rows.get(id);
    if (row) {
      row.status = "done";
      row.processedAt = new Date().toISOString();
    }
  }

  async fail(id: string, error: string): Promise<void> {
    const row = this.rows.get(id);
    if (row) {
      row.status = "failed";
      row.lastError = error.slice(0, 500);
      row.processedAt = new Date().toISOString();
    }
  }

  async list(limit = 50): Promise<TokenQueueItem[]> {
    return [...this.rows.values()].sort((a, b) => b.queuedAt.localeCompare(a.queuedAt)).slice(0, limit);
  }

  async countByStatus(): Promise<Record<TokenQueueStatus, number>> {
    const out = { queued: 0, processing: 0, done: 0, failed: 0 };
    for (const r of this.rows.values()) out[r.status] += 1;
    return out;
  }
}
