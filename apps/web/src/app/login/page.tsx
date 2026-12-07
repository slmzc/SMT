import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { LoginForm } from "./login-form";
import { verifySession } from "./actions";
import { COOKIE_NAME } from "@/lib/session";
import { getLang } from "@/lib/lang-server";
import { translator } from "@/lib/lang";

export const metadata: Metadata = { title: "Login" };

export default async function LoginPage() {
  /* Already authenticated → go to dashboard */
  const jar = await cookies();
  const session = jar.get(COOKIE_NAME)?.value;
  if (session && await verifySession(session)) redirect("/");

  const lang = await getLang();
  const t = translator(lang);

  return (
    <div className="login-container">
      {/* Animated background */}
      <div className="login-bg" aria-hidden>
        <div className="login-orb login-orb-1" />
        <div className="login-orb login-orb-2" />
        <div className="login-orb login-orb-3" />
        <div className="login-grid" />
      </div>

      <div className="login-card animate-scale-in">
        {/* Logo / branding */}
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[rgb(var(--accent))] to-[rgb(var(--accent2))] shadow-lg shadow-[rgb(var(--accent)/0.3)]">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-white">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
              <path d="M2 12h20" />
              <path d="M12 2c2.5 3.5 4 7.5 4 10s-1.5 6.5-4 10" />
              <path d="M12 2c-2.5 3.5-4 7.5-4 10s1.5 6.5 4 10" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{t("SMR 2.0")}</h1>
          <p className="mt-1 text-sm text-muted">{t("Wallet research and on-chain intelligence")}</p>
        </div>

        {/* Login form (client component) */}
        <LoginForm
          labelPassword={t("Access Password")}
          labelLogin={t("Login")}
          labelLoggingIn={t("Verifying...")}
          placeholderPassword={t("Enter access password")}
        />

        {/* Footer */}
        <div className="mt-6 space-y-2 text-center text-xs text-muted">
          <p>{t("Research only. Not financial advice.")}</p>
          <p className="opacity-60">{t("Wallet research and on-chain intelligence")}</p>
        </div>
      </div>
    </div>
  );
}
