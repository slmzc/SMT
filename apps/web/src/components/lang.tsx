"use client";

import { useRouter } from "next/navigation";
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

/** The choice is kept in a cookie so the server can draw pages in it. */
export function LangToggle() {
  const lang = useContext(Context);
  const router = useRouter();
  const choose = (next: Lang) => {
    document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };
  return (
    <div role="group" aria-label="Language / மொழி" className="flex gap-1">
      {(["en", "ta"] as const).map((l) => (
        <button key={l} type="button" lang={l} aria-pressed={lang === l} className={`btn flex-1 ${lang === l ? "btn-primary" : ""}`} onClick={() => choose(l)}>
          {l === "en" ? "English" : "தமிழ்"}
        </button>
      ))}
    </div>
  );
}
