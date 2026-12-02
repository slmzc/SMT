"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { findMovedAction } from "@/app/radar-actions";
import { formatDateTime } from "@/lib/format";
import type { Moved } from "@/lib/activity";
import { T } from "@/components/t";

const short = (a: string) => `${a.slice(0, 5)}…${a.slice(-5)}`;

/** The likely new wallets of one that stopped trading, with a button that follows its money to find them. */
export function MovedFinder({ address, known }: { address: string; known: Moved[] }) {
  const [found, setFound] = useState<Moved[]>(known);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      const r = await findMovedAction(address);
      setMessage(r.message);
      setFound((cur) => [...new Map([...cur, ...r.found].map((m) => [m.address, m])).values()]);
    });
  return (
    <div className="space-y-1.5 text-sm">
      {found.length ? (
        <ul className="space-y-1 border-l-2 border-warn/60 pl-3">
          {found.map((m) => (
            <li key={m.address} className="flex flex-wrap items-center gap-x-2">
              <span className="tabular-nums">{m.sol.toFixed(2)} SOL →</span>
              {m.via.map((v) => <span key={v} className="font-mono text-xs text-muted">{short(v)} →</span>)}
              <Link className="font-mono underline" href={`/search?q=${m.address}`}>{short(m.address)}</Link>
              <span className="text-xs text-muted">{formatDateTime(m.at)} · {m.traded ? "trades there" : "no trade seen yet"} · followed</span>
            </li>
          ))}
        </ul>
      ) : null}
      <button type="button" className="btn" onClick={run} disabled={pending}>{pending ? <T s={"Following the money…"} /> : <T s={"Find where it moved and follow"} />}</button>
      {message ? <p role="status" className="text-xs text-muted">{message}</p> : null}
    </div>
  );
}
