"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DEFAULT_LIFECYCLE_CONFIG, SETTING_DEFS, SETTING_GROUPS, applySettingsForm } from "@smia/shared";
import { logger } from "@/lib/logger";
import { monitorConfigFromEnv } from "@/lib/monitor-env";
import { getAppSettingsRepository } from "@/lib/repository";

export async function saveSettingsAction(formData: FormData): Promise<void> {
  const group = SETTING_GROUPS.find((g) => g.id === String(formData.get("group")))?.id;
  if (!group) redirect("/settings");
  const form = Object.fromEntries(SETTING_DEFS.filter((d) => d.group === group).map((d) => [d.key, String(formData.get(d.key) ?? "")]));
  let query: string;
  try {
    const repo = await getAppSettingsRepository();
    const result = applySettingsForm(await repo.get(), group, form, { lifecycle: { ...DEFAULT_LIFECYCLE_CONFIG }, monitor: monitorConfigFromEnv() });
    if (result.ok) {
      await repo.save(result.values, "user");
      query = `saved=${group}`;
    } else {
      query = `error=${encodeURIComponent(result.error)}&group=${group}`;
    }
  } catch (e) {
    logger.error("saveSettingsAction failed", { error: e instanceof Error ? e.message : String(e) });
    query = `error=${encodeURIComponent("The settings could not be saved. Check that migration 0028 is applied.")}&group=${group}`;
  }
  revalidatePath("/", "layout");
  redirect(`/settings?${query}#${group}`);
}
