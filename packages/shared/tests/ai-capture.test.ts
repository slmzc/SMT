import { describe, it, expect, beforeEach } from "vitest";
import { MemoryAiCaptureRepository } from "../src/memory-ai-capture";
import type { CaptureSource, CaptureEntry } from "../src/ai-capture";

describe("MemoryAiCaptureRepository", () => {
  let repo: MemoryAiCaptureRepository;

  beforeEach(() => {
    repo = new MemoryAiCaptureRepository();
  });

  it("creates and lists sources", async () => {
    const src = await repo.createSource({
      name: "Whale Tracker",
      sourceType: "on_chain",
      config: { chains: ["solana"], watchWhales: true },
      scheduleCron: "*/30 * * * *",
      enabled: true,
    });
    expect(src.id).toBeTruthy();
    expect(src.name).toBe("Whale Tracker");
    const list = await repo.listSources();
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(src.id);
  });

  it("gets a source by id", async () => {
    const src = await repo.createSource({
      name: "News Feed",
      sourceType: "news",
      config: { topics: ["bitcoin"] },
      scheduleCron: null,
      enabled: false,
    });
    const got = await repo.getSource(src.id);
    expect(got?.name).toBe("News Feed");
    expect(await repo.getSource("nope")).toBeNull();
  });

  it("updates a source", async () => {
    const src = await repo.createSource({
      name: "Old Name",
      sourceType: "market",
      config: { tokens: ["BTC"] },
      scheduleCron: null,
      enabled: false,
    });
    await repo.updateSource(src.id, { name: "New Name", enabled: true });
    const got = await repo.getSource(src.id);
    expect(got?.name).toBe("New Name");
    expect(got?.enabled).toBe(true);
  });

  it("deletes a source and its captures", async () => {
    const src = await repo.createSource({
      name: "X",
      sourceType: "social",
      config: { keywords: ["crypto"], platforms: ["twitter"] },
      scheduleCron: null,
      enabled: true,
    });
    await repo.createCapture({
      sourceId: src.id,
      capturedAt: new Date().toISOString(),
      rawData: { text: "hello" },
      aiSummary: null,
      aiTags: [],
      aiScore: null,
      status: "pending",
      metadata: {},
    });
    expect(await repo.listCaptures({})).toHaveLength(1);
    await repo.deleteSource(src.id);
    expect(await repo.listSources()).toHaveLength(0);
    expect(await repo.listCaptures({})).toHaveLength(0);
  });

  it("marks a source run", async () => {
    const src = await repo.createSource({
      name: "T",
      sourceType: "on_chain",
      config: { chains: [] },
      scheduleCron: null,
      enabled: true,
    });
    expect(src.lastRunAt).toBeNull();
    const now = new Date().toISOString();
    await repo.markSourceRun(src.id, now);
    const got = await repo.getSource(src.id);
    expect(got?.lastRunAt).toBe(now);
  });

  it("creates captures and filters by source/status", async () => {
    const s1 = await repo.createSource({ name: "A", sourceType: "on_chain", config: { chains: [] }, scheduleCron: null, enabled: true });
    const s2 = await repo.createSource({ name: "B", sourceType: "market", config: { tokens: [] }, scheduleCron: null, enabled: true });

    await repo.createCapture({ sourceId: s1.id, capturedAt: new Date().toISOString(), rawData: {}, aiSummary: "whale moved 1M", aiTags: ["whale"], aiScore: 0.9, status: "analyzed", metadata: {} });
    await repo.createCapture({ sourceId: s2.id, capturedAt: new Date().toISOString(), rawData: {}, aiSummary: null, aiTags: [], aiScore: null, status: "pending", metadata: {} });
    await repo.createCapture({ sourceId: s1.id, capturedAt: new Date().toISOString(), rawData: {}, aiSummary: "small tx", aiTags: [], aiScore: 0.2, status: "dismissed", metadata: {} });

    expect(await repo.listCaptures({})).toHaveLength(3);
    expect(await repo.listCaptures({ sourceId: s1.id })).toHaveLength(2);
    expect(await repo.listCaptures({ status: "pending" })).toHaveLength(1);
    expect(await repo.listCaptures({ limit: 1 })).toHaveLength(1);
  });

  it("updates capture status", async () => {
    const src = await repo.createSource({ name: "X", sourceType: "on_chain", config: { chains: [] }, scheduleCron: null, enabled: true });
    const cap = await repo.createCapture({ sourceId: src.id, capturedAt: new Date().toISOString(), rawData: { x: 1 }, aiSummary: null, aiTags: [], aiScore: null, status: "pending", metadata: {} });
    await repo.updateCaptureStatus(cap.id, "starred");
    const list = await repo.listCaptures({});
    expect(list[0]!.status).toBe("starred");
  });

  it("computes stats", async () => {
    const s1 = await repo.createSource({ name: "A", sourceType: "on_chain", config: { chains: [] }, scheduleCron: null, enabled: true });
    const s2 = await repo.createSource({ name: "B", sourceType: "market", config: { tokens: [] }, scheduleCron: null, enabled: false });
    await repo.createCapture({ sourceId: s1.id, capturedAt: new Date().toISOString(), rawData: {}, aiSummary: null, aiTags: [], aiScore: null, status: "pending", metadata: {} });
    await repo.createCapture({ sourceId: s1.id, capturedAt: new Date().toISOString(), rawData: {}, aiSummary: "done", aiTags: [], aiScore: 0.5, status: "starred", metadata: {} });

    const stats = await repo.getStats();
    expect(stats.totalSources).toBe(2);
    expect(stats.activeSources).toBe(1);
    expect(stats.totalCaptures).toBe(2);
    expect(stats.pendingCaptures).toBe(1);
    expect(stats.starredCaptures).toBe(1);
    expect(stats.capturesLast24h).toBe(2);
  });
});
