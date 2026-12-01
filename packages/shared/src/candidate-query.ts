import { CANDIDATE_STATUSES, type CandidateStatus } from "./discovery-types";
import { CANDIDATE_SORT_KEYS, type CandidateQuery } from "./discovery-types";
import { CANDIDATE_DEFAULT_PAGE_SIZE, CANDIDATE_MAX_PAGE_SIZE } from "./discovery-repository";

/** Token mints are base58 strings of 20..100 characters (same bounds as `validateDiscoveryTargetMint`). */
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{20,100}$/;
/** Source ids look like `early-buyers` or `seed:my-list`. Letters, digits and `: _ . -` only, 1..100 chars. */
const SOURCE_RE = /^[A-Za-z0-9:_.-]{1,100}$/;
const MAX_PAGE = 100000;

/** Mints stored as evidence in a provenance event's metadata (`metadata.evidence[].mint`). */
export function eventMints(metadata: Record<string, unknown>): string[] {
  const ev = (metadata as { evidence?: { mint?: unknown }[] }).evidence;
  if (!Array.isArray(ev)) return [];
  return ev.flatMap((x) => (x && typeof x.mint === "string" ? [x.mint] : []));
}

export type CandidateQueryParams = Record<string, string | string[] | undefined>;

/**
 * Parses URL search params into a `CandidateQuery`, leniently (same spirit as `parseWalletQuery`):
 * every field is validated on its own, an invalid value is dropped (never thrown) and the rest is kept.
 * The result always has `sort`, `page` and `pageSize`; `status`, `source` and `token` only when valid.
 */
export function parseCandidateQuery(params: CandidateQueryParams): Required<Pick<CandidateQuery, "sort" | "page" | "pageSize">> & Pick<CandidateQuery, "status" | "source" | "token"> {
  const one = (k: string) => {
    const v = params[k];
    return (Array.isArray(v) ? v[0] : v)?.trim();
  };
  const int = (k: string, min: number, max: number): number | undefined => {
    const v = one(k);
    if (!v) return undefined;
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
  };

  const status = one("status");
  const source = one("source");
  const token = one("token");
  const sort = one("sort");

  return {
    ...(status && (CANDIDATE_STATUSES as readonly string[]).includes(status) ? { status: status as CandidateStatus } : {}),
    ...(source && SOURCE_RE.test(source) ? { source } : {}),
    ...(token && MINT_RE.test(token) ? { token } : {}),
    sort: sort && (CANDIDATE_SORT_KEYS as readonly string[]).includes(sort) ? (sort as (typeof CANDIDATE_SORT_KEYS)[number]) : "priority",
    page: int("page", 1, MAX_PAGE) ?? 1,
    pageSize: int("pageSize", 1, CANDIDATE_MAX_PAGE_SIZE) ?? CANDIDATE_DEFAULT_PAGE_SIZE,
  };
}
