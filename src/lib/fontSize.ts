import { useCallback, useEffect, useState } from "react";

export type FontSizeMode = "normal" | "large";

export const FONT_SIZE_STORAGE_KEY = "enhed.fontSize";

function isFontSizeMode(value: unknown): value is FontSizeMode {
  return value === "normal" || value === "large";
}

export function getStoredFontSizeMode(): FontSizeMode {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return "normal";
    }
    const raw = window.localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    return isFontSizeMode(raw) ? raw : "normal";
  } catch {
    return "normal";
  }
}

export function applyFontSize(mode: FontSizeMode): void {
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    // Root-Schriftgröße bleibt stabil (16px), damit Seitenleiste, Überschriften
    // und Abstände nicht aufgebläht werden. Gezieltes Hochskalieren kleiner Schriften
    // erfolgt über html[data-font-size="large"] in index.css.
    root.style.fontSize = "";
    root.setAttribute("data-font-size", mode);
  }
}

export function persistFontSizeMode(mode: FontSizeMode): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(FONT_SIZE_STORAGE_KEY, mode);
    }
  } catch {
    // Speicher nicht verfügbar
  }
}

export function initFontSize(): FontSizeMode {
  const mode = getStoredFontSizeMode();
  applyFontSize(mode);
  return mode;
}

export function useFontSize() {
  const [fontSize, setFontSizeState] = useState<FontSizeMode>(() =>
    getStoredFontSizeMode(),
  );

  const setFontSize = useCallback((next: FontSizeMode) => {
    persistFontSizeMode(next);
    applyFontSize(next);
    setFontSizeState(next);
  }, []);

  useEffect(() => {
    applyFontSize(fontSize);
  }, [fontSize]);

  return { fontSize, setFontSize };
}
