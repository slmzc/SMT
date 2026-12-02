"use server";

import { revalidatePath } from "next/cache";
import { queueQualifiedTokens, processNextQueuedToken } from "@/lib/token-candidate-queue";
import { extractNextQueuedToken } from "@/lib/token-extraction";
import { logger } from "@/lib/logger";

export interface TokenQueueState {
  ok: boolean;
  message: string;
}

export async function queueQualifiedTokensAction(): Promise<TokenQueueState> {
  try {
    const res = await queueQualifiedTokens();
    revalidatePath("/tokens");
    revalidatePath("/radar");
    return { ok: true, message: `Reviewed ${res.considered} tokens; ${res.queued} qualified token(s) queued for early-buyer extraction.` };
  } catch (e) {
    logger.error("queueQualifiedTokensAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not queue qualified tokens. Check server logs." };
  }
}

export async function processNextQueuedTokenAction(): Promise<TokenQueueState> {
  try {
    const res = await processNextQueuedToken();
    revalidatePath("/tokens");
    revalidatePath("/radar");
    return res.processed
      ? { ok: true, message: res.error ? `Queued token processed with an error: ${res.error}` : "Queued token registered as a discovery target." }
      : { ok: true, message: "No queued qualified tokens." };
  } catch (e) {
    logger.error("processNextQueuedTokenAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not process the token queue. Check server logs." };
  }
}

export async function extractNextQueuedTokenAction(): Promise<TokenQueueState> {
  try {
    const res = await extractNextQueuedToken();
    revalidatePath("/tokens");
    revalidatePath("/radar");
    if (!res.processed) return { ok: true, message: "No queued qualified tokens." };
    if (res.error) return { ok: false, message: `Extraction failed: ${res.error}` };
    const state = res.resumable
      ? ` Partial: ${res.pagesFetchedTotal ?? 0} page(s) so far; run "Extract next" again to continue from the saved cursor.`
      : res.progressStatus === "capped" ? " Stopped at the page limit; launch was not reached." : "";
    return { ok: true, message: `Extraction ${res.resumable ? "step" : "complete"}${res.resumed ? " (resumed)" : ""}: ${res.created ?? 0} candidate(s) created. ${res.summary ?? ""}${state}` };
  } catch (e) {
    logger.error("extractNextQueuedTokenAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not run extraction. Check server logs." };
  }
}
