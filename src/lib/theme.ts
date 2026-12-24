import { useCallback, useEffect, useState } from "react";

export type ThemeMode = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "enhed.theme";

function isThemeMode(value: unknown): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark";
}

export function getStoredThemeMode(): ThemeMode {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return "system";
    }
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(raw) ? raw : "system";
  } catch {
    return "system";
  }
}

export function getSystemPrefersDark(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

export function resolveTheme(
  mode: ThemeMode,
  systemPrefersDark: boolean = getSystemPrefersDark(),
): ResolvedTheme {
  if (mode === "dark") return "dark";
  if (mode === "light") return "light";
  return systemPrefersDark ? "dark" : "light";
}

export function applyTheme(
  mode: ThemeMode,
  systemPrefersDark?: boolean,
): ResolvedTheme {
  const resolved = resolveTheme(mode, systemPrefersDark);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.classList.toggle("dark", resolved === "dark");
    root.style.colorScheme = resolved;
  }
  return resolved;
}

export function persistThemeMode(mode: ThemeMode): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
  } catch {
    // Speicher nicht verfügbar
  }
}

export function initTheme(): { mode: ThemeMode; resolved: ResolvedTheme } {
  const mode = getStoredThemeMode();
  const resolved = applyTheme(mode);
  return { mode, resolved };
}

export function useTheme() {
  const [mode, setModeState] = useState<ThemeMode>(() => getStoredThemeMode());
  const [resolved, setResolved] = useState<ResolvedTheme>(() =>
    resolveTheme(getStoredThemeMode()),
  );

  const setMode = useCallback((next: ThemeMode) => {
    persistThemeMode(next);
    const nextResolved = applyTheme(next);
    setModeState(next);
    setResolved(nextResolved);
  }, []);

  useEffect(() => {
    const nextResolved = applyTheme(mode);
    setResolved(nextResolved);

    if (
      mode !== "system" ||
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (e: MediaQueryListEvent) => {
      setResolved(applyTheme("system", e.matches));
    };

    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", handleChange);
      return () => media.removeEventListener("change", handleChange);
    }
    return undefined;
  }, [mode]);

  return { mode, resolved, setMode };
}
