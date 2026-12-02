"use client";

import { useActionState, useState } from "react";
import { CHAINS } from "@smia/shared";
import { confirmSeedAction, previewSeedAction, type SeedImportState, type SeedPreviewState } from "@/app/radar/actions";
import { Badge, Notice } from "./ui";
import { T } from "@/components/t";

const STATUS_TONE = { valid: "good", invalid: "bad", duplicate: "neutral", known_entity: "warn" } as const;
const STATUS_TEXT = { valid: "Valid", invalid: "Invalid", duplicate: "Duplicate", known_entity: "Known entity" } as const;

/** Two steps: preview (dry run, nothing saved) -> confirm. The confirm step sends the same text and the server parses it again. */
export function SeedListForm({ liveImport }: { liveImport: boolean }) {
  const [chain, setChain] = useState("solana");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [preview, previewAction, previewing] = useActionState<SeedPreviewState | null, FormData>(previewSeedAction, null);
  const [result, confirmAction, importing] = useActionState<SeedImportState | null, FormData>(confirmSeedAction, null);
  const [snap, setSnap] = useState<{ chain: string; name: string; text: string } | null>(null);
  const p = preview?.preview;
  // A preview is only valid for the exact chain/name/text it was made from; any edit afterwards disables the confirm button.
  const fresh = Boolean(p && preview?.ok && snap && snap.chain === chain && snap.name === name && snap.text === text);

  return (
    <section className="card card-pad" aria-labelledby="seed-h">
      <h2 id="seed-h" className="text-sm font-semibold">Seed list <span className="ml-1 font-normal text-muted"><T s={"· manual · 0 API calls"} /></span></h2>
      <p className="mt-1 text-xs text-muted">
        One address per line, optionally followed by a label (blank lines and lines starting with # are ignored). Up to 200 addresses. Addresses you paste are
        <strong>{" "}<T s={"supplied by you"} /></strong>, not observed on-chain. Nothing is saved until you confirm.
      </p>
      <form action={previewAction} className="mt-3 grid gap-3 sm:grid-cols-[130px_1fr]" onSubmit={() => setSnap({ chain, name, text })}>
        <div>
          <label className="label" htmlFor="seed-chain"><T s={"Chain"} /></label>
          <select id="seed-chain" name="chain" className="input" value={chain} onChange={(e) => setChain(e.target.value)}>
            {CHAINS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="seed-name"><T s={"List name"} /></label>
          <input id="seed-name" name="name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. alpha-callers" className="input" />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="seed-text"><T s={"Addresses"} /></label>
          <textarea id="seed-text" name="text" required rows={6} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Address1 optional label\nAddress2\n# comment"} className="input h-auto min-h-32 py-2 font-mono text-xs" />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" className="btn" disabled={previewing}>{previewing ? <T s={"Checking…"} /> : <T s={"Preview (nothing is saved)"} />}</button>
        </div>
      </form>

      {preview && !preview.ok ? <p role="status" className="mt-3 text-sm text-bad">{preview.message}</p> : null}

      {p && preview?.ok ? (
        <div className="mt-4 space-y-3" data-testid="seed-preview">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Source <code className="font-mono text-xs">{p.source}</code></span>
            <Badge tone="good">{p.valid} valid</Badge>
            <Badge tone={p.invalid ? "bad" : "neutral"}>{p.invalid} invalid</Badge>
            <Badge>{p.duplicate} duplicate</Badge>
            <Badge tone={p.knownEntity ? "warn" : "neutral"}>{p.knownEntity} known entity</Badge>
            <Badge tone="info" title="Already in the wallet database: provenance is merged, no second wallet is created">{p.alreadyInDatabase} already known</Badge>
          </div>
          <div className="max-h-56 overflow-auto rounded-lg border border-line">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-raised text-muted"><tr><th className="px-2 py-1.5"><T s={"Line"} /></th><th className="px-2 py-1.5"><T s={"Entry"} /></th><th className="px-2 py-1.5"><T s={"Label"} /></th><th className="px-2 py-1.5"><T s={"Result"} /></th></tr></thead>
              <tbody>
                {p.lines.map((l) => (
                  <tr key={l.line} className="border-t border-line">
                    <td className="px-2 py-1 tabular-nums">{l.line}</td>
                    <td className="max-w-[16rem] truncate px-2 py-1 font-mono" title={l.address ?? l.raw}>{l.address ?? l.raw}</td>
                    <td className="px-2 py-1">{l.label ?? ""}</td>
                    <td className="px-2 py-1"><Badge tone={STATUS_TONE[l.status]} title={l.note}>{STATUS_TEXT[l.status]}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!liveImport ? (
            <Notice tone="warn" title={<T s={"Import is disabled in demo mode"} />}><T s={"Demo mode holds synthetic data only; real addresses are never mixed into it."} /></Notice>
          ) : null}
          <form action={confirmAction} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="chain" value={chain} />
            <input type="hidden" name="name" value={name} />
            <input type="hidden" name="text" value={text} />
            <button type="submit" className="btn btn-primary" disabled={importing || !liveImport || p.valid === 0 || !fresh}>
              {importing ? <T s={"Importing…"} /> : `Confirm import (${p.valid})`}
            </button>
            {!fresh ? <span className="text-xs text-muted"><T s={"The list changed since the preview — preview again."} /></span> : null}
          </form>
        </div>
      ) : null}
      {result ? <p role="status" className={`mt-3 text-sm ${result.ok ? "text-good" : "text-bad"}`}>{result.message}</p> : null}
    </section>
  );
}
