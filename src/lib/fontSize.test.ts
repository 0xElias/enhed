import { beforeEach, describe, expect, it } from "vitest";
import {
  FONT_SIZE_STORAGE_KEY,
  applyFontSize,
  getStoredFontSizeMode,
  initFontSize,
  persistFontSizeMode,
} from "./fontSize";

describe("FontSize Engine", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.style.fontSize = "";
    document.documentElement.removeAttribute("data-font-size");
  });

  it("verwendet standardmäßig 'normal' bei fehlendem oder ungültigem Wert", () => {
    expect(getStoredFontSizeMode()).toBe("normal");
    window.localStorage.setItem(FONT_SIZE_STORAGE_KEY, "huge");
    expect(getStoredFontSizeMode()).toBe("normal");
  });

  it("setzt data-font-size gezielt für Klein, Standard und Groß", () => {
    applyFontSize("small");
    expect(document.documentElement.style.fontSize).toBe("");
    expect(document.documentElement.getAttribute("data-font-size")).toBe(
      "small",
    );

    applyFontSize("large");
    expect(document.documentElement.style.fontSize).toBe("");
    expect(document.documentElement.getAttribute("data-font-size")).toBe(
      "large",
    );

    applyFontSize("normal");
    expect(document.documentElement.style.fontSize).toBe("");
    expect(document.documentElement.getAttribute("data-font-size")).toBe(
      "normal",
    );
  });

  it("speichert Textgröße und initialisiert synchron via initFontSize", () => {
    persistFontSizeMode("large");
    expect(initFontSize()).toBe("large");
    expect(document.documentElement.getAttribute("data-font-size")).toBe(
      "large",
    );
  });
});
