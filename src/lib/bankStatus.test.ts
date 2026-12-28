import { describe, expect, it } from "vitest";
import type { BankumsatzMitVorschlag, Buchung } from "../types/domain";
import { ermittleBankAktualitaet } from "./bankStatus";

function makeUmsatz(
  id: number,
  buchungstag: string,
  betrag_cent: number,
  status: "offen" | "zugeordnet" | "ignoriert" = "zugeordnet",
): BankumsatzMitVorschlag {
  return {
    bankumsatz: {
      id,
      buchungstag,
      betrag_cent,
      gegenpartei: "Test",
      iban: null,
      verwendungszweck: null,
      duplikat_hash: `h-${id}`,
      status,
    },
    vorschlaege: [],
  };
}

function makeMieteBuchung(id: number, zahlungsdatum: string): Buchung {
  return {
    id,
    objekt_id: 1,
    einheit_id: 1,
    vertrag_id: 1,
    beleg_id: null,
    bankumsatz_id: null,
    buchungsart: "miete_ist",
    zahlungsstatus: "bezahlt",
    kostenart: null,
    aussteller: "Mieter",
    empfaenger_iban: null,
    verwendungszweck: null,
    beschreibung: null,
    zahlungsdatum,
    leistungszeitraum_von: null,
    leistungszeitraum_bis: null,
    betrag_brutto_cent: 85000,
    lohnanteil_35a_cent: 0,
  };
}

describe("ermittleBankAktualitaet", () => {
  it("ignoriert spätere Buchungen und Eingänge am Stichtag", () => {
    const status = ermittleBankAktualitaet(
      [makeUmsatz(1, "2026-12-20", 500, "offen")],
      [makeMieteBuchung(2, "2026-12-21")],
      "2026-12-19",
    );
    expect(status.datenStandIso).toBeNull();
    expect(status.offeneEingaengeCount).toBe(0);
    expect(status.istAktuell).toBe(false);
  });

  it("meldet fehlenden Import, wenn weder Umsätze noch Mietbuchungen existieren", () => {
    const res = ermittleBankAktualitaet([], [], "2026-12-24");
    expect(res.istAktuell).toBe(false);
    expect(res.datenStandIso).toBeNull();
    expect(res.hinweis).toContain("Noch kein Bank-Import");
  });

  it("erkennt veraltete Bankdaten ab dem 5. Tag des Monats", () => {
    const res = ermittleBankAktualitaet(
      [makeUmsatz(1, "2026-11-28", 85000)],
      [makeMieteBuchung(2, "2026-11-03")],
      "2026-12-10",
    );
    expect(res.istAktuell).toBe(false);
    expect(res.datenStandIso).toBe("2026-11-28");
    expect(res.hinweis).toContain("28.11.2026");
  });

  it("akzeptiert Vormonat als aktuell vor dem 5. Tag des Monats", () => {
    const res = ermittleBankAktualitaet(
      [],
      [makeMieteBuchung(1, "2026-11-05")],
      "2026-12-03",
    );
    expect(res.istAktuell).toBe(true);
    expect(res.hinweis).toBeNull();
  });

  it("erkennt aktuellen Monat und zählt offene positive Eingänge", () => {
    const res = ermittleBankAktualitaet(
      [
        makeUmsatz(1, "2026-12-04", 98000, "offen"),
        makeUmsatz(2, "2026-12-05", -12000, "offen"),
      ],
      [],
      "2026-12-24",
    );
    expect(res.istAktuell).toBe(true);
    expect(res.offeneEingaengeCount).toBe(1);
    expect(res.letzterBankumsatzIso).toBe("2026-12-05");
  });
});
