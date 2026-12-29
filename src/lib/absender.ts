import type {
  Einstellungen,
  MietkontoUebersicht,
  VermieterAbsender,
} from "../types/domain";
import { addDaysIso as strictAddDaysIso } from "./belegung";
import { istAktiverBestandBeispiel, readScopedStorage, writeScopedStorage } from "./bestandScope";
import {
  formatCent,
  formatDatum,
  formatIban,
  formatIbanInput,
  formatTelefonDeutsch,
  getHeuteIso,
} from "./format";

export type { VermieterAbsender };

export const ABSENDER_STORAGE_KEY = "enhed.absender";
export const EMAIL_CLIENT_STORAGE_KEY = "enhed.email_client";

export type ErinnerungsStufe = "erinnerung" | "mahnung";
export type EmailClientModus = "system" | "gmail" | "outlook_web";

const WHITESPACE_SPLIT_RE = /\s+/;
const KONTAKT_SEG_SPLIT_RE = /[·|,\n;]+/;
const MOBIL_LABEL_RE = /\b(mobil|handy)\b/i;
const KONTAKT_PREFIX_RE = /^(tel\.?|telefon|festnetz|mobil|handy)\s*:?\s*/i;
const NON_DIGITS_RE = /\D/g;
const MOBILE_PREFIX_RE = /^(?:\+49|0049|0)\s*(?:\(0\)\s*)?1[567]/;
const EMAIL_EXTRACT_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export function loadEmailClientModus(): EmailClientModus {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return "system";
    }
    const raw = window.localStorage.getItem(EMAIL_CLIENT_STORAGE_KEY);
    if (raw === "gmail" || raw === "outlook_web" || raw === "system") {
      return raw;
    }
    return "system";
  } catch {
    return "system";
  }
}

export function saveEmailClientModus(modus: EmailClientModus): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(EMAIL_CLIENT_STORAGE_KEY, modus);
    }
  } catch {
    // Speicher nicht verfügbar
  }
}

export function buildEmailComposeUrl(
  modus: EmailClientModus,
  params: { to: string; subject: string; body: string },
): string {
  const to = encodeURIComponent(params.to.trim());
  const subject = encodeURIComponent(params.subject);
  const body = encodeURIComponent(params.body);

  if (modus === "gmail") {
    return `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${subject}&body=${body}`;
  }
  if (modus === "outlook_web") {
    return `https://outlook.live.com/mail/0/deeplink/compose?to=${to}&subject=${subject}&body=${body}`;
  }
  return `mailto:${to}?subject=${subject}&body=${body}`;
}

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

export function splitAbsenderName(name: string): {
  vorname: string;
  nachname: string;
} {
  const parts = name.trim().split(WHITESPACE_SPLIT_RE).filter(Boolean);
  if (parts.length === 0) return { vorname: "", nachname: "" };
  if (parts.length === 1) return { vorname: parts[0], nachname: "" };
  return {
    vorname: parts.slice(0, -1).join(" "),
    nachname: parts[parts.length - 1],
  };
}

export function getAbsenderVollerName(
  data: Partial<VermieterAbsender>,
): string {
  const combined = [data.vorname?.trim() ?? "", data.nachname?.trim() ?? ""]
    .filter(Boolean)
    .join(" ")
    .trim();
  return combined || (data.name?.trim() ?? "");
}

export function getAbsenderKontaktZeile(
  data: Partial<VermieterAbsender>,
): string {
  const teile: string[] = [];
  const email = data.email?.trim() ?? "";
  const fest = data.telefon_festnetz?.trim()
    ? formatTelefonDeutsch(data.telefon_festnetz, "festnetz")
    : "";
  const mobil = data.telefon_mobil?.trim()
    ? formatTelefonDeutsch(data.telefon_mobil, "mobil")
    : "";

  if (email) teile.push(email);
  if (fest) teile.push(`Tel. ${fest}`);
  if (mobil) teile.push(`Mobil ${mobil}`);

  return teile.length > 0 ? teile.join(" · ") : (data.kontakt?.trim() ?? "");
}

function parseKontaktTeile(kontakt: string): {
  email: string;
  telefon_festnetz: string;
  telefon_mobil: string;
} {
  const email = extractEmailFromKontakt(kontakt);
  const rest = email ? kontakt.replace(email, "") : kontakt;
  let fest = "";
  let mobil = "";

  for (const rawSeg of rest.split(KONTAKT_SEG_SPLIT_RE)) {
    const seg = rawSeg.trim();
    if (!seg) continue;
    const isMobilLabel = MOBIL_LABEL_RE.test(seg);
    const cleaned = seg.replace(KONTAKT_PREFIX_RE, "").trim();
    const digits = cleaned.replace(NON_DIGITS_RE, "");
    if (digits.length < 5) continue;
    const looksMobile = isMobilLabel || MOBILE_PREFIX_RE.test(cleaned);
    if (looksMobile && !mobil) {
      mobil = formatTelefonDeutsch(cleaned, "mobil");
    } else if (!looksMobile && !fest) {
      fest = formatTelefonDeutsch(cleaned, "festnetz");
    }
  }

  return { email, telefon_festnetz: fest, telefon_mobil: mobil };
}

