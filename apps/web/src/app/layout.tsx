import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import "./globals.css";
import { Shell } from "@/components/shell";
import { Notice } from "@/components/ui";
import { getConfig } from "@/lib/repository";
import { getVersion } from "@/lib/version";
import { LangProvider } from "@/components/lang";
import { getLang } from "@/lib/lang-server";
import { translator } from "@/lib/lang";

export const metadata: Metadata = {
  title: { default: "SMR 2.0 — Autonomous Smart Money Radar", template: "%s · SMR 2.0" },
  description: "Research-only smart money intelligence and wallet investigation. No custody, no trading.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0e14" },
  ],
  width: "device-width",
  initialScale: 1,
};

// Runs before first paint so there is no flash. LIGHT is the default; only an explicit saved "dark" switches.
const THEME_SCRIPT = `try{var t=localStorage.getItem("smia-theme");document.documentElement.dataset.theme=t==="dark"?"dark":"light"}catch(e){document.documentElement.dataset.theme="light"}`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const cfg = getConfig();
  const v = getVersion();
  const lang = await getLang();
  const t = translator(lang);

  /* Login page renders its own full-screen layout — skip the Shell wrapper */
  const hdrs = await headers();
  const isLoginRoute = hdrs.get("x-smia-login") === "1";

  const footer = (
    <div className="space-y-0.5">
      <div>{v.fullLabel} ({v.milestone}){v.commit ? ` · ${v.commit}` : ""} · {cfg.env}</div>
      <div>{t("Research only. Not financial advice.")}</div>
    </div>
  );
  return (
    <html lang={lang} data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <LangProvider lang={lang}>
        {isLoginRoute ? (
          children
        ) : (
        <Shell footer={footer} version={{ label: v.label, sub: v.subMilestone, title: `SMR 2.0 ${v.label}${v.subMilestone ? ` · sub-milestone ${v.subMilestone}` : ""} · milestone ${v.milestone} · ${cfg.env}${v.commit ? ` · commit ${v.commit}` : ""}` }}>
          {cfg.mode === "demo" ? (
            <div className="mb-5">
              <Notice tone="bad" title={t("DEMO MODE — all wallets and scores shown are SYNTHETIC")}>
                {t("Generated fixtures for evaluating the interface. They are not real wallets or chain data, reset on restart, and must not be used for decisions.")}
              </Notice>
            </div>
          ) : null}
          {children}
        </Shell>
        )}
        </LangProvider>
      </body>
    </html>
  );
}
