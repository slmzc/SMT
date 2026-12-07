"use client";

import { useEffect, useState } from "react";
import { CHAINS, CHAIN_NAMES, exploreHref, formatLKDateTime, isValidAddress, shortAddress, type Chain } from "@smia/shared";
import { ChainMark } from "./chain-tag";
import { useT } from "./lang";

// Kept only in this browser: exploring must not add anything to the app's lists.
const KEY = "smr-explored";
const MAX = 30;

interface Visit { chain: Chain; address: string; kind: string; label: string | null; at: string }

function read(): Visit[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(list)
      ? (list as Visit[]).filter((v) => CHAINS.includes(v?.chain) && typeof v.address === "string" && isValidAddress(v.chain, v.address) && typeof v.at === "string").slice(0, MAX)
      : [];
  } catch {
    return [];
  }
}

function write(list: Visit[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Private windows may refuse storage; the history is only a convenience.
  }
}

export function RememberVisit({ chain, address, kind, label }: Omit<Visit, "at">) {
  useEffect(() => {
    write([{ chain, address, kind, label, at: new Date().toISOString() }, ...read().filter((v) => !(v.chain === chain && v.address === address))].slice(0, MAX));
  }, [chain, address, kind, label]);
  return null;
}

export function ExploreHistory() {
  const t = useT();
  const [list, setList] = useState<Visit[] | null>(null);
  useEffect(() => setList(read()), []);
  if (!list) return null;
  return (
    <section className="card card-pad space-y-2" aria-labelledby="xv-h">
      <div className="flex items-center justify-between gap-2">
        <h2 id="xv-h" className="font-semibold">{t("Recently explored")}</h2>
        {list.length ? <button type="button" className="btn text-xs" onClick={() => { write([]); setList([]); }}>{t("Clear history")}</button> : null}
      </div>
      {list.length === 0 ? <p className="text-sm text-muted">{t("Nothing explored yet. Paste a wallet or token address above.")}</p> : (
        <ul className="divide-y divide-line">
          {list.map((v) => (
            <li key={`${v.chain}:${v.address}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <a className="font-mono font-semibold hover:text-accent hover:underline" href={exploreHref(v)}>{v.label ?? shortAddress(v.address, 6, 6)}</a>
              <span className="inline-flex items-center gap-1 text-xs text-muted">{t(v.kind)} · <ChainMark chain={v.chain} />{CHAIN_NAMES[v.chain]}</span>
              <span className="ml-auto text-xs text-muted">{formatLKDateTime(v.at)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">{t("Kept only in this browser.")}</p>
    </section>
  );
}
