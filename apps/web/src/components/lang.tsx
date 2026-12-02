"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { LANG_COOKIE, translator, type Lang } from "@/lib/lang";

const Context = createContext<Lang>("en");

export function LangProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  return <Context.Provider value={lang}>{children}</Context.Provider>;
}

export function useT() {
  const lang = useContext(Context);
  return useMemo(() => translator(lang), [lang]);
}

/** One small button showing the language it switches to. The choice is kept in a cookie so the server can draw pages in it. */
export function LangToggle() {
  const lang = useContext(Context);
  const next: Lang = lang === "ta" ? "en" : "ta";
  const label = next === "ta" ? "தமிழுக்கு மாற்று" : "Switch to English";
  return (
    <button
      type="button" lang={next} className="btn min-w-10 shrink-0 font-semibold" aria-label={label} title={label}
      onClick={() => {
        document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
        // A full reload: an in-place refresh sometimes stayed in the old language until the next timed redraw.
        window.location.reload();
      }}
    >
      {next === "ta" ? "அ" : "A"}
    </button>
  );
}
