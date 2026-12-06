"use server";

import { revalidatePath } from "next/cache";
import { retryWallet, setWalletMuted } from "@smia/shared";
import { getWalletMonitorRepository } from "@/lib/repository";
import { runWalletMonitor } from "@/lib/wallet-monitor";
import { logger } from "@/lib/logger";
import type { ActionState } from "@/components/action-form";

function state(ok: boolean, message: string): ActionState { return { ok, message, at: Date.now() }; }
const fail = (what: string, e: unknown) => logger.error(`${what} failed`, { error: e instanceof Error ? e.message : String(e) });

/** Start / pause scheduled monitoring. The default is paused: a new deployment spends no provider calls until a person starts it. */
export async function setMonitoringPausedAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const paused = String(formData.get("paused")) === "true";
  try {
    await (await getWalletMonitorRepository()).setControl(paused, paused ? "Paused from the Live Activity page" : null);
    logger.info("monitoring control changed", { paused });
    revalidatePath("/activity");
    return state(true, paused ? "Monitoring paused." : "Monitoring started.");
  } catch (e) {
    fail("setMonitoringPausedAction", e);
    return state(false, e instanceof Error ? e.message : String(e));
  }
}

/** Runs one bounded monitoring pass now (allowed while paused: it is an explicit user action). */
export async function runMonitorNowAction(_prev: ActionState | null): Promise<ActionState> {
  try {
    const r = await runWalletMonitor("manual");
    logger.info("monitor run now", { ran: r.ran, status: r.status });
    revalidatePath("/activity");
    return state(true, `Monitoring pass done: ${r.ran} wallets checked.`);
  } catch (e) {
    fail("runMonitorNowAction", e);
    return state(false, e instanceof Error ? e.message : String(e));
  }
}

export async function muteWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const walletId = String(formData.get("walletId") || "");
  const muted = String(formData.get("muted")) === "true";
  try {
    const repo = await getWalletMonitorRepository();
    const [st] = await repo.getStates([walletId]);
    if (st) await setWalletMuted(repo, walletId, muted, st.tier);
    revalidatePath("/activity");
    return state(true, muted ? "Wallet muted." : "Wallet unmuted.");
  } catch (e) {
    fail("muteWalletAction", e);
    return state(false, e instanceof Error ? e.message : String(e));
  }
}

export async function retryWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const walletId = String(formData.get("walletId") || "");
  try {
    await retryWallet(await getWalletMonitorRepository(), walletId);
    revalidatePath("/activity");
    return state(true, "Wallet marked for retry.");
  } catch (e) {
    fail("retryWalletAction", e);
    return state(false, e instanceof Error ? e.message : String(e));
  }
}
