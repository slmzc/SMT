import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Chain, EntityLabelRecord, LabelCategory, LabelHistoryAction, LabelHistoryEntry, LabelSourceClass, LabelStatus } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/**
 * Supabase helpers for entity labels (migration 0023), used by SupabaseWalletRepository.
 * `applyLabelChanges` writes the history rows FIRST and the label rows second, so a label change is never visible without its
 * audit entry. They are separate requests (not one transaction): if the second fails, the history rows stay and the caller sees
 * the error. Running the same import again repeats the history entries but applies the labels. History is append-only (DB trigger).
 */
export function labelFromRow(r: Row): EntityLabelRecord {
  return {
    chain: r.chain as Chain,
    address: r.address,
    category: r.category as LabelCategory,
    label: r.label,
    aliases: Array.isArray(r.aliases) ? r.aliases : [],
    entityName: r.entity_name ?? null,
    sourceClass: r.source_class as LabelSourceClass,
    source: r.source,
    sourceId: r.source_id ?? "",
    confidence: Number(r.confidence),
    observedAt: r.observed_at ?? null,
    evidence: r.evidence ?? null,
    licenseNote: r.license_note ?? null,
    status: r.status as LabelStatus,
    updatedAt: r.updated_at,
  };
}

export function labelToRow(r: EntityLabelRecord): Row {
  return {
    chain: r.chain,
    address: r.address,
    category: r.category,
    label: r.label,
    aliases: r.aliases,
    entity_name: r.entityName,
    source_class: r.sourceClass,
    source: r.source,
    source_id: r.sourceId,
    confidence: r.confidence,
    observed_at: r.observedAt,
    evidence: r.evidence,
    license_note: r.licenseNote,
    status: r.status,
    updated_at: r.updatedAt,
  };
}

const PAGE = 1000; // PostgREST returns at most 1000 rows per request

export async function fetchLabels(db: SupabaseClient, opts: { chain?: Chain; address?: string; includeRetracted?: boolean; limit?: number } = {}): Promise<EntityLabelRecord[]> {
  const cap = Math.min(Math.max(opts.limit ?? 5000, 1), 20000);
  const out: EntityLabelRecord[] = [];
  for (let from = 0; out.length < cap; from += PAGE) {
    let q = db.from("entity_labels").select("*");
    if (opts.chain) q = q.eq("chain", opts.chain);
    if (opts.address) q = q.eq("address", opts.address);
    if (!opts.includeRetracted) q = q.eq("status", "active");
    const { data, error } = await q.order("updated_at", { ascending: false }).order("id").range(from, from + PAGE - 1);
    fail(error, "list entity labels");
    const rows = (data ?? []) as Row[];
    out.push(...rows.map(labelFromRow));
    if (rows.length < PAGE) break;
  }
  return out.slice(0, cap);
}

export async function writeLabelChanges(db: SupabaseClient, changes: { records: readonly EntityLabelRecord[]; history: readonly LabelHistoryEntry[] }): Promise<void> {
  for (let i = 0; i < changes.history.length; i += 200) {
    const rows = changes.history.slice(i, i + 200).map((h) => ({
      chain: h.chain,
      address: h.address,
      source: h.source,
      source_id: h.sourceId,
      action: h.action,
      actor: h.actor,
      note: h.note,
      before: h.before,
      after: h.after,
      created_at: h.at,
    }));
    const { error } = await db.from("entity_label_history").insert(rows);
    fail(error, "entity label history");
  }
  for (let i = 0; i < changes.records.length; i += 200) {
    const { error } = await db.from("entity_labels").upsert(changes.records.slice(i, i + 200).map(labelToRow), { onConflict: "chain,address,source,source_id" });
    fail(error, "upsert entity labels");
  }
  if (changes.history.length > 0) {
    const a = await db.from("audit_log").insert({ actor: changes.history[0]!.actor, action: "entity_label.change", entity_type: "entity_label", entity_id: `${changes.history.length} change(s)`, detail: { changes: changes.history.length } });
    fail(a.error, "audit");
  }
}

export async function fetchLabelHistory(db: SupabaseClient, opts: { chain?: Chain; address?: string; limit?: number } = {}): Promise<LabelHistoryEntry[]> {
  let q = db.from("entity_label_history").select("*");
  if (opts.chain) q = q.eq("chain", opts.chain);
  if (opts.address) q = q.eq("address", opts.address);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(Math.min(Math.max(opts.limit ?? 100, 1), 1000));
  fail(error, "list entity label history");
  return ((data ?? []) as Row[]).map((r) => ({
    chain: r.chain as Chain,
    address: r.address,
    source: r.source,
    sourceId: r.source_id ?? "",
    action: r.action as LabelHistoryAction,
    actor: r.actor,
    note: r.note ?? null,
    before: r.before ?? null,
    after: r.after ?? null,
    at: r.created_at,
  }));
}
