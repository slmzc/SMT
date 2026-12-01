import { NextResponse } from "next/server";
import { getConfig, getRepository } from "@/lib/repository";
import { SupabaseWalletRepository } from "@/lib/supabase-repository";
import { PRODUCT, getVersion } from "@/lib/version";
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
  const providers = {
    tokenMetadata: { selected: cfg.tokenMetadataProvider, available: cfg.mode === "live" && Boolean(cfg.heliusKey) },
    marketLiquidity: { selected: cfg.marketProvider, available: cfg.marketProvider !== "none" },
    walletBalance: { selected: cfg.walletBalanceProvider, available: cfg.mode === "live" && Boolean(cfg.heliusKey) },
    labels: { selected: cfg.labelProvider, available: false },
    cache: { ttlSeconds: cfg.cacheTtlSeconds, maxEntries: cfg.cacheMaxEntries },
  };
  const healthy = database.status !== "error" && cfg.mode !== "unconfigured";
  const v = getVersion();
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", product: PRODUCT, ...v, env: cfg.env, mode: cfg.mode, time: new Date().toISOString(), checks: { database, providers } },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
