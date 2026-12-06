"use server";

import { revalidatePath } from "next/cache";
import { DEFAULT_LIFECYCLE_CONFIG, SETTING_DEFS, SETTING_GROUPS, applySettingsForm } from "@smia/shared";
import { logger } from "@/lib/logger";
import { monitorConfigFromEnv } from "@/lib/monitor-env";
import { getAppSettingsRepository } from "@/lib/repository";
import type { ActionState } from "@/components/action-form";

function state(ok: boolean, message: string): ActionState { return { ok, message, at: Date.now() }; }

export async function saveSettingsAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const group = SETTING_GROUPS.find((g) => g.id === String(formData.get("group")))?.id;
  if (!group) return state(false, "Unknown settings group.");
  const form = Object.fromEntries(SETTING_DEFS.filter((d) => d.group === group).map((d) => [d.key, String(formData.get(d.key) ?? "")]));
  try {
    const repo = await getAppSettingsRepository();
    const result = applySettingsForm(await repo.get(), group, form, { lifecycle: { ...DEFAULT_LIFECYCLE_CONFIG }, monitor: monitorConfigFromEnv() });
    if (result.ok) {
      await repo.save(result.values, "user");
      revalidatePath("/", "layout");
      return state(true, "Settings saved.");
    }
    return state(false, result.error);
  } catch (e) {
    logger.error("saveSettingsAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, "The settings could not be saved. Check that migration 0028 is applied.");
  }
}
