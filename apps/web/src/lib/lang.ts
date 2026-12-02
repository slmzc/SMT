import { TA } from "./ta";

/** Interface language. English text is the key, so anything not yet translated simply stays in English. */
export type Lang = "en" | "ta";
export const LANG_COOKIE = "smr-lang";
export type T = (english: string, values?: Record<string, string | number>) => string;

export const asLang = (v: unknown): Lang => (v === "ta" ? "ta" : "en");

export function translator(lang: Lang): T {
  return (english, values) => {
    const text = lang === "ta" && Object.hasOwn(TA, english) ? TA[english]! : english;
    return values ? text.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(values, k) ? String(values[k]) : m)) : text;
  };
}

export function ago(t: T, iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return t("never");
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return t("just now");
  if (s < 3600) return t("{n}m ago", { n: Math.floor(s / 60) });
  if (s < 86400) return t("{n}h ago", { n: Math.floor(s / 3600) });
  return t("{n}d ago", { n: Math.floor(s / 86400) });
}

/** Warnings arrive as finished English sentences; the one with a figure in it is matched by pattern. */
export function warningText(t: T, warning: string): string {
  const top = /^Top 10 accounts hold (\d+)% \(may include the pool\)$/.exec(warning);
  return top ? t("Top 10 accounts hold {n}% (may include the pool)", { n: top[1]! }) : t(warning);
}
