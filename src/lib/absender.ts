import type { Einstellungen, MietkontoUebersicht, VermieterAbsender } from "../types/domain";
import { formatCent, formatDatum, formatIban, getHeuteIso } from "./format";

export type { VermieterAbsender };

export const ABSENDER_STORAGE_KEY = "enhed.absender";

export type ErinnerungsStufe = "erinnerung" | "mahnung";

export function formatEmpfaengerName(
  mietername: string,
  mitmieter: string | null | undefined,
): string {
  const rawMitmieter = mitmieter?.trim() ?? "";
  if (
    rawMitmieter &&
    !mietername.toLowerCase().includes(rawMitmieter.toLowerCase())
  ) {
    return `${mietername} & ${rawMitmieter}`;
  }
  return mietername;
}

export function syncAbsenderFromEinstellungen(einstellungen: Einstellungen): {
  absender: VermieterAbsender;
  needsUpload: boolean;
} {
  const ausDatei = einstellungen.vermieter_absender;
  if (ausDatei && hasAbsenderDetails(ausDatei)) {
    const clean = saveVermieterAbsender(ausDatei);
    return { absender: clean, needsUpload: false };
  }
  const ausCache = loadVermieterAbsender();
  if (hasAbsenderDetails(ausCache)) {
    return { absender: ausCache, needsUpload: true };
  }
  return { absender: emptyAbsender(), needsUpload: false };
}

export function emptyAbsender(): VermieterAbsender {
  return {
    name: "",
    strasse: "",
    plz_ort: "",
    iban: "",
    kontakt: "",
  };
}

export function loadVermieterAbsender(): VermieterAbsender {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return emptyAbsender();
    }
    const raw = window.localStorage.getItem(ABSENDER_STORAGE_KEY);
    if (!raw) return emptyAbsender();
    const parsed = JSON.parse(raw) as Partial<VermieterAbsender>;
    return {
      name: typeof parsed.name === "string" ? parsed.name : "",
      strasse: typeof parsed.strasse === "string" ? parsed.strasse : "",
      plz_ort: typeof parsed.plz_ort === "string" ? parsed.plz_ort : "",
      iban: typeof parsed.iban === "string" ? parsed.iban : "",
      kontakt: typeof parsed.kontakt === "string" ? parsed.kontakt : "",
    };
  } catch {
    return emptyAbsender();
  }
}

export function saveVermieterAbsender(data: VermieterAbsender): VermieterAbsender {
  const clean: VermieterAbsender = {
    name: data.name.trim(),
    strasse: data.strasse.trim(),
    plz_ort: data.plz_ort.trim(),
    iban: data.iban.trim(),
    kontakt: data.kontakt.trim(),
  };
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(ABSENDER_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Speicher nicht verfügbar
  }
  return clean;
}

export function hasAbsenderDetails(data: VermieterAbsender): boolean {
  return Boolean(data.name.trim() || data.iban.trim() || data.strasse.trim());
}

export function extractEmailFromKontakt(kontakt: string | null): string {
  if (!kontakt) return "";
  const match = kontakt.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return match ? match[0] : "";
}

export function addDaysIso(isoDate: string, days: number): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function buildZahlungserinnerungBetreff(
  stufe: ErinnerungsStufe,
  mietkonto: MietkontoUebersicht,
): string {
  const einheit = `${mietkonto.objekt_bezeichnung} · ${mietkonto.einheit_bezeichnung}`;
  return stufe === "erinnerung"
    ? `Zahlungserinnerung Miete (${einheit})`
    : `Mahnung wegen Mietrückstand (${einheit})`;
}

export function buildZahlungserinnerungText(
  stufe: ErinnerungsStufe,
  mietkonto: MietkontoUebersicht,
  fristIso: string,
  absender: VermieterAbsender,
  standIso: string = getHeuteIso(),
): string {
  const rueckstandCent = Math.abs(Math.min(0, mietkonto.aktueller_saldo_cent));
  const betragStr = formatCent(rueckstandCent);
  const fristStr = formatDatum(fristIso);
  const standStr = formatDatum(standIso);
  const mieter = formatEmpfaengerName(
    mietkonto.vertrag.mietername,
    mietkonto.vertrag.mitmieter,
  );

  const ibanZeile = absender.iban.trim()
    ? `Empfänger-IBAN: ${formatIban(absender.iban)}`
    : "Empfänger-IBAN: [Bitte in Einstellungen ergänzen]";
  const absenderName = absender.name.trim() || "[Ihr Name / Vermieter]";
  const verwendungszweck = `Miete ${mietkonto.einheit_bezeichnung}`;

  if (stufe === "erinnerung") {
    return [
      `Hallo ${mieter},`,
      "",
      `bei der Prüfung des Mietkontos für die Wohnung ${mietkonto.objekt_bezeichnung} (${mietkonto.einheit_bezeichnung}) ist mir aufgefallen, dass zum Stand ${standStr} ein offener Betrag in Höhe von ${betragStr} besteht.`,
      "",
      `Sicherlich wurde die Überweisung nur übersehen. Bitte überweisen Sie den offenen Betrag bis spätestens ${fristStr} auf folgendes Konto:`,
      "",
      `Empfänger: ${absenderName}`,
      ibanZeile,
      `Betrag: ${betragStr}`,
      `Verwendungszweck: ${verwendungszweck}`,
      "",
      "Sollte sich Ihre Zahlung mit dieser Erinnerung überschnitten haben, betrachten Sie dieses Schreiben bitte als gegenstandslos. Bei Rückfragen melden Sie sich gerne direkt bei mir.",
      "",
      "Vielen Dank und freundliche Grüße",
      absenderName,
      absender.kontakt ? absender.kontakt : "",
    ]
      .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
      .join("\n")
      .trim();
  }

  return [
    `Sehr geehrte(r) ${mieter},`,
    "",
    `trotz Fälligkeit der vertraglich vereinbarten Miete für das Mietobjekt ${mietkonto.objekt_bezeichnung} (${mietkonto.einheit_bezeichnung}) weist Ihr Mietkonto zum Stand ${standStr} einen offenen Rückstand von ${betragStr} aus.`,
    "",
    `Ich fordere Sie hiermit auf, den offenen Gesamtbetrag in Höhe von ${betragStr} bis spätestens ${fristStr} (Zahlungseingang) auf das bekannte Mietkonto zu überweisen:`,
    "",
    `Empfänger: ${absenderName}`,
    ibanZeile,
    `Betrag: ${betragStr}`,
    `Verwendungszweck: ${verwendungszweck}`,
    "",
    "Sollte die Zahlung nicht fristgerecht eingehen, behalte ich mir weitere rechtliche Schritte ausdrücklich vor. Sofern Sie den Betrag bereits angewiesen haben, senden Sie mir bitte kurz einen Zahlungsnachweis.",
    "",
    "Mit freundlichen Grüßen",
    absenderName,
    absender.kontakt ? absender.kontakt : "",
  ]
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n")
    .trim();
}
