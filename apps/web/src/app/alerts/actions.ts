"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ALERTS_KEY } from "@/lib/alerts";
import { logger } from "@/lib/logger";
import { getAppSettingsRepository } from "@/lib/repository";
import { sendTelegram, telegramReady } from "@/lib/telegram";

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
  const r = await sendTelegram("SMR test message. If you can read this, alerts can reach you.");
  redirect(r.ok ? "/alerts?saved=test" : `/alerts?error=${encodeURIComponent(r.reason ?? "Not sent.")}`);
}
