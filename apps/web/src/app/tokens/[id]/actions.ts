"use server";

import { revalidatePath } from "next/cache";
import { refreshTokenMarketById, refreshTokenResearchById } from "@/lib/token-research";
import { logger } from "@/lib/logger";
import { clearTokenOverride, evaluateTokenQualificationById, setTokenOverride } from "@/lib/token-qualification";

export async function refreshTokenResearchAction(tokenId: string): Promise<void> {
  try {
    await refreshTokenResearchById(tokenId);
    await evaluateTokenQualificationById(tokenId).catch(() => null);
    revalidatePath(`/tokens/${tokenId}`);
  } catch (e) {
    logger.error("refreshTokenResearchAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
}


/** Called when the page opens: new market figures only. Never throws; false = nothing changed. */
export async function refreshTokenMarketAction(tokenId: string): Promise<boolean> {
  try {
    return await refreshTokenMarketById(tokenId);
  } catch (e) {
    logger.warn("token market refresh failed", { error: e instanceof Error ? e.name : "error" });
    return false;
  }
}

export async function evaluateTokenQualificationAction(tokenId: string): Promise<void> {
  try {
    await evaluateTokenQualificationById(tokenId);
    revalidatePath(`/tokens/${tokenId}`);
  } catch (e) {
    logger.error("evaluateTokenQualificationAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
}

export async function setTokenOverrideAction(tokenId: string, status: string, note: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await setTokenOverride(tokenId, { status, note });
    revalidatePath(`/tokens/${tokenId}`);
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    logger.error("setTokenOverrideAction failed", { error });
    return { ok: false, error };
  }
}

export async function clearTokenOverrideAction(tokenId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await clearTokenOverride(tokenId);
    revalidatePath(`/tokens/${tokenId}`);
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    logger.error("clearTokenOverrideAction failed", { error });
    return { ok: false, error };
  }
}
