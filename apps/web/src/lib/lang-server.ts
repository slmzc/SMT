import "server-only";
import { cookies } from "next/headers";
import { LANG_COOKIE, asLang, translator, type Lang, type T } from "./lang";

export async function getLang(): Promise<Lang> {
  try {
    return asLang((await cookies()).get(LANG_COOKIE)?.value);
  } catch {
    // Outside a page request (webhook, tick, tests) there is no browser to ask.
    return "en";
  }
}

export async function getT(): Promise<T> {
  return translator(await getLang());
}
