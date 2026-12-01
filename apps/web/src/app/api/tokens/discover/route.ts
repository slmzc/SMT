import { runTokenDiscovery } from "@/lib/token-discovery";
import { getConfig } from "@/lib/repository";
import { TICK_SECRET_HEADER, secretsMatch } from "@/lib/tick";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Scheduled/manual automatic token discovery. Uses the same cron-secret contract as the discovery tick. */
export async function POST(req: Request) {
  let cfg;
  try {
    cfg = getConfig();
  } catch {
    return new Response(null, { status: 503 });
  }
  if (!cfg.cronSecret) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  const supplied = req.headers.get(TICK_SECRET_HEADER) ?? "";
  if (!supplied || !secretsMatch(supplied, cfg.cronSecret)) {
    return new Response(JSON.stringify({ ok: false }), { status: 401, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
  try {
    const res = await runTokenDiscovery();
    return new Response(JSON.stringify({ ok: true, provider: res.provider, considered: res.considered, created: res.created, updated: res.updated, invalid: res.invalid }), {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch (e) {
    logger.error("token discovery failed", { error: e instanceof Error ? e.message : String(e) });
    return new Response(JSON.stringify({ ok: false }), { status: 500, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
}
