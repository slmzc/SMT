/**
 * Which clicks and form submits the app takes over so the page is not loaded again from scratch. Pure, so it can be tested.
 * A link or a GET form inside the app becomes a router move: the shell, the scroll position and what the person typed stay,
 * and only what the new address changes is redrawn.
 */

/** Paths that must keep their own full load: sign-in/out, files, and API answers. */
const HARD = /^\/(api|login|logout|_next)(\/|$)/;

export interface SoftLink { href: string; target?: string | null; download?: boolean; marked?: boolean }

/** The app-relative address to move to, or null to leave the click alone. */
export function softHref(link: SoftLink, currentHref: string): string | null {
  if (link.marked || link.download || (link.target && link.target !== "_self")) return null;
  let to: URL;
  let now: URL;
  try {
    now = new URL(currentHref);
    to = new URL(link.href, now);
  } catch {
    return null;
  }
  if (to.origin !== now.origin || HARD.test(to.pathname)) return null;
  // Same page, same query: a jump to an anchor or a repeat click. The browser handles it.
  if (to.pathname === now.pathname && to.search === now.search) return null;
  // Explore pages are walked with full loads: client-side moves between two different addresses sometimes did not apply.
  if (to.pathname === "/explore" && now.pathname === "/explore" && to.searchParams.get("q") !== now.searchParams.get("q")) return null;
  return `${to.pathname}${to.search}${to.hash}`;
}

/** The address a GET form would open, as an app-relative path; null for anything else. */
export function softFormHref(form: { action: string; method: string; marked?: boolean; target?: string | null }, entries: Iterable<[string, unknown]>, currentHref: string): string | null {
  if (form.marked || form.method.toLowerCase() !== "get" || (form.target && form.target !== "_self")) return null;
  let to: URL;
  try {
    to = new URL(form.action, currentHref);
  } catch {
    return null;
  }
  const query = new URLSearchParams();
  for (const [k, v] of entries) if (typeof v === "string") query.append(k, v);
  to.search = query.toString();
  return softHref({ href: to.toString() }, currentHref);
}

/** Same page with another query: keep the scroll position. */
export const keepsScroll = (target: string, currentHref: string): boolean => new URL(target, currentHref).pathname === new URL(currentHref).pathname;
