import type { AiCaptureRepository, CaptureSource, CaptureEntry, CaptureStatus, CaptureStats } from "./ai-capture";

/** In-memory (demo mode) implementation of AiCaptureRepository. */
export class MemoryAiCaptureRepository implements AiCaptureRepository {
  private sources = new Map<string, CaptureSource>();
  private captures = new Map<string, CaptureEntry>();
  private nextId = 1;

  async listSources(): Promise<CaptureSource[]> {
    return [...this.sources.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getSource(id: string): Promise<CaptureSource | null> {
    return this.sources.get(id) ?? null;
  }

  async createSource(src: Omit<CaptureSource, "id" | "createdAt" | "lastRunAt" | "nextRunAt">): Promise<CaptureSource> {
    const s: CaptureSource = {
      id: `csrc_${this.nextId++}`,
      name: src.name,
      sourceType: src.sourceType,
      config: src.config,
      scheduleCron: src.scheduleCron,
      enabled: src.enabled,
      lastRunAt: null,
      nextRunAt: null,
      createdAt: new Date().toISOString(),
    };
    this.sources.set(s.id, s);
    return s;
  }

  async updateSource(id: string, patch: Partial<Pick<CaptureSource, "name" | "config" | "scheduleCron" | "enabled">>): Promise<void> {
    const cur = this.sources.get(id);
    if (!cur) return;
    this.sources.set(id, {
      ...cur,
      name: patch.name ?? cur.name,
      config: patch.config ?? cur.config,
      scheduleCron: patch.scheduleCron !== undefined ? patch.scheduleCron : cur.scheduleCron,
      enabled: patch.enabled ?? cur.enabled,
    });
  }

  async deleteSource(id: string): Promise<void> {
    this.sources.delete(id);
    for (const [cid, c] of this.captures) {
      if (c.sourceId === id) this.captures.delete(cid);
    }
  }

  async markSourceRun(id: string, ranAt: string): Promise<void> {
    const cur = this.sources.get(id);
    if (!cur) return;
    this.sources.set(id, { ...cur, lastRunAt: ranAt });
  }

  async listCaptures(opts: { sourceId?: string; status?: CaptureStatus; limit?: number; offset?: number }): Promise<CaptureEntry[]> {
    let list = [...this.captures.values()];
    if (opts.sourceId) list = list.filter((c) => c.sourceId === opts.sourceId);
    if (opts.status) list = list.filter((c) => c.status === opts.status);
    list.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
    const off = opts.offset ?? 0;
    return list.slice(off, off + (opts.limit ?? 50));
  }

  async createCapture(entry: Omit<CaptureEntry, "id">): Promise<CaptureEntry> {
    const e: CaptureEntry = {
      id: `cap_${this.nextId++}`,
      sourceId: entry.sourceId,
      capturedAt: entry.capturedAt,
      rawData: entry.rawData,
      aiSummary: entry.aiSummary,
      aiTags: entry.aiTags,
      aiScore: entry.aiScore,
      status: entry.status,
      metadata: entry.metadata,
    };
    this.captures.set(e.id, e);
    return e;
  }

  async updateCaptureStatus(id: string, status: CaptureStatus): Promise<void> {
    const cur = this.captures.get(id);
    if (!cur) return;
    this.captures.set(id, { ...cur, status });
  }

  async getStats(): Promise<CaptureStats> {
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const caps = [...this.captures.values()];
    const srcs = [...this.sources.values()];
    return {
      totalSources: srcs.length,
      activeSources: srcs.filter((s) => s.enabled).length,
      totalCaptures: caps.length,
      pendingCaptures: caps.filter((c) => c.status === "pending").length,
      starredCaptures: caps.filter((c) => c.status === "starred").length,
      capturesLast24h: caps.filter((c) => now - new Date(c.capturedAt).getTime() < day).length,
    };
  }
}
