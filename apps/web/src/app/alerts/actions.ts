"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ALERTS_BTC_KEY, ALERTS_KEY, ALERTS_PERPS_KEY, ALERTS_TAMIL_KEY, ALERTS_TREND_KEY } from "@/lib/alerts";
import { logger } from "@/lib/logger";
import { getAppSettingsRepository } from "@/lib/repository";
import { sendTelegram, telegramReady } from "@/lib/telegram";
import { alertSettings } from "@/lib/alerts";
import { translator } from "@/lib/lang";

export async function setAlertsAction(formData: FormData): Promise<void> {
  const on = formData.get("on") === "1";
  let query = `saved=${on ? "on" : "off"}`;
  if (on && !telegramReady()) query = `error=${encodeURIComponent("Set up Telegram on the server first (steps below).")}`;
  else {
    try {
      const repo = await getAppSettingsRepository();
      const values = await repo.get();
      // OFF is the default, so it is stored as "no override".
      if (on) values[ALERTS_KEY] = 1;
      else delete values[ALERTS_KEY];
      await repo.save(values, "user");
    } catch (e) {
      logger.error("setAlertsAction failed", { error: e instanceof Error ? e.message : String(e) });
      query = `error=${encodeURIComponent("The switch could not be saved. Check that migration 0028 is applied.")}`;
    }
  }
  revalidatePath("/alerts");
  redirect(`/alerts?${query}`);
}

export async function testAlertAction(): Promise<void> {
  const t = translator((await alertSettings()).lang);
  const r = await sendTelegram(t("SMR test message. If you can read this, alerts can reach you."));
  redirect(r.ok ? "/alerts?saved=test" : `/alerts?error=${encodeURIComponent(r.reason ?? "Not sent.")}`);
}

export async function setAlertLanguageAction(formData: FormData): Promise<void> {
  let query = "saved=language";
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (formData.get("lang") === "ta") values[ALERTS_TAMIL_KEY] = 1;
    else delete values[ALERTS_TAMIL_KEY];
    await repo.save(values, "user");
  } catch (e) {
    logger.error("setAlertLanguageAction failed", { error: e instanceof Error ? e.message : String(e) });
    query = `error=${encodeURIComponent("The switch could not be saved. Check that migration 0028 is applied.")}`;
  }
  revalidatePath("/alerts");
  redirect(`/alerts?${query}`);
}

export async function setTrendAlertsAction(formData: FormData): Promise<void> {
  const on = formData.get("on") === "1";
  let query = `saved=${on ? "trendOn" : "trendOff"}`;
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (on) values[ALERTS_TREND_KEY] = 1;
    else delete values[ALERTS_TREND_KEY];
    await repo.save(values, "user");
  } catch (e) {
    logger.error("setTrendAlertsAction failed", { error: e instanceof Error ? e.message : String(e) });
    query = `error=${encodeURIComponent("The switch could not be saved. Check that migration 0028 is applied.")}`;
  }
  revalidatePath("/alerts");
  redirect(`/alerts?${query}`);
}

export async function setPerpAlertsAction(formData: FormData): Promise<void> {
  const on = formData.get("on") === "1";
  let query = `saved=${on ? "perpsOn" : "perpsOff"}`;
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (on) values[ALERTS_PERPS_KEY] = 1;
    else delete values[ALERTS_PERPS_KEY];
    await repo.save(values, "user");
  } catch (e) {
    logger.error("setPerpAlertsAction failed", { error: e instanceof Error ? e.message : String(e) });
    query = `error=${encodeURIComponent("The switch could not be saved. Check that migration 0028 is applied.")}`;
  }
  revalidatePath("/alerts");
  redirect(`/alerts?${query}`);
}

export async function setBtcAlertsAction(formData: FormData): Promise<void> {
  const on = formData.get("on") === "1";
  let query = `saved=${on ? "btcOn" : "btcOff"}`;
  try {
    const repo = await getAppSettingsRepository();
    const values = await repo.get();
    if (on) values[ALERTS_BTC_KEY] = 1;
    else delete values[ALERTS_BTC_KEY];
    await repo.save(values, "user");
  } catch (e) {
    logger.error("setBtcAlertsAction failed", { error: e instanceof Error ? e.message : String(e) });
    query = `error=${encodeURIComponent("The switch could not be saved. Check that migration 0028 is applied.")}`;
  }
  revalidatePath("/alerts");
  redirect(`/alerts?${query}`);
}
