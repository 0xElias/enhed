import { beforeEach, describe, expect, it } from "vitest";
import type {
  BankumsatzMitVorschlag,
  Einheit,
  Mietkondition,
  Vertrag,
} from "../types/domain";
import {
  erweitereVorschlaegeFuerScope,
  istSicherFuerAutoAbgleich,
  loadAutoAbgleichAktiv,
  loadProfilScope,
  saveAutoAbgleichAktiv,
  saveProfilScope,
} from "./bankMatching";

const einheiten: Einheit[] = [
  {
    id: 10,
    objekt_id: 1,
    bezeichnung: "OG links",
    nutzungsart: "vermietet",
    wohnflaeche_hundertstel: 6500,
  },
  {
    id: 11,
    objekt_id: 1,
    bezeichnung: "DG rechts",
    nutzungsart: "vermietet",
    wohnflaeche_hundertstel: 5000,
  },
];

const vertraege: Vertrag[] = [
  {
    id: 100,
    einheit_id: 10,
    mietername: "Anna Weber",
    mitmieter: null,
    kontaktdaten: null,
    mieter_iban: null,
    vertragsbeginn: "2024-01-01",
    vertragsende: null,
    kaution_soll_cent: 200000,
    mietkonto_ab: "2026-01-01",
    startsaldo_cent: 0,
    kaution_erhalten_cent: 200000,
  },
  {
    id: 101,
    einheit_id: 11,
    mietername: "Lukas Hartmann",
    mitmieter: null,
    kontaktdaten: null,
    mieter_iban: null,
    vertragsbeginn: "2024-01-01",
    vertragsende: null,
    kaution_soll_cent: 150000,
    mietkonto_ab: "2026-01-01",
    startsaldo_cent: 0,
    kaution_erhalten_cent: 150000,
  },
];

const konditionen: Record<number, Mietkondition[]> = {
  100: [
    {
      id: 1,
      vertrag_id: 100,
      gueltig_ab: "2024-01-01",
      kaltmiete_cent: 85000,
      nk_vorauszahlung_cent: 20000,
    },
  ],
  101: [
    {
      id: 2,
      vertrag_id: 101,
      gueltig_ab: "2024-01-01",
      kaltmiete_cent: 62000,
      nk_vorauszahlung_cent: 14000,
    },
  ],
};

function makeItem(
  betrag_cent: number,
  gegenpartei: string | null,
  verwendungszweck: string | null,
): BankumsatzMitVorschlag {
  return {
    bankumsatz: {
      id: 1,
      buchungstag: "2026-05-03",
      betrag_cent,
      gegenpartei,
      iban: null,
      verwendungszweck,
      duplikat_hash: "abc",
      status: "offen",
    },
    vorschlaege: [],
  };
}

describe("bankMatching", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("speichert Scope und Auto-Abgleich-Präferenz pro Profil", () => {
    expect(loadAutoAbgleichAktiv()).toBe(true);
    saveAutoAbgleichAktiv(false);
    expect(loadAutoAbgleichAktiv()).toBe(false);

    expect(loadProfilScope("p1")).toEqual({ typ: "alle" });
    saveProfilScope("p1", { typ: "einheit", objektId: 1, einheitId: 10 });
    expect(loadProfilScope("p1")).toEqual({
      typ: "einheit",
      objektId: 1,
      einheitId: 10,
    });
  });

  it("ordnet im Einheits-Konto positive Eingänge eindeutig dem aktiven Vertrag zu (außer Kaution/NK)", () => {
    const res = erweitereVorschlaegeFuerScope(
      [
        makeItem(105000, "Unbekannt", "Miete Mai"),
        makeItem(200000, "Anna Weber", "Kaution"),
      ],
      { typ: "einheit", objektId: 1, einheitId: 10 },
      vertraege,
      einheiten,
      konditionen,
    );

    expect(res[0].vorschlaege).toHaveLength(1);
    expect(res[0].vorschlaege[0].vertrag_id).toBe(100);
    expect(istSicherFuerAutoAbgleich(res[0])).toBe(true);

    expect(res[1].vorschlaege).toHaveLength(0);
    expect(istSicherFuerAutoAbgleich(res[1])).toBe(false);
  });

  it("erkennt im Objekt-Konto per Mietername oder exakter Warmmiete", () => {
    const res = erweitereVorschlaegeFuerScope(
      [
        makeItem(99000, "Weber", "Miete"),
        makeItem(76000, "Dauerauftrag", "Miete"),
      ],
      { typ: "objekt", objektId: 1 },
      vertraege,
      einheiten,
      konditionen,
    );

    expect(res[0].vorschlaege[0]?.vertrag_id).toBe(100);
    expect(res[1].vorschlaege[0]?.vertrag_id).toBe(101);
  });

  it("verlangt im Sammelkonto Name UND exakte Warmmiete", () => {
    const res = erweitereVorschlaegeFuerScope(
      [
        makeItem(105000, "Anna Weber", "Miete Mai"),
        makeItem(105000, "Unbekannt", "Miete Mai"),
      ],
      { typ: "alle" },
      vertraege,
      einheiten,
      konditionen,
    );

    expect(res[0].vorschlaege).toHaveLength(1);
    expect(res[0].vorschlaege[0].vertrag_id).toBe(100);
    expect(res[1].vorschlaege).toHaveLength(0);
  });
});
