"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { normalizeAddress } from "@smia/shared";
import { logger } from "@/lib/logger";
import {
  addWebhookAddresses,
  removeWebhookAddresses,
  listWebhookAddresses,
  syncWebhookAddresses,
  isWebhookManageable,
} from "@/lib/helius-webhook";
import type { ActionState } from "@/components/action-form";

function state(ok: boolean, message: string): ActionState {
  return { ok, message, at: Date.now() };
}

const addressSchema = z.string().min(32).max(64);

/** Add a single Solana address to the Helius webhook. */
export async function addWebhookAddressAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const raw = (formData.get("address") as string)?.trim();
  const parsed = addressSchema.safeParse(raw);
  if (!parsed.success) return state(false, "Invalid Solana address.");
  try {
    const addr = normalizeAddress("solana", parsed.data);
    const updated = await addWebhookAddresses([addr]);
    revalidatePath("/webhooks");
    return state(true, `Address added to webhook. Total: ${updated.length}`);
  } catch (e) {
    logger.error("addWebhookAddressAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : "Failed to add address.");
  }
}

/** Remove a single address from the Helius webhook. */
export async function removeWebhookAddressAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const raw = (formData.get("address") as string)?.trim();
  if (!raw) return state(false, "Address required.");
  try {
    const updated = await removeWebhookAddresses([raw]);
    revalidatePath("/webhooks");
    return state(true, `Address removed. Total: ${updated.length}`);
  } catch (e) {
    logger.error("removeWebhookAddressAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : "Failed to remove address.");
  }
}

/** Sync all active Solana wallets to the webhook. */
export async function syncWebhookAction(_prev: ActionState | null): Promise<ActionState> {
  try {
    // Import dynamically to avoid circular deps
    const { followedWallets } = await import("@/lib/wallet-monitor");
    const wallets = await followedWallets();
    const solanaAddresses = wallets
      .filter((w) => !w.isSynthetic)
      .map((w) => w.address);

    if (solanaAddresses.length === 0) return state(false, "No active Solana wallets found to sync.");

    const result = await syncWebhookAddresses(solanaAddresses);
    revalidatePath("/webhooks");
    return state(true, `Synced: ${result.added} new address(es) added. Total: ${result.total}`);
  } catch (e) {
    logger.error("syncWebhookAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : "Sync failed.");
  }
}

/** List current webhook addresses (for server component). */
export async function getWebhookAddresses(): Promise<{ ok: true; addresses: string[] } | { ok: false; error: string }> {
  if (!isWebhookManageable()) return { ok: false, error: "HELIUS_API_KEY and HELIUS_WEBHOOK_ID required." };
  try {
    const addresses = await listWebhookAddresses();
    return { ok: true, addresses };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to load webhook addresses." };
  }
}

/** Check if webhook management is configured. */
export async function checkWebhookStatus(): Promise<{ manageable: boolean }> {
  return { manageable: isWebhookManageable() };
}
