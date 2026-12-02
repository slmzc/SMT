import { normalizeAddress } from "./address";
import { ENTITY_KINDS, type KnownEntity } from "./relationships";
import { CHAINS, type Chain } from "./types";

/**
 * SMR-M11 — entity labels with provenance.
 *
 * RULES
 *  - A label is a CLAIM by a source, never a verified fact. Every label keeps its source, source id, confidence, date,
 *    evidence and licence note.
 *  - Nothing is overwritten by a weaker source: each (chain, address, source, sourceId) is its own record. The effective label is
 *    RESOLVED at read time by source rank (builtin > registry > manual > import > external), then confidence, then date.
 *  - Only labels in an infrastructure category (exchange, bridge, router, lp, treasury, faucet, service) with enough confidence are ever
 *    projected into the known-entity index, because that index suppresses addresses from wallet discovery and clusters.
 *    Informational categories (individual, fund, market_maker, team, other) are display-only.
 *  - Importing needs no provider and no network. External adapters are optional; their absence or failure never blocks anything.
 */

export const LABEL_INFRA_CATEGORIES = ENTITY_KINDS;
export const LABEL_CATEGORIES = [...ENTITY_KINDS, "individual", "fund", "market_maker", "team", "other"] as const;
export type LabelCategory = (typeof LABEL_CATEGORIES)[number];
export const LABEL_SOURCE_CLASSES = ["manual", "import", "external"] as const;
export type LabelSourceClass = (typeof LABEL_SOURCE_CLASSES)[number];
export type LabelStatus = "active" | "retracted";

/** Higher wins. `builtin` = shipped protocol constants, `registry` = the audited known_entities table. */
export const LABEL_SOURCE_RANK = { builtin: 50, registry: 40, manual: 30, import: 20, external: 10 } as const;
export type LabelRankName = keyof typeof LABEL_SOURCE_RANK;

/** Owner decisions (change deliberately): confidence used when a row has none, and the floor for affecting suppression. */
export const DEFAULT_LABEL_CONFIDENCE: Record<LabelSourceClass, number> = { manual: 0.8, import: 0.5, external: 0.5 };
export const MIN_PROJECTION_CONFIDENCE = 0.6;

export const LABEL_LIMITS = {
  maxBytes: 1_000_000,
  maxRows: 2000,
  maxLabel: 80,
  maxAliases: 10,
  maxEvidence: 1000,
  maxLicense: 300,
  maxSource: 60,
  maxSourceId: 120,
} as const;

export class LabelImportRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LabelImportRefusedError";
  }
}

export interface EntityLabelRecord {
  chain: Chain;
  address: string;
  category: LabelCategory;
  label: string;
  aliases: string[];
  /** Entity the wallet is linked to ("Binance" for several hot wallets). A claim, not proof of ownership. */
  entityName: string | null;
  sourceClass: LabelSourceClass;
  source: string;
  sourceId: string;
  /** 0..1, as stated by the source. Evidence strength only. */
  confidence: number;
  /** When the SOURCE says the label was observed (ISO). Not the import time. */
  observedAt: string | null;
  evidence: string | null;
  licenseNote: string | null;
  status: LabelStatus;
  /** Last change in this application (ISO). */
  updatedAt: string;
}

export type LabelHistoryAction = "created" | "updated" | "retracted" | "restored";

export interface LabelHistoryEntry {
  chain: Chain;
  address: string;
  source: string;
  sourceId: string;
  action: LabelHistoryAction;
  actor: string;
  note: string | null;
  before: EntityLabelRecord | null;
  after: EntityLabelRecord | null;
  at: string;
}

export const labelKey = (r: { chain: string; address: string; source: string; sourceId: string }) => `${r.chain}|${r.address}|${r.source}|${r.sourceId}`;

/** Repository for labels. Kept separate from WalletRepository so existing implementations are unaffected. */
export interface EntityLabelRepository {
  listEntityLabels(opts?: { chain?: Chain; address?: string; includeRetracted?: boolean; limit?: number }): Promise<EntityLabelRecord[]>;
  /** Upserts records by key and appends history in one logical operation. */
  applyLabelChanges(changes: { records: readonly EntityLabelRecord[]; history: readonly LabelHistoryEntry[] }): Promise<void>;
  listLabelHistory(opts?: { chain?: Chain; address?: string; limit?: number }): Promise<LabelHistoryEntry[]>;
}

