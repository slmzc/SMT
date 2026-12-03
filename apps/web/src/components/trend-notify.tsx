"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useT } from "./lang";

export interface TrendItem { key: string; title: string; body: string }

/**
 * Off until ticked. While this page stays open it says when a token appears that was not in the list before,
 * and keeps checking when the tab is in the background (browsers may slow that down).
 */
export function TrendNotify({ items }: { items: TrendItem[] }) {
  const t = useT();
  const router = useRouter();
  const [on, setOn] = useState(false);
  const [fresh, setFresh] = useState<TrendItem[]>([]);
  const seen = useRef(new Set(items.map((i) => i.key)));

  useEffect(() => {
    const added = items.filter((i) => !seen.current.has(i.key));
    for (const i of items) seen.current.add(i.key);
    if (!on || !added.length) return;
    setFresh(added);
    for (const i of added.slice(0, 3)) {
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(i.title, { body: i.body, tag: i.key });
      } catch {
        // Some phone browsers do not allow this; the list on the page still shows it.
      }
    }
  }, [items, on]);

  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => { if (document.hidden) router.refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, [on, router]);

  return (
    <div className="space-y-1 text-sm">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={on} onChange={(e) => {
          setOn(e.target.checked);
          if (e.target.checked && typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
        }} />
        {t("Tell me about new ones while this page is open")}
      </label>
      <div aria-live="polite">{on && fresh.length ? <p className="font-medium text-good">{t("New")}: {fresh.map((f) => f.title).join(", ")}</p> : null}</div>
    </div>
  );
}
