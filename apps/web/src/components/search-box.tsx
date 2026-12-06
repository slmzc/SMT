"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useT } from "./lang";

const ADDRESS = /^(?:[1-9A-HJ-NP-Za-km-z]{32,44}|0x[0-9a-fA-F]{40}|[^\s./\\?#]{1,63}\.(?:sol|sns))$/i;

/**
 * Looks an address up as soon as it is pasted (or typed and left alone). Names still need the button or Enter.
 * It stays a plain GET form, so it also works without JavaScript.
 */
export function SearchBox({ initial = "", id = "q" }: { initial?: string; id?: string }) {
  const router = useRouter();
  const t = useT();
  const [value, setValue] = useState(initial);
  const [pending, start] = useTransition();
  const pasted = useRef(false);

  useEffect(() => setValue(initial), [initial]);
  useEffect(() => {
    const q = value.trim();
    if (q === initial || !ADDRESS.test(q)) return;
    // A paste is complete at once; typing waits for a pause because a half-typed address can already look valid.
    const timer = setTimeout(() => start(() => router.push(`/search?q=${encodeURIComponent(q)}`)), pasted.current ? 0 : 900);
    pasted.current = false;
    return () => clearTimeout(timer);
  }, [value, initial, router]);

  return (
    <div className="w-full max-w-2xl">
      <form action="/search" method="get" role="search" className="flex w-full gap-2">
        <label className="sr-only" htmlFor={id}>{t("Search wallet or token")}</label>
        <div className="relative flex-1">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted/50">🔍</span>
          <input id={id} name="q" value={value} onChange={(e) => setValue(e.target.value)} onPaste={() => { pasted.current = true; }}
            maxLength={100} required autoComplete="off" spellCheck={false} className="input pl-10" placeholder={t("Address, paul.sol, or a token name")} />
        </div>
        <button type="submit" className="btn btn-primary">{t("Search")}</button>
      </form>
      <p aria-live="polite" className="mt-1 text-xs text-muted">{pending ? t("Looking it up…") : ""}</p>
    </div>
  );
}
