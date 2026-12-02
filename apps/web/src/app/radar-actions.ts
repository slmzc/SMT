"use server";

import { revalidatePath } from "next/cache";
import { WINNER_SOURCE } from "@smia/shared";
import { logger } from "@/lib/logger";
import { getRepository } from "@/lib/repository";
import { runWalletMonitor } from "@/lib/wallet-monitor";

/** One bounded check of the wallets that are due. `unattended` = repeated by an open page: automation share only. */
export async function checkWalletsAction(unattended: boolean): Promise<string> {
  try {
    const r = await runWalletMonitor("manual", { unattended: unattended === true });
    revalidatePath("/");
    if (!("walletsPolled" in r)) return r.reason;
    const parts = [`${r.walletsPolled} wallet(s) checked`, `${r.newEvents} new trade(s)`];
    if (r.walletsEnrolled) parts.push(`${r.walletsEnrolled} started (their trades count from now)`);
    if (r.stoppedReason) parts.push(r.stoppedReason);
    return parts.join(" · ");
  } catch (e) {
    logger.error("checkWalletsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return "The check failed. See the server logs.";
  }
}

export async function followWinnersAction(): Promise<void> {
  try {
    const repo = await getRepository();
    const events = await repo.listDiscoveryEvents({ sources: [WINNER_SOURCE], limit: 2000 });
    for (const address of [...new Set(events.map((e) => e.address))].slice(0, 200)) {
      const w = await repo.findWallet("solana", address);
      // Archived or excluded wallets stay as the person left them.
      if (w && w.status === "active" && !w.isMonitored) await repo.setFlags(w.id, { isMonitored: true });
    }
  } catch (e) {
    logger.error("followWinnersAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  revalidatePath("/");
  revalidatePath("/winners");
}

export async function followWalletAction(formData: FormData): Promise<void> {
  try {
    const repo = await getRepository();
    const w = await repo.getWallet(String(formData.get("id") ?? ""));
    if (w && w.status === "active") await repo.setFlags(w.id, { isMonitored: true, isWatchlisted: true });
  } catch (e) {
    logger.error("followWalletAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  revalidatePath("/", "layout");
}
