import "server-only";
import { NATIVE_SYMBOL, leaseBudget, refreshWalletHistory, utcDay, type EvmChain, type WalletDetail, type WalletRepository } from "@smia/shared";
import { AlchemyProvider } from "./alchemy";
import type { getRuntimeConfig } from "./runtime-settings";

/** Alchemy requests are counted per chain, apart from the Helius budget, each with the same daily cap. */
export async function refreshEvmWallet(repo: WalletRepository, wallet: WalletDetail, chain: EvmChain, cfg: Awaited<ReturnType<typeof getRuntimeConfig>>): Promise<{ ok: boolean; message: string }> {
  const key = cfg.alchemyKeys[chain];
  if (!key) return { ok: false, message: `No Alchemy key is set for ${chain} on the server. Add it in your hosting environment variables and redeploy.` };
  const maxPages = cfg.heliusMaxPages;
  const lease = await leaseBudget(repo, { provider: `alchemy:${chain}`, day: utcDay(new Date()), calls: maxPages * 2 + 20, dailyCap: cfg.dailyApiCap });
  const provider = new AlchemyProvider(chain, key, { maxCalls: lease.granted });
  try {
    if (lease.granted < 2) return { ok: false, message: `Daily API budget for ${chain} is used up. It resets at 05:30 am.` };
    const res = await refreshWalletHistory(repo, provider, wallet, { maxPages });
    return {
      ok: true,
      message: `Read ${res.transactionsFetched} transaction(s); ${res.tradesInserted} new trade(s) stored.` +
        (res.historyComplete ? "" : " History is PARTIAL.") +
        (provider.internalIncluded ? "" : ` This network did not report internal transfers, so sales paid in ${NATIVE_SYMBOL[chain]} may be missing.`),
    };
  } finally {
    await lease.wallets(repo).addProviderUsage(`alchemy:${chain}`, utcDay(new Date()), provider.calls);
    await lease.release();
  }
}
