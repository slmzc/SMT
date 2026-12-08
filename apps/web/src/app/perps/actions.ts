"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { isPerpAddress } from "@smia/shared";
import { throttledScan } from "@/lib/auto-scan";
import { logger } from "@/lib/logger";
import { addManualTraders, refreshLeaderboard, runPerpScan } from "@/lib/perps";
import { getConfig, getPerpRepository } from "@/lib/repository";
import { getSettingValues } from "@/lib/runtime-settings";

const PINNED_COOKIE = "smia-pinned-coins";
const PINNED_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

/** What a form gets back: the page redraws in place and shows the message; nothing navigates. */
export interface ActionState { ok: boolean; message: string; at: number }
const reply = (ok: boolean, message: string): ActionState => {
  revalidatePath("/perps");
  revalidatePath("/");
  return { ok, message, at: Date.now() };
};
const fail = (e: unknown, what: string) => {
  logger.error(`perps: ${what} failed`, { error: e instanceof Error ? e.name : "error" });
  return reply(false, e instanceof Error ? e.message.slice(0, 200) : "That did not work.");
};
const live = () => getConfig().mode === "live";
const NEEDS_LIVE = "Reading Hyperliquid needs live mode. Demo mode shows synthetic examples only.";

export async function checkNowAction(): Promise<ActionState> {
  if (!live()) return reply(false, NEEDS_LIVE);
  try {
    const r = await runPerpScan({ limit: 40 });
    return reply(!r.problem || r.checked > 0, r.problem && !r.checked ? r.problem : `checked ${r.checked}, failed ${r.failed}, changes ${r.events}`);
  } catch (e) { return fail(e, "check"); }
}

export async function refreshLeaderboardAction(): Promise<ActionState> {
  if (!live()) return reply(false, NEEDS_LIVE);
  try {
    const r = await refreshLeaderboard(getPerpRepository());
    return reply(true, `leaderboard read: ${r.read} accounts, ${r.picked} picked`);
  } catch (e) { return fail(e, "leaderboard"); }
}

export async function addTraderAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const r = await addManualTraders(String(formData.get("addresses") ?? ""), String(formData.get("label") ?? ""));
    if (!r.added && !r.existed) return reply(false, `None of the entries is a wallet address (${r.invalid.slice(0, 3).join(", ")}).`);
    return reply(true, `added ${r.added}, already followed ${r.existed}${r.invalid.length ? `, not valid ${r.invalid.length}` : ""}`);
  } catch (e) { return fail(e, "add"); }
}

export async function traderAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const address = String(formData.get("address") ?? "").toLowerCase();
  const op = String(formData.get("op") ?? "");
  if (!isPerpAddress(address)) return reply(false, "That is not a wallet address.");
  const repo = getPerpRepository();
  try {
    if (op === "pause") await repo.setTraderActive(address, false);
    else if (op === "resume") await repo.setTraderActive(address, true);
    else if (op === "remove") await repo.removeTrader(address);
    else if (op === "rename") {
      const name = String(formData.get("label") ?? "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 40);
      await repo.setTraderLabel(address, name || null, name ? "user" : "none");
    } else if (op === "unname") await repo.setTraderLabel(address, null, "none");
    else return reply(false, "Unknown action.");
    return reply(true, op === "rename" ? "name saved" : op === "unname" ? "name removed" : op === "remove" ? "removed" : op === "pause" ? "paused" : "resumed");
  } catch (e) { return fail(e, op); }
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

/** Read the pinned-coins cookie. */
export async function getPinnedCoins(): Promise<string[]> {
  const jar = await cookies();
  const raw = jar.get(PINNED_COOKIE)?.value ?? "";
  return raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];
}

/** Toggle a coin in the pinned list. */
export async function pinCoinAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const coin = String(formData.get("coin") ?? "").trim().toUpperCase();
  if (!coin || coin.length > 20) return reply(false, "Invalid coin.");
  const jar = await cookies();
  const current = await getPinnedCoins();
  const idx = current.indexOf(coin);
  if (idx >= 0) {
    current.splice(idx, 1);
  } else {
    current.push(coin);
  }
  jar.set(PINNED_COOKIE, current.join(","), {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: PINNED_MAX_AGE,
  });
  return reply(true, idx >= 0 ? `${coin} unpinned` : `${coin} pinned`);
}
