import { tokenQualificationDefaults, validateTokenQualificationSettings, type TokenQualificationSettingsPatch } from "@smia/shared";

/**
 * Pure form logic for the token-qualification thresholds (SMR-M4). Blank number = code default. Only values that differ from the
 * defaults are stored, so a later change of a default still reaches untouched fields. Validation is the shared schema plus its
 * cross-field rules (the repository re-checks the same thing).
 */
type Key = keyof typeof tokenQualificationDefaults;
export interface TokenSettingField {
  key: Key;
  label: string;
  kind: "usd" | "pct" | "count" | "hours" | "days" | "ratio" | "bool";
  hint: string;
}

export const TOKEN_SETTING_GROUPS: { title: string; fields: TokenSettingField[] }[] = [
  {
    title: "Liquidity & volume",
    fields: [
      { key: "minLiquidityUsd", label: "Minimum liquidity (USD)", kind: "usd", hint: "Below this = needs review (unknown)." },
      { key: "failLiquidityUsd", label: "Fail below liquidity (USD)", kind: "usd", hint: "Below this = FAIL. Must not exceed the minimum." },
      { key: "minVolume24hUsd", label: "Minimum 24h volume (USD)", kind: "usd", hint: "Below this = needs review." },
      { key: "maxVolumeToLiquidityRatio", label: "Max volume / liquidity (x)", kind: "ratio", hint: "Volume quality. 0 = rule off." },
    ],
  },
  {
    title: "Market cap & age",
    fields: [
      { key: "minMarketCapUsd", label: "Minimum market cap (USD)", kind: "usd", hint: "Outside the range = needs review." },
      { key: "maxMarketCapUsd", label: "Maximum market cap (USD)", kind: "usd", hint: "0 = no maximum." },
      { key: "minPairAgeHours", label: "Minimum pair age (hours)", kind: "hours", hint: "Younger = too new to judge." },
      { key: "maxPairAgeDays", label: "Maximum pair age (days)", kind: "days", hint: "0 = no maximum." },
    ],
  },
  {
    title: "Risk checks",
    fields: [
      { key: "failOnActiveMintAuthority", label: "FAIL when mint authority is active", kind: "bool", hint: "Off = active authority is only 'needs review'." },
      { key: "failOnActiveFreezeAuthority", label: "FAIL when freeze authority is active", kind: "bool", hint: "Off = active authority is only 'needs review'." },
      { key: "warnTop1HolderPct", label: "Top-1 holder review share (%)", kind: "pct", hint: "Above = needs review." },
      { key: "warnTop10HolderPct", label: "Top-10 holders review share (%)", kind: "pct", hint: "Must not exceed the fail share." },
      { key: "failTop10HolderPct", label: "Top-10 holders FAIL share (%)", kind: "pct", hint: "At/above = FAIL." },
    ],
  },
  {
    title: "Sellability proxy & buyers",
    fields: [
      { key: "sellCheckMinBuys", label: "Buys needed to judge sellability", kind: "count", hint: "Fewer 24h buys = unknown." },
      { key: "minSellToBuyRatio", label: "Minimum sells / buys", kind: "ratio", hint: "Lower = needs review. Zero sells with enough buys = FAIL." },
      { key: "minUniqueBuyers", label: "Minimum unique buyers", kind: "count", hint: "0 = rule off. Known only after early-buyer extraction, so unknown before it." },
    ],
  },
  {
    title: "Queue tiers",
    fields: [
      { key: "priorityLiquidityUsd", label: "Priority tier: liquidity (USD)", kind: "usd", hint: "Passing tokens at/above both are claimed first. Ordering only." },
      { key: "priorityVolume24hUsd", label: "Priority tier: 24h volume (USD)", kind: "usd", hint: "See above." },
    ],
  },
];

export const TOKEN_SETTING_FIELDS: TokenSettingField[] = TOKEN_SETTING_GROUPS.flatMap((g) => g.fields);

export type ParsedTokenSettingsForm =
  | { ok: true; changed: boolean; values: TokenQualificationSettingsPatch }
  | { ok: false; message: string; errors: Partial<Record<Key | "form", string>> };

export function parseTokenSettingsForm(form: { get(name: string): unknown }, current: TokenQualificationSettingsPatch): ParsedTokenSettingsForm {
  const errors: Partial<Record<Key | "form", string>> = {};
  const values: Record<string, number | boolean> = {};
  for (const f of TOKEN_SETTING_FIELDS) {
    const def = tokenQualificationDefaults[f.key];
    if (f.kind === "bool") {
      const on = form.get(f.key) === "on";
      if (on !== def) values[f.key] = on;
      continue;
    }
    const raw = form.get(f.key);
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text === "") continue; // blank = default
    const intOnly = f.kind === "count";
    if (!(intOnly ? /^\d+$/ : /^\d+(\.\d+)?$/).test(text)) {
      errors[f.key] = intOnly ? "Enter a whole number." : "Enter a non-negative number.";
      continue;
    }
    const n = Number(text);
    if (n !== def) values[f.key] = n;
  }
  if (Object.keys(errors).length) return { ok: false, message: "Fix the highlighted fields.", errors };
  const checked = validateTokenQualificationSettings(values);
  if (!checked.ok) return { ok: false, message: "Fix the highlighted fields.", errors: checked.errors };
  const same = JSON.stringify(sortKeys(values)) === JSON.stringify(sortKeys(current as Record<string, unknown>));
  return { ok: true, changed: !same, values: values as TokenQualificationSettingsPatch };
}

const sortKeys = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
