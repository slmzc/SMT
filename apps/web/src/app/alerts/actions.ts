"use server";

import { revalidatePath } from "next/cache";
import { ALERTS_BTC_KEY, ALERTS_KEY, ALERTS_PERPS_KEY, ALERTS_TAMIL_KEY, ALERTS_TREND_KEY } from "@/lib/alerts";
import { logger } from "@/lib/logger";
import { getAppSettingsRepository } from "@/lib/repository";
import { sendTelegram, telegramReady } from "@/lib/telegram";
import { alertSettings } from "@/lib/alerts";
import { translator } from "@/lib/lang";
import type { ActionState } from "@/components/action-form";

function state(ok: boolean, message: string): ActionState {
  return { ok, message, at: Date.now() };
}

export async function setAlertsAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const on = formData.get("on") === "1";
  if (on && !telegramReady()) return state(false, "Set up Telegram on the server first (steps below).");
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (on) values[ALERTS_KEY] = 1;
    else delete values[ALERTS_KEY];
    await repo.save(values, "user");
    revalidatePath("/alerts");
    return state(true, on ? "Alerts are ON." : "Alerts are OFF. Nothing is sent.");
  } catch (e) {
    logger.error("setAlertsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, "The switch could not be saved. Check that migration 0028 is applied.");
  }
}

export async function testAlertAction(_prev: ActionState | null): Promise<ActionState> {
  const t = translator((await alertSettings()).lang);
  const r = await sendTelegram(t("SMR test message. If you can read this, alerts can reach you."));
  return state(r.ok, r.ok ? "Test message sent. Look in Telegram." : r.reason ?? "Not sent.");
}

export async function setAlertLanguageAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (formData.get("lang") === "ta") values[ALERTS_TAMIL_KEY] = 1;
    else delete values[ALERTS_TAMIL_KEY];
    await repo.save(values, "user");
    revalidatePath("/alerts");
    return state(true, "Message language saved.");
  } catch (e) {
    logger.error("setAlertLanguageAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, "The switch could not be saved. Check that migration 0028 is applied.");
  }
}

export async function setTrendAlertsAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const on = formData.get("on") === "1";
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (on) values[ALERTS_TREND_KEY] = 1;
    else delete values[ALERTS_TREND_KEY];
    await repo.save(values, "user");
    revalidatePath("/alerts");
    return state(true, on ? "Trend alerts are ON." : "Trend alerts are OFF.");
  } catch (e) {
    logger.error("setTrendAlertsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, "The switch could not be saved. Check that migration 0028 is applied.");
  }
}

export async function setPerpAlertsAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const on = formData.get("on") === "1";
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (on) values[ALERTS_PERPS_KEY] = 1;
    else delete values[ALERTS_PERPS_KEY];
    await repo.save(values, "user");
    revalidatePath("/alerts");
    return state(true, on ? "Top position alerts are ON." : "Top position alerts are OFF.");
  } catch (e) {
    logger.error("setPerpAlertsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, "The switch could not be saved. Check that migration 0028 is applied.");
  }
}

export async function setBtcAlertsAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const on = formData.get("on") === "1";
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (on) values[ALERTS_BTC_KEY] = 1;
    else delete values[ALERTS_BTC_KEY];
    await repo.save(values, "user");
    revalidatePath("/alerts");
    return state(true, on ? "Bitcoin alerts are ON." : "Bitcoin alerts are OFF.");
  } catch (e) {
    logger.error("setBtcAlertsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, "The switch could not be saved. Check that migration 0028 is applied.");
  }
}
