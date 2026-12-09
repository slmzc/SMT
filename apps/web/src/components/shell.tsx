"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { MODULES } from "@/lib/modules";
import { LangToggle, useT } from "./lang";
import { ThemeToggle } from "./theme-toggle";
import { SearchBox } from "./search-box";
import { SoftNav } from "./soft-nav";
import { Toaster } from "./toaster";
import { logoutAction } from "@/app/login/actions";

/** The everyday pages, in order. Every other module stays reachable under "Advanced". */
const EVERYDAY = ["", "trending", "screener", "explore", "btc-analysis", "perps", "bitcoin", "pools", "winners", "tokens", "wallets", "activity", "backtesting", "capture", "alerts", "settings"];

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const t = useT();
  const active = (slug: string) => (slug === "" ? path === "/" : path === `/${slug}` || path.startsWith(`/${slug}/`));
  const main = EVERYDAY.flatMap((slug) => MODULES.filter((m) => m.slug === slug));
  const more = MODULES.filter((m) => !EVERYDAY.includes(m.slug));
  const inMore = more.some((m) => active(m.slug));
  const list = (items: typeof MODULES) => (
    <ul className="space-y-0.5">
      {items.map((m) => (
        <li key={m.slug}>
          <Link
            href={`/${m.slug}`}
            onClick={onNavigate}
            aria-current={active(m.slug) ? "page" : undefined}
            className={`group flex min-h-10 items-center justify-between gap-2 rounded-xl px-3 text-sm transition-all duration-200 ${
              active(m.slug)
                ? "bg-accent/12 font-semibold text-accent shadow-sm shadow-accent/5"
                : "text-fg/70 hover:bg-raised hover:text-fg"
            }`}
          >
            <span className="flex items-center gap-2">
              {active(m.slug) ? <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse-glow" /> : null}
              {t(m.title)}
            </span>
            {m.status === "planned" ? <span className="rounded-md bg-raised px-1.5 py-0.5 text-[10px] font-medium text-muted">{m.milestone}</span> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <nav aria-label="Main" className="space-y-5">
      {list(main)}
      {/* Open while one of its pages is showing, so the current page is never hidden in the menu. */}
      <details key={String(inMore)} open={inMore || undefined} className="[&[open]>summary>span]:rotate-180">
        <summary className="flex min-h-9 cursor-pointer items-center justify-between rounded-xl px-3 text-[11px] font-semibold uppercase tracking-widest text-muted/70 transition-colors hover:bg-raised hover:text-muted [&::-webkit-details-marker]:hidden">
          {t("Advanced")}<span aria-hidden className="text-sm transition-transform duration-200">{"▾"}</span>
        </summary>
        <div className="mt-1">{list(more)}</div>
      </details>
    </nav>
  );
}

export interface ShellVersion {
  label: string; // "v0.3.0"
  sub?: string | null; // in-progress sub-milestone, e.g. "M4.2"
  title: string; // tooltip: milestone / environment / commit
}

function Brand({ version }: { version: ShellVersion }) {
  return (
    <Link href="/" className="group flex items-center gap-3 px-3" aria-label={`SMR 2.0 ${version.label}${version.sub ? ` ${version.sub}` : ""} — home`}>
      <span aria-hidden className="grid h-9 w-9 place-items-center rounded-xl text-sm font-bold text-onaccent shadow-md shadow-accent/20 transition-transform duration-200 group-hover:scale-105" style={{ background: "linear-gradient(135deg, rgb(var(--accent)), rgb(var(--accent2)))" }}>
        R
      </span>
      <span className="leading-tight">
        <span className="flex items-center gap-1.5">
          <span className="text-sm font-bold tracking-wide">SMR 2.0</span>
          <span
            data-testid="app-version"
            title={version.title}
            className="rounded-lg border border-accent/30 bg-accent/8 px-1.5 py-px font-mono text-[10px] font-semibold leading-4 text-accent"
          >
            {version.label}
          </span>
          {version.sub ? (
            <span
              data-testid="app-sub-version"
              title={`Sub-milestone ${version.sub} (in progress toward the next release)`}
              className="rounded-lg border border-line/60 bg-raised px-1.5 py-px font-mono text-[10px] font-semibold leading-4 text-muted"
            >
              {version.sub}
            </span>
          ) : null}
        </span>
        <span className="block text-[10px] font-medium text-muted">Autonomous Smart Money Radar</span>
      </span>
    </Link>
  );
}

function LogoutButton() {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="icon-btn"
      title={t("Logout")}
      aria-label={t("Logout")}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await logoutAction();
        router.replace("/login");
        router.refresh();
      }}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <polyline points="16 17 21 12 16 7" />
        <line x1="21" y1="12" x2="9" y2="12" />
      </svg>
    </button>
  );
}

export function Shell({ children, footer, version }: { children: ReactNode; footer: ReactNode; version: ShellVersion }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const t = useT();
  useEffect(() => setOpen(false), [path]);
  // "/" jumps to the search box, as on most sites (not while typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable))) return;
      const box = document.querySelector<HTMLInputElement>("#home-search input, #top-search input, input[type=search]");
      if (box) { e.preventDefault(); box.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[260px_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-xl focus:bg-accent focus:px-3 focus:py-2 focus:text-onaccent">
        {t("Skip to content")}
      </a>

      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 overflow-y-auto border-r border-line/40 py-5 lg:flex" style={{ background: "rgb(var(--glass) / var(--glass-opacity))", backdropFilter: "blur(20px) saturate(1.5)", WebkitBackdropFilter: "blur(20px) saturate(1.5)" }}>
        <Brand version={version} />
        <div className="flex-1 px-2"><NavList /></div>
        <div className="flex gap-2 px-4">
          <ThemeToggle />
          <LangToggle />
          <LogoutButton />
        </div>
        <div className="px-4 text-[11px] text-muted/70">{footer}</div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line/40 px-4 py-2.5 lg:hidden" style={{ background: "rgb(var(--glass) / var(--glass-opacity))", backdropFilter: "blur(20px) saturate(1.5)", WebkitBackdropFilter: "blur(20px) saturate(1.5)" }}>
          <Brand version={version} />
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LangToggle />
            <LogoutButton />
            <button
              type="button"
              className="btn"
              aria-expanded={open}
              aria-controls="mobile-nav"
              onClick={() => setOpen((o) => !o)}
            >
              {open ? t("Close") : t("Menu")}
            </button>
          </div>
        </header>
        {open ? (
          <div id="mobile-nav" className="animate-fade-in fixed inset-x-0 bottom-0 top-[53px] z-20 overflow-y-auto px-2 py-4 lg:hidden" style={{ background: "rgb(var(--panel) / 0.95)", backdropFilter: "blur(20px)", WebkitBackdropFilter: "blur(20px)" }}>
            <NavList onNavigate={() => setOpen(false)} />
            <div className="mt-6 px-3 text-[11px] text-muted/70">{footer}</div>
          </div>
        ) : null}
        <SoftNav />
        <main id="main" className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
          {path === "/" || path === "/search" || path === "/explore" ? null : <div className="mb-5"><SearchBox id="top-search" key={path} /></div>}
          {children}
        </main>
      </div>
      <Toaster />
    </div>
  );
}
