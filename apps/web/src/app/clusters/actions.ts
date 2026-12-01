"use server";

import { revalidatePath } from "next/cache";
import { rebuildClusters } from "@/lib/clusters";
import { logger } from "@/lib/logger";

export async function rebuildClustersAction(): Promise<void> {
  try {
    await rebuildClusters();
    revalidatePath("/clusters");
  } catch (e) {
    logger.error("rebuildClustersAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
}
