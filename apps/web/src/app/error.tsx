"use client";

import { useEffect } from "react";
import { T } from "@/components/t";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(JSON.stringify({ level: "error", msg: "ui error boundary", digest: error.digest }));
  }, [error]);
  return (
    <div className="card card-pad mx-auto mt-10 max-w-lg text-center" role="alert">
      <h1 className="text-lg font-semibold"><T s={"Something went wrong"} /></h1>
      <p className="mt-1 text-sm text-muted">
        This page could not be loaded. Data is not shown rather than guessed.
        {error.digest ? <> Reference: <code className="font-mono">{error.digest}</code></> : null}
      </p>
      <button className="btn btn-primary mt-4" onClick={reset}><T s={"Try again"} /></button>
    </div>
  );
}
