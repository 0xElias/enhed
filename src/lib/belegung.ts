import type { Einheit, Mietkondition, Vertrag } from "../types/domain";

export type ZeitstrahlPreset = "pm12" | "jahr" | "3jahre";

export type BelegungsSegmentTyp =
  | "vermietet"
  | "gekuendigt"
  | "leerstand"
  | "eigennutzung";

export interface MonatsSpalte {
  key: string; // YYYY-MM
  jahr: number;
  monat: number; // 1..12
  kurzLabel: string;
  startIso: string;
  endIso: string;
  tage: number;
  leftPercent: number;
  widthPercent: number;
  istAktuellerMonat: boolean;
}

export interface JahresSpanne {
  jahr: number;
  leftPercent: number;
  widthPercent: number;
}

export interface ZeitstrahlFenster {
  preset: ZeitstrahlPreset;
  startIso: string;
  endIso: string;
  startDay: number;
  endDay: number;
  totalDays: number;
  monate: MonatsSpalte[];
  jahre: JahresSpanne[];
  heutePercent: number | null;
  zeitraumLabel: string;
}

export interface BelegungsSegment {
  id: string;
  typ: BelegungsSegmentTyp;
  /** true bei einem bereits vor heute beendeten Mietvertrag */
  istHistorisch: boolean;
  /** true bei einem erst nach heute beginnenden Mietvertrag */
  istKuenftig: boolean;
  /** Tatsächlicher Beginn (Vertragsbeginn oder Tag nach Vorvertrag; null falls offen/unbekannt) */
  echtStartIso: string | null;
  /** Tatsächliches Ende (Vertragsende oder Tag vor Folgevertrag; null falls unbefristet/offen) */
  echtEndeIso: string | null;
  /** Auf das sichtbare Zeitfenster zugeschnittener Beginn */
  sichtbarStartIso: string;
  /** Auf das sichtbare Zeitfenster zugeschnittenes Ende */
  sichtbarEndeIso: string;
  /** Dauer des sichtbaren Abschnitts in ganzen Kalendertagen (inkl.) */
  sichtbareTage: number;
  /** Gesamtdauer in ganzen Tagen, sofern sowohl echtStartIso als auch echtEndeIso feststehen */
  gesamtTage: number | null;
  /** Läuft bereits vor dem sichtbaren Zeitfenster */
  fortgesetztLinks: boolean;
  /** Läuft über das sichtbare Zeitfenster hinaus */
  fortgesetztRechts: boolean;
  /** Prozentuale Startposition im Zeitfenster (0..100) */
  leftPercent: number;
  /** Prozentuale Breite im Zeitfenster (0..100) */
  widthPercent: number;
  /** Zugehöriger Vertrag (nur bei "vermietet" und "gekuendigt") */
  vertrag: Vertrag | null;
  /** Maßgebliche Mietkondition für den Tooltip */
  kondition: Mietkondition | null;
  /** Warmmiete in ganzen Cent (kaltmiete + nk), falls kondition vorhanden */
  warmmieteCent: number | null;
}

