import { z } from "zod";
import type { Chain } from "./types";
import type { TokenQualificationStatus } from "./token-qualification";

export const TOKEN_QUEUE_STATUSES = ["queued", "processing", "done", "failed"] as const;
export type TokenQueueStatus = (typeof TOKEN_QUEUE_STATUSES)[number];

export interface TokenQueueItem {
  id: string;
  tokenId: string;
  chain: Chain;
  address: string;
  status: TokenQueueStatus;
  attempts: number;
  lastError: string | null;
  queuedAt: string;
  processedAt: string | null;
}

export interface EnqueueQualifiedTokenInput {
  tokenId: string;
  chain: Chain;
  address: string;
  qualificationStatus: TokenQualificationStatus;
}

export interface TokenQueueRepository {
  enqueueQualifiedToken(input: EnqueueQualifiedTokenInput): Promise<{ queued: boolean }>;
  claimNext(): Promise<TokenQueueItem | null>;
  complete(id: string): Promise<void>;
  fail(id: string, error: string): Promise<void>;
  list(limit?: number): Promise<TokenQueueItem[]>;
  countByStatus(): Promise<Record<TokenQueueStatus, number>>;
}

export const tokenQueueSettingsSchema = z.object({
  maxAttempts: z.coerce.number().int().min(1).max(10).default(3),
});

/**
 * Enqueues only tokens whose latest preliminary qualification is `pass`.
 * A queued token is a discovery target, never a wallet and never a trading recommendation.
 */
export async function enqueueQualifiedToken(
  repo: TokenQueueRepository,
  input: EnqueueQualifiedTokenInput,
): Promise<{ queued: boolean }> {
  if (input.qualificationStatus !== "pass") return { queued: false };
  return repo.enqueueQualifiedToken(input);
}
