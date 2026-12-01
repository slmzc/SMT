import type { RecordTokenScanObservationInput, TokenObservationRepository, TokenScanObservation } from "./token-observations";

/** Web-standard UUID (no node: import, so the shared index stays bundle-safe for client components). */
const randomUUID = (): string => globalThis.crypto.randomUUID();

export class MemoryTokenObservationRepository implements TokenObservationRepository {
  private rows = new Map<string, TokenScanObservation>();

  async record(input: RecordTokenScanObservationInput): Promise<TokenScanObservation> {
    const row: TokenScanObservation = {
      id: randomUUID(),
      tokenId: input.tokenId,
      queueItemId: input.queueItemId ?? null,
      chain: input.chain,
      mint: input.mint,
      pagesFetched: input.pagesFetched,
      transactionsFetched: input.transactionsFetched,
      reachedEnd: input.reachedEnd,
      launchReached: input.launchReached,
      rateLimited: input.rateLimited,
      candidatesCreated: input.candidatesCreated,
      apiCalls: input.apiCalls,
      sourceStats: input.sourceStats,
      notes: input.notes,
      scannedAt: input.scannedAt ?? new Date().toISOString(),
    };
    this.rows.set(row.id, row);
    return row;
  }

  async listForToken(tokenId: string, limit = 20): Promise<TokenScanObservation[]> {
    return [...this.rows.values()].filter((r) => r.tokenId === tokenId).sort((a, b) => b.scannedAt.localeCompare(a.scannedAt)).slice(0, limit);
  }
}
