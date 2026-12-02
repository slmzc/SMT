"use client";

import { useEffect, useState } from "react";
import { useT } from "./lang";

type Theme = "light" | "dark";
const KEY = "smia-theme";

function apply(t: Theme) {
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* storage can be blocked (private mode); the choice then lasts for this page view only */
  }
}

/** Light is the default. The choice is remembered in this browser. */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [theme, setTheme] = useState<Theme | null>(null);

  const t = useT();

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);

  const next: Theme = theme === "dark" ? "light" : "dark";
  const label = theme === null ? t("Theme") : theme === "dark" ? t("Light mode") : t("Dark mode");

  return (
    <button
      type="button"
      className={compact ? "btn" : "btn w-full"}
      aria-label={theme === null ? "Switch theme" : `Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      disabled={theme === null}
      onClick={() => {
        apply(next);
        setTheme(next);
      }}
    >
      <span aria-hidden>{theme === "dark" ? "☀" : "☾"}</span>
      {compact ? <span className="sr-only">{label}</span> : <span>{label}</span>}
    </button>
  );
}
