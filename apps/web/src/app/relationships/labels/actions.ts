"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CHAINS, LABEL_LIMITS, LabelChangeRefusedError, LabelImportRefusedError, labelKey, parseLabelImport, planLabelImport, planLabelStatusChange } from "@smia/shared";
import { loadLabelContext } from "@/lib/entity-labels";
import { logger } from "@/lib/logger";

export interface LabelActionState {
  ok: boolean;
  message: string;
  /** Up to 20 short lines (rejected rows, conflicts) for the person to read. */
  details?: string[];
}

function refresh() {
  revalidatePath("/relationships/labels");
  revalidatePath("/relationships");
}

const importSchema = z.object({
  intent: z.enum(["preview", "import"]),
  source: z.string().trim().min(1, "Give the import a source name").max(LABEL_LIMITS.maxSource),
  chain: z.enum(CHAINS),
  format: z.enum(["auto", "csv", "json"]),
  licenseNote: z.string().trim().max(LABEL_LIMITS.maxLicense),
});

/** Preview or import labels from pasted text or an uploaded CSV/JSON file. Imported labels always have the lowest-but-one rank ("import"). */
export async function importLabelsAction(_prev: LabelActionState | null, formData: FormData): Promise<LabelActionState> {
  const parsed = importSchema.safeParse({
    intent: formData.get("intent"),
    source: formData.get("source"),
    chain: formData.get("chain"),
    format: formData.get("format"),
    licenseNote: formData.get("licenseNote") ?? "",
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
  try {
    const file = formData.get("file");
    let text = String(formData.get("text") ?? "");
    if (file instanceof File && file.size > 0) {
      if (file.size > LABEL_LIMITS.maxBytes) return { ok: false, message: `The file is larger than ${LABEL_LIMITS.maxBytes / 1_000_000} MB. Split it into smaller files.` };
      text = await file.text();
    }
    const input = parseLabelImport(text, parsed.data.format);
    const ctx = await loadLabelContext();
    const plan = planLabelImport({
      rows: input.rows,
      existing: ctx.all,
      baseline: ctx.baseline,
      defaults: { chain: parsed.data.chain, source: parsed.data.source, sourceClass: "import", licenseNote: parsed.data.licenseNote || null },
      actor: "user",
      now: new Date(),
    });
    const details = [
      ...plan.rejected.slice(0, 12).map((r) => `Row ${r.row} rejected: ${r.message}`),
      ...plan.conflicts.slice(0, 8).map((c) => `${c.address.slice(0, 6)}…${c.address.slice(-4)}: ${c.heldBack ? "stored but held back by" : "now in effect over"} "${c.effectiveLabel}" (${c.effectiveSource}) — ${c.reasons[0] ?? "conflict"}`),
    ].slice(0, 20);
    const summary = `${plan.created.length} new, ${plan.updated.length} updated, ${plan.unchanged} unchanged, ${plan.rejected.length} rejected, ${plan.conflicts.length} conflict(s)${plan.heldBack ? ` (${plan.heldBack} held back by stronger evidence)` : ""}${input.ignoredColumns.length ? `. Ignored columns: ${input.ignoredColumns.slice(0, 6).join(", ")}` : ""}.`;
    if (parsed.data.intent === "preview") return { ok: true, message: `Preview (nothing saved): ${summary}`, details };
    if (plan.records.length === 0) return { ok: plan.rejected.length === 0, message: `Nothing to save: ${summary}`, details };
    await ctx.repo.applyLabelChanges({ records: plan.records, history: plan.history });
    refresh();
    return { ok: true, message: `Imported: ${summary}`, details };
  } catch (e) {
    if (e instanceof LabelImportRefusedError) return { ok: false, message: e.message };
    logger.error("importLabelsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not import the labels. Check the server logs." };
  }
}

const statusSchema = z.object({
  chain: z.enum(CHAINS),
  address: z.string().min(1).max(64),
  source: z.string().min(1).max(LABEL_LIMITS.maxSource),
  sourceId: z.string().max(LABEL_LIMITS.maxSourceId),
  to: z.enum(["retracted", "active"]),
  note: z.string().trim().min(10, "Audit note must be at least 10 characters").max(500),
});

/** Retract or restore ONE label (a person's decision, audited). The label row is kept; it just stops counting. */
export async function setLabelStatusAction(_prev: LabelActionState | null, formData: FormData): Promise<LabelActionState> {
  const parsed = statusSchema.safeParse({
    chain: formData.get("chain"),
    address: formData.get("address"),
    source: formData.get("source"),
    sourceId: formData.get("sourceId") ?? "",
    to: formData.get("to"),
    note: formData.get("note"),
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
  try {
    const ctx = await loadLabelContext();
    const key = labelKey({ chain: parsed.data.chain, address: parsed.data.address, source: parsed.data.source, sourceId: parsed.data.sourceId });
    const record = ctx.all.find((r) => labelKey(r) === key);
    if (!record) return { ok: false, message: "That label no longer exists." };
    const change = planLabelStatusChange(record, parsed.data.to, { actor: "user", note: parsed.data.note, now: new Date() });
    await ctx.repo.applyLabelChanges({ records: [change.record], history: [change.history] });
    refresh();
    return { ok: true, message: parsed.data.to === "retracted" ? "Label retracted. It no longer counts." : "Label restored." };
  } catch (e) {
    if (e instanceof LabelChangeRefusedError) return { ok: false, message: e.message };
    logger.error("setLabelStatusAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not change the label." };
  }
}
