import type { ExtractionProgress, ExtractionProgressRepository } from "./extraction-progress";

export class MemoryExtractionProgressRepository implements ExtractionProgressRepository {
  private rows = new Map<string, ExtractionProgress>();

  async get(tokenId: string) {
    const r = this.rows.get(tokenId);
    return r ? { ...r } : null;
  }

  async save(progress: ExtractionProgress) {
    this.rows.set(progress.tokenId, { ...progress });
  }

  async listResumable(limit = 1) {
    return [...this.rows.values()]
      .filter((r) => r.status === "in_progress")
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.tokenId.localeCompare(b.tokenId))
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
}
