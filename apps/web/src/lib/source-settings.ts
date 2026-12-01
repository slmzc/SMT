import {
  DISCOVERY_DEFAULTS,
  DISCOVERY_HARD_MAX,
  SOURCE_KIND_LIMITS,
  sourceKindFromId,
  validateSourcePatch,
  type DiscoverySourceKind,
  type SourcePatch,
} from "@smia/shared";

/**
 * Pure rules for the sources configuration form (M4.9h). The bounds come from `source-config.ts` (the single source of
 * truth the server validates against too); this file only turns form input into a `SourcePatch` and field errors.
 */

export const EDITABLE_FIELDS = ["minIntervalMinutes", "maxCandidatesPerRun", "maxApiCallsPerRun"] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];

export const FIELD_LABEL: Record<EditableField, string> = {
  minIntervalMinutes: "Minimum interval (minutes)",
  maxCandidatesPerRun: "Max candidates per run",
  maxApiCallsPerRun: "Max API calls per run",
};

export interface FieldLimits {
  min: number;
  max: number;
  default: number;
}

/** Kinds that never produce candidates yet (cluster-members until M6): visible, not changeable. */
export const UNAVAILABLE_KINDS: ReadonlySet<DiscoverySourceKind> = new Set(["cluster-members"]);
export const UNAVAILABLE_NOTE = "Available after M6 — not configurable yet.";

export function isSourceConfigurable(kind: DiscoverySourceKind): boolean {
  return !UNAVAILABLE_KINDS.has(kind);
}

/** null for `maxApiCallsPerRun` when the source never calls a provider (internal sources). */
export function fieldLimits(kind: DiscoverySourceKind): Record<EditableField, FieldLimits | null> {
  const k = SOURCE_KIND_LIMITS[kind];
  return {
    minIntervalMinutes: { min: 5, max: DISCOVERY_HARD_MAX.minIntervalMinutes, default: k.intervalMinutes },
    maxCandidatesPerRun: { min: 1, max: DISCOVERY_HARD_MAX.maxCandidatesPerRun, default: DISCOVERY_DEFAULTS.maxCandidatesPerRunPerSource },
    maxApiCallsPerRun: k.apiCallsMax > 0 ? { min: 0, max: k.apiCallsMax, default: k.apiCallsDefault } : null,
  };
}

export type ParsedSourceForm =
  | { ok: true; patch: SourcePatch; changed: boolean }
  | { ok: false; message: string; errors: Partial<Record<EditableField | "form", string>> };

type FormLike = { get(name: string): unknown };

/**
 * FormData -> patch. A blank number means "use the default" (the key is removed). Keys that this form does not edit
 * (earlyBuyersK, minEvidenceCount, ...) stay exactly as stored. Only changed parts are included, so an unchanged save
 * writes nothing (and therefore no audit entry).
 */
export function parseSourceForm(id: string, form: FormLike, current: { enabled: boolean; config: Record<string, unknown> }): ParsedSourceForm {
  const kind = sourceKindFromId(id);
  if (!kind) return { ok: false, message: "Unknown source.", errors: { form: "Unknown source." } };
  if (!isSourceConfigurable(kind)) return { ok: false, message: UNAVAILABLE_NOTE, errors: { form: UNAVAILABLE_NOTE } };

  const limits = fieldLimits(kind);
  const errors: Partial<Record<EditableField, string>> = {};
  const config: Record<string, unknown> = { ...current.config };

  for (const f of EDITABLE_FIELDS) {
    const lim = limits[f];
    const raw = form.get(f);
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!lim) {
      // This source makes no provider calls: the field does not exist for it.
      if (text !== "") errors[f] = "This source never calls a provider.";
      delete config[f];
      continue;
    }
    if (text === "") {
      delete config[f];
      continue;
    }
    if (!/^-?\d+$/.test(text)) {
      errors[f] = "Enter a whole number.";
      continue;
    }
    const n = Number(text);
    if (n < lim.min || n > lim.max) {
      errors[f] = `Must be between ${lim.min} and ${lim.max}.`;
      continue;
    }
    config[f] = n;
  }
  if (Object.keys(errors).length > 0) return { ok: false, message: "Fix the highlighted fields.", errors };

  const enabled = form.get("enabled") === "true";
  const patch: SourcePatch = {};
  if (enabled !== current.enabled) patch.enabled = enabled;
  if (JSON.stringify(sortKeys(config)) !== JSON.stringify(sortKeys(current.config))) patch.config = config;

  try {
    validateSourcePatch(id, patch); // the same check the repository runs (defence in depth, hard maxima)
  } catch (e) {
    const message = e instanceof Error ? e.message : "Invalid configuration.";
    return { ok: false, message, errors: { form: message } };
  }
  return { ok: true, patch, changed: Object.keys(patch).length > 0 };
}

function sortKeys(o: Record<string, unknown>): [string, unknown][] {
  return Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
}
