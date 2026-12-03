"use server";

import { isEvmChain } from "@smia/shared";
import { loadEvmLaunch } from "@/lib/evm-intel";
import { refreshEvmWallet } from "@/lib/evm-history";
import { logger } from "@/lib/logger";
import { getRepository, getTokenRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";

/** Saves the first five early buyers and reads their history, so their result on the token can be shown. */
export async function checkEvmBuyersAction(formData: FormData): Promise<void> {
  try {
    const token = await (await getTokenRepository()).getToken(String(formData.get("id")));
    const cfg = await getRuntimeConfig();
    if (!token || !isEvmChain(token.chain) || cfg.mode !== "live") return;
    const launch = (await loadEvmLaunch(token.chain, token.address, { read: true }))?.data;
    const repo = await getRepository();
    const started = Date.now();
    for (const b of launch?.buyers.slice(0, 5) ?? []) {
      if (Date.now() - started > 40_000) break;
      await repo.ingestDiscovery({ chain: token.chain, address: b.address, source: "evm-early-buyer", reason: `Early buyer #${b.rank} of ${token.symbol ?? token.address}`, dedupeKey: `evm-early|${token.address}` });
      const wallet = await repo.findWallet(token.chain, b.address);
      const detail = wallet ? await repo.getWallet(wallet.id) : null;
      // Archived or excluded wallets stay as the person left them.
      if (detail?.status === "active") await refreshEvmWallet(repo, detail, token.chain, cfg).catch((e) => logger.warn("evm buyer refresh failed", { error: e instanceof Error ? e.message : "error" }));
    }
  } catch (e) {
    logger.error("checkEvmBuyersAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
}
