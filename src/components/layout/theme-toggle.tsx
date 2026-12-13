"use client";

import { Moon, Sun } from "lucide-react";

const THEME_STORAGE_KEY = "das-theme";

export function ThemeToggle() {
  function handleToggle() {
    const root = document.documentElement;
    const isDark = root.classList.contains("dark");
    const nextTheme = isDark ? "light" : "dark";
    root.classList.toggle("dark", nextTheme === "dark");
    root.classList.toggle("light", nextTheme === "light");
    root.style.colorScheme = nextTheme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Ignore storage access restrictions
    }
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label="Toggle color theme"
      title="Toggle dark / light theme"
      className="inline-flex size-8 items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground transition-colors duration-[var(--duration-state)] ease-[var(--ease-state)] hover:border-ring hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Sun className="hidden size-4 dark:block" strokeWidth={1.5} aria-hidden="true" />
      <Moon className="block size-4 dark:hidden" strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}
