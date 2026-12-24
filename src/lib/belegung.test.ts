import { describe, expect, it } from "vitest";
import type { Einheit, Mietkondition, Vertrag } from "../types/domain";
import {
  addDaysIso,
  berechneBelegungsSegmente,
  diffDaysInclusive,
  getAktuelleMietkondition,
  getZeitraumFenster,
  isoToUtcDay,
  utcDayToIso,
} from "./belegung";

function makeVertrag(overrides: Partial<Vertrag> = {}): Vertrag {
  return {
    id: 1,
    einheit_id: 10,
    mietername: "Max Mustermann",
    mitmieter: null,
    kontaktdaten: null,
    mieter_iban: null,
    vertragsbeginn: "2025-01-01",
    vertragsende: null,
    kaution_soll_cent: 200000,
    mietkonto_ab: "2025-01-01",
    startsaldo_cent: 0,
    kaution_erhalten_cent: 200000,
    ...overrides,
  };
}

function makeEinheit(overrides: Partial<Einheit> = {}): Einheit {
  return {
    id: 10,
    objekt_id: 1,
    bezeichnung: "EG links",
    nutzungsart: "vermietet",
    wohnflaeche_hundertstel: 7450,
    ...overrides,
  };
}

describe("Datums- und Zeitraum-Hilfsfunktionen", () => {
  it("konvertiert ISO-Daten zeitzonen- und schaltjahrfest", () => {
    expect(utcDayToIso(isoToUtcDay("2024-02-29"))).toBe("2024-02-29");
    expect(addDaysIso("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDaysIso("2025-02-28", 1)).toBe("2025-03-01");
    expect(diffDaysInclusive("2026-04-01", "2026-04-30")).toBe(30);
    expect(() => isoToUtcDay("2025-02-29")).toThrow();
  });

  it("erzeugt ±12-Monate-, Jahres- und 3-Jahres-Fenster mit exakter Tageszahl und Heute-Marker", () => {
    const pm12 = getZeitraumFenster("pm12", "2026-04-15", 0);
    expect(pm12.startIso).toBe("2025-04-01");
    expect(pm12.endIso).toBe("2027-04-30");
    expect(pm12.monate).toHaveLength(25);
    expect(pm12.jahre.map((j) => j.jahr)).toEqual([2025, 2026, 2027]);
    expect(pm12.heutePercent).not.toBeNull();
    expect(pm12.heutePercent!).toBeGreaterThan(45);
    expect(pm12.heutePercent!).toBeLessThan(55);

    const jahr = getZeitraumFenster("jahr", "2026-04-15", 0);
    expect(jahr.startIso).toBe("2026-01-01");
    expect(jahr.endIso).toBe("2026-12-31");
    expect(jahr.totalDays).toBe(365);
    expect(jahr.monate).toHaveLength(12);

    const vorjahr = getZeitraumFenster("jahr", "2026-04-15", -1);
    expect(vorjahr.startIso).toBe("2025-01-01");
    expect(vorjahr.endIso).toBe("2025-12-31");
    expect(vorjahr.heutePercent).toBeNull();

    const dreiJahre = getZeitraumFenster("3jahre", "2026-04-15", 0);
    expect(dreiJahre.startIso).toBe("2025-01-01");
    expect(dreiJahre.endIso).toBe("2027-12-31");
    expect(dreiJahre.monate).toHaveLength(36);
    expect(dreiJahre.totalDays).toBe(365 * 3);
  });
});

describe("getAktuelleMietkondition", () => {
  const konditionen: Mietkondition[] = [
    {
      id: 1,
      vertrag_id: 30,
      gueltig_ab: "2022-05-01",
      kaltmiete_cent: 82000,
      nk_vorauszahlung_cent: 21000,
    },
    {
      id: 2,
      vertrag_id: 30,
      gueltig_ab: "2026-03-01",
      kaltmiete_cent: 86000,
      nk_vorauszahlung_cent: 23000,
    },
    {
      id: 3,
      vertrag_id: 30,
      gueltig_ab: "2027-01-01",
      kaltmiete_cent: 90000,
      nk_vorauszahlung_cent: 24000,
    },
  ];

  it("wählt bei laufenden Verträgen die zum heutigen Stichtag gültige Kondition", () => {
    const aktiv = getAktuelleMietkondition(konditionen, "2026-04-15", {
      vertragsbeginn: "2022-05-01",
      vertragsende: null,
    });
    expect(aktiv?.id).toBe(2);
    expect(aktiv?.kaltmiete_cent).toBe(86000);
  });

  it("wählt bei historischen Verträgen die zuletzt zum Vertragsende gültige Kondition", () => {
    const hist = getAktuelleMietkondition(konditionen, "2026-04-15", {
      vertragsbeginn: "2022-05-01",
      vertragsende: "2025-12-31",
    });
    expect(hist?.id).toBe(1);
    expect(hist?.kaltmiete_cent).toBe(82000);
  });

  it("wählt bei künftigen Verträgen die Startkondition zum Vertragsbeginn", () => {
    const future = getAktuelleMietkondition(konditionen, "2026-04-15", {
      vertragsbeginn: "2027-02-01",
      vertragsende: null,
    });
    expect(future?.id).toBe(3);
  });
});

describe("berechneBelegungsSegmente", () => {
  const heuteIso = "2026-04-15";
  const fenster2026 = getZeitraumFenster("jahr", heuteIso, 0);

  it("erkennt laufenden unbefristeten Vertrag über das gesamte Fenster inkl. Warmmiete", () => {
    const einheit = makeEinheit();
    const vertrag = makeVertrag({
      id: 30,
      vertragsbeginn: "2022-05-01",
      vertragsende: null,
    });
    const konditionen: Record<number, Mietkondition[]> = {
      30: [
        {
          id: 41,
          vertrag_id: 30,
          gueltig_ab: "2026-03-01",
          kaltmiete_cent: 86000,
          nk_vorauszahlung_cent: 23000,
        },
      ],
    };

    const segs = berechneBelegungsSegmente(
      einheit,
      [vertrag],
      konditionen,
      fenster2026,
      heuteIso,
    );

    expect(segs).toHaveLength(1);
    expect(segs[0].typ).toBe("vermietet");
    expect(segs[0].istHistorisch).toBe(false);
    expect(segs[0].fortgesetztLinks).toBe(true);
    expect(segs[0].fortgesetztRechts).toBe(true);
    expect(segs[0].sichtbareTage).toBe(365);
    expect(segs[0].widthPercent).toBeCloseTo(100, 6);
    expect(segs[0].warmmieteCent).toBe(109000);
  });

  it("markiert gekündigte Verträge (Vertragsende >= heute) als 'gekuendigt' mit nachfolgendem Leerstand", () => {
    const einheit = makeEinheit();
    const vertrag = makeVertrag({
      id: 31,
      mietername: "Anna K.",
      vertragsbeginn: "2024-01-01",
      vertragsende: "2026-06-30",
    });

    const segs = berechneBelegungsSegmente(
      einheit,
      [vertrag],
      {},
      fenster2026,
      heuteIso,
    );

    expect(segs).toHaveLength(2);
    expect(segs[0].typ).toBe("gekuendigt");
    expect(segs[0].echtEndeIso).toBe("2026-06-30");
    expect(segs[0].sichtbarStartIso).toBe("2026-01-01");
    expect(segs[0].sichtbarEndeIso).toBe("2026-06-30");
    expect(segs[0].sichtbareTage).toBe(181);

    expect(segs[1].typ).toBe("leerstand");
    expect(segs[1].echtStartIso).toBe("2026-07-01");
    expect(segs[1].echtEndeIso).toBeNull();
    expect(segs[1].sichtbarStartIso).toBe("2026-07-01");
    expect(segs[1].sichtbarEndeIso).toBe("2026-12-31");
    expect(segs[1].sichtbareTage).toBe(184);
    expect(segs[0].sichtbareTage + segs[1].sichtbareTage).toBe(365);
  });

  it("erkennt historische Verträge, Übergabe-Puffer zwischen zwei Verträgen und Folgevertrag taggenau", () => {
    const einheit = makeEinheit();
    const alt = makeVertrag({
      id: 1,
      mietername: "Altmieter",
      vertragsbeginn: "2024-01-01",
      vertragsende: "2026-02-28",
    });
    const neu = makeVertrag({
      id: 2,
      mietername: "Neumieter",
      vertragsbeginn: "2026-04-01",
      vertragsende: null,
    });

    const segs = berechneBelegungsSegmente(
      einheit,
      [neu, alt], // bewusst unsortiert übergeben
      {},
      fenster2026,
      heuteIso,
    );

    expect(segs).toHaveLength(3);
    expect(segs[0].typ).toBe("vermietet");
    expect(segs[0].istHistorisch).toBe(true);
    expect(segs[0].vertrag?.id).toBe(1);
    expect(segs[0].sichtbareTage).toBe(59); // Jan (31) + Feb (28)

    expect(segs[1].typ).toBe("leerstand");
    expect(segs[1].echtStartIso).toBe("2026-03-01");
    expect(segs[1].echtEndeIso).toBe("2026-03-31");
    expect(segs[1].gesamtTage).toBe(31);
    expect(segs[1].sichtbareTage).toBe(31);

    expect(segs[2].typ).toBe("vermietet");
    expect(segs[2].istHistorisch).toBe(false);
    expect(segs[2].vertrag?.id).toBe(2);
    expect(segs[2].sichtbarStartIso).toBe("2026-04-01");
    expect(segs[2].sichtbareTage).toBe(275);

    const sumTage = segs.reduce((acc, s) => acc + s.sichtbareTage, 0);
    const sumWidth = segs.reduce((acc, s) => acc + s.widthPercent, 0);
    expect(sumTage).toBe(365);
    expect(sumWidth).toBeCloseTo(100, 6);
  });

  it("erzeugt bei nahtlosem Mieterwechsel ohne Lücke keinen Leerstand", () => {
    const einheit = makeEinheit();
    const v1 = makeVertrag({
      id: 1,
      vertragsbeginn: "2025-01-01",
      vertragsende: "2026-05-31",
    });
    const v2 = makeVertrag({
      id: 2,
      vertragsbeginn: "2026-06-01",
      vertragsende: null,
    });

    const segs = berechneBelegungsSegmente(
      einheit,
      [v1, v2],
      {},
      fenster2026,
      heuteIso,
    );

    expect(segs).toHaveLength(2);
    expect(segs[0].typ).toBe("gekuendigt");
    expect(segs[1].typ).toBe("vermietet");
    expect(segs[1].istKuenftig).toBe(true);
    expect(segs[0].sichtbareTage + segs[1].sichtbareTage).toBe(365);
  });

  it("kennzeichnet Eigennutzung und Leerstand ohne Mietverträge eindeutig", () => {
    const eigen = makeEinheit({ id: 11, nutzungsart: "eigengenutzt" });
    const leer = makeEinheit({ id: 12, nutzungsart: "leerstand" });

    const eigenSegs = berechneBelegungsSegmente(
      eigen,
      [],
      {},
      fenster2026,
      heuteIso,
    );
    expect(eigenSegs).toHaveLength(1);
    expect(eigenSegs[0].typ).toBe("eigennutzung");
    expect(eigenSegs[0].widthPercent).toBeCloseTo(100, 6);

    const leerSegs = berechneBelegungsSegmente(
      leer,
      [],
      {},
      fenster2026,
      heuteIso,
    );
    expect(leerSegs).toHaveLength(1);
    expect(leerSegs[0].typ).toBe("leerstand");
    expect(leerSegs[0].widthPercent).toBeCloseTo(100, 6);
  });

  it("behandelt überlappende Verträge stabil ohne negative Breiten oder Überdeckung", () => {
    const einheit = makeEinheit();
    const v1 = makeVertrag({
      id: 1,
      vertragsbeginn: "2026-01-01",
      vertragsende: "2026-04-30",
    });
    const v2 = makeVertrag({
      id: 2,
      vertragsbeginn: "2026-04-15",
      vertragsende: null,
    });

    const segs = berechneBelegungsSegmente(
      einheit,
      [v1, v2],
      {},
      fenster2026,
      heuteIso,
    );

    expect(segs).toHaveLength(2);
    expect(segs[0].sichtbarEndeIso).toBe("2026-04-30");
    expect(segs[1].sichtbarStartIso).toBe("2026-05-01");
    expect(segs[1].echtStartIso).toBe("2026-04-15");
    expect(segs[0].sichtbareTage + segs[1].sichtbareTage).toBe(365);
  });
});
