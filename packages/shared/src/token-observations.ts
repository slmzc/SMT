import type { Chain } from "./types";

export interface TokenScanObservation {
  id: string;
  tokenId: string;
  queueItemId: string | null;
  chain: Chain;
  mint: string;
  pagesFetched: number;
  transactionsFetched: number;
  reachedEnd: boolean;
  launchReached: boolean;
  rateLimited: boolean;
  candidatesCreated: number;
  apiCalls: number;
  sourceStats: unknown[];
  notes: string[];
  scannedAt: string;
}

export interface RecordTokenScanObservationInput {
  tokenId: string;
  queueItemId?: string | null;
  chain: Chain;
  mint: string;
  pagesFetched: number;
  transactionsFetched: number;
  reachedEnd: boolean;
  launchReached: boolean;
  rateLimited: boolean;
  candidatesCreated: number;
  apiCalls: number;
  sourceStats: unknown[];
  notes: string[];
  scannedAt?: string;
}

export interface TokenObservationRepository {
  record(input: RecordTokenScanObservationInput): Promise<TokenScanObservation>;
  listForToken(tokenId: string, limit?: number): Promise<TokenScanObservation[]>;
}

/** Extraction is evidence, not a verdict: a scan with few transactions must remain clearly partial. */
export function summarizeScanObservation(observation: Pick<TokenScanObservation, "transactionsFetched" | "launchReached" | "rateLimited">): string {
  if (observation.rateLimited) return "Rate-limited; extraction is partial.";
  if (!observation.launchReached) return "Earliest observed (launch not reached); extraction is partial.";
  if (observation.transactionsFetched === 0) return "No transactions observed.";
  return "Scan completed within the available history window.";
}
