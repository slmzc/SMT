"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { keepsScroll, softFormHref, softHref } from "@/lib/soft-nav";

/**
 * One place that stops the browser from loading a page again from scratch: ordinary internal links and GET forms (filters,
 * search) become router moves. A thin bar shows while the new content is read. Links marked `data-live` keep their own
 * part-of-the-page refresh, and `data-hard` opts a link or form out.
 */
export function SoftNav() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = useRef((_target: string) => {});
  go.current = (target: string) => start(() => router.push(target, { scroll: !keepsScroll(target, location.href) }));
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      const target = softHref({ href: a.href, target: a.target, download: a.hasAttribute("download"), marked: a.hasAttribute("data-live") || a.hasAttribute("data-hard") }, location.href);
      if (!target) return;
      e.preventDefault();
      go.current(target);
    };
    const onSubmit = (e: SubmitEvent) => {
      if (e.defaultPrevented) return;
      const form = e.target as HTMLFormElement | null;
      if (!form || form.tagName !== "FORM") return;
      const entries = [...new FormData(form, e.submitter as HTMLElement | null).entries()];
      const target = softFormHref({ action: form.action, method: form.method, target: form.target, marked: form.hasAttribute("data-hard") }, entries, location.href);
      if (!target) return;
      e.preventDefault();
      go.current(target);
    };
    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    return () => { document.removeEventListener("click", onClick); document.removeEventListener("submit", onSubmit); };
  }, []);
  return pending ? <div role="progressbar" aria-label="Loading" className="fixed inset-x-0 top-0 z-50 h-0.5 animate-pulse bg-accent" /> : null;
}
