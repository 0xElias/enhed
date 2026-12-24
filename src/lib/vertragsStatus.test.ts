import { describe, expect, it } from "vitest";
import type { Einheit, Objekt, Vertrag } from "../types/domain";
import {
  ermittleAuslaufendeVertraege,
  findeNachfolgeVertrag,
} from "./vertragsStatus";

const objekte: Objekt[] = [
  {
    id: 1,
    bezeichnung: "Lindenstraße 14",
    strasse: "Lindenstraße 14",
    plz: "80331",
    ort: "München",
    notizen: null,
  },
];

const einheiten: Einheit[] = [
  {
    id: 10,
    objekt_id: 1,
    bezeichnung: "EG links",
    nutzungsart: "vermietet",
    wohnflaeche_hundertstel: 6500,
  },
  {
    id: 11,
    objekt_id: 1,
    bezeichnung: "DG rechts",
    nutzungsart: "vermietet",
    wohnflaeche_hundertstel: 4800,
  },
];

function makeVertrag(
  id: number,
  einheit_id: number,
  mietername: string,
  vertragsbeginn: string,
  vertragsende: string | null,
): Vertrag {
  return {
    id,
    einheit_id,
    mietername,
    mitmieter: null,
    kontaktdaten: null,
    mieter_iban: null,
    vertragsbeginn,
    vertragsende,
    kaution_soll_cent: 0,
    mietkonto_ab: vertragsbeginn,
    startsaldo_cent: 0,
    kaution_erhalten_cent: 0,
  };
}

describe("vertragsStatus", () => {
  it("findet den direkten Nachfolgevertrag und unterscheidet Nachmieter gesucht", () => {
    const alt1 = makeVertrag(1, 10, "Altmieter A", "2024-01-01", "2026-12-31");
    const neu1 = makeVertrag(2, 10, "Neumieter B", "2027-01-01", null);
    const alt2 = makeVertrag(3, 11, "Altmieter C", "2025-01-01", "2027-02-28");
    const weitWeg = makeVertrag(
      4,
      11,
      "Altmieter D",
      "2025-01-01",
      "2028-06-30",
    );

    const alle = [alt1, neu1, alt2, weitWeg];

    expect(findeNachfolgeVertrag(alt1, alle)?.id).toBe(2);
    expect(findeNachfolgeVertrag(alt2, alle)).toBeNull();

    const auslaufend = ermittleAuslaufendeVertraege(
      alle,
      einheiten,
      objekte,
      "2026-12-01",
      180,
    );
    expect(auslaufend).toHaveLength(2);

    expect(auslaufend[0].vertrag.id).toBe(1);
    expect(auslaufend[0].status).toBe("nachfolger_hinterlegt");
    expect(auslaufend[0].nachfolger?.mietername).toBe("Neumieter B");
    expect(auslaufend[0].uebergabeLueckeTage).toBe(0);
    expect(auslaufend[0].restTage).toBe(30);

    expect(auslaufend[1].vertrag.id).toBe(3);
    expect(auslaufend[1].status).toBe("nachmieter_gesucht");
    expect(auslaufend[1].nachfolger).toBeNull();
  });
});