export function isEntityLabelRepository(x: unknown): x is EntityLabelRepository {
  const r = x as Partial<EntityLabelRepository> | null;
  return !!r && typeof r.listEntityLabels === "function" && typeof r.applyLabelChanges === "function" && typeof r.listLabelHistory === "function";
}

/** Entities that listKnownEntities() projected from labels (source "label:<name>"). Never use them as the conflict baseline. */
export const isLabelProjection = (e: KnownEntity) => e.source.startsWith("label:");

// ---- text helpers -----------------------------------------------------------------------------------------------------------

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function normalizeLabelText(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Undo the apostrophe that CSV export adds in front of cells that could be read as spreadsheet formulas. */
function unguardCell(s: string): string {
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
}

// ---- parsing ----------------------------------------------------------------------------------------------------------------

export type RawLabelRow = Record<string, unknown>;

/** RFC 4180 style CSV: quoted fields, doubled quotes, CRLF or LF, newlines inside quotes, optional BOM. */
export function parseCsv(text: string): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"' && field === "") inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (inQuotes) throw new LabelImportRefusedError("The CSV has an unterminated quote.");
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0]!.trim() === ""));
}

const HEADER_ALIASES: Record<string, string> = {
  address: "address", wallet: "address", pubkey: "address",
  label: "label", name: "label", tag: "label",
  category: "category", kind: "category", type: "category",
  entity: "entityName", entity_name: "entityName", owner: "entityName",
  source_id: "sourceId", id: "sourceId", ref: "sourceId",
  confidence: "confidence", observed_at: "observedAt", date: "observedAt", as_of: "observedAt",
  evidence: "evidence", evidence_url: "evidence", url: "evidence",
  license: "licenseNote", license_note: "licenseNote", licence: "licenseNote", usage: "licenseNote",
  chain: "chain", aliases: "aliases", alias: "aliases",
  // camelCase keys as written by the JSON export
  entityname: "entityName", sourceid: "sourceId", observedat: "observedAt", licensenote: "licenseNote",
};

function canonicalKey(k: string): string | undefined {
  return HEADER_ALIASES[k.trim().toLowerCase().replace(/[\s-]+/g, "_")];
}

function canonicalRow(raw: Record<string, unknown>): RawLabelRow {
  const out: RawLabelRow = {};
  for (const [k, v] of Object.entries(raw)) {
    const c = canonicalKey(k);
    if (c && out[c] === undefined) out[c] = v;
  }
  return out;
}

export interface ParsedLabelInput {
  format: "csv" | "json";
  rows: RawLabelRow[];
  ignoredColumns: string[];
}

export function parseLabelImport(text: string, format: "csv" | "json" | "auto" = "auto"): ParsedLabelInput {
  if (new TextEncoder().encode(text).length > LABEL_LIMITS.maxBytes) throw new LabelImportRefusedError(`The import is larger than ${LABEL_LIMITS.maxBytes / 1_000_000} MB. Split it into smaller files.`);
  const trimmed = text.trim();
  if (!trimmed) throw new LabelImportRefusedError("The import is empty.");
  const fmt = format === "auto" ? (/^[\[{]/.test(trimmed) ? "json" : "csv") : format;

  if (fmt === "json") {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      throw new LabelImportRefusedError("The JSON could not be parsed.");
    }
    const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { labels?: unknown }).labels) ? (data as { labels: unknown[] }).labels : null;
    if (!list) throw new LabelImportRefusedError('JSON must be an array of label objects or { "labels": [...] }.');
    if (list.length > LABEL_LIMITS.maxRows) throw new LabelImportRefusedError(`An import can hold at most ${LABEL_LIMITS.maxRows} rows; this file has ${list.length}.`);
    const ignored = new Set<string>();
    const rows = list.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return {} as RawLabelRow;
      for (const k of Object.keys(item)) if (!canonicalKey(k)) ignored.add(k);
      return canonicalRow(item as Record<string, unknown>);
    });
    return { format: "json", rows, ignoredColumns: [...ignored].sort() };
  }

  const table = parseCsv(text);
  const header = table[0];
  if (!header) throw new LabelImportRefusedError("The CSV has no header row.");
  const mapped = header.map((h) => canonicalKey(h));
  if (!mapped.includes("address") || !mapped.includes("label")) throw new LabelImportRefusedError("The CSV needs at least the columns address and label.");
  const body = table.slice(1);
  if (body.length > LABEL_LIMITS.maxRows) throw new LabelImportRefusedError(`An import can hold at most ${LABEL_LIMITS.maxRows} rows; this file has ${body.length}.`);
  const rows = body.map((cells) => {
    const o: RawLabelRow = {};
    mapped.forEach((key, i) => {
      if (key && o[key] === undefined && cells[i] !== undefined) o[key] = cells[i];
    });
    return o;
  });
  return { format: "csv", rows, ignoredColumns: header.filter((_, i) => !mapped[i]).map((h) => h.trim()).filter(Boolean) };
}

