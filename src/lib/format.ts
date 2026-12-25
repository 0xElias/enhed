/**
 * Deterministische Formatierungs- und Eingabe-Parser für Enhed.
 * Alle Geldbeträge werden ausschließlich als ganze Cent (Integer) geführt.
 * Alle Wohnflächen werden ausschließlich als Hundertstel-Quadratmeter (Integer) geführt.
 */

export function formatCent(cent: number): string {
  if (!Number.isFinite(cent)) return "0,00 €";
  const rounded = Math.trunc(cent);
  const negativ = rounded < 0;
  const abs = Math.abs(rounded);
  const euro = Math.floor(abs / 100);
  const restCent = abs % 100;

  const euroStr = euro.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const centStr = restCent.toString().padStart(2, "0");
  return `${negativ ? "-" : ""}${euroStr},${centStr} €`;
}

/**
 * Formatiert Cent für Texteingabefelder ohne Währungszeichen (z. B. "1.250,00").
 */
export function formatCentInput(cent: number): string {
  if (!Number.isFinite(cent)) return "0,00";
  const rounded = Math.trunc(cent);
  const negativ = rounded < 0;
  const abs = Math.abs(rounded);
  const euro = Math.floor(abs / 100);
  const restCent = abs % 100;
  const euroStr = euro.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const centStr = restCent.toString().padStart(2, "0");
  return `${negativ ? "-" : ""}${euroStr},${centStr}`;
}

/**
 * Parst eine Euro-Eingabe (z. B. "1.250,50", "-85,5", "42", "1250.50 €", "120,00-")
 * exakt über String-Zerlegung in ganze Cent – ohne Float-Multiplikation.
 * Gibt `null` bei ungültiger oder leerer Eingabe zurück.
 */
export function parseEuroToCent(eingabe: string): number | null {
  let raw = eingabe.trim().replace(/€/g, "").replace(/\s+/g, "");
  if (!raw) return null;

  let negativ = false;
  if (raw.startsWith("-")) {
    negativ = true;
    raw = raw.slice(1);
  } else if (raw.startsWith("+")) {
    raw = raw.slice(1);
  } else if (raw.endsWith("-")) {
    negativ = true;
    raw = raw.slice(0, -1);
  }

  if (!raw) return null;

  // Prüfe, welches Trennzeichen das Dezimaltrennzeichen ist
  const lastComma = raw.lastIndexOf(",");
  const lastDot = raw.lastIndexOf(".");

  let ganzteilStr = raw;
  let nachkommaStr = "";

  if (lastComma >= 0 && lastDot >= 0) {
    // Beide vorhanden: das weiter rechts stehende ist Dezimaltrennzeichen
    if (lastComma > lastDot) {
      ganzteilStr = raw.slice(0, lastComma).replace(/\./g, "");
      nachkommaStr = raw.slice(lastComma + 1);
    } else {
      ganzteilStr = raw.slice(0, lastDot).replace(/,/g, "");
      nachkommaStr = raw.slice(lastDot + 1);
    }
  } else if (lastComma >= 0) {
    ganzteilStr = raw.slice(0, lastComma).replace(/\./g, "");
    nachkommaStr = raw.slice(lastComma + 1);
  } else if (lastDot >= 0) {
    const afterDot = raw.slice(lastDot + 1);
    // Wenn genau 3 Ziffern nach einem Punkt stehen und davor Ziffern (z. B. "1.250"), als Tausenderpunkt behandeln,
    // es sei denn, es gibt mehrere Punkte ("1.250.000") -> auch Tausenderpunkte.
    const dotCount = (raw.match(/\./g) ?? []).length;
    if (dotCount > 1 || (afterDot.length === 3 && /^\d+$/.test(afterDot) && raw.slice(0, lastDot).length <= 3)) {
      ganzteilStr = raw.replace(/\./g, "");
      nachkommaStr = "";
    } else {
      ganzteilStr = raw.slice(0, lastDot).replace(/,/g, "");
      nachkommaStr = afterDot;
    }
  }

  if (!/^\d*$/.test(ganzteilStr) || !/^\d*$/.test(nachkommaStr)) {
    return null;
  }
  if (ganzteilStr === "" && nachkommaStr === "") {
    return null;
  }
  if (nachkommaStr.length > 2) {
    return null;
  }

  const euro = ganzteilStr === "" ? 0 : Number.parseInt(ganzteilStr, 10);
  const centTeil = Number.parseInt(nachkommaStr.padEnd(2, "0"), 10);
  const gesamt = euro * 100 + centTeil;
  if (!Number.isSafeInteger(gesamt)) return null;
  return negativ && gesamt > 0 ? -gesamt : gesamt;
}

