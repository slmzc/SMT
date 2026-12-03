import "server-only";
import type { EvmChain, SnapshotKind } from "@smia/shared";
import { logger } from "./logger";
import { getSnapshotRepository } from "./repository";

export interface Stored<T> {
  data: T;
  observedAt: string;
  /** False when the result could not be kept (storage not ready), so it will be read again next time. */
  saved: boolean;
}

const message = (e: unknown) => (e instanceof Error ? e.message : "error");

export async function storedResult<T>(kind: SnapshotKind, chain: EvmChain, address: string): Promise<Stored<T> | null> {
  try {
    const s = await (await getSnapshotRepository()).get(kind, chain, address);
    return s ? { data: s.data as T, observedAt: s.observedAt, saved: true } : null;
  } catch (e) {
    logger.warn("stored result unavailable", { kind, error: message(e) });
    return null;
  }
}

/**
 * The stored result when there is one. Otherwise (or when `again` is asked for) one fresh read, which is then kept.
 * A failed fresh read leaves the older result in place.
 */
export async function loadOrRead<T>(kind: SnapshotKind, chain: EvmChain, address: string, read: () => Promise<T | null>, again = false): Promise<Stored<T> | null> {
  const old = await storedResult<T>(kind, chain, address);
  if (old && !again) return old;
  const data = await read();
  if (data === null) return old;
  const observedAt = new Date().toISOString();
  try {
    await (await getSnapshotRepository()).save({ kind, chain, address, data, observedAt });
    return { data, observedAt, saved: true };
  } catch (e) {
    logger.warn("result not stored", { kind, error: message(e) });
    return { data, observedAt, saved: false };
  }
}
