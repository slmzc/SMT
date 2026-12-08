import "server-only";
import { MemoryAnalysisSnapshotRepository, type AnalysisSnapshotRepository } from "@smia/shared";
import { SupabaseAnalysisSnapshotRepository } from "./supabase-snapshots";
import { MemoryPerpRepository, type PerpRepository } from "@smia/shared";
import { SupabasePerpRepository } from "./supabase-perps";
import { MemoryBtcRepository, type BtcRepository } from "@smia/shared";
import { MemoryAiCaptureRepository, type AiCaptureRepository } from "@smia/shared";
import { SupabaseBtcRepository } from "./supabase-btc";
import { MemoryClusterRepository, type ClusterRepository, MemoryDiscoveryRepository, MemoryWalletRepository, seedSynthetic, type DiscoveryRepository, type WalletRepository } from "@smia/shared";
import { loadConfig, type AppConfig } from "./env";
import { SupabaseWalletRepository } from "./supabase-repository";
import { SupabaseDiscoveryRepository } from "./supabase-discovery-repository";
import { SupabaseTokenRepository } from "./supabase-token-repository";
import { SupabaseTokenResearchRepository } from "./supabase-token-research";
import { SupabaseTokenQualificationRepository } from "./supabase-token-qualification";
import { SupabaseEarlyBuyerRepository } from "./supabase-early-buyers";
import { MemoryEarlyBuyerRepository, type EarlyBuyerRepository, MemoryExtractionProgressRepository, type ExtractionProgressRepository } from "@smia/shared";
import { SupabaseExtractionProgressRepository } from "./supabase-extraction-progress";
import { SupabaseTokenCandidateQueueRepository } from "./supabase-token-candidate-queue";
import { SupabaseTokenObservationRepository } from "./supabase-token-observations";
import { SupabaseReverseCampaignRepository } from "./supabase-reverse-campaign";
import { SupabaseClusterRepository } from "./supabase-clusters";
import { SupabaseBacktrackRepository } from "./supabase-backtrack";
import { MemoryAppSettingsRepository, MemoryJobRepository, type AppSettingsRepository, type JobRepository } from "@smia/shared";
import { SupabaseAppSettingsRepository, SupabaseJobRepository } from "./supabase-settings-jobs";
import { MemoryTokenIdentityRepository, type TokenIdentityRepository } from "@smia/shared";
import { SupabaseTokenIdentityRepository } from "./supabase-token-identity";
import { MemorySignalLogRepository, type SignalLogRepository } from "@smia/shared";
import { SupabaseSignalLogRepository } from "./supabase-signal-log";
import { SupabaseSignalRepository } from "./supabase-signals";
import { MemorySignalRepository, type SignalRepository } from "@smia/shared";
import { MemoryBacktrackRepository, type BacktrackRepository } from "@smia/shared";
import { SupabaseTokenQualificationSettingsRepository } from "./supabase-token-qualification-settings";
import { MemoryTokenQualificationSettingsRepository, type TokenQualificationSettingsRepository } from "@smia/shared";
import { SupabaseWalletLifecycleRepository } from "./supabase-wallet-lifecycle";
import { MemoryWalletLifecycleRepository, type WalletLifecycleRepository } from "@smia/shared";
import { SupabaseWalletMonitorRepository } from "./supabase-wallet-monitor";
import { MemoryWalletMonitorRepository, type WalletMonitorRepository } from "@smia/shared";
import { MemoryTokenRepository, MemoryTokenResearchRepository, MemoryTokenQualificationRepository, type TokenIntakeRepository, type TokenResearchRepository, type TokenGroupRepository } from "@smia/shared";
import { SupabaseTokenGroupRepository } from "./supabase-token-group-repository";
import { SupabasePoolRepository } from "./supabase-pools";
import type { MemoryTokenQualificationRepository as QualificationStore } from "@smia/shared";
import { MemoryTokenCandidateQueueRepository, MemoryTokenObservationRepository, MemoryReverseCampaignRepository, type ReverseCampaignRepository, type TokenObservationRepository, type TokenQueueRepository } from "@smia/shared";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const g = globalThis as unknown as { __smiaRepo?: Promise<WalletRepository>; __smiaDiscovery?: Promise<DiscoveryRepository>; __smiaToken?: Promise<TokenIntakeRepository>; __smiaResearch?: Promise<TokenResearchRepository>; __smiaQualification?: Promise<QualificationStore>; __smiaQueue?: Promise<TokenQueueRepository>; __smiaObservations?: Promise<TokenObservationRepository>; __smiaEarlyBuyers?: Promise<EarlyBuyerRepository>; __smiaExtractionProgress?: Promise<ExtractionProgressRepository>; __smiaCampaigns?: Promise<ReverseCampaignRepository>; __smiaClusters?: Promise<ClusterRepository>; __smiaLifecycle?: Promise<WalletLifecycleRepository>; __smiaMonitor?: Promise<WalletMonitorRepository>; __smiaTokenSettings?: Promise<TokenQualificationSettingsRepository>; __smiaConfig?: AppConfig; __smiaBacktrack?: Promise<BacktrackRepository>; __smiaSignals?: Promise<SignalRepository>; __smiaSettings?: Promise<AppSettingsRepository>; __smiaJobs?: Promise<JobRepository>; __smiaIdentities?: Promise<TokenIdentityRepository>; __smiaSignalLog?: Promise<SignalLogRepository>; __smiaSnapshots?: Promise<AnalysisSnapshotRepository>; __smiaTokenGroups?: Promise<TokenGroupRepository> };

