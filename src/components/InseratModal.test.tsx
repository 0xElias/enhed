import { describe, expect, it } from "vitest";
import {
  buildInseratFaktenText,
  pruefeGegPflichtangaben,
} from "./InseratModal";
import type { Einheit, Mietkondition, Objekt } from "../types/domain";

const BASIS_OBJEKT: Objekt = {
  id: 1,
  bezeichnung: "Lindenstraße 14",
  strasse: "Lindenstraße 14",
  plz: "48143",
  ort: "Münster",
  notizen: null,
  baujahr: 1998,
  heizungsart: "Gas",
  energieausweis_typ: "bedarf",
  energiekennwert: 112,
  energie_gueltig_bis: "2030-05-31",
};

const BASIS_EINHEIT: Einheit = {
  id: 10,
  objekt_id: 1,
  bezeichnung: "EG links (3-Zimmer)",
  nutzungsart: "vermietet",
  wohnflaeche_hundertstel: 7450,
  zimmerzahl_zehntel: 30,
  etage: "EG",
  balkon_terrasse: "Terrasse",
  stellplatz: "Außenstellplatz",
  ausstattung_kurz: "EBK, Parkett",
};

const BASIS_KONDITION: Mietkondition = {
  id: 40,
  vertrag_id: 30,
  gueltig_ab: "2026-01-01",
  kaltmiete_cent: 86000,
  nk_vorauszahlung_cent: 23000,
};

describe("InseratModal Hilfsfunktionen", () => {
  it("erkennt vollständige, fehlende und abgelaufene GEG-Pflichtangaben", () => {
    const ok = pruefeGegPflichtangaben(BASIS_OBJEKT, "2026-04-01");
    expect(ok.istVollstaendig).toBe(true);
    expect(ok.fehlend).toEqual([]);
    expect(ok.abgelaufen).toBe(false);

    const abgelaufen = pruefeGegPflichtangaben(
      { ...BASIS_OBJEKT, energie_gueltig_bis: "2025-12-31" },
      "2026-04-01",
    );
    expect(abgelaufen.istVollstaendig).toBe(false);
    expect(abgelaufen.abgelaufen).toBe(true);

    const unvollstaendig = pruefeGegPflichtangaben(
      { ...BASIS_OBJEKT, baujahr: null, energiekennwert: null },
      "2026-04-01",
    );
    expect(unvollstaendig.istVollstaendig).toBe(false);
    expect(unvollstaendig.fehlend.length).toBe(2);

    const befreit = pruefeGegPflichtangaben(
      {
        ...BASIS_OBJEKT,
        energieausweis_typ: "befreit",
        energiekennwert: null,
        energie_gueltig_bis: null,
      },
      "2026-04-01",
    );
    expect(befreit.istVollstaendig).toBe(true);
    expect(befreit.istBefreit).toBe(true);
  });

  it("erstellt faktischen Inseratstext mit Wohnfläche, Warmmiete und GEG-Daten", () => {
    const text = buildInseratFaktenText({
      objekt: BASIS_OBJEKT,
      einheit: BASIS_EINHEIT,
      kondition: BASIS_KONDITION,
      bezugsfreiAb: "2026-07-01",
    });
    expect(text).toContain("74,50 m²");
    expect(text).toContain("Zimmer: 3");
    expect(text).toContain("860,00 €");
    expect(text).toContain("1.090,00 €");
    expect(text).toContain("112 kWh/(m²·a)");
    expect(text).toContain("01.07.2026");
  });
});
