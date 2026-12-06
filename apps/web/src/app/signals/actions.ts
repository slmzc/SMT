"use server";

import { revalidatePath } from "next/cache";
import { logger } from "@/lib/logger";
import { recomputeSignals } from "@/lib/signals";
import type { ActionState } from "@/components/action-form";

function state(ok: boolean, message: string): ActionState { return { ok, message, at: Date.now() }; }

export async function recomputeSignalsAction(_prev: ActionState | null): Promise<ActionState> {
  try {
    const r = await recomputeSignals();
    logger.info("signals recomputed", { ...r });
    revalidatePath("/signals");
    const total = r.created + r.updated + r.expired + r.withdrawn;
    return state(true, `Signals recomputed: ${total} signal(s).`);
  } catch (e) {
    logger.error("recomputeSignalsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : String(e));
  }
}
