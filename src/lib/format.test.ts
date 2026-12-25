import { describe, expect, it } from "vitest";
import {
  formatCent,
  formatCentInput,
  formatDateigroesse,
  formatDatum,
  formatIban,
  formatIbanInput,
  formatTelefonDeutsch,
  formatWohnflaeche,
  formatZimmerzahl,
  isValidIban,
  parseEuroToCent,
  parseWohnflaecheToHundertstel,
  parseZimmerzahlToZehntel,
  pruefeIban,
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

  it("formatiert und parst Zimmerzahlen in Zehnteln ohne Floats sowie Dateigrößen", () => {
    expect(formatZimmerzahl(25)).toBe("2,5");
    expect(formatZimmerzahl(30)).toBe("3");
    expect(formatZimmerzahl(null)).toBe("");
    expect(parseZimmerzahlToZehntel("2,5")).toBe(25);
    expect(parseZimmerzahlToZehntel("3")).toBe(30);
    expect(parseZimmerzahlToZehntel("2.5")).toBe(25);
    expect(parseZimmerzahlToZehntel("2,55")).toBeNull();
    expect(parseZimmerzahlToZehntel("-1")).toBeNull();
    expect(formatDateigroesse(512)).toBe("512 B");
    expect(formatDateigroesse(2048)).toBe("2 KB");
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

    expect(formatIbanInput("de89-3704 0044 0532013000")).toBe(
      "DE89 3704 0044 0532 0130 00",
    );
    expect(pruefeIban("").status).toBe("leer");
    expect(pruefeIban("DE893704").status).toBe("unvollstaendig");
    expect(pruefeIban("DE89 3704 0044 0532 0130 00").status).toBe("gueltig");
    expect(pruefeIban("DE89 3704 0044 0532 0130 01").status).toBe("ungueltig");
  });

  it("formatiert deutsche Festnetz- und Mobilnummern idempotent", () => {
    expect(formatTelefonDeutsch("0891234567", "festnetz")).toBe("089 1234567");
    expect(formatTelefonDeutsch("08341/948210", "festnetz")).toBe(
      "08341 948210",
    );
    expect(formatTelefonDeutsch("08217740192", "festnetz")).toBe(
      "0821 7740192",
    );
    expect(formatTelefonDeutsch("01701234567", "mobil")).toBe("0170 1234567");
    expect(formatTelefonDeutsch("+49 (0) 1512 3456789", "mobil")).toBe(
      "+49 1512 3456789",
    );
    expect(
      formatTelefonDeutsch(
        formatTelefonDeutsch("08341/948210", "festnetz"),
        "festnetz",
      ),
    ).toBe("08341 948210");
  });
});
