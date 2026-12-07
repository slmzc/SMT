import { NextResponse, type NextRequest } from "next/server";
import { sessionToken, COOKIE_NAME } from "@/lib/session";

/**
 * Interim access control (until Supabase Auth + RLS policies in M13):
 * - If SMIA_ACCESS_PASSWORD is set, every page/API except public paths requires auth.
 * - Auth is checked via "smia-session" cookie (set by /login page).
 * - Legacy HTTP Basic auth is also accepted for API clients / cron.
 * - Unauthenticated browser requests redirect to /login.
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

  const { pathname } = req.nextUrl;

  /* Login page is always accessible */
  if (pathname === "/login") {
    const resp = NextResponse.next();
    resp.headers.set("x-smia-login", "1");
    return resp;
  }

  /* 1. Check session cookie */
  const cookie = req.cookies.get(COOKIE_NAME)?.value;
  if (cookie && cookie === sessionToken(password)) {
    return NextResponse.next();
  }

  /* 2. Legacy HTTP Basic auth (for API clients, cron jobs, etc.) */
  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6));
      const supplied = decoded.slice(decoded.indexOf(":") + 1);
      if (safeEqual(supplied, password)) return NextResponse.next();
    } catch {
      /* fall through */
    }
    /* Wrong Basic creds on API → 401 */
    if (pathname.startsWith("/api/")) {
      return new NextResponse("Authentication required", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="SMIA", charset="UTF-8"' },
      });
    }
  }

  /* 3. API requests without valid auth → 401 */
  if (pathname.startsWith("/api/")) {
    return new NextResponse("Authentication required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="SMIA", charset="UTF-8"' },
    });
  }

  /* 4. Browser requests → redirect to login page */
  const loginUrl = req.nextUrl.clone();
  loginUrl.pathname = "/login";
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!api/health|api/discovery/tick|api/monitor/tick|api/campaigns/tick|api/signals/tick|api/jobs/tick|api/webhooks/helius|_next/static|_next/image|favicon.ico).*)"],
};
