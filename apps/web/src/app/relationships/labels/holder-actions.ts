"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AUTO_LABEL_SOURCE, CHAINS, HOLDER_CATEGORIES, LABEL_LIMITS, MANUAL_LABEL_SOURCE, isValidAddress, labelKey, normalizeAddress, planLabelStatusChange, type EntityLabelRecord, type LabelHistoryEntry } from "@smia/shared";
import { loadLabelContext } from "@/lib/entity-labels";
import { logger } from "@/lib/logger";

const NOTE = "Changed from the holders list by the user";
/** Only a path inside the app: the value comes from a form. */
const back = (v: unknown) => (typeof v === "string" && v.startsWith("/") && !v.startsWith("//") && v.length < 600 ? v : "/explore");

const base = z.object({ chain: z.enum(CHAINS), address: z.string().min(1).max(64), back: z.string().optional() });
const nameSchema = base.extend({ name: z.string().trim().min(1).max(LABEL_LIMITS.maxLabel), category: z.enum(HOLDER_CATEGORIES) });

/** The person's own name for an address. It outranks the automatic one; the automatic one is kept but no longer wins. */
export async function renameHolderAction(formData: FormData): Promise<void> {
  const parsed = nameSchema.safeParse(Object.fromEntries(formData));
  const to = back(formData.get("back"));
  if (!parsed.success || !isValidAddress(parsed.data.chain, parsed.data.address)) redirect(to);
  const { chain, name, category } = parsed.data;
  try {
    const address = normalizeAddress(chain, parsed.data.address);
    const ctx = await loadLabelContext();
    const now = new Date().toISOString();
    const before = ctx.all.find((r) => labelKey(r) === labelKey({ chain, address, source: MANUAL_LABEL_SOURCE, sourceId: "edit" })) ?? null;
    const record: EntityLabelRecord = {
      chain, address, category, label: name, aliases: [], entityName: null, sourceClass: "manual", source: MANUAL_LABEL_SOURCE, sourceId: "edit",
      confidence: 0.8, observedAt: now, evidence: "Named by the user in the holders list.", licenseNote: null, status: "active", updatedAt: now,
    };
    const history: LabelHistoryEntry = { chain, address, source: record.source, sourceId: record.sourceId, action: before ? "updated" : "created", actor: "user", note: NOTE, before, after: record, at: now };
    await ctx.repo.applyLabelChanges({ records: [record], history: [history] });
    revalidatePath("/relationships/labels");
  } catch (e) {
    logger.error("renameHolderAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  redirect(to);
}

/**
 * Removes the names the holders list put on an address: the automatic one and the person's earlier edit. They are retracted,
 * not deleted (the history stays), and an automatic name is not put back. Built-in names and imported labels are not touched.
 */
export async function removeHolderLabelAction(formData: FormData): Promise<void> {
  const parsed = base.safeParse(Object.fromEntries(formData));
  const to = back(formData.get("back"));
  if (!parsed.success || !isValidAddress(parsed.data.chain, parsed.data.address)) redirect(to);
  try {
    const { chain } = parsed.data;
    const address = normalizeAddress(chain, parsed.data.address);
    const ctx = await loadLabelContext();
    const mine = ctx.all.filter((r) => r.chain === chain && r.address === address && r.status === "active" && (r.source === AUTO_LABEL_SOURCE || r.source === MANUAL_LABEL_SOURCE));
    if (mine.length) {
      const changes = mine.map((r) => planLabelStatusChange(r, "retracted", { actor: "user", note: NOTE, now: new Date() }));
      await ctx.repo.applyLabelChanges({ records: changes.map((c) => c.record), history: changes.map((c) => c.history) });
    }
    revalidatePath("/relationships/labels");
  } catch (e) {
    logger.error("removeHolderLabelAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  redirect(to);
}
