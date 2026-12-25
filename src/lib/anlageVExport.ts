import { formatDatum } from "./format";
import type { AnlageVAuswertung } from "../types/domain";

/**
 * Formatiert ganze Cent als deutschen Dezimalwert ohne Währungssymbol und ohne Tausenderpunkt
 * (z. B. 125050 -> "1250,50", -4500 -> "-45,00") – rein ganzzahlig ohne Float.
 */
export function formatCentCsv(cent: number): string {
  const rounded = Math.trunc(cent);
  const negativ = rounded < 0;
  const abs = Math.abs(rounded);
  const euro = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, "0");
  return `${negativ ? "-" : ""}${euro},${rest}`;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  if (
    raw.includes(";") ||
    raw.includes('"') ||
    raw.includes("\n") ||
    raw.includes("\r")
  ) {
    return `"${raw.replaceAll('"', '""')}"`;
  }
  return raw;
}

function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(escapeCsvCell).join(";");
}

/**
 * Erzeugt einen UTF-8-CSV-Export mit BOM und Semikolon-Trennzeichen für deutsches Excel / Steuerberater.
 */
export function buildAnlageVCsv(
  auswertung: AnlageVAuswertung,
  objektLabel: string,
): string {
  const lines: string[] = [];

  lines.push(csvRow(["Enhed Steuer-Auswertung (Anlage V)"]));
  lines.push(csvRow(["Steuerjahr", auswertung.jahr]));
  lines.push(csvRow(["Objektfilter", objektLabel]));
  lines.push(csvRow(["Prinzip", "Zufluss-/Abflussprinzip (§ 11 EStG)"]));
  lines.push("");

  // 1. Zusammenfassung Anlage V
  lines.push(csvRow(["Bereich", "Position", "Anzahl Buchungen", "Betrag (EUR)"]));
  for (const pos of auswertung.einnahmen) {
    lines.push(
      csvRow([
        "Einnahmen",
        pos.bezeichnung,
        pos.anzahl_buchungen,
        formatCentCsv(pos.betrag_cent),
      ]),
    );
  }
  lines.push(
    csvRow([
      "Einnahmen",
      "Summe Einnahmen",
      "",
      formatCentCsv(auswertung.summe_einnahmen_cent),
    ]),
  );

  for (const pos of auswertung.werbungskosten) {
    lines.push(
      csvRow([
        "Werbungskosten",
        pos.bezeichnung,
        pos.anzahl_buchungen,
        formatCentCsv(pos.betrag_cent),
      ]),
    );
  }
  lines.push(
    csvRow([
      "Werbungskosten",
      "Summe Werbungskosten",
      "",
      formatCentCsv(auswertung.summe_werbungskosten_cent),
    ]),
  );
  lines.push(
    csvRow([
      "Ergebnis",
      "Überschuss / Verlust (vor AfA)",
      "",
      formatCentCsv(auswertung.ergebnis_cent),
    ]),
  );
  lines.push(
    csvRow([
      "§ 35a EStG",
      "Summe Lohnanteile",
      auswertung.paragraph_35a_eintraege.length,
      formatCentCsv(auswertung.summe_lohnanteil_35a_cent),
    ]),
  );
  lines.push("");

  // 2. Einzelbuchungen
  lines.push(
    csvRow([
      "Bereich",
      "Position",
      "Zahlungsdatum",
      "Objekt",
      "Einheit",
      "Buchungsart",
      "Kostenart",
      "Aussteller / Mieter",
      "Beschreibung",
      "Betrag Position (EUR)",
      "Originalbuchung (EUR)",
      "Beleg-ID",
    ]),
  );

  for (const pos of auswertung.einnahmen) {
    for (const b of pos.buchungen) {
      lines.push(
        csvRow([
          "Einnahmen",
          pos.bezeichnung,
          formatDatum(b.zahlungsdatum),
          b.objekt_bezeichnung,
          b.einheit_bezeichnung ?? "",
          b.buchungsart,
          b.kostenart_bezeichnung ?? "",
          b.aussteller ?? "",
          b.beschreibung ?? "",
          formatCentCsv(b.betrag_cent),
          formatCentCsv(b.original_betrag_cent),
          b.beleg_id ?? "",
        ]),
      );
    }
  }

  for (const pos of auswertung.werbungskosten) {
    for (const b of pos.buchungen) {
      lines.push(
        csvRow([
          "Werbungskosten",
          pos.bezeichnung,
          formatDatum(b.zahlungsdatum),
          b.objekt_bezeichnung,
          b.einheit_bezeichnung ?? "",
          b.buchungsart,
          b.kostenart_bezeichnung ?? "",
          b.aussteller ?? "",
          b.beschreibung ?? "",
          formatCentCsv(b.betrag_cent),
          formatCentCsv(b.original_betrag_cent),
          b.beleg_id ?? "",
        ]),
      );
    }
  }

  if (auswertung.paragraph_35a_eintraege.length > 0) {
    lines.push("");
    lines.push(
      csvRow([
        "§ 35a EStG",
        "Zahlungsdatum",
        "Objekt",
        "Einheit",
        "Aussteller",
        "Beschreibung",
        "Kostenart",
        "Bruttobetrag (EUR)",
        "Lohnanteil § 35a (EUR)",
        "Beleg-ID",
      ]),
    );
    for (const p of auswertung.paragraph_35a_eintraege) {
      lines.push(
        csvRow([
          "§ 35a EStG",
          formatDatum(p.zahlungsdatum),
          p.objekt_bezeichnung,
          p.einheit_bezeichnung ?? "",
          p.aussteller ?? "",
          p.beschreibung ?? "",
          p.kostenart_bezeichnung ?? "",
          formatCentCsv(p.betrag_brutto_cent),
          formatCentCsv(p.lohnanteil_35a_cent),
          p.beleg_id ?? "",
        ]),
      );
    }
  }

  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
