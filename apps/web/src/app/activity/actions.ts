"use server";

import { revalidatePath } from "next/cache";
import { retryWallet, setWalletMuted } from "@smia/shared";
import { getWalletMonitorRepository } from "@/lib/repository";
import { runWalletMonitor } from "@/lib/wallet-monitor";
import { logger } from "@/lib/logger";

const fail = (what: string, e: unknown) => logger.error(`${what} failed`, { error: e instanceof Error ? e.message : String(e) });

/** Start / pause scheduled monitoring. The default is paused: a new deployment spends no provider calls until a person starts it. */
export async function setMonitoringPausedAction(formData: FormData): Promise<void> {
  const paused = String(formData.get("paused")) === "true";
  try {
    await (await getWalletMonitorRepository()).setControl(paused, paused ? "Paused from the Live Activity page" : null);
    logger.info("monitoring control changed", { paused });
  } catch (e) {
    fail("setMonitoringPausedAction", e);
  }
  revalidatePath("/activity");
}

/** Runs one bounded monitoring pass now (allowed while paused: it is an explicit user action). */
export async function runMonitorNowAction(): Promise<void> {
  try {
    const r = await runWalletMonitor("manual");
    logger.info("monitor run now", { ran: r.ran, status: r.status });
  } catch (e) {
    fail("runMonitorNowAction", e);
  }
  revalidatePath("/activity");
}

export async function muteWalletAction(formData: FormData): Promise<void> {
  const walletId = String(formData.get("walletId") || "");
  const muted = String(formData.get("muted")) === "true";
  try {
    const repo = await getWalletMonitorRepository();
    const [state] = await repo.getStates([walletId]);
    if (state) await setWalletMuted(repo, walletId, muted, state.tier);
  } catch (e) {
    fail("muteWalletAction", e);
  }
  revalidatePath("/activity");
}

export async function retryWalletAction(formData: FormData): Promise<void> {
  const walletId = String(formData.get("walletId") || "");
  try {
    await retryWallet(await getWalletMonitorRepository(), walletId);
  } catch (e) {
    fail("retryWalletAction", e);
  }
  revalidatePath("/activity");
}
