import { NextResponse } from "next/server";
import { getConfig, getRepository } from "@/lib/repository";
import { SupabaseWalletRepository } from "@/lib/supabase-repository";
import { PRODUCT, getVersion } from "@/lib/version";
import { providerHealthReport, todayUtc } from "@/lib/provider-registry";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

type Check = { status: "ok" | "skipped" | "error"; latencyMs?: number; detail?: string };

/** Public (no auth) liveness + database check. Exposes no secrets or data. */
export async function GET() {
  let cfg;
  try {
    cfg = getConfig();
  } catch (e) {
    return NextResponse.json({ status: "error", error: e instanceof Error ? e.message : "invalid configuration" }, { status: 503 });
  }
  const database: Check = { status: "skipped", detail: cfg.mode === "demo" ? "demo mode: in-memory synthetic data" : "not configured" };
  if (cfg.mode === "live") {
    const t0 = Date.now();
    try {
      const repo = await getRepository();
      if (repo instanceof SupabaseWalletRepository) await repo.ping();
      database.status = "ok";
      database.detail = undefined;
    } catch (e) {
      database.status = "error";
      database.detail = "database schema check failed (tables/view/function) — see server logs";
      logger.error("health: database check failed", { error: e instanceof Error ? e.message : String(e) });
    }
    database.latencyMs = Date.now() - t0;
  }
  // Provider health is informational: a failing provider is reported, but never makes liveness fail or throws.
  let usedToday: number | null = null;
  if (cfg.mode === "live") {
    try {
      usedToday = await (await getRepository()).getProviderUsage("helius", todayUtc());
    } catch {
      usedToday = null;
    }
  }
  // Public endpoint: keep counts and status, drop free-text error messages.
  const full = providerHealthReport(cfg, usedToday);
  const providers = { ...full, capabilities: full.capabilities.map((c) => ({ ...c, stats: c.stats.map((s) => ({ ...s, lastError: null })) })) };
  const healthy = database.status !== "error" && cfg.mode !== "unconfigured";
  const v = getVersion();
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", product: PRODUCT, ...v, env: cfg.env, mode: cfg.mode, time: new Date().toISOString(), checks: { database, providers } },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
