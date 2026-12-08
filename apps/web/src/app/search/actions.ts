"use server";

import { redirect } from "next/navigation";
import { intakeTokenAction } from "@/app/tokens/actions";
import { addWalletAction } from "@/app/wallets/actions";
import { getRepository } from "@/lib/repository";
import { logger } from "@/lib/logger";

export interface QuickAddState { message: string }

/** One click from a search result: save, then open the saved page. Input is validated by the intake actions. */
export async function quickAddAction(_prev: QuickAddState | null, formData: FormData): Promise<QuickAddState> {
  const mode = String(formData.get("mode"));
  const fd = new FormData();
  fd.set("chain", String(formData.get("chain")));
  fd.set("address", String(formData.get("address")));
  fd.set("reason", "Added from search");
  const expected = formData.get("expected");
  if (expected) fd.set("expected", String(expected));

  let target: string;
  if (mode === "token" || mode === "token-analyze") {
    const res = await intakeTokenAction(null, fd);
    if (!res.ok || !res.tokenId) return { message: res.message };
    target = `/tokens/${res.tokenId}${mode === "token-analyze" && res.analyze ? "?analyze=1" : ""}`;
  } else if (mode === "wallet" || mode === "wallet-follow") {
    const res = await addWalletAction(null, fd);
    if (!res.ok || !res.walletId) return { message: res.message };
    const name = String(formData.get("label") ?? "").trim().slice(0, 80);
    if (name) { try { await (await getRepository()).setLabel(res.walletId, name); } catch (e) { logger.error("name after quick add failed", { error: e instanceof Error ? e.message : String(e) }); } }
    if (mode === "wallet-follow") {
      try {
        const repo = await getRepository();
        // An archived or excluded wallet is never reactivated silently.
        if ((await repo.getWallet(res.walletId))?.status === "active") await repo.setFlags(res.walletId, { isMonitored: true, isWatchlisted: true });
      } catch (e) {
        logger.error("follow after quick add failed", { error: e instanceof Error ? e.message : String(e) });
        return { message: "The wallet was saved, but it could not be followed. Open it in the Wallet Database." };
      }
    }
    target = `/wallets/${res.walletId}`;
  } else {
    return { message: "Unknown action." };
  }
  redirect(target);
}
