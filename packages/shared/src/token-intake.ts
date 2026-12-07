import { z } from "zod";
import { normalizeAddress } from "./address";
import { CHAINS, type Chain } from "./types";

export const TOKEN_STATUSES = ["active", "archived", "excluded"] as const;
export type TokenStatus = (typeof TOKEN_STATUSES)[number];

export interface TokenRecord {
  id: string;
  chain: Chain;
  address: string;
  symbol: string | null;
  name: string | null;
  decimals: number | null;
  logoUrl: string | null;
  description: string | null;
  tags: string[];
  status: TokenStatus;
  source: string;
  intakeCount: number;
  metadata: Record<string, unknown>;
  /** Cross-chain group this token belongs to (null if ungrouped). */
  groupId: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface TokenIntakeEvent {
  id: string;
  tokenId: string;
  source: string;
  reason: string;
  dedupeKey: string;
  actor: string;
  seenAt: string;
  metadata: Record<string, unknown>;
}

export interface TokenIntakeInput {
  chain: Chain;
  address: string;
  source?: string;
  reason?: string;
  dedupeKey?: string;
  actor?: string;
  symbol?: string;
  name?: string;
  decimals?: number;
  metadata?: Record<string, unknown>;
  seenAt?: string;
}

export interface TokenIntakeResult {
  token: TokenRecord;
  tokenCreated: boolean;
  eventAdded: boolean;
}

export interface TokenQuery {
  q?: string;
  chain?: Chain;
  status?: TokenStatus | "all";
  page?: number;
  pageSize?: number;
}

export interface TokenPage {
  items: TokenRecord[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export const tokenIntakeSchema = z.object({
  chain: z.enum(CHAINS),
  address: z.string().trim().min(1, "Enter a token contract or mint address").max(100, "Address is too long"),
  symbol: z.string().trim().max(24, "Symbol is too long (max 24 characters)").optional(),
  name: z.string().trim().max(120, "Name is too long (max 120 characters)").optional(),
  decimals: z.coerce.number().int().min(0).max(30).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const TOKEN_INTAKE_SOURCE = "manual";
export const TOKEN_INTAKE_REASON = "Added manually as a token research record";

/** Validates and normalizes a token address. A token is never treated as a wallet. */
export function normalizeTokenAddress(chain: Chain, raw: string): string {
  return normalizeAddress(chain, raw);
}

/** Manual intake is idempotent: the same (token, source, dedupeKey) records one intake event. */
export async function intakeToken(
  repo: TokenIntakeRepository,
  input: TokenIntakeInput,
): Promise<TokenIntakeResult> {
  const address = normalizeTokenAddress(input.chain, input.address);
  return repo.intakeToken({ ...input, address });
}

/** Identity fields resolved from a provider. Applied fill-only: values already on the record (e.g. typed by the user) are kept. */
export interface ResolvedTokenIdentity {
  name?: string;
  symbol?: string;
  decimals?: number;
  logoUrl?: string;
  description?: string;
}

export interface TokenIntakeRepository {
  intakeToken(input: TokenIntakeInput): Promise<TokenIntakeResult>;
  /** Fill-only update of missing identity fields; never overwrites existing values and never adds an intake event. */
  applyResolvedIdentity(tokenId: string, identity: ResolvedTokenIdentity): Promise<TokenRecord | null>;
  getToken(id: string): Promise<TokenRecord | null>;
  /** Explicit user action. "in_use" = a reverse-trace campaign holds it as evidence, so it is kept. */
  removeToken(id: string): Promise<"removed" | "in_use" | "not_found">;
  listTokens(query?: TokenQuery): Promise<TokenPage>;
  listIntakeEvents(tokenId: string, limit?: number): Promise<TokenIntakeEvent[]>;
}