const MS_PER_DAY = 86_400_000;
const ISO_DATE_EXACT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONAT_KURZ = [
  "Jan",
  "Feb",
  "Mär",
  "Apr",
  "Mai",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Okt",
  "Nov",
  "Dez",
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Parst ein ISO-Datum YYYY-MM-DD streng (inkl. Kalenderprüfung, z. B. Schaltjahre).
 */
export function parseIsoParts(iso: string): [number, number, number] | null {
  const match = ISO_DATE_EXACT_RE.exec(iso.trim());
  if (!match) return null;
  const y = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  const d = Number.parseInt(match[3], 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return [y, m, d];
}

/**
 * Konvertiert YYYY-MM-DD zeitzonen- und sommerzeitfrei in eine ganze UTC-Tageszahl.
 */
export function isoToUtcDay(iso: string): number {
  const parts = parseIsoParts(iso);
  if (!parts) {
    throw new Error(`Ungültiges ISO-Datum: ${iso}`);
  }
  const [y, m, d] = parts;
  return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

/**
 * Konvertiert eine ganze UTC-Tageszahl zurück nach YYYY-MM-DD.
 */
export function utcDayToIso(day: number): string {
  const dt = new Date(day * MS_PER_DAY);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Addiert eine ganze Anzahl Tage zu einem ISO-Datum.
 */
export function addDaysIso(iso: string, deltaTage: number): string {
  return utcDayToIso(isoToUtcDay(iso) + deltaTage);
}

/**
 * Zählt die Kalendertage inklusiv zwischen startIso und endIso.
 */
export function diffDaysInclusive(startIso: string, endIso: string): number {
  return isoToUtcDay(endIso) - isoToUtcDay(startIso) + 1;
}

/**
 * Liefert die Anzahl der Tage im angegebenen Monat (monat = 1..12).
 */
export function tageImMonat(jahr: number, monat: number): number {
  return new Date(Date.UTC(jahr, monat, 0)).getUTCDate();
}

function addMonths(
  jahr: number,
  monat: number,
  deltaMonate: number,
): [number, number] {
  const total = jahr * 12 + (monat - 1) + deltaMonate;
  const neuesJahr = Math.floor(total / 12);
  const neuerMonat = (((total % 12) + 12) % 12) + 1;
  return [neuesJahr, neuerMonat];
}

/**
 * Berechnet das sichtbare Zeitstrahl-Fenster inkl. Monats-/Jahresskala und Heute-Marker.
 * - `pm12`: 12 Monate zurück bis 12 Monate voraus ab aktuellem Monat (25 volle Kalendermonate);
 *   `offsetSteps` verschiebt um jeweils 6 Monate.
 * - `jahr`: komplettes Kalenderjahr; `offsetSteps` verschiebt um jeweils 1 Jahr.
 * - `3jahre`: 3 volle Kalenderjahre (Vorjahr, Zieljahr, Folgejahr); `offsetSteps` verschiebt um 1 Jahr.
 */
export function getZeitraumFenster(
  preset: ZeitstrahlPreset,
  heuteIso: string,
  offsetSteps = 0,
): ZeitstrahlFenster {
  const heuteParts = parseIsoParts(heuteIso);
  if (!heuteParts) {
    throw new Error(`Ungültiges Heute-Datum: ${heuteIso}`);
  }
  const [heuteJahr, heuteMonat] = heuteParts;
  const heuteMonatKey = `${heuteJahr}-${pad2(heuteMonat)}`;
  const heuteDay = isoToUtcDay(heuteIso);

  let startYM: [number, number];
  let endYM: [number, number];
  let zeitraumLabel: string;

  if (preset === "pm12") {
    const [ankerJahr, ankerMonat] = addMonths(
      heuteJahr,
      heuteMonat,
      offsetSteps * 6,
    );
    startYM = addMonths(ankerJahr, ankerMonat, -12);
    endYM = addMonths(ankerJahr, ankerMonat, 12);
    zeitraumLabel = `${MONAT_KURZ[startYM[1] - 1]} ${startYM[0]} – ${MONAT_KURZ[endYM[1] - 1]} ${endYM[0]}`;
  } else if (preset === "jahr") {
    const zielJahr = heuteJahr + offsetSteps;
    startYM = [zielJahr, 1];
    endYM = [zielJahr, 12];
    zeitraumLabel = `Kalenderjahr ${zielJahr}`;
  } else {
    const mittelJahr = heuteJahr + offsetSteps;
    startYM = [mittelJahr - 1, 1];
    endYM = [mittelJahr + 1, 12];
    zeitraumLabel = `${mittelJahr - 1} – ${mittelJahr + 1}`;
  }

  const startIso = `${startYM[0]}-${pad2(startYM[1])}-01`;
  const endIso = `${endYM[0]}-${pad2(endYM[1])}-${pad2(tageImMonat(endYM[0], endYM[1]))}`;
  const startDay = isoToUtcDay(startIso);
  const endDay = isoToUtcDay(endIso);
  const totalDays = endDay - startDay + 1;

  const monate: MonatsSpalte[] = [];
  let [curY, curM] = startYM;
  while (curY < endYM[0] || (curY === endYM[0] && curM <= endYM[1])) {
    const mTage = tageImMonat(curY, curM);
    const key = `${curY}-${pad2(curM)}`;
    const mStartIso = `${key}-01`;
    const mEndIso = `${key}-${pad2(mTage)}`;
    const mStartDay = isoToUtcDay(mStartIso);

    monate.push({
      key,
      jahr: curY,
      monat: curM,
      kurzLabel: MONAT_KURZ[curM - 1],
      startIso: mStartIso,
      endIso: mEndIso,
      tage: mTage,
      leftPercent: ((mStartDay - startDay) / totalDays) * 100,
      widthPercent: (mTage / totalDays) * 100,
      istAktuellerMonat: key === heuteMonatKey,
    });

    [curY, curM] = addMonths(curY, curM, 1);
  }

  const jahre: JahresSpanne[] = [];
  for (const m of monate) {
    const prev = jahre[jahre.length - 1];
    if (prev && prev.jahr === m.jahr) {
      prev.widthPercent += m.widthPercent;
    } else {
      jahre.push({
        jahr: m.jahr,
        leftPercent: m.leftPercent,
        widthPercent: m.widthPercent,
      });
    }
  }

  const heutePercent =
    heuteDay >= startDay && heuteDay <= endDay
      ? ((heuteDay - startDay + 0.5) / totalDays) * 100
      : null;

  return {
    preset,
    startIso,
    endIso,
    startDay,
    endDay,
    totalDays,
    monate,
    jahre,
    heutePercent,
    zeitraumLabel,
  };
}

/**
 * Ermittelt die für einen Vertrag relevante Mietkondition zum Stichtag `heuteIso`:
 * - Laufender Vertrag: letzte Kondition mit `gueltig_ab <= heuteIso`.
 * - Bereits beendeter Vertrag: letzte Kondition zum Vertragsende.
 * - Künftiger Vertrag: Kondition zum Vertragsbeginn.
 * Fallback: früheste vorhandene Kondition.
 */
export function getAktuelleMietkondition(
  konditionen: Mietkondition[],
  heuteIso: string,
  vertrag?: Pick<Vertrag, "vertragsbeginn" | "vertragsende">,
): Mietkondition | null {
  if (konditionen.length === 0) return null;

  const sortiert = [...konditionen].sort((a, b) => {
    const cmp = a.gueltig_ab.localeCompare(b.gueltig_ab);
    return cmp !== 0 ? cmp : a.id - b.id;
  });

  let refIso = heuteIso;
  if (vertrag?.vertragsende && vertrag.vertragsende < heuteIso) {
    refIso = vertrag.vertragsende;
  } else if (vertrag?.vertragsbeginn && vertrag.vertragsbeginn > heuteIso) {
    refIso = vertrag.vertragsbeginn;
  }

  let treffer: Mietkondition | null = null;
  for (const k of sortiert) {
    if (k.gueltig_ab <= refIso) {
      treffer = k;
    } else {
      break;
    }
  }

  return treffer ?? sortiert[0];
}

/**
 * Berechnet die vollständige, taggenaue Partition des Zeitfensters für eine Einheit.
 * Die Summe aller `sichtbareTage` entspricht stets exakt `fenster.totalDays`.
 */
export function berechneBelegungsSegmente(
  einheit: Pick<Einheit, "id" | "nutzungsart">,
  alleVertraege: Vertrag[],
  konditionenByVertrag: Record<number, Mietkondition[]>,
  fenster: ZeitstrahlFenster,
  heuteIso: string,
): BelegungsSegment[] {
  const lueckenTyp: BelegungsSegmentTyp =
    einheit.nutzungsart === "eigengenutzt" ? "eigennutzung" : "leerstand";

  const einheitVertraege = alleVertraege
    .filter((v) => {
      if (v.einheit_id !== einheit.id) return false;
      if (!parseIsoParts(v.vertragsbeginn)) return false;
      if (v.vertragsende !== null) {
        if (!parseIsoParts(v.vertragsende)) return false;
        if (v.vertragsende < v.vertragsbeginn) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const cmp = a.vertragsbeginn.localeCompare(b.vertragsbeginn);
      return cmp !== 0 ? cmp : a.id - b.id;
    });

  let lastEndedBeforeWindow: number | null = null;
  let firstStartAfterWindow: number | null = null;

  interface ParsedVertrag {
    vertrag: Vertrag;
    startDay: number;
    endDay: number; // Number.POSITIVE_INFINITY für unbefristet
  }

  const alleParsed: ParsedVertrag[] = einheitVertraege.map((v) => ({
    vertrag: v,
    startDay: isoToUtcDay(v.vertragsbeginn),
    endDay:
      v.vertragsende !== null
        ? isoToUtcDay(v.vertragsende)
        : Number.POSITIVE_INFINITY,
  }));

  const sichtbareVertraege: ParsedVertrag[] = [];

  for (let i = 0; i < alleParsed.length; i++) {
    const { vertrag: v, startDay, endDay } = alleParsed[i];
    // Hat ein unbefristeter Vertrag einen später startenden Folgevertrag auf derselben Einheit,
    // endet seine effektive Sichtbarkeit am Vortag des Folgevertrags, damit der Folgevertrag
    // niemals hinter `cursor = fenster.endDay + 1` verdeckt wird.
    let effectiveEndDay = endDay;
    if (endDay === Number.POSITIVE_INFINITY) {
      for (let j = i + 1; j < alleParsed.length; j++) {
        if (alleParsed[j].startDay > startDay) {
          effectiveEndDay = alleParsed[j].startDay - 1;
          break;
        }
      }
    }

    if (effectiveEndDay < fenster.startDay) {
      if (
        lastEndedBeforeWindow === null ||
        effectiveEndDay > lastEndedBeforeWindow
      ) {
        lastEndedBeforeWindow = effectiveEndDay;
      }
      continue;
    }

    if (startDay > fenster.endDay) {
      if (firstStartAfterWindow === null || startDay < firstStartAfterWindow) {
        firstStartAfterWindow = startDay;
      }
      continue;
    }

    sichtbareVertraege.push({
      vertrag: v,
      startDay,
      endDay: effectiveEndDay,
    });
  }

  const segmente: BelegungsSegment[] = [];
  let cursor = fenster.startDay;
  let lastContractEndDay: number | null = lastEndedBeforeWindow;
  let gapCounter = 0;

  const pushGap = (
    gapStartDay: number,
    gapEndDay: number,
    echtStartDay: number | null,
    echtEndDay: number | null,
  ) => {
    if (gapStartDay > gapEndDay) return;
    gapCounter += 1;
    const sichtbareTage = gapEndDay - gapStartDay + 1;
    const echtStartIso =
      echtStartDay !== null && Number.isFinite(echtStartDay)
        ? utcDayToIso(echtStartDay)
        : null;
    const echtEndeIso =
      echtEndDay !== null && Number.isFinite(echtEndDay)
        ? utcDayToIso(echtEndDay)
        : null;
    const gesamtTage =
      echtStartIso !== null && echtEndeIso !== null
        ? diffDaysInclusive(echtStartIso, echtEndeIso)
        : null;

    segmente.push({
      id: `gap-${einheit.id}-${gapCounter}-${gapStartDay}`,
      typ: lueckenTyp,
      istHistorisch: false,
      istKuenftig: false,
      echtStartIso,
      echtEndeIso,
      sichtbarStartIso: utcDayToIso(gapStartDay),
      sichtbarEndeIso: utcDayToIso(gapEndDay),
      sichtbareTage,
      gesamtTage,
      fortgesetztLinks:
        gapStartDay === fenster.startDay &&
        (echtStartDay === null || echtStartDay < fenster.startDay),
      fortgesetztRechts:
        gapEndDay === fenster.endDay &&
        (echtEndDay === null || echtEndDay > fenster.endDay),
      leftPercent: ((gapStartDay - fenster.startDay) / fenster.totalDays) * 100,
      widthPercent: (sichtbareTage / fenster.totalDays) * 100,
      vertrag: null,
      kondition: null,
      warmmieteCent: null,
    });
  };

  for (const { vertrag, startDay, endDay } of sichtbareVertraege) {
    const clippedStart = Math.max(startDay, fenster.startDay);
    const clippedEnd = Math.min(endDay, fenster.endDay);

    if (clippedStart > cursor) {
      const echtGapStart =
        lastContractEndDay !== null && Number.isFinite(lastContractEndDay)
          ? lastContractEndDay + 1
          : null;
      const echtGapEnd = startDay - 1;
      pushGap(cursor, clippedStart - 1, echtGapStart, echtGapEnd);
    }

    const visStart = Math.max(clippedStart, cursor);
    if (visStart <= clippedEnd) {
      const sichtbareTage = clippedEnd - visStart + 1;
      const echtEndeIso =
        vertrag.vertragsende ??
        (Number.isFinite(endDay) ? utcDayToIso(endDay) : null);
      const istGekuendigt =
        vertrag.vertragsende !== null && vertrag.vertragsende >= heuteIso;
      const istHistorisch =
        echtEndeIso !== null && echtEndeIso < heuteIso;
      const istKuenftig = vertrag.vertragsbeginn > heuteIso;
      const kondition = getAktuelleMietkondition(
        konditionenByVertrag[vertrag.id] ?? [],
        heuteIso,
        vertrag,
      );
      const warmmieteCent = kondition
        ? kondition.kaltmiete_cent + kondition.nk_vorauszahlung_cent
        : null;

      segmente.push({
        id: `vertrag-${vertrag.id}`,
        typ: istGekuendigt ? "gekuendigt" : "vermietet",
        istHistorisch,
        istKuenftig,
        echtStartIso: vertrag.vertragsbeginn,
        echtEndeIso,
        sichtbarStartIso: utcDayToIso(visStart),
        sichtbarEndeIso: utcDayToIso(clippedEnd),
        sichtbareTage,
        gesamtTage:
          echtEndeIso !== null
            ? diffDaysInclusive(vertrag.vertragsbeginn, echtEndeIso)
            : null,
        fortgesetztLinks: startDay < fenster.startDay,
        fortgesetztRechts: endDay > fenster.endDay,
        leftPercent: ((visStart - fenster.startDay) / fenster.totalDays) * 100,
        widthPercent: (sichtbareTage / fenster.totalDays) * 100,
        vertrag,
        kondition,
        warmmieteCent,
      });

      cursor = clippedEnd + 1;
    }

    if (endDay === Number.POSITIVE_INFINITY) {
      lastContractEndDay = Number.POSITIVE_INFINITY;
    } else if (
      lastContractEndDay === null ||
      (Number.isFinite(lastContractEndDay) && endDay > lastContractEndDay)
    ) {
      lastContractEndDay = endDay;
    }
  }

  if (cursor <= fenster.endDay) {
    const echtGapStart =
      lastContractEndDay !== null && Number.isFinite(lastContractEndDay)
        ? lastContractEndDay + 1
        : null;
    const echtGapEnd =
      firstStartAfterWindow !== null ? firstStartAfterWindow - 1 : null;
    pushGap(cursor, fenster.endDay, echtGapStart, echtGapEnd);
  }

  return segmente;
}
