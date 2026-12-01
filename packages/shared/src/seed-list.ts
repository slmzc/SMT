import { InvalidAddressError, normalizeAddress, shortAddress } from "./address";
import type { RawCandidate } from "./discovery-types";
import { buildEntityIndex, type EntityIndex } from "./known-entities";
import { DISCOVERY_HARD_MAX } from "./source-config";
import type { WalletRepository } from "./repository";
import type { Chain } from "./types";

/**
 * M4.3 manual seed list. Pure parsing + a READ-ONLY dry run. Nothing here writes to a repository and nothing calls a provider.
 * Source id `seed:<slug>`, dedupeKey `seed:<slug>:<address>`. The evidence of a seed candidate is the user's own list
 * (a seed list is the only discovery without a transaction; the UI labels it as user-supplied, never as observed on-chain).
 */

export const SEED_MAX_LABEL = 80;
export const SEED_MAX_SLUG = 40;

export type SeedLineStatus = "valid" | "invalid" | "duplicate" | "known_entity";

export interface SeedLine {
  /** 1-based line number in the pasted text. */
  line: number;
  raw: string;
  /** Normalized address; null when invalid. */
  address: string | null;
  label: string | null;
  status: SeedLineStatus;
  /** Why the line is not valid (shown in the preview). */
  note?: string;
}

export interface SeedParseResult {
  lines: SeedLine[];
  /** More than the allowed number of entries: the whole paste is refused so nothing is silently cut. */
  tooMany: boolean;
  /** Entries counted (blank lines and # comments are ignored). */
  entryCount: number;
}

export interface SeedPreview {
  chain: Chain;
  slug: string;
  source: string;
  tooMany: boolean;
  /** Entries in the paste (blank lines / comments ignored). */
  total: number;
  valid: number;
  invalid: number;
  /** Same address repeated inside the paste (later occurrences). */
  duplicate: number;
  knownEntity: number;
  /** Informational: valid addresses that are already in the wallet database (provenance would merge, no new wallet). */
  alreadyInDatabase: number;
  lines: SeedLine[];
}

/** Lower-case, a-z0-9 and "-" only, 1..40 chars. Throws on an empty result so a source id is never blank. */
export function slugifySeedName(name: string): string {
  const slug = (name ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SEED_MAX_SLUG)
    .replace(/-+$/g, "");
  if (!slug) throw new Error("Seed list name needs at least one letter or digit (a-z, 0-9)");
  return slug;
}

export const seedSourceId = (slug: string) => `seed:${slug}`;
export const seedDedupeKey = (slug: string, address: string) => `seed:${slug}:${address}`;

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

/**
 * One entry per line: `<address>` or `<address> <label>` (label separated by space, comma, semicolon or tab).
 * Blank lines and lines starting with `#` are ignored. Unknown junk is reported as invalid, never guessed.
 */
export function parseSeedList(chain: Chain, text: string, opts: { maxEntries?: number; entities?: EntityIndex } = {}): SeedParseResult {
  const max = Math.min(opts.maxEntries ?? DISCOVERY_HARD_MAX.maxSeedAddresses, DISCOVERY_HARD_MAX.maxSeedAddresses);
  const entities = opts.entities ?? buildEntityIndex();
  const out: SeedLine[] = [];
  const seen = new Set<string>();
  let entryCount = 0;
  const rows = String(text ?? "").split(/\r\n|\r|\n/);
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i]!;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    entryCount++;
    if (entryCount > max) continue; // counted, not parsed: the caller refuses the whole paste
    const m = /^(\S+?)(?:[\s,;]+(.*))?$/.exec(trimmed);
    const token = (m?.[1] ?? "").replace(/[,;]+$/, "");
    const label = m?.[2] ? clean(m[2]).slice(0, SEED_MAX_LABEL) || null : null;
    const line: SeedLine = { line: i + 1, raw: trimmed.slice(0, 120), address: null, label, status: "invalid" };
    try {
      const address = normalizeAddress(chain, token);
      line.address = address;
      if (seen.has(address)) {
        line.status = "duplicate";
        line.note = "Repeated in this list";
      } else if (entities.has(chain, address)) {
        line.status = "known_entity";
        line.note = `Known entity / program: ${entities.get(chain, address)!.label}`;
        seen.add(address);
      } else {
        line.status = "valid";
        seen.add(address);
      }
    } catch (e) {
      line.note = e instanceof InvalidAddressError ? e.message : "Invalid address";
    }
    out.push(line);
  }
  return { lines: out, tooMany: entryCount > max, entryCount };
}

/**
 * Dry run (acceptance: nothing is stored before the user confirms). Only READS: the known-entity registry and
 * lookupWallets. It never calls a provider and never writes.
 */
export async function previewSeedList(
  wallets: Pick<WalletRepository, "listKnownEntities" | "lookupWallets">,
  input: { chain: Chain; name: string; text: string; maxEntries?: number },
): Promise<SeedPreview> {
  const slug = slugifySeedName(input.name);
  const entities = buildEntityIndex(await wallets.listKnownEntities(input.chain));
  const parsed = parseSeedList(input.chain, input.text, { maxEntries: input.maxEntries, entities });
  const valid = parsed.lines.filter((l) => l.status === "valid");
  const existing = valid.length && !parsed.tooMany ? await wallets.lookupWallets(input.chain, valid.map((l) => l.address!)) : new Map();
  return {
    chain: input.chain,
    slug,
    source: seedSourceId(slug),
    tooMany: parsed.tooMany,
    total: parsed.entryCount,
    valid: valid.length,
    invalid: parsed.lines.filter((l) => l.status === "invalid").length,
    duplicate: parsed.lines.filter((l) => l.status === "duplicate").length,
    knownEntity: parsed.lines.filter((l) => l.status === "known_entity").length,
    alreadyInDatabase: valid.filter((l) => existing.has(l.address!)).length,
    lines: parsed.lines,
  };
}

/**
 * Build the source-independent candidates for ingestCandidates(). Only VALID lines are sent: invalid/duplicate/known-entity
 * lines were already classified in the preview. (ingestCandidates re-checks everything, so this is not a safety shortcut.)
 */
export function seedToRawCandidates(chain: Chain, slug: string, lines: readonly SeedLine[], now: Date = new Date()): RawCandidate[] {
  const seenAt = now.toISOString();
  return lines
    .filter((l) => l.status === "valid" && l.address)
    .map((l) => ({
      chain,
      address: l.address!,
      source: seedSourceId(slug),
      reasonCode: "seed_list" as const,
      reason: `Added from user seed list "${slug}"${l.label ? ` (${l.label})` : ""} — supplied by the user, not observed on-chain`,
      dedupeKey: seedDedupeKey(slug, l.address!),
      seenAt,
      evidence: [{ time: seenAt, note: `user seed list ${slug}, line ${l.line}` }],
      hints: l.label ? { label: l.label } : undefined,
    }));
}

export const seedLineSummary = (l: SeedLine) => (l.address ? shortAddress(l.address) : l.raw.slice(0, 20));
