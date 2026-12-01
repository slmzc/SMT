"use server";

import { revalidatePath } from "next/cache";
import { runTokenDiscovery } from "@/lib/token-discovery";
import { logger } from "@/lib/logger";

export interface TokenDiscoveryState {
  ok: boolean;
  message: string;
}

export async function discoverTokensAction(): Promise<TokenDiscoveryState> {
  try {
    const res = await runTokenDiscovery();
    revalidatePath("/tokens");
    if (!res.provider) return { ok: false, message: "Automatic token discovery is not configured or is disabled." };
    return { ok: true, message: `Reviewed ${res.considered} tokens: ${res.created} created, ${res.updated} updated, ${res.invalid} invalid.` };
  } catch (e) {
    logger.error("discoverTokensAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Token discovery failed. Check provider availability and server logs." };
  }
}
