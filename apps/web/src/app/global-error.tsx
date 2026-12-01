"use client";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ background: "#ffffff", color: "#111827", fontFamily: "system-ui, sans-serif", padding: 24 }}>
        <h1>SMIA failed to start</h1>
        <p style={{ color: "#64708a" }}>
          {error.message.startsWith("Invalid environment") ? error.message : "An unexpected error occurred."}
          {error.digest ? ` (ref ${error.digest})` : ""}
        </p>
        <button onClick={reset}>Retry</button>
      </body>
    </html>
  );
}