// ---- validation -------------------------------------------------------------------------------------------------------------

export interface LabelImportDefaults {
  /** Used for rows without their own chain. There is no guessing from the address shape. */
  chain?: Chain;
  source: string;
  sourceClass: LabelSourceClass;
  licenseNote?: string | null;
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "").trim();

function cleanText(v: unknown, field: string, max: number): { value: string | null; error?: string } {
  if (v !== undefined && v !== null && typeof v !== "string" && typeof v !== "number") return { value: null, error: `${field} must be text` };
  const s = unguardCell(str(v));
  if (!s) return { value: null };
  if (CONTROL.test(s)) return { value: null, error: `${field} contains control characters` };
  if (s.length > max) return { value: null, error: `${field} is longer than ${max} characters` };
  return { value: s };
}

function parseAliases(v: unknown): string[] | { error: string } {
  const parts = Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : "")) : str(v) ? str(v).split(/[|;]/) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const a = unguardCell(p.trim());
    if (!a) continue;
    if (CONTROL.test(a)) return { error: "aliases contain control characters" };
    if (a.length > LABEL_LIMITS.maxLabel) return { error: `an alias is longer than ${LABEL_LIMITS.maxLabel} characters` };
    const n = normalizeLabelText(a);
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(a);
    }
  }
  if (out.length > LABEL_LIMITS.maxAliases) return { error: `at most ${LABEL_LIMITS.maxAliases} aliases per label` };
  return out;
}

export type LabelRowResult = { ok: true; record: EntityLabelRecord } | { ok: false; error: string };

export function validateLabelRow(raw: RawLabelRow, defaults: LabelImportDefaults, now: Date): LabelRowResult {
  const chainRaw = str(raw.chain).toLowerCase() || defaults.chain;
  if (!chainRaw) return { ok: false, error: "chain is missing (set a default chain for the import or add a chain column)" };
  if (!(CHAINS as readonly string[]).includes(chainRaw)) return { ok: false, error: `unknown chain "${chainRaw.slice(0, 20)}"` };
  const chain = chainRaw as Chain;

  let address: string;
  try {
    address = normalizeAddress(chain, str(raw.address));
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "invalid address" };
  }

  const label = cleanText(raw.label, "label", LABEL_LIMITS.maxLabel);
  if (label.error) return { ok: false, error: label.error };
  if (!label.value) return { ok: false, error: "label is empty" };

  const catRaw = str(raw.category).toLowerCase().replace(/[\s-]+/g, "_");
  const category = (catRaw || "other") as LabelCategory;
  if (!(LABEL_CATEGORIES as readonly string[]).includes(category)) return { ok: false, error: `unknown category "${catRaw.slice(0, 30)}"` };

  const aliases = parseAliases(raw.aliases);
  if (!Array.isArray(aliases)) return { ok: false, error: aliases.error };
  const labelNorm = normalizeLabelText(label.value);
  const cleanAliases = aliases.filter((a) => normalizeLabelText(a) !== labelNorm);

  const entity = cleanText(raw.entityName, "entity", LABEL_LIMITS.maxLabel);
  if (entity.error) return { ok: false, error: entity.error };
  const sourceId = cleanText(raw.sourceId, "source id", LABEL_LIMITS.maxSourceId);
  if (sourceId.error) return { ok: false, error: sourceId.error };
  const evidence = cleanText(raw.evidence, "evidence", LABEL_LIMITS.maxEvidence);
  if (evidence.error) return { ok: false, error: evidence.error };
  const licenseRow = cleanText(raw.licenseNote, "licence note", LABEL_LIMITS.maxLicense);
  if (licenseRow.error) return { ok: false, error: licenseRow.error };

  let confidence = DEFAULT_LABEL_CONFIDENCE[defaults.sourceClass];
  const cRaw = typeof raw.confidence === "number" ? String(raw.confidence) : str(raw.confidence);
  if (cRaw !== "") {
    const n = Number(cRaw.replace(/%$/, ""));
    if (!Number.isFinite(n)) return { ok: false, error: "confidence is not a number" };
    const c = n > 1 && n <= 100 ? n / 100 : n;
    if (c < 0 || c > 1) return { ok: false, error: "confidence must be between 0 and 1 (or a percentage up to 100)" };
    confidence = Math.round(c * 1000) / 1000;
  }

  let observedAt: string | null = null;
  const oRaw = str(raw.observedAt);
  if (oRaw) {
    const t = Date.parse(oRaw);
    if (!Number.isFinite(t)) return { ok: false, error: "observed date is not a valid date" };
    if (t > now.getTime() + 86_400_000) return { ok: false, error: "observed date is in the future" };
    observedAt = new Date(t).toISOString();
  }

  const source = defaults.source.trim();
  if (!source || source.length > LABEL_LIMITS.maxSource) return { ok: false, error: `source name must be 1-${LABEL_LIMITS.maxSource} characters` };

  return {
    ok: true,
    record: {
      chain,
      address,
      category,
      label: label.value,
      aliases: cleanAliases,
      entityName: entity.value,
      sourceClass: defaults.sourceClass,
      source,
      sourceId: sourceId.value ?? "",
      confidence,
      observedAt,
      evidence: evidence.value,
      licenseNote: licenseRow.value ?? defaults.licenseNote ?? null,
      status: "active",
      updatedAt: now.toISOString(),
    },
  };
}

