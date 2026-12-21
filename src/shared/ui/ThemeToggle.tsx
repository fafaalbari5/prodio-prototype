"use client";

import { useSyncExternalStore } from "react";

type StudioTheme = "light" | "dark";

function subscribeTheme(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-studio-theme"],
  });
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", callback);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", callback);
  };
}

function getThemeSnapshot(): StudioTheme {
  const attr = document.documentElement.getAttribute("data-studio-theme");
  if (attr === "light" || attr === "dark") return attr;
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function getServerSnapshot(): StudioTheme | null {
  return null;
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerSnapshot,
  );

  const toggle = () => {
    const current = getThemeSnapshot();
    const next: StudioTheme = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-studio-theme", next);
    try {
      localStorage.setItem("studio-theme", next);
    } catch {
      // ignore storage errors
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label="Ganti tema tampilan"
      className="min-h-[36px] border border-input-border bg-canvas px-3 py-1.5 font-mono text-xs uppercase tracking-[0.075em] text-ink hover:bg-subtle transition-colors"
    >
      {theme ? (theme === "dark" ? "■ DARK" : "□ LIGHT") : "THEME"}
    </button>
  );
}
