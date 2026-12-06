"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "./lang";

export interface ActionState { ok: boolean; message: string; at: number }
export type FormAction = (prev: ActionState | null, formData: FormData) => Promise<ActionState>;

/** Tells the page-wide message area (see Toaster) something happened. */
export function toast(message: string, ok = true) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("smr-toast", { detail: { message, ok } }));
}

/** A button that shows it is working and cannot be pressed twice while the form is being handled. */
export function SubmitButton({ children, className = "btn", name, value, busy, disabled }: { children: ReactNode; className?: string; name?: string; value?: string; busy?: ReactNode; disabled?: boolean }) {
  const { pending } = useFormStatus();
  const off = pending || !!disabled;
  return (
    <button type="submit" name={name} value={value} className={`${className} ${off ? "opacity-70" : ""}`} disabled={off} aria-busy={pending}>
      {pending ? (busy ?? <><span aria-hidden className="mr-1.5 inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />{children}</>) : children}
    </button>
  );
}

/**
 * A form handled in place: the server action runs, the page redraws from fresh data without leaving or reloading, the scroll position stays,
 * and the answer appears as a message. Without scripts the form still works as a normal form.
 */
export function ActionForm({ action, children, className, resetOnSuccess = false, quiet = false }: { action: FormAction; children: ReactNode; className?: string; resetOnSuccess?: boolean; quiet?: boolean }) {
  const router = useRouter();
  const t = useT();
  const [state, run] = useActionState<ActionState | null, FormData>(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!state) return;
    if (!quiet || !state.ok) toast(t(state.message), state.ok);
    if (state.ok && resetOnSuccess) ref.current?.reset();
    router.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return <form ref={ref} action={run} className={className}>{children}</form>;
}