// ---- resolution -------------------------------------------------------------------------------------------------------------

export interface LabelCandidate {
  origin: "builtin" | "registry" | "label";
  rankName: LabelRankName;
  rank: number;
  category: LabelCategory;
  label: string;
  aliases: string[];
  entityName: string | null;
  source: string;
  sourceId: string;
  confidence: number;
  observedAt: string | null;
  evidence: string | null;
  licenseNote: string | null;
}

export interface ResolvedLabel {
  chain: Chain;
  address: string;
  effective: LabelCandidate;
  alternatives: LabelCandidate[];
  conflict: boolean;
  conflictReasons: string[];
  /** Same-rank, confident labels with a different infrastructure category: no label is applied until a person decides. */
  contested: boolean;
}

function fromBaseline(e: KnownEntity): LabelCandidate {
  const builtin = e.source === "builtin";
  const rankName: LabelRankName = builtin ? "builtin" : "registry";
  return { origin: rankName, rankName, rank: LABEL_SOURCE_RANK[rankName], category: e.kind, label: e.label, aliases: [], entityName: null, source: e.source, sourceId: "", confidence: 1, observedAt: null, evidence: null, licenseNote: null };
}

function fromRecord(r: EntityLabelRecord): LabelCandidate {
  return { origin: "label", rankName: r.sourceClass, rank: LABEL_SOURCE_RANK[r.sourceClass], category: r.category, label: r.label, aliases: r.aliases, entityName: r.entityName, source: r.source, sourceId: r.sourceId, confidence: r.confidence, observedAt: r.observedAt, evidence: r.evidence, licenseNote: r.licenseNote };
}

const compareCandidates = (a: LabelCandidate, b: LabelCandidate) =>
  b.rank - a.rank ||
  b.confidence - a.confidence ||
  (b.observedAt ?? "").localeCompare(a.observedAt ?? "") ||
  a.source.localeCompare(b.source) ||
  a.sourceId.localeCompare(b.sourceId);

const nameSet = (c: LabelCandidate) => new Set([c.label, ...c.aliases].map(normalizeLabelText).filter(Boolean));

function sameEntity(a: LabelCandidate, b: LabelCandidate): boolean {
  if (a.entityName && b.entityName && normalizeLabelText(a.entityName) === normalizeLabelText(b.entityName)) return true;
  const na = nameSet(a);
  for (const n of nameSet(b)) if (na.has(n)) return true;
  return false;
}

