import { beforeEach, describe, expect, it } from "vitest";
import type { MietkontoUebersicht } from "../types/domain";
import {
  ABSENDER_STORAGE_KEY,
  addDaysIso,
  buildZahlungserinnerungBetreff,
  buildZahlungserinnerungText,
  extractEmailFromKontakt,
  loadVermieterAbsender,
  saveVermieterAbsender,
} from "./absender";

const sampleMietkonto: MietkontoUebersicht = {
  vertrag: {
    id: 1,
    einheit_id: 2,
    mietername: "Lukas Hartmann",
    mitmieter: null,
    kontaktdaten: "lukas.hartmann@beispiel.de · 0171 9876543",
    mieter_iban: "DE12500105170648489890",
    vertragsbeginn: "2025-11-15",
    vertragsende: null,
    kaution_soll_cent: 150000,
    mietkonto_ab: "2026-01-01",
    startsaldo_cent: -15000,
    kaution_erhalten_cent: 100000,
  },
  einheit_bezeichnung: "DG rechts",
  objekt_bezeichnung: "Lindenstraße 14",
  mietkonto_ab: "2026-01-01",
  bis_datum: "2026-12-23",
  startsaldo_cent: -15000,
  summe_soll_cent: 912000,
  summe_ist_cent: 877000,
  aktueller_saldo_cent: -35000,
  monate: [],
  kaution_soll_cent: 150000,
  kaution_vor_stichtag_cent: 100000,
  kaution_buchungen_cent: 25000,
  kaution_erhalten_gesamt_cent: 125000,
  kaution_offen_cent: 25000,
  nk_vorjahr_buchungen: [],
};

describe("Absender & Zahlungserinnerung", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("speichert und lädt Vermieter-Absenderdaten", () => {
    expect(loadVermieterAbsender().name).toBe("");
    saveVermieterAbsender({
      name: "  Maria Muster  ",
      strasse: "Hauptstr. 1",
      plz_ort: "80331 München",
      iban: "DE89 3704 0044 0532 0130 00",
      kontakt: "maria@beispiel.de",
    });
    expect(window.localStorage.getItem(ABSENDER_STORAGE_KEY)).not.toBeNull();
    expect(loadVermieterAbsender().name).toBe("Maria Muster");
  });

  it("extrahiert E-Mail-Adresse aus Kontaktdaten und rechnet Tage exakt", () => {
    expect(extractEmailFromKontakt("lukas.hartmann@beispiel.de · 0171 9876543")).toBe(
      "lukas.hartmann@beispiel.de",
    );
    expect(extractEmailFromKontakt("nur telefon 0171 123")).toBe("");
    expect(addDaysIso("2026-12-23", 10)).toBe("2027-01-02");
  });

  it("erzeugt freundliche Erinnerung und formelle Mahnung mit exaktem Rückstand", () => {
    const absender = {
      name: "Maria Muster",
      strasse: "Hauptstr. 1",
      plz_ort: "80331 München",
      iban: "DE89370400440532013000",
      kontakt: "maria@beispiel.de",
    };

    const betr = buildZahlungserinnerungBetreff("erinnerung", sampleMietkonto);
    expect(betr).toContain("Lindenstraße 14");

    const textErinnerung = buildZahlungserinnerungText(
      "erinnerung",
      sampleMietkonto,
      "2027-01-02",
      absender,
      "2026-12-23",
    );
    expect(textErinnerung).toContain("350,00 €");
    expect(textErinnerung).toContain("02.01.2027");
    expect(textErinnerung).toContain("DE89 3704 0044 0532 0130 00");

    const textMahnung = buildZahlungserinnerungText(
      "mahnung",
      sampleMietkonto,
      "2027-01-02",
      absender,
      "2026-12-23",
    );
    expect(textMahnung).toContain("Sehr geehrte(r) Lukas Hartmann");
    expect(textMahnung).toContain("rechtliche Schritte");

    // Mitmieter nicht doppelt anhängen, wenn er bereits in mietername steht
    const doppelterName = buildZahlungserinnerungText(
      "mahnung",
      {
        ...sampleMietkonto,
        vertrag: {
          ...sampleMietkonto.vertrag,
          mietername: "Hannah & Lukas Weber",
          mitmieter: "Lukas Weber",
        },
      },
      "2027-01-02",
      absender,
      "2026-12-23",
    );
    expect(doppelterName).toContain("Sehr geehrte(r) Hannah & Lukas Weber,");
    expect(doppelterName).not.toContain("Lukas Weber & Lukas Weber");
  });
});