/**
 * Formatiert Hundertstel-Quadratmeter (z. B. 6550 -> "65,50 m²").
 */
export function formatWohnflaeche(hundertstel: number): string {
  if (!Number.isFinite(hundertstel) || hundertstel < 0) return "0,00 m²";
  const val = Math.trunc(hundertstel);
  const ganz = Math.floor(val / 100);
  const rest = (val % 100).toString().padStart(2, "0");
  const ganzStr = ganz.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${ganzStr},${rest} m²`;
}

/**
 * Parst eine Quadratmeter-Eingabe (z. B. "65,5" -> 6550) ohne Float-Ungenauigkeit.
 */
export function parseWohnflaecheToHundertstel(eingabe: string): number | null {
  const cleaned = eingabe.replace(/m²|m2/gi, "").trim();
  const parsed = parseEuroToCent(cleaned);
  if (parsed === null || parsed < 0) return null;
  return parsed;
}

/**
 * Formatiert ISO-Datum YYYY-MM-DD in deutsches Format DD.MM.YYYY.
 */
export function formatDatum(isoDatum: string | null | undefined): string {
  if (!isoDatum) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDatum.trim());
  if (!match) return isoDatum;
  return `${match[3]}.${match[2]}.${match[1]}`;
}

/**
 * Normalisiert eine IBAN (Großbuchstaben ohne Leerzeichen).
 */
export function normalizeIban(iban: string | null | undefined): string {
  if (!iban) return "";
  return iban.replace(/\s+/g, "").toUpperCase();
}

/**
 * Formatiert eine IBAN in lesbare 4er-Gruppen (z. B. "DE89 3704 0044 0532 0130 00").
 */
export function formatIban(iban: string | null | undefined): string {
  const norm = normalizeIban(iban);
  if (!norm) return "—";
  return norm.replace(/(.{4})/g, "$1 ").trim();
}

/**
 * Formatiert Benutzereingaben live als IBAN in 4er-Blöcken (max. 34 Zeichen).
 */
export function formatIbanInput(eingabe: string): string {
  const clean = eingabe.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 34);
  if (!clean) return "";
  return clean.replace(/(.{4})/g, "$1 ").trim();
}

export interface IbanPruefung {
  status: "leer" | "unvollstaendig" | "gueltig" | "ungueltig";
  meldung: string;
}

/**
 * Prüft das IBAN-Format (Länge & Modulo-97-Prüfziffer) für ruhiges Eingabe-Feedback.
 */
export function pruefeIban(eingabe: string): IbanPruefung {
  const norm = eingabe.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (!norm) {
    return { status: "leer", meldung: "" };
  }
  if ((norm.length >= 2 && !/^[A-Z]{2}/.test(norm)) || (norm.length === 1 && !/^[A-Z]$/.test(norm))) {
    return {
      status: "ungueltig",
      meldung: "Eine IBAN beginnt mit zwei Länderbuchstaben (z. B. DE).",
    };
  }
  if (norm.startsWith("DE")) {
    if (norm.length < 22) {
      return {
        status: "unvollstaendig",
        meldung: `Noch ${22 - norm.length} Zeichen (deutsche IBAN: 22 Stellen)`,
      };
    }
    if (norm.length > 22) {
      return {
        status: "ungueltig",
        meldung: "Deutsche IBANs haben genau 22 Zeichen.",
      };
    }
    if (!/^DE\d{20}$/.test(norm)) {
      return {
        status: "ungueltig",
        meldung: "Deutsche IBANs bestehen nach DE aus 20 Ziffern.",
      };
    }
    return isValidIban(norm)
      ? { status: "gueltig", meldung: "Gültige IBAN (Prüfziffer OK)" }
      : {
          status: "ungueltig",
          meldung: "Prüfziffer ungültig — bitte auf Tippfehler prüfen.",
        };
  }

  if (norm.length < 15) {
    return {
      status: "unvollstaendig",
      meldung: "IBAN noch unvollständig",
    };
  }
  return isValidIban(norm)
    ? { status: "gueltig", meldung: "Gültige IBAN (Prüfziffer OK)" }
    : {
        status: "ungueltig",
        meldung: "Prüfziffer ungültig — bitte auf Tippfehler prüfen.",
      };
}

/**
 * Formatiert deutsche Festnetz- und Mobilnummern sauber mit Vorwahl-Trennung (idempotent).
 */
export function formatTelefonDeutsch(
  eingabe: string,
  typ: "festnetz" | "mobil" = "festnetz",
): string {
  const trimmed = eingabe.trim();
  if (!trimmed) return "";

  let isIntl = false;
  let rest = trimmed;
  if (/^\+49/.test(rest)) {
    isIntl = true;
    rest = rest.slice(3).trim();
  } else if (/^0049/.test(rest)) {
    isIntl = true;
    rest = rest.slice(4).trim();
  }

  if (isIntl) {
    rest = rest.replace(/^\(0\)\s*/, "").replace(/^0+/, "");
  } else {
    rest = rest.replace(/^\(0\)/, "0");
  }

  const digits = rest.replace(/\D/g, "");
  if (!digits) return isIntl ? "+49" : "";

  // Prüfe, ob eine explizite Vorwahl-Trennungsposition vorhanden ist
  const sepMatch = /^([0-9]+)\s*[\/\-\s]\s*([0-9].*)$/.exec(
    rest.replace(/[()]/g, ""),
  );
  const sepPrefixDigits = sepMatch ? sepMatch[1] : null;

  let areaLen: number;
  if (isIntl) {
    const looksMobile = /^1[567]/.test(digits);
    if (
      sepPrefixDigits &&
      sepPrefixDigits.length >= 2 &&
      sepPrefixDigits.length <= 5 &&
      digits.startsWith(sepPrefixDigits) &&
      digits.length > sepPrefixDigits.length
    ) {
      areaLen = sepPrefixDigits.length;
    } else if (typ === "mobil" || looksMobile) {
      areaLen = digits.startsWith("15") && digits.length >= 11 ? 4 : 3;
    } else if (/^(30|40|69|89)/.test(digits)) {
      areaLen = 2;
    } else {
      areaLen = 3;
    }
  } else {
    const looksMobile = /^01[567]/.test(digits);
    if (
      sepPrefixDigits &&
      sepPrefixDigits.length >= 3 &&
      sepPrefixDigits.length <= 6 &&
      digits.startsWith(sepPrefixDigits) &&
      digits.length > sepPrefixDigits.length
    ) {
      areaLen = sepPrefixDigits.length;
    } else if (typ === "mobil" || looksMobile) {
      areaLen = digits.startsWith("015") && digits.length >= 12 ? 5 : 4;
    } else if (/^(030|040|069|089)/.test(digits)) {
      areaLen = 3;
    } else {
      areaLen = 4;
    }
  }

  if (digits.length <= areaLen) {
    return isIntl ? `+49 ${digits}` : digits;
  }

  const area = digits.slice(0, areaLen);
  const number = digits.slice(areaLen);
  return isIntl ? `+49 ${area} ${number}` : `${area} ${number}`;
}

/**
 * Prüft grob das IBAN-Format inkl. Modulo-97-Prüfsumme.
 */
export function isValidIban(iban: string): boolean {
  const norm = normalizeIban(iban);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(norm)) {
    return false;
  }
  const rearranged = norm.slice(4) + norm.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const ch = rearranged.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      remainder = (remainder * 10 + (ch - 48)) % 97;
    } else {
      const val = ch - 55; // A=10 .. Z=35
      remainder = (remainder * 100 + val) % 97;
    }
  }
  return remainder === 1;
}

/**
 * Liefert den Standard-Stichtag des laufenden Jahres ("YYYY-01-01").
 */
export function getStandardStichtag(heute = new Date()): string {
  return `${heute.getFullYear()}-01-01`;
}

/**
 * Liefert heutiges Datum als YYYY-MM-DD in lokaler Zeitzone.
 */
export function getHeuteIso(heute = new Date()): string {
  const y = heute.getFullYear();
  const m = String(heute.getMonth() + 1).padStart(2, "0");
  const d = String(heute.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formatiert Zehntel-Zimmer (z. B. 25 -> "2,5", 30 -> "3") rein ganzzahlig.
 */
export function formatZimmerzahl(zehntel: number | null | undefined): string {
  if (zehntel === null || zehntel === undefined || !Number.isFinite(zehntel)) {
    return "";
  }
  const val = Math.trunc(zehntel);
  if (val < 0) return "";
  const ganz = Math.floor(val / 10);
  const rest = val % 10;
  return rest === 0 ? String(ganz) : `${ganz},${rest}`;
}

/**
 * Parst eine Zimmerzahl-Eingabe (z. B. "2,5" -> 25, "3" -> 30) ohne Float-Multiplikation.
 */
export function parseZimmerzahlToZehntel(eingabe: string): number | null {
  const raw = eingabe.trim().replace(/\s+/g, "");
  if (!raw) return null;
  const norm = raw.replace(",", ".");
  if (!/^\d+(\.\d)?$/.test(norm)) return null;
  const [ganzStr, zehntelStr = "0"] = norm.split(".");
  const ganz = Number.parseInt(ganzStr, 10);
  const zehntel = Number.parseInt(zehntelStr, 10);
  const gesamt = ganz * 10 + zehntel;
  return Number.isSafeInteger(gesamt) ? gesamt : null;
}

/**
 * Formatiert eine Dateigröße in Bytes lesbar (z. B. "420 KB", "2,4 MB") mit Integer-Rechnung.
 */
export function formatDateigroesse(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const b = Math.trunc(bytes);
  if (b < 1024) return `${b} B`;
  const kb = Math.round(b / 1024);
  if (kb < 1024) return `${kb} KB`;
  const zehntelMb = Math.round((b * 10) / (1024 * 1024));
  const ganz = Math.floor(zehntelMb / 10);
  const rest = zehntelMb % 10;
  return rest === 0 ? `${ganz} MB` : `${ganz},${rest} MB`;
}

/**
 * Formatiert Basispunkte als deutschen Prozentsatz (z. B. 345 -> "3,45 %") rein ganzzahlig.
 */
export function formatZinssatzBp(bp: number): string {
  if (!Number.isFinite(bp)) return "0,00 %";
  const val = Math.trunc(bp);
  const negativ = val < 0;
  const abs = Math.abs(val);
  const ganz = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, "0");
  return `${negativ ? "-" : ""}${ganz},${rest} %`;
}

/**
 * Formatiert Basispunkte für Texteingabefelder ohne Prozentzeichen (z. B. 345 -> "3,45").
 */
export function formatZinssatzInput(bp: number): string {
  if (!Number.isFinite(bp) || bp < 0) return "0,00";
  const val = Math.trunc(bp);
  const ganz = Math.floor(val / 100);
  const rest = String(val % 100).padStart(2, "0");
  return `${ganz},${rest}`;
}

/**
 * Parst einen Zinssatz (z. B. "3,45 %", "3.45", "4") exakt in Basispunkte (Integer) ohne Floats.
 */
export function parseZinssatzToBp(eingabe: string): number | null {
  const cleaned = eingabe.replace(/%/g, "").trim();
  const parsed = parseEuroToCent(cleaned);
  if (parsed === null || parsed < 0) return null;
  return parsed;
}

/**
 * Formatiert Tausendstel-Einheiten (z. B. Zählerstände/Verbräuche) rein ganzzahlig mit 3 Nachkommastellen
 * (z. B. 123450 -> "123,450", 1234500 -> "1.234,500").
 */
export function formatTausendstel(val: number): string {
  if (!Number.isFinite(val)) return "0,000";
  const rounded = Math.trunc(val);
  const negativ = rounded < 0;
  const abs = Math.abs(rounded);
  const ganz = Math.floor(abs / 1000);
  const rest = String(abs % 1000).padStart(3, "0");
  const ganzStr = ganz.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negativ ? "-" : ""}${ganzStr},${rest}`;
}

