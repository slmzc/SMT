"use server";

import { revalidatePath } from "next/cache";
import { logger } from "@/lib/logger";
import { getPoolRepository } from "@/lib/repository";
import type { ActionState } from "@/components/action-form";

function state(ok: boolean, message: string): ActionState { return { ok, message, at: Date.now() }; }

export async function addPoolWatchAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  try {
    const chain = (fd.get("chain") as string)?.trim();
    const address = (fd.get("address") as string)?.trim();
    const symbol = (fd.get("symbol") as string)?.trim() || undefined;
    const name = (fd.get("name") as string)?.trim() || undefined;
    const notes = (fd.get("notes") as string)?.trim() || undefined;
    if (!chain || !address) return state(false, "Chain and token address are required.");
    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) return state(false, "Invalid EVM address (0x + 40 hex chars).");
    const repo = getPoolRepository();
    if (!repo) return state(false, "Pool monitor requires live mode with Supabase.");
    await repo.addWatch(chain, address, symbol, name, notes);
    logger.info("pool watch added", { chain, address, symbol });
    revalidatePath("/pools");
    return state(true, `Watch added: ${symbol ?? address.slice(0, 10)}… on ${chain}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.error("addPoolWatchAction failed", { error: msg });
    if (/duplicate key|unique/i.test(msg)) return state(false, "This token is already being watched on this chain.");
    return state(false, msg);
  }
}

export async function removePoolWatchAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  try {
    const id = Number(fd.get("id"));
    if (!id) return state(false, "Invalid watch ID.");
    const repo = getPoolRepository();
    if (!repo) return state(false, "Pool monitor requires live mode.");
    await repo.removeWatch(id);
    logger.info("pool watch removed", { id });
    revalidatePath("/pools");
    return state(true, "Watch removed.");
  } catch (e) {
    logger.error("removePoolWatchAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : String(e));
  }
}

export async function togglePoolWatchAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  try {
    const id = Number(fd.get("id"));
    const active = fd.get("active") === "true";
    if (!id) return state(false, "Invalid watch ID.");
    const repo = getPoolRepository();
    if (!repo) return state(false, "Pool monitor requires live mode.");
    await repo.toggleWatch(id, active);
    revalidatePath("/pools");
    return state(true, active ? "Watch activated." : "Watch paused.");
  } catch (e) {
    logger.error("togglePoolWatchAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : String(e));
  }
}

export async function acknowledgeAlertAction(_prev: ActionState | null, fd: FormData): Promise<ActionState> {
  try {
    const id = Number(fd.get("id"));
    if (!id) return state(false, "Invalid alert ID.");
    const repo = getPoolRepository();
    if (!repo) return state(false, "Pool monitor requires live mode.");
    await repo.acknowledgeAlert(id);
    revalidatePath("/pools");
    return state(true, "Alert acknowledged.");
  } catch (e) {
    logger.error("acknowledgeAlertAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : String(e));
  }
}
