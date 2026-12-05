"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isPerpAddress } from "@smia/shared";
import { logger } from "@/lib/logger";
import { addManualTrader, refreshLeaderboard, runPerpScan } from "@/lib/perps";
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
    const r = await addManualTrader(String(formData.get("address") ?? ""), String(formData.get("label") ?? "") || null);
    return done(`saved=${r.existed ? "already followed: the name was saved on the existing entry" : "added"}`);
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
    else if (op === "rename") await repo.setTraderLabel(address, String(formData.get("label") ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 40) || null);
    return done(`saved=${op}`);
  } catch (e) { return done(fail(e, op)); }
}
