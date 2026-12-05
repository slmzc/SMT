"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isPerpAddress } from "@smia/shared";
import { logger } from "@/lib/logger";
import { addManualTraders, refreshLeaderboard, runPerpScan } from "@/lib/perps";
import { throttledScan } from "@/lib/auto-scan";
import { getSettingValues } from "@/lib/runtime-settings";
import { getConfig, getPerpRepository } from "@/lib/repository";

const done = (q: string): never => {
  revalidatePath("/perps");
  redirect(`/perps?${q}`);
};
/** redirect() works by throwing; it must not be mistaken for a failure. */
const isRedirect = (e: unknown) => typeof (e as { digest?: unknown } | null)?.digest === "string" && String((e as { digest: string }).digest).startsWith("NEXT_REDIRECT");
const fail = (e: unknown, what: string) => {
  if (isRedirect(e)) throw e;
  logger.error(`perps: ${what} failed`, { error: e instanceof Error ? e.name : "error" });
  return `error=${encodeURIComponent(e instanceof Error ? e.message.slice(0, 200) : "That did not work.")}`;
};
const live = () => getConfig().mode === "live";
const NEEDS_LIVE = "error=" + encodeURIComponent("Reading Hyperliquid needs live mode. Demo mode shows synthetic examples only.");

export async function checkNowAction(): Promise<void> {
  if (!live()) return done(NEEDS_LIVE);
  try {
    const r = await runPerpScan({ limit: 40 });
    return done(`saved=${encodeURIComponent(`checked ${r.checked}, failed ${r.failed}, changes ${r.events}`)}${r.problem ? `&error=${encodeURIComponent(r.problem)}` : ""}`);
  } catch (e) { return done(fail(e, "check")); }
}

export async function refreshLeaderboardAction(): Promise<void> {
  if (!live()) return done(NEEDS_LIVE);
  try {
    const r = await refreshLeaderboard(getPerpRepository());
    return done(`saved=${encodeURIComponent(`leaderboard read: ${r.read} accounts, ${r.picked} picked`)}`);
  } catch (e) { return done(fail(e, "leaderboard")); }
}

export async function addTraderAction(formData: FormData): Promise<void> {
  try {
    const r = await addManualTraders(String(formData.get("addresses") ?? ""), String(formData.get("label") ?? ""));
    if (!r.added && !r.existed) return done(`error=${encodeURIComponent(`None of the entries is a wallet address (${r.invalid.slice(0, 3).join(", ")}).`)}`);
    return done(`saved=${encodeURIComponent(`added ${r.added}, already followed ${r.existed}${r.invalid.length ? `, not valid ${r.invalid.length}` : ""}`)}`);
  } catch (e) { return done(fail(e, "add")); }
}

export async function traderAction(formData: FormData): Promise<void> {
  const address = String(formData.get("address") ?? "").toLowerCase();
  const op = String(formData.get("op") ?? "");
  if (!isPerpAddress(address)) return done("");
  const repo = getPerpRepository();
  try {
    if (op === "pause") await repo.setTraderActive(address, false);
    else if (op === "resume") await repo.setTraderActive(address, true);
    else if (op === "remove") await repo.removeTrader(address);
    else if (op === "rename") {
      const name = String(formData.get("label") ?? "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 40);
      await repo.setTraderLabel(address, name || null, name ? "user" : "none");
    } else if (op === "unname") await repo.setTraderLabel(address, null, "none");
    return done(`saved=${op}`);
  } catch (e) { return done(fail(e, op)); }
}

/** Called by the open page on a timer. The server decides whether anything is stale enough to read; never throws to the page. */
export async function autoCheckPerpsAction(): Promise<{ ran: boolean; checked: number; changes: number }> {
  if (!live()) return { ran: false, checked: 0, changes: 0 };
  try {
    const v = await getSettingValues();
    const minutes = v.perpAutoMinutes ?? 5;
    const traders = await getPerpRepository().listTraders({ activeOnly: true });
    const oldest = traders.reduce((m, x) => Math.min(m, x.lastCheckedAt ? Date.parse(x.lastCheckedAt) : 0), Date.now());
    return await throttledScan("perps", { minutes, oldest: traders.length ? oldest : null }, async () => {
      const r = await runPerpScan({ limit: 20 });
      return { checked: r.checked, changes: r.events };
    });
  } catch (e) {
    logger.warn("perps: automatic check failed", { error: e instanceof Error ? e.name : "error" });
    return { ran: false, checked: 0, changes: 0 };
  }
}
