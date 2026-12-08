"use server";

import type { ActionState } from "@/components/action-form";
import { getAiCaptureRepository } from "@/lib/repository";
import type { CaptureSourceType, CaptureConfig, CaptureStatus } from "@smia/shared";

export async function createSourceAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  const name = (fd.get("name") as string)?.trim();
  const sourceType = fd.get("sourceType") as CaptureSourceType;
  const configRaw = fd.get("config") as string;
  const cron = (fd.get("cron") as string)?.trim() || null;
  if (!name) return { ok: false, message: "Name is required", at: Date.now() };
  if (!sourceType) return { ok: false, message: "Source type is required", at: Date.now() };
  let config: CaptureConfig;
  try { config = JSON.parse(configRaw || "{}"); } catch { return { ok: false, message: "Invalid config JSON", at: Date.now() }; }
  const repo = getAiCaptureRepository();
  await repo.createSource({ name, sourceType, config, scheduleCron: cron, enabled: false });
  return { ok: true, message: `Source "${name}" created`, at: Date.now() };
}

export async function toggleSourceAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  const id = fd.get("id") as string;
  const enable = fd.get("enable") === "true";
  const repo = getAiCaptureRepository();
  await repo.updateSource(id, { enabled: enable });
  return { ok: true, message: enable ? "Source enabled" : "Source disabled", at: Date.now() };
}

export async function deleteSourceAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  const id = fd.get("id") as string;
  const repo = getAiCaptureRepository();
  await repo.deleteSource(id);
  return { ok: true, message: "Source deleted", at: Date.now() };
}

export async function addPresetAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  const { CAPTURE_PRESETS } = await import("@smia/shared");
  const presetKey = fd.get("preset") as string;
  const preset = CAPTURE_PRESETS[presetKey];
  if (!preset) return { ok: false, message: "Unknown preset", at: Date.now() };
  const repo = getAiCaptureRepository();
  await repo.createSource({ name: preset.name, sourceType: preset.sourceType, config: preset.config, scheduleCron: preset.cron, enabled: false });
  return { ok: true, message: `Preset "${preset.name}" added`, at: Date.now() };
}

export async function updateCaptureStatusAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  const id = fd.get("id") as string;
  const status = fd.get("status") as CaptureStatus;
  const repo = getAiCaptureRepository();
  await repo.updateCaptureStatus(id, status);
  return { ok: true, message: `Marked as ${status}`, at: Date.now() };
}

export async function runCaptureAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  const sourceId = fd.get("sourceId") as string;
  const repo = getAiCaptureRepository();
  const src = await repo.getSource(sourceId);
  if (!src) return { ok: false, message: "Source not found", at: Date.now() };

  // Simulate a capture — in production this would actually fetch from the configured source
  const now = new Date().toISOString();
  await repo.createCapture({
    sourceId,
    capturedAt: now,
    rawData: { _synthetic: true, source: src.name, type: src.sourceType, timestamp: now },
    aiSummary: `[Synthetic] Simulated capture from "${src.name}". In production, this would fetch real data from the configured ${src.sourceType} source and pass it through AI for analysis.`,
    aiTags: ["synthetic", src.sourceType],
    aiScore: 0.5,
    status: "analyzed",
    metadata: { mode: "demo" },
  });
  await repo.markSourceRun(sourceId, now);
  return { ok: true, message: `Captured from "${src.name}"`, at: Date.now() };
}
