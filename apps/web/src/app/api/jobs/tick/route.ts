import { getConfig } from "@/lib/repository";
import { beat, processSignals } from "@/lib/alerts";
import { runJobs } from "@/lib/jobs";
import { TICK_SECRET_HEADER, secretsMatch } from "@/lib/tick";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** The single scheduled entry point (SMR-M14): runs the due jobs. Does nothing while the scheduler is paused (the default). */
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
    await beat("cron");
    const r = await runJobs("tick");
    await processSignals();
    return json({ ok: true, ...r }, 200);
  } catch (e) {
    logger.error("job tick failed", { error: e instanceof Error ? e.message : String(e) });
    return json({ ok: false }, 500);
  }
}
