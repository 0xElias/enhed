import { describe, expect, it } from "vitest";
import { buildAnlageVCsv, formatCentCsv } from "./anlageVExport";
import type { AnlageVAuswertung } from "../types/domain";

describe("anlageVExport", () => {
  it("formatiert Cent deterministisch als deutsche Dezimalzahlen ohne Tausenderpunkt", () => {
    expect(formatCentCsv(0)).toBe("0,00");
    expect(formatCentCsv(125050)).toBe("1250,50");
    expect(formatCentCsv(-4509)).toBe("-45,09");
  });

  it("erzeugt UTF-8 mit BOM, Semikolon-Trennung und korrektes CSV-Quoting", () => {
    const sample: AnlageVAuswertung = {
      jahr: 2026,
      objekt_id: null,
      verfuegbare_jahre: [2026],
      einnahmen: [
        {
          schluessel: "kaltmieten",
          bezeichnung: "Kaltmieten / Mieteinnahmen",
          untertitel: "",
          betrag_cent: 80000,
          anzahl_buchungen: 1,
          buchungen: [
            {
              buchung_id: 1,
              objekt_id: 1,
              objekt_bezeichnung: "Lindenstraße 14",
              einheit_bezeichnung: "OG links",
              zahlungsdatum: "2026-02-03",
              buchungsart: "miete_ist",
              kostenart: null,
              kostenart_bezeichnung: null,
              aussteller: "Weber; Anna",
              beschreibung: 'Miete "02/2026"',
              betrag_cent: 80000,
              original_betrag_cent: 98000,
              beleg_id: null,
            },
          ],
        },
      ],
      summe_einnahmen_cent: 80000,
      werbungskosten: [
        {
          schluessel: "erhaltungsaufwand",
          bezeichnung: "Erhaltungsaufwendungen (Reparatur & Instandhaltung)",
          untertitel: "",
          betrag_cent: 24900,
          anzahl_buchungen: 1,
          buchungen: [
            {
              buchung_id: 2,
              objekt_id: 1,
              objekt_bezeichnung: "Lindenstraße 14",
              einheit_bezeichnung: null,
              zahlungsdatum: "2026-03-14",
              buchungsart: "ausgabe",
              kostenart: "instandhaltung",
              kostenart_bezeichnung: "Reparatur & Instandhaltung",
              aussteller: "Sanitär Becker",
              beschreibung: "Eckventil",
              betrag_cent: 24900,
              original_betrag_cent: -24900,
              beleg_id: 50,
            },
          ],
        },
      ],
      summe_werbungskosten_cent: 24900,
      ergebnis_cent: 55100,
      objekte: [],
      summe_lohnanteil_35a_cent: 18500,
      paragraph_35a_eintraege: [
        {
          buchung_id: 2,
          objekt_id: 1,
          objekt_bezeichnung: "Lindenstraße 14",
          einheit_bezeichnung: null,
          zahlungsdatum: "2026-03-14",
          aussteller: "Sanitär Becker",
          beschreibung: "Eckventil",
          kostenart_bezeichnung: "Reparatur & Instandhaltung",
          betrag_brutto_cent: -24900,
          lohnanteil_35a_cent: 18500,
          beleg_id: 50,
        },
      ],
      pruef_hinweise: [],
      afa_hinweis: "AfA separat",
    };

    const csv = buildAnlageVCsv(sample, "Alle Objekte");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("Steuerjahr;2026\r\n");
    expect(csv).toContain("Einnahmen;Summe Einnahmen;;800,00\r\n");
    expect(csv).toContain("Werbungskosten;Summe Werbungskosten;;249,00\r\n");
    expect(csv).toContain("Ergebnis;Überschuss / Verlust (vor AfA);;551,00\r\n");
    expect(csv).toContain('"Weber; Anna"');
    expect(csv).toContain('"Miete ""02/2026"""');
    expect(csv).toContain("§ 35a EStG;14.03.2026;Lindenstraße 14;;Sanitär Becker");
  });
});
