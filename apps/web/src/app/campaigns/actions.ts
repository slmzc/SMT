"use server";

import { revalidatePath } from "next/cache";
import { createCampaignFromTopWallets, runReverseCampaign } from "@/lib/reverse-campaign";
import { logger } from "@/lib/logger";
import { redirect } from "next/navigation";
import { addBacktrackBudget, createBacktrackCampaign } from "@smia/shared";
import { runBacktrackCampaign } from "@/lib/backtrack";
import { getBacktrackRepository, getTokenRepository } from "@/lib/repository";

export async function createCampaignAction(formData: FormData): Promise<void> {
  const name = ((formData.get("name") as string) || "").trim();
  const limit = Number(formData.get("limit") || 10) || 10;
  try {
    const campaign = await createCampaignFromTopWallets(name, limit);
    logger.info("campaign created", { id: campaign.id, seeds: campaign.seedCount });
    revalidatePath("/campaigns");
  } catch (e) {
    logger.error("createCampaignAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
}

export async function runCampaignAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") || "");
  try {
    const res = await runReverseCampaign(id);
    logger.info("campaign run", { id, ok: res.ok, message: res.message });
    revalidatePath("/campaigns");
    revalidatePath("/radar");
  } catch (e) {
    logger.error("runCampaignAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
}

export async function createBacktrackAction(formData: FormData): Promise<void> {
  let target: string;
  try {
    const tokens = await getTokenRepository();
    const page = await tokens.listTokens({ chain: "solana", status: "active", pageSize: 100 });
    const chosen = new Set(formData.getAll("tokenId").map(String));
    const num = (k: string) => Number(formData.get(k));
    const campaign = await createBacktrackCampaign(await getBacktrackRepository(), {
      name: String(formData.get("name") || ""),
      // Addresses come from the stored registry, never from the form.
      tokens: page.items.filter((t) => chosen.has(t.id)).map((t) => ({ tokenId: t.id, chain: t.chain, mint: t.address, symbol: t.symbol })),
      settings: { minSourceTokens: num("minSourceTokens"), maxWallets: num("maxWallets"), maxApiCalls: num("maxApiCalls") },
    });
    target = `/campaigns/${campaign.id}`;
  } catch (e) {
    const issue = (e as { issues?: { message: string }[] }).issues?.[0]?.message;
    logger.error("createBacktrackAction failed", { error: e instanceof Error ? e.message : String(e) });
    target = `/campaigns?error=${encodeURIComponent(issue ?? "The campaign could not be created.")}`;
  }
  redirect(target);
}

export async function runBacktrackAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") || "");
  let msg: string;
  try {
    msg = (await runBacktrackCampaign(id, "manual")).message;
  } catch (e) {
    logger.error("runBacktrackAction failed", { error: e instanceof Error ? e.message : String(e) });
    msg = "The run failed. Progress is saved; see the server log.";
  }
  revalidatePath("/campaigns");
  redirect(`/campaigns/${encodeURIComponent(id)}?message=${encodeURIComponent(msg)}`);
}

export async function addBudgetAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") || "");
  try {
    await addBacktrackBudget(await getBacktrackRepository(), id, Number(formData.get("extra")));
  } catch (e) {
    logger.error("addBudgetAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  revalidatePath(`/campaigns/${id}`);
}
