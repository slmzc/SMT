import { getConfig } from "@/lib/repository";
import { recomputeSignals } from "@/lib/signals";
import { TICK_SECRET_HEADER, secretsMatch } from "@/lib/tick";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Scheduled signal recalculation (SMR-M13). No provider calls. Same auth as the other ticks: unset secret => 404. */
export async function POST(req: Request) {
  let cfg;
  try {
    cfg = getConfig();
  } catch {
    return new Response(null, { status: 503 });
  }
  if (!cfg.cronSecret) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  const supplied = req.headers.get(TICK_SECRET_HEADER) ?? "";
  if (!supplied || !secretsMatch(supplied, cfg.cronSecret)) return json({ ok: false }, 401);
  try {
    const r = await recomputeSignals();
    return json({ ok: true, ...r }, 200);
  } catch (e) {
    logger.error("signal tick failed", { error: e instanceof Error ? e.message : String(e) });
    return json({ ok: false }, 500);
  }
}