/**
 * Parst einen Zählerstand / Verbrauch (bis zu 3 Nachkommastellen) ohne Float-Multiplikation in ganze Tausendstel.
 */
export function parseTausendstel(eingabe: string): number | null {
  const raw = eingabe.trim().replace(/\s+/g, "");
  if (!raw || raw.startsWith("-") || raw.endsWith("-")) return null;
  const cleaned = raw.startsWith("+") ? raw.slice(1) : raw;
  if (!cleaned) return null;

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");

  let ganzteilStr = cleaned;
  let nachkommaStr = "";

  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) {
      ganzteilStr = cleaned.slice(0, lastComma).replace(/\./g, "");
      nachkommaStr = cleaned.slice(lastComma + 1);
    } else {
      ganzteilStr = cleaned.slice(0, lastDot).replace(/,/g, "");
      nachkommaStr = cleaned.slice(lastDot + 1);
    }
  } else if (lastComma >= 0) {
    ganzteilStr = cleaned.slice(0, lastComma).replace(/\./g, "");
    nachkommaStr = cleaned.slice(lastComma + 1);
  } else if (lastDot >= 0) {
    const dotCount = (cleaned.match(/\./g) ?? []).length;
    if (dotCount > 1) {
      ganzteilStr = cleaned.replace(/\./g, "");
      nachkommaStr = "";
    } else {
      ganzteilStr = cleaned.slice(0, lastDot).replace(/,/g, "");
      nachkommaStr = cleaned.slice(lastDot + 1);
    }
  }

  if (!/^\d*$/.test(ganzteilStr) || !/^\d*$/.test(nachkommaStr)) {
    return null;
  }
  if (ganzteilStr === "" && nachkommaStr === "") {
    return null;
  }
  if (nachkommaStr.length > 3) {
    return null;
  }

  const ganz = ganzteilStr === "" ? 0 : Number.parseInt(ganzteilStr, 10);
  const tausendstelTeil = Number.parseInt(nachkommaStr.padEnd(3, "0"), 10);
  const gesamt = ganz * 1000 + tausendstelTeil;
  return Number.isSafeInteger(gesamt) ? gesamt : null;
}

/**
 * Formatiert eine Prozentabweichung in Zehntel-Prozent (z. B. 125 -> "+12,5 %", -80 -> "-8,0 %").
 */
export function formatAbweichungZehntel(zehntel: number): string {
  if (!Number.isFinite(zehntel)) return "0,0 %";
  const rounded = Math.trunc(zehntel);
  const vorzeichen = rounded > 0 ? "+" : rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  const ganz = Math.floor(abs / 10);
  const rest = abs % 10;
  return `${vorzeichen}${ganz},${rest} %`;
}
