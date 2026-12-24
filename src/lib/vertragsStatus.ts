import type { Einheit, Objekt, Vertrag } from "../types/domain";
import { isoToUtcDay, parseIsoParts } from "./belegung";

export interface AuslaufenderVertragInfo {
  vertrag: Vertrag;
  einheit: Einheit;
  objekt: Objekt;
  restTage: number;
  nachfolger: Vertrag | null;
  uebergabeLueckeTage: number | null;
  status: "nachfolger_hinterlegt" | "nachmieter_gesucht";
}

/**
 * Sucht den frühesten Nachfolgevertrag derselben Einheit, der am oder nach
 * `vertrag.vertragsende` beginnt.
 */
export function findeNachfolgeVertrag(
  vertrag: Vertrag,
  alleVertraege: Vertrag[],
): Vertrag | null {
  if (!vertrag.vertragsende || !parseIsoParts(vertrag.vertragsende)) {
    return null;
  }
  const endeIso = vertrag.vertragsende;
  const kandidaten = alleVertraege
    .filter(
      (v) =>
        v.id !== vertrag.id &&
        v.einheit_id === vertrag.einheit_id &&
        parseIsoParts(v.vertragsbeginn) !== null &&
        v.vertragsbeginn >= endeIso,
    )
    .sort((a, b) => {
      const cmp = a.vertragsbeginn.localeCompare(b.vertragsbeginn);
      return cmp !== 0 ? cmp : a.id - b.id;
    });

  return kandidaten[0] ?? null;
}

/**
 * Ermittelt auslaufende Verträge innerhalb des Horizonts (Standard 180 Tage)
 * inklusive Status, ob bereits ein Nachfolgevertrag hinterlegt ist.
 */
export function ermittleAuslaufendeVertraege(
  vertraege: Vertrag[],
  einheiten: Einheit[],
  objekte: Objekt[],
  heuteIso: string,
  horizontTage = 180,
): AuslaufenderVertragInfo[] {
  if (!parseIsoParts(heuteIso)) return [];
  const heuteDay = isoToUtcDay(heuteIso);
  const einheitById = new Map(einheiten.map((e) => [e.id, e]));
  const objektById = new Map(objekte.map((o) => [o.id, o]));

  const ergebnis: AuslaufenderVertragInfo[] = [];

  for (const vertrag of vertraege) {
    if (!vertrag.vertragsende || !parseIsoParts(vertrag.vertragsende)) continue;
    if (vertrag.vertragsende < heuteIso) continue;

    const restTage = isoToUtcDay(vertrag.vertragsende) - heuteDay;
    if (restTage > horizontTage) continue;

    const einheit = einheitById.get(vertrag.einheit_id);
    if (!einheit) continue;
    const objekt = objektById.get(einheit.objekt_id);
    if (!objekt) continue;

    const nachfolger = findeNachfolgeVertrag(vertrag, vertraege);
    const uebergabeLueckeTage = nachfolger
      ? Math.max(
          0,
          isoToUtcDay(nachfolger.vertragsbeginn) -
            isoToUtcDay(vertrag.vertragsende) -
            1,
        )
      : null;

    ergebnis.push({
      vertrag,
      einheit,
      objekt,
      restTage,
      nachfolger,
      uebergabeLueckeTage,
      status: nachfolger ? "nachfolger_hinterlegt" : "nachmieter_gesucht",
    });
  }

  return ergebnis.sort((a, b) => {
    const cmp = (a.vertrag.vertragsende ?? "").localeCompare(
      b.vertrag.vertragsende ?? "",
    );
    return cmp !== 0 ? cmp : a.vertrag.id - b.vertrag.id;
  });
}
