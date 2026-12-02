import { getRepository, getConfig } from "@/lib/repository";
import { reevaluateDueWallets } from "@/lib/wallet-lifecycle";
import { TICK_SECRET_HEADER, secretsMatch } from "@/lib/tick";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Scheduled re-evaluation of monitored wallets using score v2. Protected by the cron secret. */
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
    const { evaluated, changed } = await reevaluateDueWallets(100);
    return new Response(JSON.stringify({ ok: true, evaluated, lifecycleChanged: changed }), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    logger.error("wallet re-evaluation failed", { error: e instanceof Error ? e.message : String(e) });
    return new Response(JSON.stringify({ ok: false }), { status: 500, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
}
