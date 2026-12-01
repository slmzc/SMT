import { QUAL_1_DEFAULTS, QUAL_1_HARD_MAX, parseQualificationRules, type QualificationRules } from "@smia/shared";

/**
 * Pure rules for the qualification (qual-1) form (M4.9i-2). Bounds come from investigation.ts (the same schema the
 * repositories validate with); this file only turns form input into a patch and field errors. Blank = default.
 */
export const QUAL_FIELDS = ["minSwaps", "minDistinctTokens", "minActiveDays"] as const;
export type QualField = (typeof QUAL_FIELDS)[number];

export const QUAL_LABEL: Record<QualField, string> = {
  minSwaps: "Minimum swaps",
  minDistinctTokens: "Minimum distinct tokens",
  minActiveDays: "Minimum active days",
};

export const QUAL_LIMITS: Record<QualField, { min: number; max: number; default: number }> = {
  minSwaps: { min: 1, max: QUAL_1_HARD_MAX.minSwaps, default: QUAL_1_DEFAULTS.minSwaps },
  minDistinctTokens: { min: 1, max: QUAL_1_HARD_MAX.minDistinctTokens, default: QUAL_1_DEFAULTS.minDistinctTokens },
  minActiveDays: { min: 1, max: QUAL_1_HARD_MAX.minActiveDays, default: QUAL_1_DEFAULTS.minActiveDays },
};

export type ParsedQualificationForm =
  | { ok: true; changed: boolean; rules: Partial<QualificationRules> }
  | { ok: false; message: string; errors: Partial<Record<QualField | "form", string>> };

export function parseQualificationForm(form: { get(name: string): unknown }, current: Record<string, number>): ParsedQualificationForm {
  const errors: Partial<Record<QualField, string>> = {};
  const rules: { -readonly [K in keyof QualificationRules]?: number } = {};
  for (const f of QUAL_FIELDS) {
    const raw = form.get(f);
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text === "") continue; // blank = default
    if (!/^\d+$/.test(text)) {
      errors[f] = "Enter a whole number.";
      continue;
    }
    const n = Number(text);
    const lim = QUAL_LIMITS[f];
    if (n < lim.min || n > lim.max) {
      errors[f] = `Must be between ${lim.min} and ${lim.max}.`;
      continue;
    }
    rules[f] = n;
  }
  if (Object.keys(errors).length) return { ok: false, message: "Fix the highlighted fields.", errors };
  const checked = parseQualificationRules(rules); // same strict schema the repository enforces
  const same = QUAL_FIELDS.every((f) => (checked[f] ?? undefined) === (current[f] ?? undefined));
  return { ok: true, changed: !same, rules: checked };
}
