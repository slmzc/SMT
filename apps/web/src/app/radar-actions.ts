"use server";

import { revalidatePath } from "next/cache";
import { MAIN_TAG, SyntheticTokenProvider, WINNER_SOURCE, findSuccessors, isValidAddress, syntheticAddress } from "@smia/shared";
import { HeliusProvider } from "@/lib/helius";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { logger } from "@/lib/logger";
import { getT } from "@/lib/lang-server";
import { getConfig, getRepository } from "@/lib/repository";
import { repeatWinners } from "@/lib/repeat-winners";
import { runWalletMonitor } from "@/lib/wallet-monitor";

/** One bounded check of the wallets that are due. `unattended` = repeated by an open page: automation share only. */
export async function checkWalletsAction(unattended: boolean): Promise<string> {
  const t = await getT();
  try {
    const r = await runWalletMonitor("manual", { unattended: unattended === true });
    revalidatePath("/");
    // The only reason for "unavailable". The variable name is passed in so it never ships in browser code.
    if (!("walletsPolled" in r)) return t("Live monitoring needs a configured database and {name}.", { name: "HELIUS_API_KEY" });
    const parts = [t("{n} wallet(s) checked", { n: r.walletsPolled }), t("{n} new trade(s)", { n: r.newEvents })];
    if (r.mains?.found) parts.push(t("{n} new wallet(s) paid by a watched main wallet ({buys} buy(s))", { n: r.mains.found, buys: r.mains.buys }));
    if (r.walletsEnrolled) parts.push(t("{n} started (their trades count from now)", { n: r.walletsEnrolled }));
    if (r.stoppedReason) parts.push(r.stoppedReason);
    return parts.join(" · ");
  } catch (e) {
    logger.error("checkWalletsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return t("The check failed. See the server logs.");
  }
}

export async function followWinnersAction(): Promise<void> {
  try {
    const repo = await getRepository();
    // One win can be luck: only wallets with wins on two or more different tokens.
    const events = await repo.listDiscoveryEvents({ sources: [WINNER_SOURCE], limit: 2000 });
    for (const address of repeatWinners(events).slice(0, 200)) {
      const w = await repo.findWallet("solana", address);
      // Archived or excluded wallets stay as the person left them.
      if (w && w.status === "active" && !w.isMonitored) await repo.setFlags(w.id, { isMonitored: true });
    }
  } catch (e) {
    logger.error("followWinnersAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  revalidatePath("/");
  revalidatePath("/winners");
}

export async function followWalletAction(formData: FormData): Promise<void> {
  try {
    const repo = await getRepository();
    const w = await repo.getWallet(String(formData.get("id") ?? ""));
    if (w && w.status === "active") await repo.setFlags(w.id, { isMonitored: true, isWatchlisted: true });
  } catch (e) {
    logger.error("followWalletAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  revalidatePath("/", "layout");
}

/** Watch (or stop watching) a main wallet: what it sends out is checked, and the receivers are followed. Returns whether it is watched now. */
export async function watchMainAction(address: string, watch: boolean): Promise<boolean> {
  let watched = !watch;
  try {
    if (typeof address !== "string" || !isValidAddress("solana", address)) return false;
    const repo = await getRepository();
    let wallet = await repo.findWallet("solana", address);
    if (!wallet) {
      await repo.ingestDiscovery({
        chain: "solana", address, source: "manual", reason: "Added to be watched as a main wallet", dedupeKey: "main-watch",
        seenAt: new Date().toISOString(), isSynthetic: getConfig().mode === "demo",
      });
      wallet = await repo.findWallet("solana", address);
    }
    // Archived or excluded wallets stay as the person left them.
    if (!wallet || wallet.status !== "active") return false;
    if (watch) {
      await repo.addTag(wallet.id, MAIN_TAG, "user");
      await repo.setFlags(wallet.id, { isMonitored: true, isWatchlisted: true });
    } else await repo.removeTag(wallet.id, MAIN_TAG);
    watched = watch;
  } catch (e) {
    logger.error("watchMainAction failed", { error: e instanceof Error ? e.message : String(e) });
  }
  // No revalidatePath here: redrawing this large page from the action response sometimes stalled in the browser.
  // The button shows the returned state, and every page is read fresh when opened.
  return watched;
}

/** Follows the money out of a wallet that stopped trading (up to 3 steps) and follows the likely new wallets. */
export async function findMovedAction(address: string): Promise<{ message: string; found: { address: string; sol: number; at: string; via: string[]; traded: boolean }[] }> {
  try {
    if (typeof address !== "string" || !isValidAddress("solana", address)) return { message: "That is not a Solana address.", found: [] };
    const cfg = await getRuntimeConfig();
    const demo = cfg.mode === "demo";
    if (!demo && (cfg.mode !== "live" || !cfg.heliusKey)) return { message: "This needs a connected database and HELIUS_API_KEY (see Providers).", found: [] };
    const r = await findSuccessors({
      wallets: await getRepository(), dailyCap: cfg.dailyApiCap, synthetic: demo,
      provider: demo ? new SyntheticTokenProvider(syntheticAddress("demo-token-0")) : new HeliusProvider(cfg.heliusKey!),
    }, address);
    const head = r.found.length ? `${r.found.length} likely new wallet(s), now followed (inferred from transfers, not proof).` : "No likely new wallet found. Money sent through an exchange cannot be followed.";
    return { message: [head, `Read ${r.reads} wallet(s).`, r.stoppedReason].filter(Boolean).join(" "), found: r.found };
  } catch (e) {
    logger.error("findMovedAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { message: "The look-up failed. Try again in a minute.", found: [] };
  }
}
