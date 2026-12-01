import { getRepository, getConfig } from "@/lib/repository";
import { reevaluateWallet } from "@/lib/wallet-lifecycle";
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
    const repo = await getRepository();
    const page = await repo.listWallets({ status: "active", monitored: true, pageSize: 100, page: 1 });
    let evaluated = 0;
    let changed = 0;
    for (const w of page.items) {
      const result = await reevaluateWallet(w.id).catch(() => null);
      if (!result) continue;
      if (result.lifecycle?.decision.changed) changed += 1;
      evaluated += 1;
    }
    return new Response(JSON.stringify({ ok: true, evaluated, lifecycleChanged: changed }), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    logger.error("wallet re-evaluation failed", { error: e instanceof Error ? e.message : String(e) });
    return new Response(JSON.stringify({ ok: false }), { status: 500, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
}
