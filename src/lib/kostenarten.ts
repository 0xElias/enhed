import type { KostenartInfo, KostenartSchluessel } from "../types/domain";

/**
 * Fester 12er-Kostenartenkatalog (Stufe 1) gemäß Abschnitt 6 des Konzepts.
 */
export const KOSTENARTEN_KATALOG: readonly KostenartInfo[] = [
  {
    schluessel: "grundsteuer",
    bezeichnung: "Grundsteuer",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 1)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "wasser_abwasser",
    bezeichnung: "Wasser & Entwässerung",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 2–3)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "heizung_warmwasser",
    bezeichnung: "Heizung & Warmwasser",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 4–6)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "muell_strassenreinigung",
    bezeichnung: "Müll & Straßenreinigung",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 8)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "reinigung_garten",
    bezeichnung: "Gebäudereinigung & Garten",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 9–10)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "allgemeinstrom",
    bezeichnung: "Allgemeinstrom",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 11)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "schornsteinfeger",
    bezeichnung: "Schornsteinfeger",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 12)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "versicherung",
    bezeichnung: "Gebäude- & Haftpflichtversicherung",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 13)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "sonstige_betriebskosten",
    bezeichnung: "Sonstige umlagefähige Kosten",
    umlagefaehig: true,
    betrkv_hinweis: "Ja (Nr. 14–17)",
    anlage_v_gruppe: "Betriebskosten",
  },
  {
    schluessel: "instandhaltung",
    bezeichnung: "Reparatur & Instandhaltung",
    umlagefaehig: false,
    betrkv_hinweis: "Nein",
    anlage_v_gruppe: "Erhaltungsaufwand",
  },
  {
    schluessel: "verwaltung",
    bezeichnung: "Verwaltung, Bank, Beratung",
    umlagefaehig: false,
    betrkv_hinweis: "Nein",
    anlage_v_gruppe: "Verwaltungskosten",
  },
  {
    schluessel: "schuldzinsen",
    bezeichnung: "Darlehenszinsen",
    umlagefaehig: false,
    betrkv_hinweis: "Nein",
    anlage_v_gruppe: "Schuldzinsen",
  },
] as const;

export const KOSTENARTEN_MAP: Record<KostenartSchluessel, KostenartInfo> =
  KOSTENARTEN_KATALOG.reduce(
    (acc, item) => {
      acc[item.schluessel] = item;
      return acc;
    },
    {} as Record<KostenartSchluessel, KostenartInfo>,
  );

export function getKostenartInfo(
  schluessel: KostenartSchluessel | string | null | undefined,
): KostenartInfo | null {
  if (!schluessel) return null;
  return (
    KOSTENARTEN_MAP[schluessel as KostenartSchluessel] ?? null
  );
}

export function getKostenartLabel(
  schluessel: KostenartSchluessel | string | null | undefined,
): string {
  return getKostenartInfo(schluessel)?.bezeichnung ?? "Ohne Kostenart";
}