function resolveCandidates(chain: Chain, address: string, candidates: LabelCandidate[], minConfidence: number): ResolvedLabel | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort(compareCandidates);
  const effective = sorted[0]!;
  const alternatives = sorted.slice(1);
  const reasons: string[] = [];
  let contested = false;
  for (const alt of alternatives) {
    const catDiffers = alt.category !== effective.category;
    const nameDiffers = !sameEntity(effective, alt);
    if (catDiffers) reasons.push(`${alt.source}: category ${alt.category} vs ${effective.category}`);
    else if (nameDiffers) reasons.push(`${alt.source}: "${alt.label}" vs "${effective.label}"`);
    const infra = (c: LabelCandidate) => (LABEL_INFRA_CATEGORIES as readonly string[]).includes(c.category);
    if (catDiffers && alt.rank === effective.rank && alt.confidence >= minConfidence && effective.confidence >= minConfidence && (infra(alt) || infra(effective))) contested = true;
  }
  return { chain, address, effective, alternatives, conflict: reasons.length > 0, conflictReasons: reasons, contested };
}

/** Resolves every address that has at least one candidate. Retracted records are ignored. */
export function resolveLabels(baseline: readonly KnownEntity[], records: readonly EntityLabelRecord[], minConfidence = MIN_PROJECTION_CONFIDENCE): Map<string, ResolvedLabel> {
  const groups = new Map<string, { chain: Chain; address: string; list: LabelCandidate[] }>();
  const add = (chain: Chain, address: string, c: LabelCandidate) => {
    const k = `${chain}|${address}`;
    const g = groups.get(k) ?? { chain, address, list: [] };
    g.list.push(c);
    groups.set(k, g);
  };
  for (const e of baseline) add(e.chain, e.address, fromBaseline(e));
  for (const r of records) if (r.status === "active") add(r.chain, r.address, fromRecord(r));
  const out = new Map<string, ResolvedLabel>();
  for (const [k, g] of groups) {
    const r = resolveCandidates(g.chain, g.address, g.list, minConfidence);
    if (r) out.set(k, r);
  }
  return out;
}

/**
 * Entities for the known-entity index: the baseline (builtin + registry) unchanged, plus labels for addresses the baseline does not
 * know. Only infrastructure categories above the confidence floor, and never a contested address.
 */
export function mergeLabelEntities(baseline: readonly KnownEntity[], records: readonly EntityLabelRecord[], minConfidence = MIN_PROJECTION_CONFIDENCE): KnownEntity[] {
  const known = new Set(baseline.map((e) => `${e.chain}|${e.address}`));
  const extra: KnownEntity[] = [];
  for (const [k, r] of resolveLabels(baseline, records, minConfidence)) {
    if (known.has(k) || r.effective.origin !== "label" || r.contested) continue;
    if (r.effective.confidence < minConfidence) continue;
    if (!(LABEL_INFRA_CATEGORIES as readonly string[]).includes(r.effective.category)) continue;
    extra.push({ chain: r.chain, address: r.address, kind: r.effective.category as KnownEntity["kind"], label: r.effective.label, source: `label:${r.effective.source}` });
  }
  return [...baseline, ...extra];
}

/** Addresses grouped by the entity a source linked them to. A label claim, not evidence of common control. */
export function groupByEntity(resolved: ReadonlyMap<string, ResolvedLabel>): { entityName: string; chain: Chain; addresses: string[] }[] {
  const groups = new Map<string, { entityName: string; chain: Chain; addresses: string[] }>();
  for (const r of resolved.values()) {
    const name = r.effective.entityName;
    if (!name) continue;
    const k = `${r.chain}|${normalizeLabelText(name)}`;
    const g = groups.get(k) ?? { entityName: name, chain: r.chain, addresses: [] };
    g.addresses.push(r.address);
    groups.set(k, g);
  }
  return [...groups.values()].filter((g) => g.addresses.length > 1).sort((a, b) => b.addresses.length - a.addresses.length || a.entityName.localeCompare(b.entityName));
}

// ---- import planning --------------------------------------------------------------------------------------------------------

export interface LabelRowError {
  /** 1-based data row (the CSV header is not counted). */
  row: number;
  message: string;
}

export interface LabelConflict {
  chain: Chain;
  address: string;
  effectiveLabel: string;
  effectiveSource: string;
  reasons: string[];
  /** The incoming label was stored but a stronger label stays in effect. */
  heldBack: boolean;
  contested: boolean;
}

