"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isValidAddress } from "@smia/shared";
import { logger } from "@/lib/logger";
import { getConfig, getRepository } from "@/lib/repository";

export async function nameEntityAction(formData: FormData): Promise<void> {
  const address = String(formData.get("address") ?? "");
  if (!isValidAddress("solana", address)) redirect("/wallets");
  const label = String(formData.get("label") ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 80) || null;
  try {
    const repo = await getRepository();
    let wallet = await repo.findWallet("solana", address);
    if (!wallet && label) {
      await repo.ingestDiscovery({ chain: "solana", address, source: "manual", reason: "Named on its profile", dedupeKey: "named", seenAt: new Date().toISOString(), isSynthetic: getConfig().mode === "demo" });
      wallet = await repo.findWallet("solana", address);
    }
    if (wallet) await repo.setLabel(wallet.id, label);
  } catch (e) {
    logger.error("nameEntityAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  revalidatePath(`/entity/${address}`);
  redirect(`/entity/${address}`);
}
