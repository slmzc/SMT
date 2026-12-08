"use client";

import { useState, type ReactNode } from "react";

export interface TabItem { id: string; label: ReactNode; panel: ReactNode }

/**
 * Tabs whose panels are all on the page already: choosing one only shows it. Nothing is reloaded, and a panel that is
 * still being read keeps reading while another is open.
 */
export function ExploreTabs({ tabs, initial }: { tabs: TabItem[]; initial?: string }) {
  const [open, setOpen] = useState(initial && tabs.some((t) => t.id === initial) ? initial : tabs[0]?.id);
  return (
    <div className="space-y-4">
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={open === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => setOpen(t.id)}
            className={`-mb-px shrink-0 border-b-2 px-4 py-2 text-sm font-medium ${open === t.id ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={open !== t.id} className="min-w-0 space-y-4">{t.panel}</div>
      ))}
    </div>
  );
}
