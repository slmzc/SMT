import { z } from "zod";
import { CANDIDATE_STATUSES } from "./discovery-types";
import { CHAINS, WALLET_SORT_KEYS, WALLET_STATUSES } from "./types";

export const chainSchema = z.enum(CHAINS);
export const statusSchema = z.enum(WALLET_STATUSES);

export const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(32)
  .regex(/^[a-z0-9][a-z0-9 _:-]*$/, "Tags: letters, digits, space, _ : - only");

export const noteSchema = z.string().trim().min(1).max(2000);

export const manualAddSchema = z.object({
  chain: chainSchema,
  address: z.string().trim().min(1).max(100),
  reason: z.string().trim().max(300).optional(),
  tag: tagSchema.optional(),
});

export const walletQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  chain: chainSchema.optional(),
  status: z.union([statusSchema, z.literal("all")]).optional(),
  tag: tagSchema.optional(),
  watchlisted: z.boolean().optional(),
  monitored: z.boolean().optional(),
  minScore: z.number().min(0).max(100).optional(),
  candidateStatus: z.enum([...CANDIDATE_STATUSES, "none"]).optional(),
  sort: z.enum(WALLET_SORT_KEYS).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  page: z.number().int().min(1).max(100000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

/** Parse URL search params leniently: invalid values are dropped, never thrown. */
export function parseWalletQuery(params: Record<string, string | string[] | undefined>) {
  const one = (k: string) => {
    const v = params[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const num = (k: string) => {
    const v = one(k);
    if (v === undefined || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const bool = (k: string) => (one(k) === "1" || one(k) === "true" ? true : undefined);
  const candidate = {
    q: one("q") || undefined,
    chain: one("chain") || undefined,
    status: one("status") || undefined,
    tag: one("tag") || undefined,
    watchlisted: bool("watchlisted"),
    monitored: bool("monitored"),
    minScore: num("minScore"),
    candidateStatus: one("candidateStatus") || undefined,
    sort: one("sort") || undefined,
    dir: one("dir") || undefined,
    page: num("page"),
    pageSize: num("pageSize"),
  };
  // Validate each field independently so one bad param doesn't discard the rest.
  const out: Record<string, unknown> = {};
  const shape = walletQuerySchema.shape as Record<string, z.ZodTypeAny>;
  for (const [key, value] of Object.entries(candidate)) {
    if (value === undefined) continue;
    const r = shape[key]!.safeParse(value);
    if (r.success) out[key] = r.data;
  }
  return out as z.infer<typeof walletQuerySchema>;
}
