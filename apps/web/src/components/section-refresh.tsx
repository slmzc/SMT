"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { T } from "./t";

/**
 * A small inline refresh button for any section. Uses router.refresh() to redraw
 * the page data without a full reload — the scroll position stays, only the server
 * components re-run. Shows a tiny spinner while refreshing.
 */
export function SectionRefresh({ className = "btn text-xs" }: { className?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className={`${className} ${pending ? "opacity-70" : ""}`}
      disabled={pending}
      onClick={() => startTransition(() => { router.refresh(); })}
      title="Refresh this section"
    >
      {pending ? (
        <><span aria-hidden className="mr-1 inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /><T s={"Refreshing…"} /></>
      ) : (
        <><span aria-hidden className="mr-1">↻</span><T s={"Refresh"} /></>
      )}
    </button>
  );
}
