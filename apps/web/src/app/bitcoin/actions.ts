"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { btcAddressType, normalizeBtcAddress } from "@smia/shared";
import { addBtcWallet, runBtcScan } from "@/lib/bitcoin";
import { logger } from "@/lib/logger";
import { getBtcRepository, getConfig } from "@/lib/repository";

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
    const r = await addBtcWallet(String(formData.get("address") ?? ""), String(formData.get("label") ?? ""), String(formData.get("category") ?? "other"));
    return done(`saved=${r.existed ? "already followed: the name and type were updated" : "added"}`);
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