export interface LabelImportPlan {
  total: number;
  created: EntityLabelRecord[];
  updated: EntityLabelRecord[];
  unchanged: number;
  rejected: LabelRowError[];
  conflicts: LabelConflict[];
  /** Incoming labels that conflict with a stronger effective label. They are stored, never applied. */
  heldBack: number;
  /** Records to write (created + updated). */
  records: EntityLabelRecord[];
  history: LabelHistoryEntry[];
}

const sameContent = (a: EntityLabelRecord, b: EntityLabelRecord) => JSON.stringify({ ...a, updatedAt: "" }) === JSON.stringify({ ...b, updatedAt: "" });

export function planLabelImport(input: {
  rows: readonly RawLabelRow[];
  existing: readonly EntityLabelRecord[];
  baseline: readonly KnownEntity[];
  defaults: LabelImportDefaults;
  actor: string;
  now: Date;
  maxRows?: number;
}): LabelImportPlan {
  const max = input.maxRows ?? LABEL_LIMITS.maxRows;
  if (input.rows.length > max) throw new LabelImportRefusedError(`An import can hold at most ${max} rows; this file has ${input.rows.length}.`);
  const existingByKey = new Map(input.existing.map((r) => [labelKey(r), r]));
  const seenInFile = new Map<string, number>();
  const rejected: LabelRowError[] = [];
  const created: EntityLabelRecord[] = [];
  const updated: EntityLabelRecord[] = [];
  const history: LabelHistoryEntry[] = [];
  let unchanged = 0;
  const at = input.now.toISOString();

  input.rows.forEach((raw, i) => {
    const row = i + 1;
    const v = validateLabelRow(raw, input.defaults, input.now);
    if (!v.ok) {
      rejected.push({ row, message: v.error });
      return;
    }
    const rec = v.record;
    const key = labelKey(rec);
    const firstRow = seenInFile.get(key);
    if (firstRow !== undefined) {
      rejected.push({ row, message: `duplicate of row ${firstRow} (same address, source and source id)` });
      return;
    }
    seenInFile.set(key, row);
    const before = existingByKey.get(key);
    if (!before) {
      created.push(rec);
      history.push({ chain: rec.chain, address: rec.address, source: rec.source, sourceId: rec.sourceId, action: "created", actor: input.actor, note: null, before: null, after: rec, at });
      return;
    }
    if (before.status === "retracted") {
      rejected.push({ row, message: "this label was retracted by a person; restore it explicitly instead of re-importing it" });
      return;
    }
    // Keep the source class the label was first stored with: an import cannot raise its own rank.
    const next: EntityLabelRecord = { ...rec, sourceClass: before.sourceClass };
    if (sameContent(before, next)) {
      unchanged++;
      return;
    }
    updated.push(next);
    history.push({ chain: next.chain, address: next.address, source: next.source, sourceId: next.sourceId, action: "updated", actor: input.actor, note: null, before, after: next, at });
  });

  const records = [...created, ...updated];
  const touched = new Set(records.map((r) => `${r.chain}|${r.address}`));
  const incomingKeys = new Set(records.map(labelKey));
  const afterRecords = [...input.existing.filter((r) => !incomingKeys.has(labelKey(r))), ...records];
  const resolved = resolveLabels(input.baseline, afterRecords);
  const conflicts: LabelConflict[] = [];
  let heldBack = 0;
  for (const k of touched) {
    const r = resolved.get(k);
    if (!r || !r.conflict) continue;
    const incomingHere = records.filter((x) => `${x.chain}|${x.address}` === k);
    const effectiveIsIncoming = incomingHere.some((x) => r.effective.origin === "label" && x.source === r.effective.source && x.sourceId === r.effective.sourceId);
    if (!effectiveIsIncoming) heldBack += incomingHere.length;
    conflicts.push({ chain: r.chain, address: r.address, effectiveLabel: r.effective.label, effectiveSource: r.effective.source, reasons: r.conflictReasons, heldBack: !effectiveIsIncoming, contested: r.contested });
  }
  return { total: input.rows.length, created, updated, unchanged, rejected, conflicts, heldBack, records, history };
}

// ---- retract / restore ------------------------------------------------------------------------------------------------------

export class LabelChangeRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LabelChangeRefusedError";
  }
}

