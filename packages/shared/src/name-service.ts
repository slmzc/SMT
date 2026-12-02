import { isValidAddress } from "./address";
import type { WalletRepository } from "./repository";

/**
 * Solana domain names. Since 2026 the older Solana Name Service names are written `.sns`; the `.sol` ending is moving to a
 * different registry and the SNS resolvers no longer answer it. So a typed `name.sol` is looked up as `name.sns` and the app
 * says so. A name can be transferred at any time: it records who held it when it was looked up, not who a person is.
 */
export interface NameServiceProvider {
  readonly id: string;
  /** Owner address of a full `.sns` name, or null when there is no such name. Throws when the service cannot answer. */
  resolve(domain: string): Promise<string | null>;
  /** The wallet's primary `.sns` name, or null when it has none. */
  primaryDomain(owner: string): Promise<string | null>;
}

export const NAME_SOURCE = "sns-name";

export interface ParsedDomain {
  /** As typed, lower-cased. */
  input: string;
  /** What is actually looked up: always ends in `.sns`. */
  lookup: string;
  /** True when the person typed the `.sol` form. */
  fromSol: boolean;
  /** Names with characters outside a-z 0-9 - _ can imitate another name. */
  unusual: boolean;
}

export function parseDomain(value: string): ParsedDomain | null {
  const input = value.trim().toLowerCase();
  const m = /^((?:[^\s./\\?#%:@,;]{1,63}\.)?[^\s./\\?#%:@,;]{1,63})\.(sol|sns)$/u.exec(input);
  if (!m || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input)) return null;
  return { input, lookup: `${m[1]}.sns`, fromSol: m[2] === "sol", unusual: !/^[a-z0-9_.-]+$/.test(input) };
}

/** Proxy answers look like {"s":"ok","result":"<address>"} or {"s":"error","result":"<why>"}. */
export function parseResolveResponse(body: unknown): string | null {
  const b = body as { s?: unknown; result?: unknown } | null;
  return b?.s === "ok" && typeof b.result === "string" && isValidAddress("solana", b.result) ? b.result : null;
}

export function parsePrimaryResponse(body: unknown): string | null {
  const b = body as { s?: unknown; result?: { reverse?: unknown; stale?: unknown } | null } | null;
  const r = b?.s === "ok" ? b.result : null;
  // "stale" means the wallet no longer holds the name it once chose.
  if (!r || r.stale === true || typeof r.reverse !== "string") return null;
  const parsed = parseDomain(r.reverse.endsWith(".sns") || r.reverse.endsWith(".sol") ? r.reverse : `${r.reverse}.sns`);
  return parsed?.lookup ?? null;
}

/** Records the name on a saved wallet: provenance always, and the label only when the person has not set one. */
export async function saveWalletName(repo: WalletRepository, address: string, domain: string, now: Date = new Date()): Promise<boolean> {
  const wallet = await repo.findWallet("solana", address);
  if (!wallet) return false;
  const res = await repo.ingestDiscovery({
    chain: "solana", address, source: NAME_SOURCE, isSynthetic: wallet.isSynthetic,
    reason: `Held the name ${domain} when it was looked up`, dedupeKey: `sns:${domain}`, seenAt: now.toISOString(), metadata: { domain },
  });
  if (!wallet.displayLabel) await repo.setLabel(res.walletId, domain);
  return res.eventAdded;
}

export interface ImportLine { raw: string; value: string; label: string | null }

/** One wallet per line: `address-or-name[, label]`. Blank lines and lines starting with # are skipped. */
export function parseImportLines(text: string, max = 50): { lines: ImportLine[]; dropped: number } {
  const all = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const lines = all.slice(0, max).map((raw) => {
    const [value = "", ...rest] = raw.split(/[,\t]/);
    return { raw, value: value.trim(), label: rest.join(",").trim().slice(0, 60) || null };
  });
  return { lines, dropped: Math.max(0, all.length - max) };
}
