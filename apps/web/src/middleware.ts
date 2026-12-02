import { NextResponse, type NextRequest } from "next/server";

/**
 * Interim access control (until Supabase Auth + RLS policies in M13):
 * - If SMIA_ACCESS_PASSWORD is set, every page/API except /api/health, /api/discovery/tick, /api/monitor/tick, /api/campaigns/tick, /api/signals/tick, /api/jobs/tick and /api/webhooks/helius (own secret) requires HTTP Basic auth.
 *   (The tick endpoint authenticates itself with SMIA_CRON_SECRET and answers 404 when that is unset.)
 * - In staging/production, a deployment WITHOUT a password fails closed (503) unless it is demo-only.
 */
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function middleware(req: NextRequest) {
  const password = process.env.SMIA_ACCESS_PASSWORD;
  const env = process.env.SMIA_ENV || (process.env.NODE_ENV === "production" ? "production" : "development");
  const demoOnly = process.env.SMIA_DEMO_MODE === "true" || !process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!password) {
    if (env !== "development" && !demoOnly) {
      return new NextResponse("SMIA is misconfigured: SMIA_ACCESS_PASSWORD is required when a database is connected.", {
        status: 503,
      });
    }
    return NextResponse.next();
  }

  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6));
      const supplied = decoded.slice(decoded.indexOf(":") + 1);
      if (safeEqual(supplied, password)) return NextResponse.next();
    } catch {
      /* fall through */
    }
  }
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="SMIA", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!api/health|api/discovery/tick|api/monitor/tick|api/campaigns/tick|api/signals/tick|api/jobs/tick|api/webhooks/helius|_next/static|_next/image|favicon.ico).*)"],
};
