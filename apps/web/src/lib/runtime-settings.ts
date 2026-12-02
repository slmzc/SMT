import "server-only";
import {
  DEFAULT_CONSENSUS_CONFIG, DEFAULT_LIFECYCLE_CONFIG, lifecycleFromSettings, monitorFromSettings, validateLifecycleConfig, validateMonitorConfig,
  type ConsensusConfig, type LifecycleConfig, type MonitorConfig, type SettingValues,
} from "@smia/shared";
import type { AppConfig } from "./env";
import { logger } from "./logger";
import { getAppSettingsRepository, getConfig } from "./repository";
import { monitorConfigFromEnv } from "./monitor-env";

/**
 * Effective configuration = environment/code defaults with the operator's stored overrides on top.
 * A missing table (migration 0028 not applied, so nothing could have been saved) means "no overrides".
 * Any other read error is thrown: a lower budget set by the operator must never be silently ignored.
 */
export async function getSettingValues(): Promise<SettingValues> {
  try {
    return await (await getAppSettingsRepository()).get();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/app_settings/.test(message) && /does not exist|schema cache/i.test(message)) {
      logger.warn("app_settings is missing; apply migration 0028", {});
      return {};
    }
    throw e;
  }
}

export async function getRuntimeConfig(): Promise<AppConfig> {
  const base = getConfig();
  const v = await getSettingValues();
  return {
    ...base,
    dailyApiCap: v.dailyApiCap ?? base.dailyApiCap,
    automationShare: v.automationShare ?? base.automationShare,
    candidateMaxPages: v.candidateMaxPages ?? base.candidateMaxPages,
  };
}

/** A stored combination that no longer fits changed environment values is ignored as a whole and logged. */
function checked<T>(what: string, build: () => T, fallback: T): T {
  try {
    return build();
  } catch (e) {
    logger.error(`stored ${what} settings are invalid; using defaults`, { error: e instanceof Error ? e.message : String(e) });
    return fallback;
  }
}

export async function getMonitorSettings(): Promise<MonitorConfig> {
  const v = await getSettingValues();
  const base = monitorConfigFromEnv();
  return checked("monitoring", () => validateMonitorConfig(monitorFromSettings(v, base)), base);
}

export async function getLifecycleSettings(): Promise<LifecycleConfig> {
  const v = await getSettingValues();
  const base = { ...DEFAULT_LIFECYCLE_CONFIG };
  return checked("qualification", () => validateLifecycleConfig(lifecycleFromSettings(v, base)), base);
}

export async function getConsensusSettings(): Promise<ConsensusConfig> {
  const v = await getSettingValues();
  return {
    ...DEFAULT_CONSENSUS_CONFIG,
    windowMinutes: v.consensusWindowMinutes ?? DEFAULT_CONSENSUS_CONFIG.windowMinutes,
    cooldownMinutes: v.consensusCooldownMinutes ?? DEFAULT_CONSENSUS_CONFIG.cooldownMinutes,
    minGroups: v.consensusMinGroups ?? DEFAULT_CONSENSUS_CONFIG.minGroups,
  };
}

export async function getSchedulerSettings(): Promise<{ maintenance: { startHour: number; endHour: number } | null; maxFailures: number }> {
  const v = await getSettingValues();
  const maintenance = v.maintenanceStartHour !== undefined && v.maintenanceEndHour !== undefined
    ? { startHour: v.maintenanceStartHour, endHour: v.maintenanceEndHour } : null;
  return { maintenance, maxFailures: v.jobMaxFailures ?? 5 };
}
