import { validateTokenQualificationSettings, type TokenQualificationSettings, type TokenQualificationSettingsPatch } from "./token-qualification";

export interface TokenQualificationSettingsHistoryRow {
  id: string;
  values: TokenQualificationSettingsPatch;
  actor: string;
  createdAt: string;
}

/** Stores only the values that differ from the defaults, so a later default change reaches untouched fields. */
export interface TokenQualificationSettingsRepository {
  /** Stored overrides (empty object = all defaults). */
  get(): Promise<TokenQualificationSettingsPatch>;
  /** Validates the merged result, replaces the stored overrides and appends an audit row. Throws TokenSettingsError on invalid input. */
  save(values: TokenQualificationSettingsPatch, actor: string, now?: string): Promise<void>;
  history(limit?: number): Promise<TokenQualificationSettingsHistoryRow[]>;
}

export class TokenSettingsError extends Error {
  constructor(
    message: string,
    public readonly errors: Record<string, string>,
  ) {
    super(message);
    this.name = "TokenSettingsError";
  }
}

/** Throws TokenSettingsError unless the values form a valid, consistent configuration. */
export function assertValidTokenSettings(values: TokenQualificationSettingsPatch): TokenQualificationSettings {
  const res = validateTokenQualificationSettings(values as Record<string, unknown>);
  if (!res.ok) throw new TokenSettingsError("Invalid token qualification settings", res.errors as Record<string, string>);
  return res.values;
}

export class MemoryTokenQualificationSettingsRepository implements TokenQualificationSettingsRepository {
  private current: TokenQualificationSettingsPatch = {};
  private rows: TokenQualificationSettingsHistoryRow[] = [];
  async get() {
    return { ...this.current };
  }
  async save(values: TokenQualificationSettingsPatch, actor: string, now = new Date().toISOString()) {
    assertValidTokenSettings(values);
    this.current = { ...values };
    this.rows.push({ id: globalThis.crypto.randomUUID(), values: { ...values }, actor, createdAt: now });
  }
  async history(limit = 20) {
    return [...this.rows].reverse().slice(0, limit);
  }
}
