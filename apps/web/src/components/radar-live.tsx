"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { checkWalletsAction } from "@/app/radar-actions";
import { useT } from "./lang";

const REFRESH_MS = 20_000;
const CHECK_MS = 60_000;

/** Keeps the panel fresh. Redrawing reads stored data only; "keep checking" also asks the provider, so it is opt-in. */
export function RadarLive({ canCheck }: { canCheck: boolean }) {
  const router = useRouter();
  const t = useT();
  const [auto, setAuto] = useState(false);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const busy = useRef(false);

  const check = useCallback((unattended: boolean) => {
    if (busy.current) return;
    busy.current = true;
    start(async () => {
      try {
        setNote(await checkWalletsAction(unattended));
      } finally {
        busy.current = false;
      }
    });
  }, []);

  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);
  useEffect(() => {
    if (!auto) return;
    check(true);
    const timer = setInterval(() => { if (!document.hidden) check(true); }, CHECK_MS);
    return () => clearInterval(timer);
  }, [auto, check]);

  if (!canCheck) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <button type="button" className="btn" onClick={() => check(false)} disabled={pending}>{pending ? t("Checking…") : t("Check now")}</button>
      <label className="flex items-center gap-2"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> {t("Keep checking every minute while this page is open")}</label>
      <span aria-live="polite" className="text-xs text-muted">{note}</span>
    </div>
  );
}