export function migrateAbsender(
  raw: Partial<VermieterAbsender>,
): VermieterAbsender {
  const rawName = typeof raw.name === "string" ? raw.name.trim() : "";
  const hasStructuredName =
    typeof raw.vorname === "string" || typeof raw.nachname === "string";
  const split =
    !hasStructuredName && rawName
      ? splitAbsenderName(rawName)
      : {
          vorname: typeof raw.vorname === "string" ? raw.vorname.trim() : "",
          nachname: typeof raw.nachname === "string" ? raw.nachname.trim() : "",
        };

  const rawKontakt = typeof raw.kontakt === "string" ? raw.kontakt.trim() : "";
  const hasStructuredKontakt =
    typeof raw.email === "string" ||
    typeof raw.telefon_festnetz === "string" ||
    typeof raw.telefon_mobil === "string";
  const kontaktParsed =
    !hasStructuredKontakt && rawKontakt
      ? parseKontaktTeile(rawKontakt)
      : {
          email: typeof raw.email === "string" ? raw.email.trim() : "",
          telefon_festnetz:
            typeof raw.telefon_festnetz === "string"
              ? formatTelefonDeutsch(raw.telefon_festnetz, "festnetz")
              : "",
          telefon_mobil:
            typeof raw.telefon_mobil === "string"
              ? formatTelefonDeutsch(raw.telefon_mobil, "mobil")
              : "",
        };

  const strasse = typeof raw.strasse === "string" ? raw.strasse.trim() : "";
  const plz_ort = typeof raw.plz_ort === "string" ? raw.plz_ort.trim() : "";
  const iban = typeof raw.iban === "string" ? formatIbanInput(raw.iban) : "";

  const draft: VermieterAbsender = {
    name: rawName,
    vorname: split.vorname,
    nachname: split.nachname,
    strasse,
    plz_ort,
    iban,
    kontakt: rawKontakt,
    email: kontaktParsed.email,
    telefon_festnetz: kontaktParsed.telefon_festnetz,
    telefon_mobil: kontaktParsed.telefon_mobil,
  };

  draft.name = getAbsenderVollerName(draft);
  draft.kontakt = getAbsenderKontaktZeile(draft);
  return draft;
}

export function syncAbsenderFromEinstellungen(einstellungen: Einstellungen): {
  absender: VermieterAbsender;
  needsUpload: boolean;
} {
  const ausDatei = einstellungen.vermieter_absender;
  const ausCache = loadVermieterAbsender();
  if (istAktiverBestandBeispiel()) return { absender: ausCache, needsUpload: false };
  if (ausDatei && hasAbsenderDetails(ausDatei)) {
    const migriertDatei = migrateAbsender(ausDatei);
    const cachePasst =
      hasAbsenderDetails(ausCache) &&
      getAbsenderVollerName(ausCache) === getAbsenderVollerName(migriertDatei) &&
      formatIbanInput(ausCache.iban) === migriertDatei.iban;
    const basis = cachePasst
      ? migrateAbsender({
          ...migriertDatei,
          vorname: ausCache.vorname || migriertDatei.vorname,
          nachname: ausCache.nachname || migriertDatei.nachname,
          email: ausCache.email || migriertDatei.email,
          telefon_festnetz:
            ausCache.telefon_festnetz || migriertDatei.telefon_festnetz,
          telefon_mobil: ausCache.telefon_mobil || migriertDatei.telefon_mobil,
        })
      : migriertDatei;
    const clean = saveVermieterAbsender(basis);
    return { absender: clean, needsUpload: false };
  }
  if (hasAbsenderDetails(ausCache)) {
    return { absender: ausCache, needsUpload: true };
  }
  return { absender: emptyAbsender(), needsUpload: false };
}

export function emptyAbsender(): VermieterAbsender {
  return {
    name: "",
    vorname: "",
    nachname: "",
    strasse: "",
    plz_ort: "",
    iban: "",
    kontakt: "",
    email: "",
    telefon_festnetz: "",
    telefon_mobil: "",
  };
}

// Frühere Versionen konnten echte Absender auch unter dem Beispielpfad
// zwischenspeichern. Das Beispiel liest ausschließlich seinen eigenen Schlüssel.
function absenderKey() {
  return istAktiverBestandBeispiel() ? "enhed.beispiel.absender" : ABSENDER_STORAGE_KEY;
}

export function loadVermieterAbsender(): VermieterAbsender {
  try {
    const raw = readScopedStorage(absenderKey());
    if (!raw) return emptyAbsender();
    const parsed = JSON.parse(raw) as Partial<VermieterAbsender>;
    return migrateAbsender(parsed);
  } catch {
    return emptyAbsender();
  }
}

export function saveVermieterAbsender(
  data: VermieterAbsender,
): VermieterAbsender {
  const clean = migrateAbsender(data);
  writeScopedStorage(absenderKey(), JSON.stringify(clean));
  return clean;
}

export function hasAbsenderDetails(data: VermieterAbsender): boolean {
  return Boolean(
    getAbsenderVollerName(data) || data.iban.trim() || data.strasse.trim(),
  );
}

export function extractEmailFromKontakt(kontakt: string | null): string {
  if (!kontakt) return "";
  const match = EMAIL_EXTRACT_RE.exec(kontakt);
  return match ? match[0] : "";
}

export function addDaysIso(isoDate: string, days: number): string {
  return strictAddDaysIso(isoDate, days);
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
  standIso: string = mietkonto.bis_datum || getHeuteIso(),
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
  const absenderName =
    getAbsenderVollerName(absender) || "[Ihr Name / Vermieter]";
  const freundlicheSignatur = absender.vorname?.trim()
    ? absender.vorname.trim()
    : absenderName;
  const kontaktZeile = getAbsenderKontaktZeile(absender);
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
      freundlicheSignatur,
      kontaktZeile,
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
    kontaktZeile,
  ]
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n")
    .trim();
}
