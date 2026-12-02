import { pushedActivity } from "@smia/shared";
import { logger } from "@/lib/logger";
import { getConfig, getWalletMonitorRepository } from "@/lib/repository";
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
    const followed = new Map((await followedWallets()).filter((w) => !w.isSynthetic).map((w) => [w.address, { walletId: w.id }]));
    const events = pushedActivity(body.slice(0, 500), followed, new Date());
    const { inserted } = events.length ? await (await getWalletMonitorRepository()).insertEvents(events) : { inserted: 0 };
    return json({ ok: true, received: body.length, inserted }, 200);
  } catch (e) {
    // A failure answer makes Helius retry, which is safe: events are stored once.
    logger.error("helius webhook failed", { error: e instanceof Error ? e.message : String(e) });
    return json({ ok: false }, 500);
  }
}
