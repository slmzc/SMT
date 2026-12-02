"use server";

import { revalidatePath } from "next/cache";
import { logger } from "@/lib/logger";
import { recomputeSignals } from "@/lib/signals";

export async function recomputeSignalsAction(): Promise<void> {
  try {
    logger.info("signals recomputed", { ...(await recomputeSignals()) });
  } catch (e) {
    logger.error("recomputeSignalsAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  revalidatePath("/signals");
}
