"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";

/**
 * Saves, then refreshes the page data inline (no full reload).
 * Uses router.refresh() for a smooth inline redraw.
 */
export function ReloadForm({ action, className, children }: { action: (data: FormData) => Promise<unknown>; className?: string; children: ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const loading = busy || isPending;
  return (
    <form
      className={className}
      onSubmit={async (e) => {
        e.preventDefault();
        if (loading) return;
        const data = new FormData(e.currentTarget);
        setBusy(true);
        setFailed(false);
        try {
          await action(data);
          startTransition(() => { router.refresh(); });
        } catch {
          setFailed(true);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={loading} className="contents">{children}</fieldset>
      {loading ? <span aria-hidden className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
      {failed ? <span role="alert" className="text-xs text-bad">⚠</span> : null}
    </form>
  );
}