/** Retract or restore one label. A person's decision: needs a user actor and an audit note of at least 10 characters. */
export function planLabelStatusChange(record: EntityLabelRecord, to: LabelStatus, input: { actor: string; note: string; now: Date }): { record: EntityLabelRecord; history: LabelHistoryEntry } {
  if (!(input.actor === "user" || input.actor.startsWith("user:"))) throw new LabelChangeRefusedError("Only a person can retract or restore a label.");
  const note = input.note.trim();
  if (note.length < 10) throw new LabelChangeRefusedError("An audit note of at least 10 characters is required.");
  if (record.status === to) throw new LabelChangeRefusedError(`The label is already ${to}.`);
  const after: EntityLabelRecord = { ...record, status: to, updatedAt: input.now.toISOString() };
  return {
    record: after,
    history: { chain: record.chain, address: record.address, source: record.source, sourceId: record.sourceId, action: to === "retracted" ? "retracted" : "restored", actor: input.actor, note, before: record, after, at: after.updatedAt },
  };
}

// ---- optional external sources ----------------------------------------------------------------------------------------------

/**
 * Optional adapter for a label source the owner has access to. No vendor adapter ships with SMIA: access, terms and licence differ
 * per source and nothing here assumes bulk access to any of them. An adapter returns raw rows in the same shape as an import.
 */
export interface ExternalLabelSource {
  id: string;
  description: string;
  licenseNote?: string;
  fetchLabels(input: { chain: Chain; addresses: readonly string[] }): Promise<RawLabelRow[]>;
}

export interface LabelRefreshResult {
  /** Set when nothing was attempted (e.g. no adapter configured). Not an error. */
  skipped?: string;
  perSource: { id: string; status: "ok" | "error"; message?: string; plan?: LabelImportPlan }[];
}

/** Refresh labels from the configured adapters. A missing adapter or a failing one never throws and never blocks the app. */
export async function refreshExternalLabels(input: {
  sources: readonly ExternalLabelSource[];
  chain: Chain;
  addresses: readonly string[];
  existing: readonly EntityLabelRecord[];
  baseline: readonly KnownEntity[];
  actor: string;
  now: Date;
  maxAddresses?: number;
}): Promise<LabelRefreshResult> {
  if (input.sources.length === 0) return { skipped: "No external label source is configured. Imports and manual labels still work.", perSource: [] };
  const addresses = [...new Set(input.addresses)].slice(0, input.maxAddresses ?? 100);
  if (addresses.length === 0) return { skipped: "No addresses to refresh.", perSource: [] };
  const perSource: LabelRefreshResult["perSource"] = [];
  for (const src of input.sources) {
    try {
      const rows = await src.fetchLabels({ chain: input.chain, addresses });
      const plan = planLabelImport({
        rows,
        existing: input.existing,
        baseline: input.baseline,
        defaults: { chain: input.chain, source: src.id, sourceClass: "external", licenseNote: src.licenseNote ?? null },
        actor: input.actor,
        now: input.now,
      });
      perSource.push({ id: src.id, status: "ok", plan });
    } catch (e) {
      perSource.push({ id: src.id, status: "error", message: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    }
  }
  return { perSource };
}

// ---- export -----------------------------------------------------------------------------------------------------------------

export const LABEL_EXPORT_COLUMNS = ["chain", "address", "label", "category", "aliases", "entity", "source_class", "source", "source_id", "confidence", "observed_at", "evidence", "license_note", "status", "updated_at"] as const;

function csvCell(v: string): string {
  // Cells that start like a spreadsheet formula are prefixed with an apostrophe (import removes it again).
  const guarded = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

export function exportLabelsCsv(records: readonly EntityLabelRecord[]): string {
  const lines = [LABEL_EXPORT_COLUMNS.join(",")];
  for (const r of records) {
    lines.push(
      [r.chain, r.address, r.label, r.category, r.aliases.join("|"), r.entityName ?? "", r.sourceClass, r.source, r.sourceId, String(r.confidence), r.observedAt ?? "", r.evidence ?? "", r.licenseNote ?? "", r.status, r.updatedAt]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export function exportLabelsJson(records: readonly EntityLabelRecord[]): string {
  return JSON.stringify({ exportedFormat: "smia-entity-labels-1", labels: records }, null, 2);
}
