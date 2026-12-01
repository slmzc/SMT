"use server";

import { revalidatePath } from "next/cache";
import { createCampaignFromTopWallets, runReverseCampaign } from "@/lib/reverse-campaign";
import { logger } from "@/lib/logger";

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
