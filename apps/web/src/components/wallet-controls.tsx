"use client";

import { ActionForm, SubmitButton } from "./action-form";
import { T } from "./t";
import type { ActionState } from "@/app/wallets/actions";

type WalletAction = (prev: ActionState | null, formData: FormData) => Promise<ActionState>;

export function FlagButton({ id, flag, on, labelOn, labelOff, action }: {
  id: string; flag: "watchlist" | "monitor"; on: boolean; labelOn: string; labelOff: string; action: WalletAction;
}) {
  return (
    <ActionForm action={action} quiet>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="flag" value={flag} />
      <input type="hidden" name="value" value={String(!on)} />
      <SubmitButton className={`btn ${on ? "" : "btn-primary"}`}>{on ? <T s={labelOn} /> : <T s={labelOff} />}</SubmitButton>
    </ActionForm>
  );
}

export function StatusButtons({ id, status, reactivateAction, archiveAction, excludeAction }: {
  id: string; status: string; reactivateAction: WalletAction; archiveAction: WalletAction; excludeAction: WalletAction;
}) {
  return (
    <div className="space-y-2">
      <label className="label" htmlFor="st-reason"><T s={"Change status"} /></label>
      {/* Each status button is its own ActionForm so each has its own action + toast */}
      {status !== "active" ? (
        <ActionForm action={reactivateAction}>
          <input type="hidden" name="id" value={id} />
          <input name="reason" placeholder="Reason (optional)" maxLength={300} className="input mb-2" />
          <SubmitButton className="btn btn-primary"><T s={"Reactivate"} /></SubmitButton>
        </ActionForm>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {status !== "archived" ? (
          <ActionForm action={archiveAction}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="reason" value="" />
            <SubmitButton className="btn"><T s={"Archive"} /></SubmitButton>
          </ActionForm>
        ) : null}
        {status !== "excluded" ? (
          <ActionForm action={excludeAction}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="reason" value="" />
            <SubmitButton className="btn btn-danger"><T s={"Exclude"} /></SubmitButton>
          </ActionForm>
        ) : null}
      </div>
    </div>
  );
}

export function LabelForm({ id, currentLabel, action }: { id: string; currentLabel: string | null; action: WalletAction }) {
  return (
    <ActionForm action={action} className="flex gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="sr-only" htmlFor="lbl"><T s={"Label"} /></label>
      <input id="lbl" name="label" defaultValue={currentLabel ?? ""} placeholder="Label" maxLength={80} className="input" />
      <SubmitButton className="btn"><T s={"Save"} /></SubmitButton>
    </ActionForm>
  );
}

export function TagSection({ id, tags, addAction, removeAction }: {
  id: string; tags: { tag: string; origin: string }[]; addAction: WalletAction; removeAction: WalletAction;
}) {
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {tags.length === 0 ? <span className="text-sm text-muted"><T s={"No tags"} /></span> : null}
        {tags.map((t) => (
          <ActionForm key={t.tag} action={removeAction} quiet className="inline-flex items-center">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="tag" value={t.tag} />
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${t.origin === "auto" ? "border-line text-muted" : "border-accent/40 text-accent"}`} title={t.origin === "auto" ? "Automatic tag" : "Your tag"}>
              {t.tag}
              <SubmitButton className="ml-1.5 text-muted hover:text-bad">×</SubmitButton>
            </span>
          </ActionForm>
        ))}
      </div>
      <ActionForm action={addAction} resetOnSuccess className="flex gap-2">
        <input type="hidden" name="id" value={id} />
        <label className="sr-only" htmlFor="new-tag"><T s={"New tag"} /></label>
        <input id="new-tag" name="tag" placeholder="Add tag" maxLength={32} className="input" />
        <SubmitButton className="btn"><T s={"Add"} /></SubmitButton>
      </ActionForm>
    </>
  );
}

export function NoteSection({ id, notes, addAction }: {
  id: string; notes: { id: string; body: string; createdAt: string }[]; addAction: WalletAction;
}) {
  return (
    <>
      <ActionForm action={addAction} resetOnSuccess className="mb-3 flex flex-col gap-2 sm:flex-row">
        <input type="hidden" name="id" value={id} />
        <label className="sr-only" htmlFor="note"><T s={"Note"} /></label>
        <textarea id="note" name="body" required maxLength={2000} rows={2} placeholder="Add an observation (kept as your own annotation, not evidence)" className="input py-2" />
        <SubmitButton className="btn btn-primary sm:self-start"><T s={"Add note"} /></SubmitButton>
      </ActionForm>
      {notes.length === 0 ? <p className="text-sm text-muted"><T s={"No notes yet."} /></p> : (
        <ul className="space-y-2">
          {notes.map((n) => (
            <li key={n.id} className="rounded-lg border border-line px-3 py-2 text-sm">
              <p className="whitespace-pre-wrap break-words">{n.body}</p>
              <p className="mt-1 text-xs text-muted">{n.createdAt}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ReevaluateButton({ id, action }: { id: string; action: WalletAction }) {
  return (
    <ActionForm action={action}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="btn"><T s={"Re-evaluate now"} /></SubmitButton>
    </ActionForm>
  );
}
