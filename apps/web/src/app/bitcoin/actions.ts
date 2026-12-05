"use server";

import { revalidatePath } from "next/cache";
import { btcAddressType, normalizeBtcAddress } from "@smia/shared";
import { throttledScan } from "@/lib/auto-scan";
import { addBtcWallet, addBtcWallets, addedMessage, runBtcScan } from "@/lib/bitcoin";
import { logger } from "@/lib/logger";
import { getBtcRepository, getConfig } from "@/lib/repository";
import { getSettingValues } from "@/lib/runtime-settings";

/** What a form gets back: the page redraws in place and shows the message; nothing navigates. */
export interface ActionState { ok: boolean; message: string; at: number }
const reply = (ok: boolean, message: string): ActionState => {
  revalidatePath("/bitcoin");
  revalidatePath("/");
  return { ok, message, at: Date.now() };
};
const fail = (e: unknown, what: string) => {
  logger.error(`bitcoin: ${what} failed`, { error: e instanceof Error ? e.name : "error" });
  return reply(false, e instanceof Error ? e.message.slice(0, 200) : "That did not work.");
};

export async function addWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const r = await addBtcWallets(String(formData.get("addresses") ?? ""), String(formData.get("label") ?? ""), String(formData.get("category") ?? "other"));
    if (!r.added && !r.existed) return reply(false, `None of the addresses is a valid Bitcoin address (${r.invalid.slice(0, 3).join(", ")}). Only mainnet addresses are accepted.`);
    return reply(true, addedMessage(r));
  } catch (e) { return fail(e, "add"); }
}

export async function checkNowAction(): Promise<ActionState> {
  if (getConfig().mode !== "live") return reply(false, "Reading Bitcoin needs live mode. Demo mode shows synthetic examples only.");
  try {
    const r = await runBtcScan({ limit: 30 });
    return reply(true, `checked ${r.checked}, failed ${r.failed}, new transactions ${r.newTxs}`);
  } catch (e) { return fail(e, "check"); }
}

export async function walletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const address = normalizeBtcAddress(String(formData.get("address") ?? ""));
  const op = String(formData.get("op") ?? "");
  if (!btcAddressType(address)) return reply(false, "That is not a valid Bitcoin address.");
  const repo = getBtcRepository();
  try {
    if (op === "pause") await repo.setActive(address, false);
    else if (op === "resume") await repo.setActive(address, true);
    else if (op === "remove") await repo.removeWallet(address);
    else if (op === "rename") await addBtcWallet(address, String(formData.get("label") ?? ""), String(formData.get("category") ?? "other"));
    else return reply(false, "Unknown action.");
    return reply(true, op === "rename" ? "saved" : op === "remove" ? "removed" : op === "pause" ? "paused" : "resumed");
  } catch (e) { return fail(e, op); }
}

/** Called by the open page on a timer. The server decides whether anything is stale enough to read; never throws to the page. */
export async function autoCheckBitcoinAction(): Promise<{ ran: boolean; checked: number; changes: number }> {
  if (getConfig().mode !== "live") return { ran: false, checked: 0, changes: 0 };
  try {
    const v = await getSettingValues();
    const wallets = (await getBtcRepository().listWallets()).filter((w) => w.active);
    const oldest = wallets.reduce((m, x) => Math.min(m, x.lastCheckedAt ? Date.parse(x.lastCheckedAt) : 0), Date.now());
    return await throttledScan("bitcoin", { minutes: v.btcAutoMinutes ?? 5, oldest: wallets.length ? oldest : null }, async () => {
      const r = await runBtcScan({ limit: 15 });
      return { checked: r.checked, changes: r.newTxs };
    });
  } catch (e) {
    logger.warn("bitcoin: automatic check failed", { error: e instanceof Error ? e.name : "error" });
    return { ran: false, checked: 0, changes: 0 };
  }
}
