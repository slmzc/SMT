import { WATCH_LOOKBACK_HOURS, buildEntityIndex, listMainWallets, newlyFunded, pushedActivity, pushedTokenMoves, saveFundedWallet } from "@smia/shared";
import { beat, processSignals, recordMoves } from "@/lib/alerts";
import { logger } from "@/lib/logger";
import { getConfig, getRepository, getWalletMonitorRepository } from "@/lib/repository";
import { secretsMatch } from "@/lib/tick";
import { followedWallets } from "@/lib/wallet-monitor";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 2_000_000;
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/**
 * Transactions pushed by a Helius "enhanced" webhook, so a followed wallet's buy shows within seconds instead of at the next
 * poll. Auth = the webhook's authHeader must equal SMIA_WEBHOOK_SECRET (unset => 404). Only swaps whose fee payer is a
 * followed wallet are stored. The payload is untrusted: it goes through the same parser as polled data.
 * NOT verified against the live service.
 */
export async function POST(req: Request) {
  let cfg;
  try {
    cfg = getConfig();
  } catch {
    return new Response(null, { status: 503 });
  }
  if (!cfg.webhookSecret) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  const supplied = req.headers.get("authorization") ?? "";
  if (!supplied || !secretsMatch(supplied, cfg.webhookSecret)) return json({ ok: false }, 401);
  const text = await req.text();
  if (text.length > MAX_BYTES) return json({ ok: false, error: "too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ ok: false }, 400);
  }
  if (!Array.isArray(body)) return json({ ok: false }, 400);
  try {
    const transactions = body.slice(0, 500);
    const now = new Date();
    // A watched main wallet paying someone: follow the receiver at once.
    const repo = await getRepository();
    const mains = await listMainWallets(repo);
    if (mains.length) {
      const entities = buildEntityIndex(await repo.listKnownEntities("solana"));
      const mainSet = new Set(mains.map((m) => m.address));
      const since = new Date(now.getTime() - WATCH_LOOKBACK_HOURS * 3_600_000).toISOString();
      for (const m of mains) {
        for (const f of newlyFunded(transactions, m.address, { since, known: mainSet, isService: (a) => entities.has("solana", a) })) {
          if (!(await repo.findWallet("solana", f.address))) await saveFundedWallet(repo, m.address, f);
        }
      }
    }
    const followed = new Map((await followedWallets()).filter((w) => !w.isSynthetic).map((w) => [w.address, { walletId: w.id }]));
    const events = pushedActivity(transactions, followed, now);
    const { inserted } = events.length ? await (await getWalletMonitorRepository()).insertEvents(events) : { inserted: 0 };
    await beat("webhook");
    await recordMoves(pushedTokenMoves(transactions, followed));
    if (inserted > 0) await processSignals();
    return json({ ok: true, received: body.length, inserted }, 200);
  } catch (e) {
    // A failure answer makes Helius retry, which is safe: events are stored once.
    logger.error("helius webhook failed", { error: e instanceof Error ? e.message : String(e) });
    return json({ ok: false }, 500);
  }
}
