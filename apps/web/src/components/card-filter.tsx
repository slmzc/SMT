"use client";

import { useState } from "react";
import { useT } from "./lang";

/**
 * A search box that hides the cards (elements with data-card and a lower-case data-search) that do not match. It works with a style rule, not by
 * changing the cards, so it keeps working when the page redraws itself.
 */
export function CardFilter({ placeholder }: { placeholder?: string }) {
  const t = useT();
  const [q, setQ] = useState("");
  const clean = q.trim().toLowerCase().replace(/["\\<>{}]/g, "");
  return (
    <div className="flex items-center gap-2">
      <input value={q} onChange={(e) => setQ(e.target.value)} type="search" className="input w-full max-w-sm" placeholder={placeholder ?? t("Filter by name, address or coin")} aria-label={t("Filter by name, address or coin")} />
      {clean ? <style>{`[data-card]:not([data-search*="${clean}"]){display:none}`}</style> : null}
    </div>
  );
}
