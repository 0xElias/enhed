import { beforeEach, describe, expect, it } from "vitest";
import {
  THEME_STORAGE_KEY,
  applyTheme,
  getStoredThemeMode,
  initTheme,
  persistThemeMode,
  resolveTheme,
} from "./theme";

describe("Theme Engine", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
  });

  it("verwendet standardmäßig 'system' wenn nichts oder Ungültiges gespeichert ist", () => {
    expect(getStoredThemeMode()).toBe("system");
    window.localStorage.setItem(THEME_STORAGE_KEY, "ungueltig");
    expect(getStoredThemeMode()).toBe("system");
  });

  it("löst 'system', 'light' und 'dark' deterministisch auf", () => {
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("setzt die .dark-Klasse und colorScheme auf documentElement korrekt", () => {
    expect(applyTheme("dark")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");

    expect(applyTheme("light")).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("speichert Theme-Auswahl und initialisiert synchron über initTheme", () => {
    persistThemeMode("dark");
    const res = initTheme();
    expect(res).toEqual({ mode: "dark", resolved: "dark" });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