export function getConfig(): AppConfig {
  return (g.__smiaConfig ??= loadConfig());
}

/** Returns the wallet repository for the current mode. Demo mode = in-memory SYNTHETIC data only. */
export function getRepository(): Promise<WalletRepository> {
  if (!g.__smiaRepo) {
    const cfg = getConfig();
    g.__smiaRepo = (async () => {
      if (cfg.mode === "live") return new SupabaseWalletRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") {
        const repo = new MemoryWalletRepository();
        await seedSynthetic(repo);
        return repo;
      }
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaRepo.catch(() => {
      g.__smiaRepo = undefined; // allow retry after fixing configuration
    });
  }
  return g.__smiaRepo;
}

/**
 * Discovery (candidate) repository for the current mode (D9: separate from the wallet repository).
 * Demo mode: in-memory, bound to the SAME synthetic wallet repository (candidates need an existing wallet).
 */
export function getDiscoveryRepository(): Promise<DiscoveryRepository> {
  if (!g.__smiaDiscovery) {
    const cfg = getConfig();
    g.__smiaDiscovery = (async () => {
      if (cfg.mode === "live") return new SupabaseDiscoveryRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryDiscoveryRepository({ wallets: await getRepository() });
      throw new ConfigError("SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).");
    })();
    g.__smiaDiscovery.catch(() => {
      g.__smiaDiscovery = undefined;
    });
  }
  return g.__smiaDiscovery;
}

/** Token registry for the current mode. Manual intake creates a Token/Asset record, never a wallet. */
export function getTokenRepository(): Promise<TokenIntakeRepository> {
  if (!g.__smiaToken) {
    const cfg = getConfig();
    g.__smiaToken = (async () => {
      if (cfg.mode === "live") return new SupabaseTokenRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryTokenRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaToken.catch(() => {
      g.__smiaToken = undefined;
    });
  }
  return g.__smiaToken;
}

/** Research snapshot store for the current mode. */
export function getTokenResearchRepository(): Promise<TokenResearchRepository> {
  if (!g.__smiaResearch) {
    const cfg = getConfig();
    g.__smiaResearch = (async () => {
      if (cfg.mode === "live") return new SupabaseTokenResearchRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryTokenResearchRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaResearch.catch(() => {
      g.__smiaResearch = undefined;
    });
  }
  return g.__smiaResearch;
}

/** Token qualification store for the current mode. */
export function getTokenQualificationRepository(): Promise<QualificationStore> {
  if (!g.__smiaQualification) {
    const cfg = getConfig();
    g.__smiaQualification = (async () => {
      if (cfg.mode === "live") return new SupabaseTokenQualificationRepository(cfg.supabaseUrl!, cfg.supabaseKey!) as unknown as QualificationStore;
      if (cfg.mode === "demo") return new MemoryTokenQualificationRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaQualification.catch(() => {
      g.__smiaQualification = undefined;
    });
  }
  return g.__smiaQualification;
}

/** Token-qualification threshold overrides for the current mode. */
export function getTokenQualificationSettingsRepository(): Promise<TokenQualificationSettingsRepository> {
  if (!g.__smiaTokenSettings) {
    const cfg = getConfig();
    g.__smiaTokenSettings = (async () => {
      if (cfg.mode === "live") return new SupabaseTokenQualificationSettingsRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryTokenQualificationSettingsRepository();
      throw new ConfigError("SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).");
    })();
    g.__smiaTokenSettings.catch(() => {
      g.__smiaTokenSettings = undefined;
    });
  }
  return g.__smiaTokenSettings;
}

/** Qualified-token candidate queue for the current mode. */
export function getTokenQueueRepository(): Promise<TokenQueueRepository> {
  if (!g.__smiaQueue) {
    const cfg = getConfig();
    g.__smiaQueue = (async () => {
      if (cfg.mode === "live") return new SupabaseTokenCandidateQueueRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryTokenCandidateQueueRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaQueue.catch(() => {
      g.__smiaQueue = undefined;
    });
  }
  return g.__smiaQueue;
}

/** Early-buyer observation store for the current mode. */
export function getEarlyBuyerRepository(): Promise<EarlyBuyerRepository> {
  if (!g.__smiaEarlyBuyers) {
    const cfg = getConfig();
    g.__smiaEarlyBuyers = (async () => {
      if (cfg.mode === "live") return new SupabaseEarlyBuyerRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryEarlyBuyerRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaEarlyBuyers.catch(() => {
      g.__smiaEarlyBuyers = undefined;
    });
  }
  return g.__smiaEarlyBuyers;
}

/** Resumable early-buyer extraction progress (SMR-M5) for the current mode. */
export function getExtractionProgressRepository(): Promise<ExtractionProgressRepository> {
  if (!g.__smiaExtractionProgress) {
    const cfg = getConfig();
    g.__smiaExtractionProgress = (async () => {
      if (cfg.mode === "live") return new SupabaseExtractionProgressRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryExtractionProgressRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaExtractionProgress.catch(() => {
      g.__smiaExtractionProgress = undefined;
    });
  }
  return g.__smiaExtractionProgress;
}

/** Token extraction observation store for the current mode. */
export function getTokenObservationRepository(): Promise<TokenObservationRepository> {
  if (!g.__smiaObservations) {
    const cfg = getConfig();
    g.__smiaObservations = (async () => {
      if (cfg.mode === "live") return new SupabaseTokenObservationRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryTokenObservationRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaObservations.catch(() => {
      g.__smiaObservations = undefined;
    });
  }
  return g.__smiaObservations;
}

/** Reverse-discovery campaign store for the current mode. */
export function getReverseCampaignRepository(): Promise<ReverseCampaignRepository> {
  if (!g.__smiaCampaigns) {
    const cfg = getConfig();
    g.__smiaCampaigns = (async () => {
      if (cfg.mode === "live") return new SupabaseReverseCampaignRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryReverseCampaignRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaCampaigns.catch(() => {
      g.__smiaCampaigns = undefined;
    });
  }
  return g.__smiaCampaigns;
}

/** Wallet cluster store for the current mode. */
export function getClusterRepository(): Promise<ClusterRepository> {
  if (!g.__smiaClusters) {
    const cfg = getConfig();
    g.__smiaClusters = (async () => {
      if (cfg.mode === "live") return new SupabaseClusterRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryClusterRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaClusters.catch(() => {
      g.__smiaClusters = undefined;
    });
  }
  return g.__smiaClusters;
}

/** Wallet lifecycle (SMR-M7) + append-only audit history. Demo mode: in-memory, synthetic wallets only. */
export function getWalletLifecycleRepository(): Promise<WalletLifecycleRepository> {
  if (!g.__smiaLifecycle) {
    const cfg = getConfig();
    g.__smiaLifecycle = (async () => {
      if (cfg.mode === "live") return new SupabaseWalletLifecycleRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryWalletLifecycleRepository();
      throw new ConfigError(
        "SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).",
      );
    })();
    g.__smiaLifecycle.catch(() => {
      g.__smiaLifecycle = undefined;
    });
  }
  return g.__smiaLifecycle;
}

/** Live wallet monitoring state, activity events and run log (SMR-M12). Demo mode: in-memory (no live provider, so it stays empty). */
export function getWalletMonitorRepository(): Promise<WalletMonitorRepository> {
  if (!g.__smiaMonitor) {
    const cfg = getConfig();
    g.__smiaMonitor = (async () => {
      if (cfg.mode === "live") return new SupabaseWalletMonitorRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryWalletMonitorRepository();
      throw new ConfigError("SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).");
    })();
    g.__smiaMonitor.catch(() => {
      g.__smiaMonitor = undefined;
    });
  }
  return g.__smiaMonitor;
}

/** Backtracking campaigns (SMR-M9) for the current mode. */
export function getBacktrackRepository(): Promise<BacktrackRepository> {
  if (!g.__smiaBacktrack) {
    const cfg = getConfig();
    g.__smiaBacktrack = (async () => {
      if (cfg.mode === "live") return new SupabaseBacktrackRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemoryBacktrackRepository();
      throw new ConfigError("SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).");
    })();
    g.__smiaBacktrack.catch(() => {
      g.__smiaBacktrack = undefined;
    });
  }
  return g.__smiaBacktrack;
}

/** Consensus signals (SMR-M13) for the current mode. */
export function getSignalRepository(): Promise<SignalRepository> {
  if (!g.__smiaSignals) {
    const cfg = getConfig();
    g.__smiaSignals = (async () => {
      if (cfg.mode === "live") return new SupabaseSignalRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
      if (cfg.mode === "demo") return new MemorySignalRepository();
      throw new ConfigError("SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).");
    })();
    g.__smiaSignals.catch(() => {
      g.__smiaSignals = undefined;
    });
  }
  return g.__smiaSignals;
}

function modeRepository<T>(live: (url: string, key: string) => T, demo: () => T): Promise<T> {
  const cfg = getConfig();
  return (async () => {
    if (cfg.mode === "live") return live(cfg.supabaseUrl!, cfg.supabaseKey!);
    if (cfg.mode === "demo") return demo();
    throw new ConfigError("SMIA is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (live), or SMIA_DEMO_MODE=true (synthetic demo).");
  })();
}

export function getAppSettingsRepository(): Promise<AppSettingsRepository> {
  if (!g.__smiaSettings) {
    g.__smiaSettings = modeRepository<AppSettingsRepository>((u, k) => new SupabaseAppSettingsRepository(u, k), () => new MemoryAppSettingsRepository());
    g.__smiaSettings.catch(() => (g.__smiaSettings = undefined));
  }
  return g.__smiaSettings;
}

export function getJobRepository(): Promise<JobRepository> {
  if (!g.__smiaJobs) {
    g.__smiaJobs = modeRepository<JobRepository>((u, k) => new SupabaseJobRepository(u, k), () => new MemoryJobRepository());
    g.__smiaJobs.catch(() => (g.__smiaJobs = undefined));
  }
  return g.__smiaJobs;
}

export function getTokenIdentityRepository(): Promise<TokenIdentityRepository> {
  if (!g.__smiaIdentities) {
    g.__smiaIdentities = modeRepository<TokenIdentityRepository>((u, k) => new SupabaseTokenIdentityRepository(u, k), () => new MemoryTokenIdentityRepository());
    g.__smiaIdentities.catch(() => (g.__smiaIdentities = undefined));
  }
  return g.__smiaIdentities;
}

export function getSignalLogRepository(): Promise<SignalLogRepository> {
  if (!g.__smiaSignalLog) {
    g.__smiaSignalLog = modeRepository<SignalLogRepository>((u, k) => new SupabaseSignalLogRepository(u, k), () => new MemorySignalLogRepository());
    g.__smiaSignalLog.catch(() => (g.__smiaSignalLog = undefined));
  }
  return g.__smiaSignalLog;
}

/** Stored results of on-demand chain reads for the current mode. */
export function getSnapshotRepository(): Promise<AnalysisSnapshotRepository> {
  const cfg = getConfig();
  g.__smiaSnapshots ??= Promise.resolve(cfg.mode === "live" ? new SupabaseAnalysisSnapshotRepository(cfg.supabaseUrl!, cfg.supabaseKey!) : new MemoryAnalysisSnapshotRepository());
  return g.__smiaSnapshots;
}

/** Top position perpetual positions. Demo mode keeps them in memory and fills them with clearly synthetic examples (see lib/perps.ts). */
export function getPerpRepository(): PerpRepository {
  const cfg = getConfig();
  const gg = globalThis as unknown as { __smiaPerps?: PerpRepository };
  gg.__smiaPerps ??= cfg.mode === "live" ? new SupabasePerpRepository(cfg.supabaseUrl!, cfg.supabaseKey!) : new MemoryPerpRepository();
  return gg.__smiaPerps;
}

/** Bitcoin wallets followed by name. Demo mode keeps them in memory with clearly synthetic examples (see lib/bitcoin.ts). */
export function getBtcRepository(): BtcRepository {
  const cfg = getConfig();
  const gg = globalThis as unknown as { __smiaBtc?: BtcRepository };
  gg.__smiaBtc ??= cfg.mode === "live" ? new SupabaseBtcRepository(cfg.supabaseUrl!, cfg.supabaseKey!) : new MemoryBtcRepository();
  return gg.__smiaBtc;
}

/** Cross-chain token groups: same coin unified across networks. Live mode only (groups reference tokens in Supabase). */
export async function getTokenGroupRepository(): Promise<TokenGroupRepository | null> {
  const cfg = getConfig();
  if (cfg.mode !== "live") return null; // demo mode: no persistent groups
  if (!g.__smiaTokenGroups) {
    g.__smiaTokenGroups = Promise.resolve(new SupabaseTokenGroupRepository(cfg.supabaseUrl!, cfg.supabaseKey!));
  }
  return g.__smiaTokenGroups;
}

/** Pool monitor repository — reads pool discoveries/events/alerts written by the external Python monitor script. Live mode only. */
export function getPoolRepository(): SupabasePoolRepository | null {
  const cfg = getConfig();
  if (cfg.mode !== "live") return null;
  const gg = globalThis as unknown as { __smiaPool?: SupabasePoolRepository };
  gg.__smiaPool ??= new SupabasePoolRepository(cfg.supabaseUrl!, cfg.supabaseKey!);
  return gg.__smiaPool;
}

/** AI Auto-Capture repository. Uses in-memory for all modes (captures are session-scoped until a Supabase adapter is built). */
export function getAiCaptureRepository(): AiCaptureRepository {
  const gg = globalThis as unknown as { __smiaAiCapture?: AiCaptureRepository };
  gg.__smiaAiCapture ??= new MemoryAiCaptureRepository();
  return gg.__smiaAiCapture;
}
