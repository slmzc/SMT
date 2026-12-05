"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { btcAddressType, normalizeBtcAddress } from "@smia/shared";
import { addBtcWallet, addBtcWallets, addedMessage, runBtcScan } from "@/lib/bitcoin";
import { logger } from "@/lib/logger";
import { throttledScan } from "@/lib/auto-scan";
import { getBtcRepository, getConfig } from "@/lib/repository";
import { getSettingValues } from "@/lib/runtime-settings";

const done = (q: string): never => {
  revalidatePath("/bitcoin");
  redirect(`/bitcoin?${q}`);
};
/** redirect() works by throwing; it must not be mistaken for a failure. */
const isRedirect = (e: unknown) => typeof (e as { digest?: unknown } | null)?.digest === "string" && String((e as { digest: string }).digest).startsWith("NEXT_REDIRECT");
const fail = (e: unknown, what: string) => {
  if (isRedirect(e)) throw e;
  logger.error(`bitcoin: ${what} failed`, { error: e instanceof Error ? e.name : "error" });
  return `error=${encodeURIComponent(e instanceof Error ? e.message.slice(0, 200) : "That did not work.")}`;
};

export async function addWalletAction(formData: FormData): Promise<void> {
  try {
    const r = await addBtcWallets(String(formData.get("addresses") ?? ""), String(formData.get("label") ?? ""), String(formData.get("category") ?? "other"));
    if (!r.added && !r.existed) return done(`error=${encodeURIComponent(`None of the addresses is a valid Bitcoin address (${r.invalid.slice(0, 3).join(", ")}). Only mainnet addresses are accepted.`)}`);
    return done(`saved=${encodeURIComponent(addedMessage(r))}${r.invalid.length ? `&error=${encodeURIComponent("Some entries are not valid Bitcoin addresses and were skipped.")}` : ""}`);
  } catch (e) { return done(fail(e, "add")); }
}

export async function checkNowAction(): Promise<void> {
  if (getConfig().mode !== "live") return done("error=" + encodeURIComponent("Reading Bitcoin needs live mode. Demo mode shows synthetic examples only."));
  try {
    const r = await runBtcScan({ limit: 30 });
    return done(`saved=${encodeURIComponent(`checked ${r.checked}, failed ${r.failed}, new transactions ${r.newTxs}`)}`);
  } catch (e) { return done(fail(e, "check")); }
}

export async function walletAction(formData: FormData): Promise<void> {
  const address = normalizeBtcAddress(String(formData.get("address") ?? ""));
  const op = String(formData.get("op") ?? "");
  if (!btcAddressType(address)) return done("");
  const repo = getBtcRepository();
  try {
    if (op === "pause") await repo.setActive(address, false);
    else if (op === "resume") await repo.setActive(address, true);
    else if (op === "remove") await repo.removeWallet(address);
    else if (op === "rename") await addBtcWallet(address, String(formData.get("label") ?? ""), String(formData.get("category") ?? "other"));
    return done(`saved=${op}`);
  } catch (e) { return done(fail(e, op)); }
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
