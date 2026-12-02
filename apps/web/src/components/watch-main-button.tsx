"use client";
import { useEffect, useState, useTransition } from "react";
import { watchMainAction } from "@/app/radar-actions";
import { T } from "@/components/t";

/** Shows what was actually saved: the action returns the new state, so the label does not depend on the page redraw. */
export function WatchMainButton({ address, watched }: { address: string; watched: boolean }) {
  const [on, setOn] = useState(watched);
  const [pending, start] = useTransition();
  useEffect(() => setOn(watched), [watched]);
  const toggle = () =>
    start(async () => {
      const saved = await watchMainAction(address, !on);
      setOn(saved);
    });
  return (
    <button type="button" onClick={toggle} disabled={pending} aria-pressed={on} className={`btn ${on ? "" : "btn-primary"}`}>
      {pending ? <T s={"Saving…"} /> : on ? <T s={"Stop watching as main"} /> : <T s={"Watch as main wallet"} />}
    </button>
  );
}
