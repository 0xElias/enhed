import { describe, expect, it } from "vitest";
import {
  formatCent,
  formatCentInput,
  formatDatum,
  formatIban,
  formatWohnflaeche,
  isValidIban,
  parseEuroToCent,
  parseWohnflaecheToHundertstel,
} from "./format";

describe("formatCent & parseEuroToCent", () => {
  it("formatiert positive, negative und Null-Cent-Beträge exakt deutsch", () => {
    expect(formatCent(0)).toBe("0,00 €");
    expect(formatCent(125000)).toBe("1.250,00 €");
    expect(formatCent(-4599)).toBe("-45,99 €");
    expect(formatCent(5)).toBe("0,05 €");
    expect(formatCent(100000050)).toBe("1.000.000,50 €");
    expect(formatCentInput(125050)).toBe("1.250,50");
  });

  it("parst Euro-Beträge ohne Float-Ungenauigkeiten", () => {
    // Klassische Float-Falle: 19.99 * 100 === 1998.9999999999998
    expect(parseEuroToCent("19,99")).toBe(1999);
    expect(parseEuroToCent("1.250,00 €")).toBe(125000);
    expect(parseEuroToCent("-85,5")).toBe(-8550);
    expect(parseEuroToCent("42")).toBe(4200);
    expect(parseEuroToCent("120,00-")).toBe(-12000);
    expect(parseEuroToCent("1250.50")).toBe(125050);
    expect(parseEuroToCent("1.250")).toBe(125000);
    expect(parseEuroToCent("0,00")).toBe(0);
    expect(parseEuroToCent("-0,00")).toBe(0);
  });

  it("lehnt ungültige Euro-Eingaben sauber ab", () => {
    expect(parseEuroToCent("")).toBeNull();
    expect(parseEuroToCent("abc")).toBeNull();
    expect(parseEuroToCent("12,345")).toBeNull();
  });
});

describe("Wohnfläche, Datum & IBAN", () => {
  it("formatiert und parst Wohnflächen in Hundertstel-Quadratmetern", () => {
    expect(formatWohnflaeche(6550)).toBe("65,50 m²");
    expect(formatWohnflaeche(10000)).toBe("100,00 m²");
    expect(parseWohnflaecheToHundertstel("65,5 m²")).toBe(6550);
    expect(parseWohnflaecheToHundertstel("82")).toBe(8200);
    expect(parseWohnflaecheToHundertstel("-10")).toBeNull();
  });

  it("formatiert ISO-Daten deutsch", () => {
    expect(formatDatum("2026-03-15")).toBe("15.03.2026");
    expect(formatDatum(null)).toBe("—");
  });

  it("formatiert und validiert IBANs", () => {
    expect(formatIban("de89370400440532013000")).toBe(
      "DE89 3704 0044 0532 0130 00",
    );
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("DE00 3704 0044 0532 0130 00")).toBe(false);
  });
});
