"use client";

import { useState, type ReactNode } from "react";

/**
 * Saves, then reloads the page. An in-place redraw after a server action did not always show the change on this page,
 * so the button looked as if it had done nothing.
 */
export function ReloadForm({ action, className, children }: { action: (data: FormData) => Promise<unknown>; className?: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <form
      className={className}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const data = new FormData(e.currentTarget);
        setBusy(true);
        setFailed(false);
        try {
          await action(data);
          window.location.reload();
        } catch {
          setBusy(false);
          setFailed(true);
        }
      }}
    >
      <fieldset disabled={busy} className="contents">{children}</fieldset>
      {failed ? <span role="alert" className="text-xs text-bad">⚠</span> : null}
    </form>
  );
}
