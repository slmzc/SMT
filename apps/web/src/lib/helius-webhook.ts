import "server-only";
import { logger } from "./logger";
import { getConfig } from "./repository";

/**
 * Helius webhook management via their REST API.
 * Lets the app add/remove watched addresses without visiting the Helius dashboard.
 *
 * API docs: https://docs.helius.dev/webhooks/webhook-management
 * NOT verified against the live Helius service from the sandbox.
 */

const API_BASE = "https://api.helius.xyz/v0/webhooks";

interface HeliusWebhook {
  webhookID: string;
  wallet: string;
  webhookURL: string;
  transactionTypes: string[];
  accountAddresses: string[];
  webhookType: string;
  authHeader?: string;
  active: boolean;
}

function requireKeys(): { apiKey: string; webhookId: string } {
  const cfg = getConfig();
  if (!cfg.heliusKey) throw new Error("HELIUS_API_KEY is not configured.");
  if (!cfg.heliusWebhookId) throw new Error("HELIUS_WEBHOOK_ID is not configured. Create a webhook on helius.dev first, then set HELIUS_WEBHOOK_ID.");
  return { apiKey: cfg.heliusKey, webhookId: cfg.heliusWebhookId };
}

/** Get the current webhook state from Helius. */
export async function getWebhook(): Promise<HeliusWebhook> {
  const { apiKey, webhookId } = requireKeys();
  const res = await fetch(`${API_BASE}/${webhookId}?api-key=${apiKey}`, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Helius GET webhook failed (${res.status}): ${text.slice(0, 200)}`);
  }
  return res.json();
}

/** List all addresses currently on the webhook. */
export async function listWebhookAddresses(): Promise<string[]> {
  const wh = await getWebhook();
  return wh.accountAddresses ?? [];
}

/** Add addresses to the webhook (deduped). Returns updated list. */
export async function addWebhookAddresses(addresses: string[]): Promise<string[]> {
  const { apiKey, webhookId } = requireKeys();
  const wh = await getWebhook();
  const existing = new Set(wh.accountAddresses ?? []);
  const toAdd = addresses.filter((a) => !existing.has(a));
  if (toAdd.length === 0) return [...existing];

  const updated = [...existing, ...toAdd];
  const res = await fetch(`${API_BASE}/${webhookId}?api-key=${apiKey}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      webhookURL: wh.webhookURL,
      transactionTypes: wh.transactionTypes,
      accountAddresses: updated,
      webhookType: wh.webhookType,
      authHeader: wh.authHeader,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Helius PUT webhook failed (${res.status}): ${text.slice(0, 200)}`);
  }
  logger.info("helius webhook: addresses added", { added: toAdd.length, total: updated.length });
  return updated;
}

/** Remove addresses from the webhook. Returns updated list. */
export async function removeWebhookAddresses(addresses: string[]): Promise<string[]> {
  const { apiKey, webhookId } = requireKeys();
  const wh = await getWebhook();
  const removeSet = new Set(addresses);
  const updated = (wh.accountAddresses ?? []).filter((a) => !removeSet.has(a));

  const res = await fetch(`${API_BASE}/${webhookId}?api-key=${apiKey}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      webhookURL: wh.webhookURL,
      transactionTypes: wh.transactionTypes,
      accountAddresses: updated,
      webhookType: wh.webhookType,
      authHeader: wh.authHeader,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Helius PUT webhook failed (${res.status}): ${text.slice(0, 200)}`);
  }
  logger.info("helius webhook: addresses removed", { removed: addresses.length, total: updated.length });
  return updated;
}

/** Sync: ensure all given addresses are on the webhook (add missing, don't remove extras). */
export async function syncWebhookAddresses(addresses: string[]): Promise<{ added: number; total: number }> {
  const wh = await getWebhook();
  const existing = new Set(wh.accountAddresses ?? []);
  const toAdd = addresses.filter((a) => !existing.has(a));
  if (toAdd.length === 0) return { added: 0, total: existing.size };

  const updated = await addWebhookAddresses(toAdd);
  return { added: toAdd.length, total: updated.length };
}

/** Check if webhook management is available (both keys configured). */
export function isWebhookManageable(): boolean {
  try {
    const cfg = getConfig();
    return Boolean(cfg.heliusKey && cfg.heliusWebhookId);
  } catch {
    return false;
  }
}
