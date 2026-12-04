"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

/**
 * The answer is streamed: finished parts arrive as hidden `S:n` blocks with a script that moves them into the `P:m`
 * placeholder. Scripts do not run in a parsed document, so the same moves are made here.
 */
function settle(doc: Document, html: string) {
  const moves = [...html.matchAll(/\$RS\("([^"]+)","([^"]+)"\)/g)].map((m) => [m[1]!, m[2]!] as const);
  for (let pass = 0; pass < 5; pass++) {
    let moved = 0;
    for (const [from, to] of moves) {
      const slot = doc.getElementById(to);
      const src = doc.getElementById(from);
      if (!slot || !src || slot.tagName !== "TEMPLATE") continue;
      slot.replaceWith(...Array.from(src.childNodes));
      src.remove();
      moved++;
    }
    if (!moved) break;
  }
}

/**
 * Links marked `data-live` (Find early buyers, Search again …) refresh only their part of the page: the same address is
 * fetched with `live=1` (or, for a part with interactive pieces, the page is refreshed through the router), and the `[data-live-region]` it belongs to is replaced by the answer. Without JavaScript, or if
 * anything fails, the link is followed normally. No provider call is made from the browser.
 */
export function LiveLinks() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const marked = useRef<Element | null>(null);
  const routerRef = useRef(router);
  routerRef.current = router;
  useEffect(() => {
    if (!pending && marked.current) { marked.current.toggleAttribute("aria-busy", false); marked.current.classList.remove("opacity-60", "pointer-events-none"); marked.current = null; }
  }, [pending]);
  useEffect(() => {
    const busy = (el: Element, on: boolean) => {
      el.toggleAttribute("aria-busy", on);
      el.classList.toggle("opacity-60", on);
      el.classList.toggle("pointer-events-none", on);
    };
    const onClick = async (e: MouseEvent) => {
      const target = e.target as Element | null;
      const copy = target?.closest<HTMLElement>("[data-live-swapped] button[data-copy]");
      if (copy) { // client components are not alive again inside swapped HTML
        void navigator.clipboard?.writeText(copy.dataset.copy ?? "").then(() => { const old = copy.textContent; copy.textContent = "✓"; setTimeout(() => { copy.textContent = old; }, 1500); }).catch(() => {});
        return;
      }
      const a = target?.closest<HTMLAnchorElement>("a[data-live]");
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const region = a.closest<HTMLElement>("[data-live-region]");
      if (!region) return;
      e.preventDefault();
      const section = a.closest<HTMLElement>("section") ?? region;
      busy(section, true);
      if (region.dataset.liveMode === "router") { // the part holds interactive pieces: let React render it again
        marked.current = section;
        section.classList.remove("pointer-events-none"); // the refresh may finish before React reports it: never leave the part unclickable
        const clear = () => { section.toggleAttribute("aria-busy", false); section.classList.remove("opacity-60"); };
        window.setTimeout(clear, 8000);
        const shown = new URL(a.href, location.href);
        start(() => routerRef.current.replace(shown.pathname + shown.search, { scroll: false }));
        return;
      }
      try {
        const url = new URL(a.href, location.href);
        url.searchParams.set("live", "1");
        const res = await fetch(url, { headers: { accept: "text/html" }, cache: "no-store", credentials: "same-origin" });
        if (!res.ok) throw new Error(String(res.status));
        const text = await res.text();
        const doc = new DOMParser().parseFromString(text, "text/html");
        settle(doc, text);
        const next = doc.querySelector(`[data-live-region="${region.dataset.liveRegion}"]`);
        if (!next) throw new Error("part missing");
        region.innerHTML = next.innerHTML;
        region.setAttribute("data-live-swapped", "");
        const shown = new URL(a.href, location.href);
        history.replaceState(null, "", shown.pathname + shown.search);
      } catch {
        location.assign(a.href);
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null;
}
