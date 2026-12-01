import { createHash, timingSafeEqual } from "node:crypto";
import type { TickResult } from "@smia/shared";

/**
 * POST /api/discovery/tick handler logic (M4.8), kept free of Next/Supabase imports so it is unit-testable.
 *
 *  - SMIA_CRON_SECRET not set  -> 404 (the endpoint does not exist as far as anyone can tell)
 *  - secret missing / wrong    -> 401
 *  - otherwise                 -> runs the tick; the response carries only a coarse status, never data
 * The secret is compared in constant time (SHA-256 of both sides, then timingSafeEqual) and is never logged.
 */
export const TICK_SECRET_HEADER = "x-smia-cron-secret";

export function secretsMatch(supplied: string, expected: string): boolean {
  const a = createHash("sha256").update(supplied).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const json = (body: Record<string, unknown>, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function handleTick(req: Request, deps: { cronSecret?: string; run: () => Promise<TickResult>; onError?: (e: unknown) => void }): Promise<Response> {
  if (!deps.cronSecret) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  const supplied = req.headers.get(TICK_SECRET_HEADER) ?? "";
  if (!supplied || !secretsMatch(supplied, deps.cronSecret)) return json({ ok: false }, 401);
  try {
    const res = await deps.run();
    return json({ ok: true, status: res.status }, 200);
  } catch (e) {
    deps.onError?.(e);
    return json({ ok: false }, 500);
  }
}
