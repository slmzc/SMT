import { getConfig } from "@/lib/repository";
import { beat } from "@/lib/alerts";
import { runWalletMonitor } from "@/lib/wallet-monitor";
import { TICK_SECRET_HEADER, secretsMatch } from "@/lib/tick";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/**
 * Scheduled live-monitoring tick (SMR-M12). Auth = SMIA_CRON_SECRET header (middleware does not apply HTTP Basic here; unset secret => 404).
 * Does nothing while monitoring is paused (the default) and never spends more than the automation share of the daily provider budget.
 * No scheduler ships in the repo: see docs/monitoring.md.
 */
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
    const r = await runWalletMonitor("tick");
    if (!r.ran && r.status === "unavailable") return json({ ok: true, ran: false, status: r.status }, 200);
    const out = r as Exclude<typeof r, { status: "unavailable" }>;
    return json({
      ok: true, ran: out.ran, status: out.status, walletsDue: out.walletsDue, walletsPolled: out.walletsPolled, walletsEnrolled: out.walletsEnrolled,
      newEvents: out.newEvents, gaps: out.gaps, failures: out.failures, callsUsed: out.callsUsed,
    }, 200);
  } catch (e) {
    logger.error("monitor tick failed", { error: e instanceof Error ? e.message : String(e) });
    return json({ ok: false }, 500);
  }
}
