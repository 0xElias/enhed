import type { BankumsatzMitVorschlag, Buchung } from "../types/domain";
import { formatDatum } from "./format";

export interface BankAktualitaet {
  datenStandIso: string | null;
  letzterBankumsatzIso: string | null;
  istAktuell: boolean;
  offeneEingaengeCount: number;
  hinweis: string | null;
}

const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;

function berechneErforderlichenMonat(heuteIso: string): string {
  const match = ISO_DATE_PREFIX_RE.exec(heuteIso.trim());
  if (!match) return heuteIso.slice(0, 7);
  const jahr = Number.parseInt(match[1], 10);
  const monat = Number.parseInt(match[2], 10);
  const tag = Number.parseInt(match[3], 10);

  if (tag >= 5) {
    return `${jahr}-${String(monat).padStart(2, "0")}`;
  }
  if (monat === 1) {
    return `${jahr - 1}-12`;
  }
  return `${jahr}-${String(monat - 1).padStart(2, "0")}`;
}

export function ermittleBankAktualitaet(
  alleUmsaetze: BankumsatzMitVorschlag[],
  bezahlteBuchungen: Buchung[],
  heuteIso: string,
): BankAktualitaet {
  let letzterBankumsatzIso: string | null = null;
  let offeneEingaengeCount = 0;

  for (const item of alleUmsaetze) {
    const u = item.bankumsatz;
    if (u.buchungstag > heuteIso) continue;
    if (!letzterBankumsatzIso || u.buchungstag > letzterBankumsatzIso) {
      letzterBankumsatzIso = u.buchungstag;
    }
    if (u.status === "offen" && u.betrag_cent > 0) {
      offeneEingaengeCount += 1;
    }
  }

  let datenStandIso: string | null = letzterBankumsatzIso;
  for (const b of bezahlteBuchungen) {
    if (b.buchungsart !== "miete_ist" || b.zahlungsstatus !== "bezahlt" || !b.zahlungsdatum || b.zahlungsdatum > heuteIso) continue;
    if (!datenStandIso || b.zahlungsdatum > datenStandIso) {
      datenStandIso = b.zahlungsdatum;
    }
  }

  const erforderlicherMonat = berechneErforderlichenMonat(heuteIso);
  const istAktuell =
    datenStandIso !== null && datenStandIso.slice(0, 7) >= erforderlicherMonat;

  let hinweis: string | null = null;
  if (!istAktuell) {
    hinweis =
      datenStandIso === null
        ? "Noch kein Bank-Import vorhanden."
        : `Bankdaten Stand ${formatDatum(datenStandIso)} – für den aktuellen Monat liegt noch kein Import vor.`;
  }

  return {
    datenStandIso,
    letzterBankumsatzIso,
    istAktuell,
    offeneEingaengeCount,
    hinweis,
  };
}
