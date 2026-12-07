"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { loginAction } from "./actions";

function LoginButton({ label, busyLabel }: { label: string; busyLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="login-btn group"
      aria-busy={pending}
    >
      {pending ? (
        <>
          <span aria-hidden className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
          <span>{busyLabel}</span>
        </>
      ) : (
        <>
          <span>{label}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform group-hover:translate-x-1">
            <path d="M5 12h14M12 5l7 7-7 7" />
          </svg>
        </>
      )}
    </button>
  );
}

export function LoginForm({ labelPassword, labelLogin, labelLoggingIn, placeholderPassword }: {
  labelPassword: string;
  labelLogin: string;
  labelLoggingIn: string;
  placeholderPassword: string;
}) {
  const router = useRouter();
  const [state, run] = useActionState(loginAction, null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (state?.ok) {
      router.replace("/");
      router.refresh();
    }
  }, [state, router]);

  return (
    <form action={run} className="space-y-4">
      <div>
        <label htmlFor="login-pw" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">
          {labelPassword}
        </label>
        <div className="relative">
          <input
            id="login-pw"
            name="password"
            type={show ? "text" : "password"}
            required
            autoFocus
            autoComplete="current-password"
            placeholder={placeholderPassword}
            className="login-input"
          />
          <button
            type="button"
            onClick={() => setShow(!show)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-fg transition-colors"
            tabIndex={-1}
            aria-label={show ? "Hide password" : "Show password"}
          >
            {show ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {state && !state.ok && (
        <div className="rounded-xl border border-[rgb(var(--bad)/0.3)] bg-[rgb(var(--bad)/0.08)] px-3 py-2 text-sm text-[rgb(var(--bad))] animate-fade-in" role="alert">
          {state.message}
        </div>
      )}

      <LoginButton label={labelLogin} busyLabel={labelLoggingIn} />
    </form>
  );
}
