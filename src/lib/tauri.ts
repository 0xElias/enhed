import { kiAuftrag } from "./ki";
import muster from "./grundrissBeispiel.json";
import musterPng from "./grundrissBeispiel.png?inline";
import { normalizeBestandScopeKey } from "./bestandScope";
import { invoke } from "@tauri-apps/api/core";
import { open as dialogOpen, save as dialogSave } from "@tauri-apps/plugin-dialog";
import { addDaysIso, diffDaysInclusive, parseIsoParts } from "./belegung";
import {
  formatDatum,
  formatWohnflaeche,
  getHeuteIso,
  getStandardStichtag,
  normalizeIban,
  parseEuroToCent,
} from "./format";
import { getKostenartInfo, KOSTENARTEN_KATALOG } from "./kostenarten";
import type {
  AnlageVAuswertung,
  AnlageVBuchungPosten,
  AnlageVKofferErgebnis,
  AnlageVObjektAuswertung,
  AnlageVParagraph35aEintrag,
  AnlageVPosition,
  AnlageVPruefHinweis,
  AusstellerGedaechtnis,
  Bankumsatz,
  BankumsatzMitVorschlag,
  BankumsatzStatus,
  BankumsatzZuordnungInput,
  Beleg,
  BelegDateiInhalt,
  BelegUndBuchungenSpeichernErgebnis,
  BelegUndBuchungenSpeichernInput,
  BestandPruefErgebnis,
  Buchung,
  BuchungInput,
  BuchungsFilter,
  CsvImportErgebnis,
  CsvProfil,
  CsvVorschau,
  Darlehen,
  DarlehenBerechnung,
  DarlehenInput,
  DarlehenObjektAnteil,
  DarlehenStand,
  DarlehenStandInput,
  DashboardAbschlussStatus,
  DashboardDaten,
  DashboardFinanzierungSnapshot,
  DashboardJahresPunkt,
  DashboardMonatsPunkt,
  DashboardNaechsteZinsbindung,
  DashboardObjektErtrag,
  DatenordnerStatus,
  Einheit,
  EinheitInput,
  EinheitPerson,
  EinheitPersonInput,
  Einstellungen,
  FinanzierungenUebersicht,
  GiroCodeErgebnis,
  GrundrissEntwurfInput,
  GrundrissInseratSpeichernInput,
  GrundrissPlan,
  GrundrissRenderErgebnis,
  InseratExportErgebnis,
  InseratExportInput,
  KiBelegVorschlag,
  KiDateiInput,
  KiGrundrissPlanInput,
  KiVertragVorschlag,
  Medium,
  MediumAktualisierenInput,
  MediumDateiInhalt,
  MediumHinzufuegenInput,
  Mietkondition,
  MietkonditionInput,
  MietkontoMonat,
  MietkontoUebersicht,
  NkAbrechnungErgebnis,
  NkAbrechnungStatusInfo,
  NkAbschliessenErgebnis,
  NkDirektzuordnung,
  NkDirektzuordnungInput,
  NkKostenartErgebnis,
  NkMieterAbrechnung,
  NkMieterKostenPosition,
  NkPruefHinweis,
  NkUmlageschluessel,
  NkUmlageschluesselInput,
  Objekt,
  ObjektInput,
  RestschuldVerlaufPunkt,
  SicherungErgebnis,
  TilgungsplanJahr,
  Vertrag,
  VertragInput,
  Zaehler,
  ZaehlerInput,
  ZaehlerStapelErgebnis,
  ZaehlerStapelInput,
  ZaehlerVerbrauchUebersicht,
  ZaehlerVerbrauchZeile,
  ZaehlerWechselnErgebnis,
  ZaehlerWechselnInput,
  Zaehlerstand,
  ZaehlerstandInput,
  ZaehlerstandSpeichernErgebnis,
  ZipExportErgebnis,
  ZuordnungsVorschlag,
} from "../types/domain";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window
  );
}

// ============================================================================
// Lokaler In-Memory-Demo-Fallback (nur wenn ohne Tauri im Browser geöffnet)
// ============================================================================

interface DemoStore {
  einstellungen: Einstellungen;
  hatApiSchluessel: boolean;
  verbunden: boolean;
  nextId: number;
  objekte: Objekt[];
  einheiten: Einheit[];
  personen: EinheitPerson[];
  vertraege: Vertrag[];
  mietkonditionen: Mietkondition[];
  belege: Beleg[];
  belegDateien: Record<number, BelegDateiInhalt>;
  medien: Medium[];
  medienDateien: Record<number, MediumDateiInhalt>;
  bankumsaetze: Bankumsatz[];
  buchungen: Buchung[];
  darlehen: Darlehen[];
  zaehler: Zaehler[];
  zaehlerstaende: Zaehlerstand[];
  nkUmlageschluessel: NkUmlageschluessel[];
  nkDirektzuordnungen: NkDirektzuordnung[];
  nkAbrechnungen: Record<string, NkAbrechnungStatusInfo>;
}

const STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM = 1000;

function createEmptyStore(): DemoStore {
  return {
    einstellungen: {
      datenordner: null,
      bekannte_bestaende: [],
      ki_konfiguration: {
        anbieter: "aus",
        base_url: "https://api.openai.com/v1",
        modell: "gpt-4o-mini",
      },
      hat_api_schluessel: false,
      csv_profile: [],
      stichtag_standard: getStandardStichtag(),
      vermieter_absender: {
        name: "",
        strasse: "",
        plz_ort: "",
        iban: "",
        kontakt: "",
      },
      instandhaltung_ruecklage_aktiv: false,
      instandhaltung_satz_cent_pro_qm: STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM,
    },
    hatApiSchluessel: false,
    verbunden: false,
    nextId: 100,
    objekte: [],
    einheiten: [],
    personen: [],
    vertraege: [],
    mietkonditionen: [],
    belege: [],
    belegDateien: {},
    medien: [],
    medienDateien: {},
    bankumsaetze: [],
    buchungen: [],
    darlehen: [],
    zaehler: [],
    zaehlerstaende: [],
    nkUmlageschluessel: [],
    nkDirektzuordnungen: [],
    nkAbrechnungen: {},
  };
}

let demoStore: DemoStore = createEmptyStore();
const demoBestaende = new Map<string, DemoStore>();

function aktiviereDemoOrdner(pfad: string, name: string, neu = false) {
  const key = normalizeBestandScopeKey(pfad);
  if (!key) throw new Error("Bitte einen Datenordner auswählen.");
  const aktuell = normalizeBestandScopeKey(demoStore.einstellungen.datenordner);
  if (aktuell) demoBestaende.set(aktuell, demoStore);
  if (neu && demoBestaende.has(key)) throw new Error("In diesem Ordner existiert bereits ein Bestand.");

  const bekannte = demoStore.einstellungen.bekannte_bestaende ?? [];
  const ziel = demoBestaende.get(key) ?? createEmptyStore();
  ziel.verbunden = true;
  ziel.hatApiSchluessel = demoStore.hatApiSchluessel;
  ziel.einstellungen = {
    ...demoStore.einstellungen,
    // Die Beispieldaten liefern eigene CSV-Profile und ein eigenes Startdatum.
    csv_profile: ziel.einstellungen.csv_profile,
    stichtag_standard: ziel.einstellungen.stichtag_standard,
    datenordner: pfad,
    bekannte_bestaende: bekannte.some(b => normalizeBestandScopeKey(b.pfad) === key)
      ? bekannte : [...bekannte, { name, pfad }],
  };
  demoStore = ziel;
  demoBestaende.set(key, ziel);
  return datenordner_status();
}

function nextDemoId(): number {
  demoStore.nextId += 1;
  return demoStore.nextId;
}

function buildMinimalValidPdf(text: string): string {
  const safeText = text.replace(/[()\\]/g, "\\$&");
  const streamBody = `BT\n/F1 14 Tf\n50 750 Td\n(${safeText}) Tj\nET\n`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${streamBody.length} >>\nstream\n${streamBody}endstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return pdf;
}

const SAMPLE_ENERGIEAUSWEIS_PDF = buildMinimalValidPdf(
  "Bedarfsausweis Lindenstrasse 14 - 112 kWh/(m2*a)",
);

function cleanupDemoOrphanRefs(
  bankIds: Iterable<number | null | undefined>,
  belegIds: Iterable<number | null | undefined>,
): void {
  const bankSet = new Set<number>();
  for (const id of bankIds) {
    if (id !== null && id !== undefined) bankSet.add(id);
  }
  for (const bid of bankSet) {
    if (!demoStore.buchungen.some((b) => b.bankumsatz_id === bid)) {
      const u = demoStore.bankumsaetze.find((item) => item.id === bid);
      if (u && u.status === "zugeordnet") {
        u.status = "offen";
      }
    }
  }

  const belegSet = new Set<number>();
  for (const id of belegIds) {
    if (id !== null && id !== undefined) belegSet.add(id);
  }
  for (const belId of belegSet) {
    if (!demoStore.buchungen.some((b) => b.beleg_id === belId)) {
      demoStore.belege = demoStore.belege.filter((bel) => bel.id !== belId);
      delete demoStore.belegDateien[belId];
    }
  }
}

function deleteDemoMedien(predicate: (m: Medium) => boolean): void {
  const keep: Medium[] = [];
  for (const m of demoStore.medien) {
    if (predicate(m)) {
      delete demoStore.medienDateien[m.id];
    } else {
      keep.push(m);
    }
  }
  demoStore.medien = keep;
}

function seedDemoBestand(ordner?: string): void {
  const jahr = new Date().getFullYear();
  const vorjahr = jahr - 1;
  const stichtag = `${jahr}-01-01`;
  const heuteIso = getHeuteIso();
  const nachmieterEndeIso = addDaysIso(heuteIso, 45);
  const targetOrdner =
    ordner ??
    "C:\\Users\\Vermieter\\AppData\\Local\\Enhed\\bestaende\\beispiel";

  const pfadKey = normalizeBestandScopeKey(targetOrdner)!;
  const aktuell = normalizeBestandScopeKey(demoStore.einstellungen.datenordner);
  if (aktuell && aktuell !== pfadKey) demoBestaende.set(aktuell, demoStore);
  const bekannte = demoStore.einstellungen.bekannte_bestaende ?? [];
  if (!bekannte.some(b => normalizeBestandScopeKey(b.pfad) === pfadKey)) {
    demoStore.einstellungen.bekannte_bestaende = [...bekannte, { name: "Beispielbestand", pfad: targetOrdner }];
  }

  const sampleSvg = btoa(
    unescape(
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="420" viewBox="0 0 600 420">
          <rect width="600" height="420" fill="#ffffff" stroke="#cbd5e1"/>
          <text x="40" y="60" font-family="sans-serif" font-size="22" font-weight="bold" fill="#0f172a">Meisterbetrieb Sanitär Becker GmbH</text>
          <text x="40" y="95" font-family="sans-serif" font-size="14" fill="#475569">Rechnung RE-${jahr}-0412 · Datum: 14.03.${jahr}</text>
          <line x1="40" y1="115" x2="560" y2="115" stroke="#e2e8f0"/>
          <text x="40" y="155" font-family="sans-serif" font-size="15" fill="#0f172a">Reparatur Eckventil &amp; Armatur Küche (OG links)</text>
          <text x="40" y="190" font-family="sans-serif" font-size="14" fill="#334155">Arbeits- und Fahrtkosten (§ 35a EStG): 185,00 €</text>
          <text x="40" y="218" font-family="sans-serif" font-size="14" fill="#334155">Materialkosten: 64,00 €</text>
          <text x="40" y="265" font-family="sans-serif" font-size="18" font-weight="bold" fill="#0f172a">Gesamtbetrag brutto: 249,00 €</text>
          <text x="40" y="315" font-family="monospace" font-size="13" fill="#475569">IBAN: DE89370400440532013000</text>
          <text x="40" y="340" font-family="monospace" font-size="13" fill="#475569">Verwendungszweck: RE-${jahr}-0412</text>
        </svg>`,
      ),
    ),
  );

  // Deterministischer schematischer Original-Grundriss (120x90 PNG)
  const sampleFloorplanPng =
    "iVBORw0KGgoAAAANSUhEUgAAAHgAAABaCAIAAAD8YgW4AAAA+UlEQVR4nO3QMQrCUBRE0exEBPe/MLGQKFhqK0KQSJwMyRlu+Yv3z/C0yIa1D9jLQIcGOjTQoYEODXRooEObhD6cjvoh0KC31e/QUw/sfctA38dLeR8Hn69jMtCgQYMGDbog0KBBgwbdG2jQoEGD7g00aNCgQfcGGjRo0KB7Aw0aNGjQvYEGDRo06N5AgwYNGnRvoNeBzm+P0PlAgwa9AeipH/11O4V+3M7JQIMGDRo06IJAgwYNGnRvoEGDBg26N9CgQYMG3Rto0KBBg+4NNGjQoEH3Bhr0HGj7ugWgNSvQoLfVbGhbdqBDAx0a6NBAhwY6NNChgQ7tBbbgjRghyOTkAAAAAElFTkSuQmCC";
  // Deterministisches Architektur-Beispielfoto (120x90 PNG)
  const sampleFacadePng =
    "iVBORw0KGgoAAAANSUhEUgAAAHgAAABaCAIAAAD8YgW4AAABPUlEQVR4nO3QsU1DYQyF0TdHZkAMQMEGKMzFlNARCSUSE9BSBvJ+X2OO9NWW79le388qaIt/8E8CDXpWoEHPCjToWYEGPSvQoGcFGvSsQIOeFWjQswINelagQc8KNOhZgQY9K9CgZwUa9KxAg54VaNCz2j5Ob616OT7sVXzL93pB76jczboR9O7Kray7QC9S7mPdAnqpchPrPHSBcgfrMHSZctw6CV2snLWOQUeUg9YZ6KByyjoAHVeOWFdDx31T1qXQcdmgdR103DRrXQQd14xbV0DHHTtYL4eOCzaxXgsdt+tjvRD683L6i4EGDRo06L6BBv1D6LvH52v6tdSN90GDBg0aNGjQoEGDBg0aNGjQoEGDBg16NXTzQIMGDRp030CDBn0N9OHpXgWBBj0r0KBnBRr0rECDnhXoor4AN6T0xbNoOl8AAAAASUVORK5CYII=";

  const weberVorjahrBuchungen: Buchung[] = Array.from({ length: 12 }, (_, idx) => {
    const m = String(idx + 1).padStart(2, "0");
    const lastDay = String(getDaysInMonth(vorjahr, idx)).padStart(2, "0");
    return {
      id: 200 + idx,
      objekt_id: 1,
      einheit_id: 11,
      vertrag_id: 30,
      beleg_id: null,
      bankumsatz_id: null,
      buchungsart: "miete_ist",
      zahlungsstatus: "bezahlt",
      kostenart: null,
      aussteller: "Hannah & Lukas Weber",
      empfaenger_iban: null,
      verwendungszweck: `Miete ${m}/${vorjahr}`,
      beschreibung: `Miete ${m}/${vorjahr}`,
      zahlungsdatum: `${vorjahr}-${m}-03`,
      leistungszeitraum_von: `${vorjahr}-${m}-01`,
      leistungszeitraum_bis: `${vorjahr}-${m}-${lastDay}`,
      betrag_brutto_cent: 103000,
      lohnanteil_35a_cent: 0,
    };
  });

  const koenigVorjahrBuchungen: Buchung[] = Array.from({ length: 12 }, (_, idx) => {
    const m = String(idx + 1).padStart(2, "0");
    const lastDay = String(getDaysInMonth(vorjahr, idx)).padStart(2, "0");
    return {
      id: 220 + idx,
      objekt_id: 2,
      einheit_id: 13,
      vertrag_id: 32,
      beleg_id: null,
      bankumsatz_id: null,
      buchungsart: "miete_ist",
      zahlungsstatus: "bezahlt",
      kostenart: null,
      aussteller: "Miriam & Daniel König",
      empfaenger_iban: null,
      verwendungszweck: `Miete ${m}/${vorjahr}`,
      beschreibung: `Miete ${m}/${vorjahr}`,
      zahlungsdatum: `${vorjahr}-${m}-03`,
      leistungszeitraum_von: `${vorjahr}-${m}-01`,
      leistungszeitraum_bis: `${vorjahr}-${m}-${lastDay}`,
      betrag_brutto_cent: 116000,
      lohnanteil_35a_cent: 0,
    };
  });

  const kramerVorjahrBuchungen: Buchung[] = Array.from({ length: 12 }, (_, idx) => {
    const m = String(idx + 1).padStart(2, "0");
    const lastDay = String(getDaysInMonth(vorjahr, idx)).padStart(2, "0");
    return {
      id: 240 + idx,
      objekt_id: 2,
      einheit_id: 14,
      vertrag_id: 33,
      beleg_id: null,
      bankumsatz_id: null,
      buchungsart: "miete_ist",
      zahlungsstatus: "bezahlt",
      kostenart: null,
      aussteller: "Sophie Kramer",
      empfaenger_iban: null,
      verwendungszweck: `Miete ${m}/${vorjahr}`,
      beschreibung: `Miete ${m}/${vorjahr}`,
      zahlungsdatum: `${vorjahr}-${m}-03`,
      leistungszeitraum_von: `${vorjahr}-${m}-01`,
      leistungszeitraum_bis: `${vorjahr}-${m}-${lastDay}`,
      betrag_brutto_cent: 85000,
      lohnanteil_35a_cent: 0,
    };
  });

  const maierVorjahrBuchungen: Buchung[] = Array.from({ length: 12 }, (_, idx) => {
    const m = String(idx + 1).padStart(2, "0");
    const lastDay = String(getDaysInMonth(vorjahr, idx)).padStart(2, "0");
    return {
      id: 260 + idx,
      objekt_id: 3,
      einheit_id: 15,
      vertrag_id: 34,
      beleg_id: null,
      bankumsatz_id: null,
      buchungsart: "miete_ist",
      zahlungsstatus: "bezahlt",
      kostenart: null,
      aussteller: "Thomas & Katrin Maier",
      empfaenger_iban: null,
      verwendungszweck: `Miete ${m}/${vorjahr}`,
      beschreibung: `Miete ${m}/${vorjahr}`,
      zahlungsdatum: `${vorjahr}-${m}-03`,
      leistungszeitraum_von: `${vorjahr}-${m}-01`,
      leistungszeitraum_bis: `${vorjahr}-${m}-${lastDay}`,
      betrag_brutto_cent: 138000,
      lohnanteil_35a_cent: 0,
    };
  });

  const hofmannVorjahrBuchungen: Buchung[] = Array.from({ length: 12 }, (_, idx) => {
    const m = String(idx + 1).padStart(2, "0");
    const lastDay = String(getDaysInMonth(vorjahr, idx)).padStart(2, "0");
    return {
      id: 280 + idx,
      objekt_id: 4,
      einheit_id: 17,
      vertrag_id: 35,
      beleg_id: null,
      bankumsatz_id: null,
      buchungsart: "miete_ist",
      zahlungsstatus: "bezahlt",
      kostenart: null,
      aussteller: "Dr. Sabine Hofmann",
      empfaenger_iban: null,
      verwendungszweck: `Miete ${m}/${vorjahr}`,
      beschreibung: `Miete ${m}/${vorjahr}`,
      zahlungsdatum: `${vorjahr}-${m}-03`,
      leistungszeitraum_von: `${vorjahr}-${m}-01`,
      leistungszeitraum_bis: `${vorjahr}-${m}-${lastDay}`,
      betrag_brutto_cent: 154000,
      lohnanteil_35a_cent: 0,
    };
  });

  demoStore = {
    einstellungen: {
      datenordner: targetOrdner,
      bekannte_bestaende: demoStore.einstellungen.bekannte_bestaende,
      ki_konfiguration: demoStore.einstellungen.ki_konfiguration,
      hat_api_schluessel: demoStore.hatApiSchluessel,
      csv_profile: [
        {
          id: "sparkasse-standard",
          name: "Sparkasse (Standard-CSV)",
          trennzeichen: ";",
          encoding: "windows-1252",
          ueberspringe_zeilen: 0,
          spalte_buchungstag: "Buchungstag",
          spalte_betrag: "Betrag",
          spalte_gegenpartei: "Beguenstigter/Zahlungspflichtiger",
          spalte_iban: "Kontonummer/IBAN",
          spalte_verwendungszweck: "Verwendungszweck",
        },
      ],
      stichtag_standard: stichtag,
      vermieter_absender: demoStore.einstellungen.vermieter_absender,
      instandhaltung_ruecklage_aktiv:
        demoStore.einstellungen.instandhaltung_ruecklage_aktiv,
      instandhaltung_satz_cent_pro_qm:
        demoStore.einstellungen.instandhaltung_satz_cent_pro_qm,
    },
    hatApiSchluessel: demoStore.hatApiSchluessel,
    verbunden: true,
    nextId: 5000,
    objekte: [
      {
        id: 1,
        bezeichnung: "Lindenstraße 14",
        strasse: "Lindenstraße 14",
        plz: "80331",
        ort: "München",
        notizen: "Dreifamilienhaus — EG eigengenutzt, OG und DG vermietet (Beispielbestand). Übung für die KI-Erfassung der Mietwohnungen in der Lindenstraße 14, 80331 München, Baujahr 1998, Gasheizung. OG links mit 65,50 m², drei Zimmern und Südbalkon. DG rechts mit zwei Zimmern, Fläche im Auszug nicht angegeben.",
        baujahr: 1998,
        heizungsart: "Gas",
        energieausweis_typ: "bedarf",
        energiekennwert: 112,
        energie_gueltig_bis: `${jahr + 4}-05-31`,
      },
      {
        id: 2,
        bezeichnung: "Sonnenhang 5",
        strasse: "Sonnenhang 5",
        plz: "87435",
        ort: "Kempten",
        notizen: "Zweifamilienhaus mit Fernwärmeanschluss (1 Vertrag endet in ca. 45 Tagen)",
        baujahr: 2012,
        heizungsart: "Fernwärme",
        energieausweis_typ: "verbrauch",
        energiekennwert: 78,
        energie_gueltig_bis: `${jahr + 3}-09-30`,
      },
      {
        id: 3,
        bezeichnung: "Musterweg 12",
        strasse: "Musterweg 12",
        plz: "12345",
        ort: "Musterstadt",
        notizen: "Effizienzhaus mit Wärmepumpe — EG vermietet, DG Studio Leerstand",
        baujahr: 2019,
        heizungsart: "Wärmepumpe",
        energieausweis_typ: "bedarf",
        energiekennwert: 34,
        energie_gueltig_bis: `${jahr + 6}-04-30`,
      },
      {
        id: 4,
        bezeichnung: "Gartenweg 8",
        strasse: "Gartenweg 8",
        plz: "86150",
        ort: "Augsburg",
        notizen: "Modernisiertes Bestandshaus mit Pelletheizung",
        baujahr: 1986,
        heizungsart: "Pellets",
        energieausweis_typ: "verbrauch",
        energiekennwert: 95,
        energie_gueltig_bis: `${jahr + 2}-11-30`,
      },
    ],
    einheiten: [
      {
        id: 10,
        objekt_id: 1,
        bezeichnung: "EG – Eigennutzung",
        nutzungsart: "eigengenutzt",
        wohnflaeche_hundertstel: 8500, // 85,00 m²
        zimmerzahl_zehntel: 35,
        etage: "EG",
        balkon_terrasse: "Terrasse & Gartenanteil",
        stellplatz: "Garage",
        ausstattung_kurz: "Fußbodenheizung, Parkett",
      },
      {
        id: 11,
        objekt_id: 1,
        bezeichnung: "OG links",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 6550, // 65,50 m²
        zimmerzahl_zehntel: 30,
        etage: "OG",
        balkon_terrasse: "Südbalkon",
        stellplatz: "Außenstellplatz",
        ausstattung_kurz: "EBK, Eichenparkett, Kellerabteil",
      },
      {
        id: 12,
        objekt_id: 1,
        bezeichnung: "DG rechts",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 4950, // 49,50 m²
        zimmerzahl_zehntel: 20,
        etage: "DG",
        balkon_terrasse: "Loggia",
        stellplatz: "Kein",
        ausstattung_kurz: "Dachflächenfenster, Einbauküche",
      },
      {
        id: 13,
        objekt_id: 2,
        bezeichnung: "EG – 3-Zi.-Wohnung",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 7800, // 78,00 m²
        zimmerzahl_zehntel: 30,
        etage: "EG",
        balkon_terrasse: "Terrasse",
        stellplatz: "Carport",
        ausstattung_kurz: "Fußbodenheizung, Einbauküche",
      },
      {
        id: 14,
        objekt_id: 2,
        bezeichnung: "OG – 2-Zi.-Wohnung",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 5400, // 54,00 m²
        zimmerzahl_zehntel: 20,
        etage: "OG",
        balkon_terrasse: "Balkon",
        stellplatz: "Außenstellplatz",
        ausstattung_kurz: "Tageslichtbad, Abstellraum",
      },
      {
        id: 15,
        objekt_id: 3,
        bezeichnung: "EG – Gartenwohnung",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 9200, // 92,00 m²
        zimmerzahl_zehntel: 35,
        etage: "EG",
        balkon_terrasse: "Südterrasse",
        stellplatz: "Doppelcarport",
        ausstattung_kurz: "Wärmepumpe, Fußbodenheizung",
      },
      {
        id: 16,
        objekt_id: 3,
        bezeichnung: "DG – Studio",
        nutzungsart: "leerstand",
        wohnflaeche_hundertstel: 4200, // 42,00 m²
        zimmerzahl_zehntel: 15,
        etage: "DG",
        balkon_terrasse: "Kein",
        stellplatz: "Außenstellplatz",
        ausstattung_kurz: "Neubau-Studio, Einbauküche, bodentiefe Dusche",
      },
      {
        id: 17,
        objekt_id: 4,
        bezeichnung: "EG/OG – Stadtwohnung",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 11000, // 110,00 m²
        zimmerzahl_zehntel: 40,
        etage: "EG/OG",
        balkon_terrasse: "Gartenterrasse",
        stellplatz: "Garage",
        ausstattung_kurz: "Pelletheizung, Kaminanschluss, Gäste-WC",
      },
    ],
    personen: [
      { id: 20, einheit_id: 10, gueltig_ab: `${jahr - 2}-01-01`, anzahl: 2 },
      { id: 21, einheit_id: 10, gueltig_ab: `${jahr}-03-01`, anzahl: 3 },
      { id: 22, einheit_id: 11, gueltig_ab: `${jahr - 3}-05-01`, anzahl: 2 },
      { id: 23, einheit_id: 12, gueltig_ab: `${jahr}-02-15`, anzahl: 1 },
      { id: 24, einheit_id: 13, gueltig_ab: `${jahr - 2}-07-01`, anzahl: 2 },
      { id: 25, einheit_id: 14, gueltig_ab: `${jahr - 2}-04-01`, anzahl: 1 },
      { id: 26, einheit_id: 15, gueltig_ab: `${jahr - 3}-09-01`, anzahl: 3 },
      { id: 27, einheit_id: 17, gueltig_ab: `${jahr - 4}-01-01`, anzahl: 2 },
    ],
    vertraege: [
      {
        id: 30,
        einheit_id: 11,
        mietername: "Hannah & Lukas Weber",
        mitmieter: "Lukas Weber",
        kontaktdaten: "weber@beispiel.de · 0176 5550192",
        mieter_iban: "DE44500105175407324931",
        vertragsbeginn: `${jahr - 3}-05-01`,
        vertragsende: null,
        kaution_soll_cent: 240000,
        mietkonto_ab: stichtag,
        startsaldo_cent: 0,
        kaution_erhalten_cent: 240000,
      },
      {
        id: 31,
        einheit_id: 12,
        mietername: "Jonas Brenner",
        mitmieter: null,
        kontaktdaten: "j.brenner@beispiel.de",
        mieter_iban: "DE02120300000000202051",
        vertragsbeginn: `${jahr}-02-15`,
        vertragsende: null,
        kaution_soll_cent: 120000,
        mietkonto_ab: `${jahr}-02-15`,
        startsaldo_cent: 0,
        kaution_erhalten_cent: 0,
      },
      {
        id: 32,
        einheit_id: 13,
        mietername: "Miriam & Daniel König",
        mitmieter: "Daniel König",
        kontaktdaten: "koenig@beispiel.de · 0171 4409123",
        mieter_iban: "DE89370400440532013001",
        vertragsbeginn: `${jahr - 2}-07-01`,
        vertragsende: null,
        kaution_soll_cent: 270000,
        mietkonto_ab: stichtag,
        startsaldo_cent: 0,
        kaution_erhalten_cent: 270000,
      },
      {
        id: 33,
        einheit_id: 14,
        mietername: "Sophie Kramer",
        mitmieter: null,
        kontaktdaten: "s.kramer@beispiel.de · 0175 8832104",
        mieter_iban: "DE27100777770209299711",
        vertragsbeginn: `${jahr - 2}-04-01`,
        vertragsende: nachmieterEndeIso,
        kaution_soll_cent: 195000,
        mietkonto_ab: stichtag,
        startsaldo_cent: 0,
        kaution_erhalten_cent: 195000,
      },
      {
        id: 34,
        einheit_id: 15,
        mietername: "Thomas & Katrin Maier",
        mitmieter: "Katrin Maier",
        kontaktdaten: "maier@beispiel.de · 0160 3321980",
        mieter_iban: "DE12500105170648489801",
        vertragsbeginn: `${jahr - 3}-09-01`,
        vertragsende: null,
        kaution_soll_cent: 330000,
        mietkonto_ab: stichtag,
        startsaldo_cent: 0,
        kaution_erhalten_cent: 330000,
      },
      {
        id: 35,
        einheit_id: 17,
        mietername: "Dr. Sabine Hofmann",
        mitmieter: null,
        kontaktdaten: "hofmann@beispiel.de · 0172 9904512",
        mieter_iban: "DE02300209000106531065",
        vertragsbeginn: `${jahr - 4}-01-01`,
        vertragsende: null,
        kaution_soll_cent: 360000,
        mietkonto_ab: stichtag,
        startsaldo_cent: 0,
        kaution_erhalten_cent: 360000,
      },
    ],
    mietkonditionen: [
      {
        id: 40,
        vertrag_id: 30,
        gueltig_ab: `${jahr - 3}-05-01`,
        kaltmiete_cent: 82000,
        nk_vorauszahlung_cent: 21000,
      },
      {
        id: 41,
        vertrag_id: 30,
        gueltig_ab: `${jahr}-03-01`,
        kaltmiete_cent: 86000,
        nk_vorauszahlung_cent: 23000,
      },
      {
        id: 42,
        vertrag_id: 31,
        gueltig_ab: `${jahr}-02-15`,
        kaltmiete_cent: 54000,
        nk_vorauszahlung_cent: 13000,
      },
      {
        id: 43,
        vertrag_id: 32,
        gueltig_ab: `${jahr - 2}-07-01`,
        kaltmiete_cent: 92000,
        nk_vorauszahlung_cent: 24000,
      },
      {
        id: 44,
        vertrag_id: 33,
        gueltig_ab: `${jahr - 2}-04-01`,
        kaltmiete_cent: 68000,
        nk_vorauszahlung_cent: 17000,
      },
      {
        id: 45,
        vertrag_id: 34,
        gueltig_ab: `${jahr - 3}-09-01`,
        kaltmiete_cent: 112000,
        nk_vorauszahlung_cent: 26000,
      },
      {
        id: 46,
        vertrag_id: 35,
        gueltig_ab: `${jahr - 4}-01-01`,
        kaltmiete_cent: 125000,
        nk_vorauszahlung_cent: 29000,
      },
    ],
    belege: [
      {
        id: 50,
        original_dateiname: `RE-${jahr}-0412_Sanitaer_Becker.svg`,
        relativer_pfad: `belege/${jahr}/Lindenstrasse_14/${jahr}-03-14_Sanitaer_Becker_249_00.svg`,
        sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        mime_type: "image/svg+xml",
      },
    ],
    belegDateien: {
      50: {
        beleg_id: 50,
        dateiname: `RE-${jahr}-0412_Sanitaer_Becker.svg`,
        mime_type: "image/svg+xml",
        base64_daten: sampleSvg,
      },
    },
    medien: [
      {
        id: 80,
        objekt_id: 1,
        einheit_id: 11,
        vertrag_id: null,
        darlehen_id: null,
        kategorie: "grundriss_original",
        titel: "Bestandsgrundriss OG links (1998)",
        fuer_inserat: false,
        ist_titelbild: false,
        sortierung: 1,
        gueltig_bis: null,
        datei_relativ: "medien/lindenstrasse-14/grundriss-original_og-links.png",
        original_dateiname: "grundriss-og-links-1998.png",
        mime_type: "image/png",
        groesse_bytes: 306,
        sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        erstellt_am: `${jahr}-01-10 10:00:00`,
      },
      {
        id: 81,
        objekt_id: 1,
        einheit_id: 11,
        vertrag_id: null,
        darlehen_id: null,
        kategorie: "foto",
        titel: "Außenansicht Lindenstraße 14",
        fuer_inserat: true,
        ist_titelbild: true,
        sortierung: 2,
        gueltig_bis: null,
        datei_relativ: "medien/lindenstrasse-14/foto_fassade.png",
        original_dateiname: "fassade-lindenstrasse-14.png",
        mime_type: "image/png",
        groesse_bytes: 375,
        sha256: "b3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        erstellt_am: `${jahr}-01-10 10:02:00`,
      },
      {
        id: 82,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        darlehen_id: null,
        kategorie: "energieausweis",
        titel: "Bedarfsausweis Lindenstraße 14",
        fuer_inserat: true,
        ist_titelbild: false,
        sortierung: 1,
        gueltig_bis: `${jahr + 4}-05-31`,
        datei_relativ: "medien/lindenstrasse-14/energieausweis_lindenstrasse-14.pdf",
        original_dateiname: "Energieausweis_Lindenstrasse_14.pdf",
        mime_type: "application/pdf",
        groesse_bytes: SAMPLE_ENERGIEAUSWEIS_PDF.length,
        sha256: "a3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        erstellt_am: `${jahr}-01-10 10:05:00`,
      },
      {
        id: 83,
        objekt_id: 2,
        einheit_id: 14,
        vertrag_id: null,
        darlehen_id: null,
        kategorie: "foto",
        titel: "Südfassade Sonnenhang 5",
        fuer_inserat: true,
        ist_titelbild: true,
        sortierung: 1,
        gueltig_bis: null,
        datei_relativ: "medien/sonnenhang-5/foto_fassade.png",
        original_dateiname: "sonnenhang-5-titelbild.png",
        mime_type: "image/png",
        groesse_bytes: 375,
        sha256: "c3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        erstellt_am: `${jahr}-02-01 09:30:00`,
      },
      {
        id: 84,
        objekt_id: 3,
        einheit_id: 16,
        vertrag_id: null,
        darlehen_id: null,
        kategorie: "grundriss_original",
        titel: "Bauplan DG Studio (Original)",
        fuer_inserat: false,
        ist_titelbild: false,
        sortierung: 1,
        gueltig_bis: null,
        datei_relativ: "medien/musterweg-12/grundriss-original_dg-studio.png",
        original_dateiname: "grundriss-musterweg-dg.png",
        mime_type: "image/png",
        groesse_bytes: 306,
        sha256: "d3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        erstellt_am: `${jahr}-02-05 11:15:00`,
      },
    ],
    medienDateien: {
      80: {
        medium_id: 80,
        dateiname: "grundriss-og-links-1998.png",
        mime_type: "image/png",
        base64_daten: sampleFloorplanPng,
      },
      81: {
        medium_id: 81,
        dateiname: "fassade-lindenstrasse-14.png",
        mime_type: "image/png",
        base64_daten: sampleFacadePng,
      },
      82: {
        medium_id: 82,
        dateiname: "Energieausweis_Lindenstrasse_14.pdf",
        mime_type: "application/pdf",
        base64_daten: btoa(SAMPLE_ENERGIEAUSWEIS_PDF),
      },
      83: {
        medium_id: 83,
        dateiname: "sonnenhang-5-titelbild.png",
        mime_type: "image/png",
        base64_daten: sampleFacadePng,
      },
      84: {
        medium_id: 84,
        dateiname: "grundriss-musterweg-dg.png",
        mime_type: "image/png",
        base64_daten: sampleFloorplanPng,
      },
    },
    bankumsaetze: [
      {
        id: 60,
        buchungstag: `${jahr}-04-02`,
        betrag_cent: 109000,
        gegenpartei: "Hannah Weber",
        iban: "DE44500105175407324931",
        verwendungszweck: `Miete April ${jahr}`,
        duplikat_hash: `${jahr}-04-02|109000|DE44500105175407324931|Miete April ${jahr}#1`,
        status: "offen",
      },
      {
        id: 61,
        buchungstag: `${jahr}-04-03`,
        betrag_cent: -24900,
        gegenpartei: "Sanitär Becker GmbH",
        iban: "DE89370400440532013000",
        verwendungszweck: `Rechnung RE-${jahr}-0412`,
        duplikat_hash: "demo-hash-2",
        status: "offen",
      },
    ],
    buchungen: [
      // --- Laufendes Jahr: Lindenstraße 14 ---
      {
        id: 70,
        objekt_id: 1,
        einheit_id: 11,
        vertrag_id: 30,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Hannah & Lukas Weber",
        empfaenger_iban: null,
        verwendungszweck: `Miete Januar ${jahr}`,
        beschreibung: `Miete Januar ${jahr}`,
        zahlungsdatum: `${jahr}-01-03`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-01-31`,
        betrag_brutto_cent: 103000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 71,
        objekt_id: 1,
        einheit_id: 11,
        vertrag_id: 30,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Hannah & Lukas Weber",
        empfaenger_iban: null,
        verwendungszweck: `Miete Februar ${jahr}`,
        beschreibung: `Miete Februar ${jahr}`,
        zahlungsdatum: `${jahr}-02-03`,
        leistungszeitraum_von: `${jahr}-02-01`,
        leistungszeitraum_bis: `${jahr}-02-28`,
        betrag_brutto_cent: 103000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 72,
        objekt_id: 1,
        einheit_id: 11,
        vertrag_id: 30,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Hannah & Lukas Weber",
        empfaenger_iban: null,
        verwendungszweck: `Miete März ${jahr}`,
        beschreibung: `Miete März ${jahr}`,
        zahlungsdatum: `${jahr}-03-03`,
        leistungszeitraum_von: `${jahr}-03-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: 109000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 73,
        objekt_id: 1,
        einheit_id: 12,
        vertrag_id: 31,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "kaution",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Jonas Brenner",
        empfaenger_iban: null,
        verwendungszweck: "Kaution Rate 1",
        beschreibung: "Kaution 1. Rate (DG rechts)",
        zahlungsdatum: `${jahr}-02-15`,
        leistungszeitraum_von: null,
        leistungszeitraum_bis: null,
        betrag_brutto_cent: 60000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 74,
        objekt_id: 1,
        einheit_id: 12,
        vertrag_id: 31,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Jonas Brenner",
        empfaenger_iban: null,
        verwendungszweck: `Miete März ${jahr}`,
        beschreibung: `Miete März ${jahr} (Februar noch offen)`,
        zahlungsdatum: `${jahr}-03-02`,
        leistungszeitraum_von: `${jahr}-03-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: 67000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 75,
        objekt_id: 1,
        einheit_id: 11,
        vertrag_id: null,
        beleg_id: 50,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "offen",
        kostenart: "instandhaltung",
        aussteller: "Sanitär Becker GmbH",
        empfaenger_iban: "DE89370400440532013000",
        verwendungszweck: `RE-${jahr}-0412`,
        beschreibung: "Reparatur Eckventil & Armatur Küche OG links",
        zahlungsdatum: null,
        leistungszeitraum_von: `${jahr}-03-14`,
        leistungszeitraum_bis: `${jahr}-03-14`,
        betrag_brutto_cent: -24900,
        lohnanteil_35a_cent: 18500,
      },
      {
        id: 76,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "versicherung",
        aussteller: "Provinzial Gebäudeversicherung",
        empfaenger_iban: "DE27100777770209299700",
        verwendungszweck: `Police 88412-GW-${jahr}`,
        beschreibung: `Wohngebäudeversicherung ${jahr} (Lindenstraße 14)`,
        zahlungsdatum: `${jahr}-01-18`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-12-31`,
        betrag_brutto_cent: -98400,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 77,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "offen",
        kostenart: "schornsteinfeger",
        aussteller: "Bezirksschornsteinfeger K. Meier",
        empfaenger_iban: "DE12500105170648489890",
        verwendungszweck: `Kehrgebühr ${jahr}-118`,
        beschreibung: "Abgaswegeprüfung & Kehrung",
        zahlungsdatum: null,
        leistungszeitraum_von: `${jahr}-03-10`,
        leistungszeitraum_bis: `${jahr}-03-10`,
        betrag_brutto_cent: -11850,
        lohnanteil_35a_cent: 11850,
      },
      {
        id: 78,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Landeshauptstadt München Kassenamt",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `GST-MUC-Q1-${jahr}`,
        beschreibung: `Grundsteuer B Q1/${jahr}`,
        zahlungsdatum: `${jahr}-02-15`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: -24500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 79,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Landeshauptstadt München Kassenamt",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `GST-MUC-Q2-${jahr}`,
        beschreibung: `Grundsteuer B Q2/${jahr}`,
        zahlungsdatum: `${jahr}-05-15`,
        leistungszeitraum_von: `${jahr}-04-01`,
        leistungszeitraum_bis: `${jahr}-06-30`,
        betrag_brutto_cent: -24500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 80,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Landeshauptstadt München Kassenamt",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `GST-MUC-Q3-${jahr}`,
        beschreibung: `Grundsteuer B Q3/${jahr}`,
        zahlungsdatum: `${jahr}-08-15`,
        leistungszeitraum_von: `${jahr}-07-01`,
        leistungszeitraum_bis: `${jahr}-09-30`,
        betrag_brutto_cent: -24500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 81,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Landeshauptstadt München Kassenamt",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `GST-MUC-Q4-${jahr}`,
        beschreibung: `Grundsteuer B Q4/${jahr}`,
        zahlungsdatum: `${jahr}-11-15`,
        leistungszeitraum_von: `${jahr}-10-01`,
        leistungszeitraum_bis: `${jahr}-12-31`,
        betrag_brutto_cent: -24500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 82,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "wasser_abwasser",
        aussteller: "Stadtwerke München",
        empfaenger_iban: "DE02701500000000554411",
        verwendungszweck: `SWM-WASSER-${jahr}`,
        beschreibung: `Wasser & Abwasser ${jahr}`,
        zahlungsdatum: `${jahr}-07-10`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-12-31`,
        betrag_brutto_cent: -74000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 83,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "heizung_warmwasser",
        aussteller: "Stadtwerke München",
        empfaenger_iban: "DE02701500000000554411",
        verwendungszweck: `SWM-GAS-${jahr}`,
        beschreibung: `Gas-Heizkosten ${jahr}`,
        zahlungsdatum: `${jahr}-11-20`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-12-31`,
        betrag_brutto_cent: -189000,
        lohnanteil_35a_cent: 0,
      },
      // --- Laufendes Jahr: Sonnenhang 5 ---
      {
        id: 90,
        objekt_id: 2,
        einheit_id: 13,
        vertrag_id: 32,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Miriam & Daniel König",
        empfaenger_iban: null,
        verwendungszweck: `Miete Januar ${jahr}`,
        beschreibung: `Miete Januar ${jahr}`,
        zahlungsdatum: `${jahr}-01-03`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-01-31`,
        betrag_brutto_cent: 116000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 91,
        objekt_id: 2,
        einheit_id: 13,
        vertrag_id: 32,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Miriam & Daniel König",
        empfaenger_iban: null,
        verwendungszweck: `Miete Februar ${jahr}`,
        beschreibung: `Miete Februar ${jahr}`,
        zahlungsdatum: `${jahr}-02-03`,
        leistungszeitraum_von: `${jahr}-02-01`,
        leistungszeitraum_bis: `${jahr}-02-28`,
        betrag_brutto_cent: 116000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 92,
        objekt_id: 2,
        einheit_id: 13,
        vertrag_id: 32,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Miriam & Daniel König",
        empfaenger_iban: null,
        verwendungszweck: `Miete März ${jahr}`,
        beschreibung: `Miete März ${jahr}`,
        zahlungsdatum: `${jahr}-03-03`,
        leistungszeitraum_von: `${jahr}-03-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: 116000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 93,
        objekt_id: 2,
        einheit_id: 14,
        vertrag_id: 33,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Sophie Kramer",
        empfaenger_iban: null,
        verwendungszweck: `Miete Januar ${jahr}`,
        beschreibung: `Miete Januar ${jahr}`,
        zahlungsdatum: `${jahr}-01-03`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-01-31`,
        betrag_brutto_cent: 85000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 94,
        objekt_id: 2,
        einheit_id: 14,
        vertrag_id: 33,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Sophie Kramer",
        empfaenger_iban: null,
        verwendungszweck: `Miete Februar ${jahr}`,
        beschreibung: `Miete Februar ${jahr}`,
        zahlungsdatum: `${jahr}-02-03`,
        leistungszeitraum_von: `${jahr}-02-01`,
        leistungszeitraum_bis: `${jahr}-02-28`,
        betrag_brutto_cent: 85000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 95,
        objekt_id: 2,
        einheit_id: 14,
        vertrag_id: 33,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Sophie Kramer",
        empfaenger_iban: null,
        verwendungszweck: `Miete März ${jahr}`,
        beschreibung: `Miete März ${jahr}`,
        zahlungsdatum: `${jahr}-03-03`,
        leistungszeitraum_von: `${jahr}-03-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: 85000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 96,
        objekt_id: 2,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "versicherung",
        aussteller: "Allianz Gebäudeversicherung",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `POL-KE-${jahr}`,
        beschreibung: `Gebäudeversicherung ${jahr} (Sonnenhang 5)`,
        zahlungsdatum: `${jahr}-01-22`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-12-31`,
        betrag_brutto_cent: -86000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 97,
        objekt_id: 2,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "heizung_warmwasser",
        aussteller: "Allgäuer Überlandwerk GmbH",
        empfaenger_iban: "DE44733500000001234567",
        verwendungszweck: `FW-KE-${jahr}`,
        beschreibung: `Fernwärme ${jahr} (Sonnenhang 5)`,
        zahlungsdatum: `${jahr}-11-25`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-12-31`,
        betrag_brutto_cent: -165000,
        lohnanteil_35a_cent: 0,
      },
      // --- Laufendes Jahr: Musterweg 12 (bewusst unvollständig vs. Vorjahr!) ---
      {
        id: 100,
        objekt_id: 3,
        einheit_id: 15,
        vertrag_id: 34,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Thomas & Katrin Maier",
        empfaenger_iban: null,
        verwendungszweck: `Miete Januar ${jahr}`,
        beschreibung: `Miete Januar ${jahr}`,
        zahlungsdatum: `${jahr}-01-03`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-01-31`,
        betrag_brutto_cent: 138000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 101,
        objekt_id: 3,
        einheit_id: 15,
        vertrag_id: 34,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Thomas & Katrin Maier",
        empfaenger_iban: null,
        verwendungszweck: `Miete Februar ${jahr}`,
        beschreibung: `Miete Februar ${jahr}`,
        zahlungsdatum: `${jahr}-02-03`,
        leistungszeitraum_von: `${jahr}-02-01`,
        leistungszeitraum_bis: `${jahr}-02-28`,
        betrag_brutto_cent: 138000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 102,
        objekt_id: 3,
        einheit_id: 15,
        vertrag_id: 34,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Thomas & Katrin Maier",
        empfaenger_iban: null,
        verwendungszweck: `Miete März ${jahr}`,
        beschreibung: `Miete März ${jahr}`,
        zahlungsdatum: `${jahr}-03-03`,
        leistungszeitraum_von: `${jahr}-03-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: 138000,
        lohnanteil_35a_cent: 0,
      },
      // Musterweg 12 in jahr: versicherung weggelassen, grundsteuer nur 2 von 4 Quartalen bezahlt
      {
        id: 103,
        objekt_id: 3,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Gemeinde Musterstadt",
        empfaenger_iban: "DE18733699200001002003",
        verwendungszweck: `GST-AL-Q1-${jahr}`,
        beschreibung: `Grundsteuer B Q1/${jahr} (Musterweg 12)`,
        zahlungsdatum: `${jahr}-02-15`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: -18500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 104,
        objekt_id: 3,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Gemeinde Musterstadt",
        empfaenger_iban: "DE18733699200001002003",
        verwendungszweck: `GST-AL-Q2-${jahr}`,
        beschreibung: `Grundsteuer B Q2/${jahr} (Musterweg 12)`,
        zahlungsdatum: `${jahr}-05-15`,
        leistungszeitraum_von: `${jahr}-04-01`,
        leistungszeitraum_bis: `${jahr}-06-30`,
        betrag_brutto_cent: -18500,
        lohnanteil_35a_cent: 0,
      },
      // --- Laufendes Jahr: Gartenweg 8 ---
      {
        id: 110,
        objekt_id: 4,
        einheit_id: 17,
        vertrag_id: 35,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Dr. Sabine Hofmann",
        empfaenger_iban: null,
        verwendungszweck: `Miete Januar ${jahr}`,
        beschreibung: `Miete Januar ${jahr}`,
        zahlungsdatum: `${jahr}-01-03`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-01-31`,
        betrag_brutto_cent: 154000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 111,
        objekt_id: 4,
        einheit_id: 17,
        vertrag_id: 35,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Dr. Sabine Hofmann",
        empfaenger_iban: null,
        verwendungszweck: `Miete Februar ${jahr}`,
        beschreibung: `Miete Februar ${jahr}`,
        zahlungsdatum: `${jahr}-02-03`,
        leistungszeitraum_von: `${jahr}-02-01`,
        leistungszeitraum_bis: `${jahr}-02-28`,
        betrag_brutto_cent: 154000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 112,
        objekt_id: 4,
        einheit_id: 17,
        vertrag_id: 35,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "miete_ist",
        zahlungsstatus: "bezahlt",
        kostenart: null,
        aussteller: "Dr. Sabine Hofmann",
        empfaenger_iban: null,
        verwendungszweck: `Miete März ${jahr}`,
        beschreibung: `Miete März ${jahr}`,
        zahlungsdatum: `${jahr}-03-03`,
        leistungszeitraum_von: `${jahr}-03-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: 154000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 113,
        objekt_id: 4,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "heizung_warmwasser",
        aussteller: "SchwabenEnergie Pellets GmbH",
        empfaenger_iban: "DE55720500000009182736",
        verwendungszweck: `PEL-AUX-${jahr}`,
        beschreibung: `Holzpellets Lieferung ${jahr} (Gartenweg 8)`,
        zahlungsdatum: `${jahr}-10-15`,
        leistungszeitraum_von: `${jahr}-01-01`,
        leistungszeitraum_bis: `${jahr}-12-31`,
        betrag_brutto_cent: -149000,
        lohnanteil_35a_cent: 0,
      },
      // --- Vorjahr (jahr - 1): Mieteinnahmen & Ausgaben über alle 4 Objekte ---
      ...weberVorjahrBuchungen,
      ...koenigVorjahrBuchungen,
      ...kramerVorjahrBuchungen,
      ...maierVorjahrBuchungen,
      ...hofmannVorjahrBuchungen,
      {
        id: 130,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "versicherung",
        aussteller: "Provinzial Gebäudeversicherung",
        empfaenger_iban: "DE27100777770209299700",
        verwendungszweck: `Police 88412-GW-${vorjahr}`,
        beschreibung: `Wohngebäudeversicherung ${vorjahr} (Lindenstraße 14)`,
        zahlungsdatum: `${vorjahr}-01-18`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -96000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 131,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Landeshauptstadt München Kassenamt",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `GST-MUC-Q1-${vorjahr}`,
        beschreibung: `Grundsteuer B Q1/${vorjahr}`,
        zahlungsdatum: `${vorjahr}-02-15`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-03-31`,
        betrag_brutto_cent: -24500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 132,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Landeshauptstadt München Kassenamt",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `GST-MUC-Q2-${vorjahr}`,
        beschreibung: `Grundsteuer B Q2/${vorjahr}`,
        zahlungsdatum: `${vorjahr}-05-15`,
        leistungszeitraum_von: `${vorjahr}-04-01`,
        leistungszeitraum_bis: `${vorjahr}-06-30`,
        betrag_brutto_cent: -24500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 133,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Landeshauptstadt München Kassenamt",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `GST-MUC-Q3-${vorjahr}`,
        beschreibung: `Grundsteuer B Q3/${vorjahr}`,
        zahlungsdatum: `${vorjahr}-08-15`,
        leistungszeitraum_von: `${vorjahr}-07-01`,
        leistungszeitraum_bis: `${vorjahr}-09-30`,
        betrag_brutto_cent: -24500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 134,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Landeshauptstadt München Kassenamt",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `GST-MUC-Q4-${vorjahr}`,
        beschreibung: `Grundsteuer B Q4/${vorjahr}`,
        zahlungsdatum: `${vorjahr}-11-15`,
        leistungszeitraum_von: `${vorjahr}-10-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -24500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 135,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "wasser_abwasser",
        aussteller: "Stadtwerke München",
        empfaenger_iban: "DE02701500000000554411",
        verwendungszweck: `SWM-WASSER-${vorjahr}`,
        beschreibung: `Wasser & Abwasser ${vorjahr}`,
        zahlungsdatum: `${vorjahr}-07-10`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -72000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 136,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "heizung_warmwasser",
        aussteller: "Stadtwerke München",
        empfaenger_iban: "DE02701500000000554411",
        verwendungszweck: `SWM-GAS-${vorjahr}`,
        beschreibung: `Gas-Heizkosten ${vorjahr}`,
        zahlungsdatum: `${vorjahr}-11-20`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -184000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 140,
        objekt_id: 2,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "versicherung",
        aussteller: "Allianz Gebäudeversicherung",
        empfaenger_iban: "DE02500105170137075030",
        verwendungszweck: `POL-KE-${vorjahr}`,
        beschreibung: `Gebäudeversicherung ${vorjahr} (Sonnenhang 5)`,
        zahlungsdatum: `${vorjahr}-01-22`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -84000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 141,
        objekt_id: 2,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "heizung_warmwasser",
        aussteller: "Allgäuer Überlandwerk GmbH",
        empfaenger_iban: "DE44733500000001234567",
        verwendungszweck: `FW-KE-${vorjahr}`,
        beschreibung: `Fernwärme ${vorjahr} (Sonnenhang 5)`,
        zahlungsdatum: `${vorjahr}-11-25`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -162000,
        lohnanteil_35a_cent: 0,
      },
      // Musterweg 12 Vorjahr: 1x versicherung + 4x grundsteuer (für Vorjahres-Vollständigkeitsprüfung)
      {
        id: 150,
        objekt_id: 3,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "versicherung",
        aussteller: "Bayerische Hausbesitzer Versicherung",
        empfaenger_iban: "DE27100777770209299700",
        verwendungszweck: `POL-AL-${vorjahr}`,
        beschreibung: `Wohngebäudeversicherung ${vorjahr} (Musterweg 12)`,
        zahlungsdatum: `${vorjahr}-01-20`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -78000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 151,
        objekt_id: 3,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Gemeinde Musterstadt",
        empfaenger_iban: "DE18733699200001002003",
        verwendungszweck: `GST-AL-Q1-${vorjahr}`,
        beschreibung: `Grundsteuer B Q1/${vorjahr} (Musterweg 12)`,
        zahlungsdatum: `${vorjahr}-02-15`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-03-31`,
        betrag_brutto_cent: -18500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 152,
        objekt_id: 3,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Gemeinde Musterstadt",
        empfaenger_iban: "DE18733699200001002003",
        verwendungszweck: `GST-AL-Q2-${vorjahr}`,
        beschreibung: `Grundsteuer B Q2/${vorjahr} (Musterweg 12)`,
        zahlungsdatum: `${vorjahr}-05-15`,
        leistungszeitraum_von: `${vorjahr}-04-01`,
        leistungszeitraum_bis: `${vorjahr}-06-30`,
        betrag_brutto_cent: -18500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 153,
        objekt_id: 3,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Gemeinde Musterstadt",
        empfaenger_iban: "DE18733699200001002003",
        verwendungszweck: `GST-AL-Q3-${vorjahr}`,
        beschreibung: `Grundsteuer B Q3/${vorjahr} (Musterweg 12)`,
        zahlungsdatum: `${vorjahr}-08-15`,
        leistungszeitraum_von: `${vorjahr}-07-01`,
        leistungszeitraum_bis: `${vorjahr}-09-30`,
        betrag_brutto_cent: -18500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 154,
        objekt_id: 3,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "grundsteuer",
        aussteller: "Gemeinde Musterstadt",
        empfaenger_iban: "DE18733699200001002003",
        verwendungszweck: `GST-AL-Q4-${vorjahr}`,
        beschreibung: `Grundsteuer B Q4/${vorjahr} (Musterweg 12)`,
        zahlungsdatum: `${vorjahr}-11-15`,
        leistungszeitraum_von: `${vorjahr}-10-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -18500,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 160,
        objekt_id: 4,
        einheit_id: null,
        vertrag_id: null,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "heizung_warmwasser",
        aussteller: "SchwabenEnergie Pellets GmbH",
        empfaenger_iban: "DE55720500000009182736",
        verwendungszweck: `PEL-AUX-${vorjahr}`,
        beschreibung: `Holzpellets Lieferung ${vorjahr} (Gartenweg 8)`,
        zahlungsdatum: `${vorjahr}-10-15`,
        leistungszeitraum_von: `${vorjahr}-01-01`,
        leistungszeitraum_bis: `${vorjahr}-12-31`,
        betrag_brutto_cent: -145000,
        lohnanteil_35a_cent: 0,
      },
    ],
    darlehen: [
      {
        id: 90,
        bezeichnung: "Sparkasse Allgäu – Lindenstraße 14",
        bank: "Sparkasse Allgäu",
        darlehensnummer: "482-901442",
        typ: "annuitaet",
        ursprungsbetrag_cent: 32_000_000,
        zinssatz_bp: 245,
        rate_cent: 132_000,
        zahlungsrhythmus: "monatlich",
        stichtag: "2025-12-31",
        restschuld_stichtag_cent: 25_400_000,
        zinsbindung_ende: "2029-05-31",
        sondertilgung_jahr_cent: 0,
        verwendungszweck: "Erwerb & Modernisierung Lindenstraße 14",
        status: "aktiv",
        notizen: "Abschlussjahr 2019 · Sondertilgungsrecht 5 % p. a.",
        objekte: [
          {
            objekt_id: 1,
            objekt_bezeichnung: "Lindenstraße 14",
            anteil_prozent: 100,
          },
        ],
        staende: [
          {
            id: 900,
            darlehen_id: 90,
            stichtag: `${vorjahr}-12-31`,
            restschuld_cent: 25_400_000,
            zinsen_jahr_cent: 641_200,
            tilgung_jahr_cent: 942_800,
            notiz: `Jahreskontoauszug ${vorjahr}`,
          },
        ],
      },
      {
        id: 91,
        bezeichnung: "VR Bank Augsburg-Ostallgäu – Sonnenhang 5",
        bank: "VR Bank Augsburg-Ostallgäu",
        darlehensnummer: "720-551820",
        typ: "annuitaet",
        ursprungsbetrag_cent: 24_000_000,
        zinssatz_bp: 185,
        rate_cent: 97_000,
        zahlungsrhythmus: "monatlich",
        stichtag: "2025-12-31",
        restschuld_stichtag_cent: 18_600_000,
        zinsbindung_ende: "2027-07-31",
        sondertilgung_jahr_cent: 0,
        verwendungszweck: "Finanzierung Sonnenhang 5",
        status: "aktiv",
        notizen: "Zinsbindung läuft am 31.07.2027 aus — Anschlussfinanzierung prüfen",
        objekte: [
          {
            objekt_id: 2,
            objekt_bezeichnung: "Sonnenhang 5",
            anteil_prozent: 100,
          },
        ],
        staende: [
          {
            id: 901,
            darlehen_id: 91,
            stichtag: `${vorjahr}-12-31`,
            restschuld_cent: 18_600_000,
            zinsen_jahr_cent: 358_000,
            tilgung_jahr_cent: 806_000,
            notiz: `Jahreskontoauszug ${vorjahr}`,
          },
        ],
      },
      {
        id: 92,
        bezeichnung: "KfW 261 Energetische Sanierung",
        bank: "KfW",
        darlehensnummer: "KFW-261-88912",
        typ: "annuitaet",
        ursprungsbetrag_cent: 6_500_000,
        zinssatz_bp: 125,
        rate_cent: 28_438,
        zahlungsrhythmus: "monatlich",
        stichtag: "2025-12-31",
        restschuld_stichtag_cent: 5_100_000,
        zinsbindung_ende: "2031-12-31",
        sondertilgung_jahr_cent: 0,
        verwendungszweck: "Effizienzhaus & Wärmepumpe Musterweg 12",
        status: "aktiv",
        notizen: "KfW-Förderdarlehen Effizienzhaus",
        objekte: [
          {
            objekt_id: 3,
            objekt_bezeichnung: "Musterweg 12",
            anteil_prozent: 100,
          },
        ],
        staende: [
          {
            id: 902,
            darlehen_id: 92,
            stichtag: `${vorjahr}-12-31`,
            restschuld_cent: 5_100_000,
            zinsen_jahr_cent: 66_200,
            tilgung_jahr_cent: 275_056,
            notiz: `Jahreskontoauszug ${vorjahr}`,
          },
        ],
      },
      {
        id: 93,
        bezeichnung: "ING Modernisierung",
        bank: "ING",
        darlehensnummer: "ING-440219",
        typ: "annuitaet",
        ursprungsbetrag_cent: 3_500_000,
        zinssatz_bp: 360,
        rate_cent: 65_000,
        zahlungsrhythmus: "monatlich",
        stichtag: "2025-12-31",
        restschuld_stichtag_cent: 0,
        zinsbindung_ende: null,
        sondertilgung_jahr_cent: 0,
        verwendungszweck: "Heizungssanierung Gartenweg 8",
        status: "abgeloest",
        notizen: "Vollständig getilgt und abgelöst",
        objekte: [
          {
            objekt_id: 4,
            objekt_bezeichnung: "Gartenweg 8",
            anteil_prozent: 100,
          },
        ],
        staende: [
          {
            id: 903,
            darlehen_id: 93,
            stichtag: `${vorjahr}-12-31`,
            restschuld_cent: 0,
            zinsen_jahr_cent: 14_200,
            tilgung_jahr_cent: 420_000,
            notiz: `Schlussabrechnung ${vorjahr}`,
          },
        ],
      },
    ],
    zaehler: [
      {
        id: 100,
        objekt_id: 1,
        einheit_id: 11,
        art: "kaltwasser",
        zaehlernummer: "KW-88412-OG",
        bezeichnung: "Kaltwasser Küche/Bad OG links",
        einheit_label: "m³",
        eichfrist_bis: `${jahr + 2}-12-31`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
      {
        id: 101,
        objekt_id: 1,
        einheit_id: 11,
        art: "warmwasser",
        zaehlernummer: "WW-88413-OG",
        bezeichnung: "Warmwasser OG links",
        einheit_label: "m³",
        eichfrist_bis: `${jahr}-09-30`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
      {
        id: 102,
        objekt_id: 1,
        einheit_id: null,
        art: "strom_allgemein",
        zaehlernummer: "1ISK004829104",
        bezeichnung: "Allgemeinstrom Treppenhaus & Heizung",
        einheit_label: "kWh",
        eichfrist_bis: `${jahr + 5}-12-31`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
      {
        id: 103,
        objekt_id: 1,
        einheit_id: null,
        art: "gas",
        zaehlernummer: "GAS-MUC-77102",
        bezeichnung: "Hauptgaszähler Brennwertkessel",
        einheit_label: "kWh",
        eichfrist_bis: `${jahr + 4}-12-31`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
      {
        id: 104,
        objekt_id: 2,
        einheit_id: 13,
        art: "heizung",
        zaehlernummer: "WMZ-KE-3011",
        bezeichnung: "Wärmemengenzähler EG",
        einheit_label: "kWh",
        eichfrist_bis: `${jahr + 3}-12-31`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
      {
        id: 105,
        objekt_id: 2,
        einheit_id: 14,
        art: "kaltwasser",
        zaehlernummer: "KW-KE-3012",
        bezeichnung: "Kaltwasser OG",
        einheit_label: "m³",
        eichfrist_bis: `${jahr + 1}-12-31`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
      {
        id: 106,
        objekt_id: 3,
        einheit_id: null,
        art: "strom_allgemein",
        zaehlernummer: "1EMH009124410",
        bezeichnung: "Wärmepumpen- & Allgemeinstrom",
        einheit_label: "kWh",
        eichfrist_bis: `${jahr + 6}-12-31`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
      {
        id: 107,
        objekt_id: 3,
        einheit_id: 15,
        art: "kaltwasser",
        zaehlernummer: "KW-AL-5501",
        bezeichnung: "Kaltwasser EG Gartenwohnung",
        einheit_label: "m³",
        eichfrist_bis: `${jahr + 4}-12-31`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
      {
        id: 108,
        objekt_id: 4,
        einheit_id: 17,
        art: "heizung",
        zaehlernummer: "WMZ-AUX-9011",
        bezeichnung: "Wärmemengenzähler Pelletheizung",
        einheit_label: "kWh",
        eichfrist_bis: `${jahr + 2}-12-31`,
        aktiv: true,
        ersetzt_durch_id: null,
      },
    ],
    zaehlerstaende: [
      { id: 1001, zaehler_id: 100, datum: `${vorjahr}-01-01`, stand_tausendstel: 120000, anlass: "jahresablesung", notiz: null },
      { id: 1002, zaehler_id: 100, datum: `${vorjahr}-12-31`, stand_tausendstel: 178000, anlass: "jahresablesung", notiz: null },
      { id: 1003, zaehler_id: 100, datum: `${jahr}-03-31`, stand_tausendstel: 194500, anlass: "zwischenstand", notiz: null },
      { id: 1004, zaehler_id: 101, datum: `${vorjahr}-01-01`, stand_tausendstel: 55000, anlass: "jahresablesung", notiz: null },
      { id: 1005, zaehler_id: 101, datum: `${vorjahr}-12-31`, stand_tausendstel: 79000, anlass: "jahresablesung", notiz: null },
      { id: 1006, zaehler_id: 101, datum: `${jahr}-03-31`, stand_tausendstel: 85200, anlass: "zwischenstand", notiz: null },
      { id: 1007, zaehler_id: 102, datum: `${vorjahr}-01-01`, stand_tausendstel: 1420000, anlass: "jahresablesung", notiz: null },
      { id: 1008, zaehler_id: 102, datum: `${vorjahr}-12-31`, stand_tausendstel: 1890000, anlass: "jahresablesung", notiz: null },
      { id: 1009, zaehler_id: 102, datum: `${jahr}-03-31`, stand_tausendstel: 2015000, anlass: "zwischenstand", notiz: null },
      { id: 1010, zaehler_id: 103, datum: `${vorjahr}-01-01`, stand_tausendstel: 41200000, anlass: "jahresablesung", notiz: null },
      { id: 1011, zaehler_id: 103, datum: `${vorjahr}-12-31`, stand_tausendstel: 59800000, anlass: "jahresablesung", notiz: null },
      { id: 1012, zaehler_id: 103, datum: `${jahr}-11-30`, stand_tausendstel: 74900000, anlass: "zwischenstand", notiz: null },
      { id: 1013, zaehler_id: 104, datum: `${vorjahr}-01-01`, stand_tausendstel: 12400000, anlass: "jahresablesung", notiz: null },
      { id: 1014, zaehler_id: 104, datum: `${vorjahr}-12-31`, stand_tausendstel: 18900000, anlass: "jahresablesung", notiz: null },
      { id: 1015, zaehler_id: 104, datum: `${jahr}-12-01`, stand_tausendstel: 24800000, anlass: "jahresablesung", notiz: null },
      { id: 1016, zaehler_id: 105, datum: `${vorjahr}-01-01`, stand_tausendstel: 31000, anlass: "jahresablesung", notiz: null },
      { id: 1017, zaehler_id: 105, datum: `${vorjahr}-12-31`, stand_tausendstel: 68000, anlass: "jahresablesung", notiz: null },
      { id: 1018, zaehler_id: 105, datum: `${jahr}-12-01`, stand_tausendstel: 102500, anlass: "jahresablesung", notiz: null },
      { id: 1019, zaehler_id: 106, datum: `${vorjahr}-01-01`, stand_tausendstel: 9800000, anlass: "jahresablesung", notiz: null },
      { id: 1020, zaehler_id: 106, datum: `${vorjahr}-12-31`, stand_tausendstel: 13400000, anlass: "jahresablesung", notiz: null },
      { id: 1021, zaehler_id: 106, datum: `${jahr}-12-01`, stand_tausendstel: 16750000, anlass: "jahresablesung", notiz: null },
      { id: 1022, zaehler_id: 107, datum: `${vorjahr}-01-01`, stand_tausendstel: 84000, anlass: "jahresablesung", notiz: null },
      { id: 1023, zaehler_id: 107, datum: `${vorjahr}-12-31`, stand_tausendstel: 162000, anlass: "jahresablesung", notiz: null },
      { id: 1024, zaehler_id: 107, datum: `${jahr}-12-01`, stand_tausendstel: 235000, anlass: "jahresablesung", notiz: null },
      { id: 1025, zaehler_id: 108, datum: `${vorjahr}-01-01`, stand_tausendstel: 21500000, anlass: "jahresablesung", notiz: null },
      { id: 1026, zaehler_id: 108, datum: `${vorjahr}-12-31`, stand_tausendstel: 31200000, anlass: "jahresablesung", notiz: null },
      { id: 1027, zaehler_id: 108, datum: `${jahr}-12-01`, stand_tausendstel: 40100000, anlass: "jahresablesung", notiz: null },
    ],
    nkUmlageschluessel: [],
    nkDirektzuordnungen: [],
    nkAbrechnungen: {
      [`1|${vorjahr}-01-01|${vorjahr}-12-31`]: {
        id: 110,
        status: "abgeschlossen",
        abgeschlossen_am: `${jahr}-03-15`,
      },
      [`2|${vorjahr}-01-01|${vorjahr}-12-31`]: {
        id: 111,
        status: "entwurf",
        abgeschlossen_am: null,
      },
    },
  };

  // Der bearbeitbare Entwurf ist zunächst ausdrücklich nicht für Inserate freigegeben.
  const original = demoStore.medien.find(m => m.id === 80)!;
  demoStore.medien.push({
    ...original, id: 85, titel: muster.titel, kategorie: "grundriss_inserat",
    sortierung: 3, original_dateiname: "og-links-entwurf.png",
    groesse_bytes: 46248, sha256: "bd0205925a654efe08a953a0893757d8b4bf32641b6daa808a197dc4c489ffcd",
    datei_relativ: "medien/lindenstrasse-14/og-links-entwurf.png",
  });
  const datei = {
    medium_id: 85, dateiname: "og-links-entwurf.png", mime_type: "image/png",
    base64_daten: musterPng.split(",")[1],
  };
  demoStore.medienDateien[85] = datei;
  demoEntwuerfe.set(datei, muster as GrundrissPlan);
  demoBestaende.set(pfadKey, demoStore);

  // Das erste Quartal zeigt den Einzug im Februar und die Mieterhöhung im März.
  // Ab April laufen die März-Konditionen bis zum heutigen Stichtag weiter.
  const [, monatHeute, tagHeute] = parseIsoDateParts(heuteIso);
  const maerz = demoStore.buchungen.filter((b) =>
    b.buchungsart === "miete_ist" && b.zahlungsdatum?.startsWith(`${jahr}-03-`),
  );
  for (let monat = 4; monat <= monatHeute; monat++) {
    const ym = `${jahr}-${String(monat).padStart(2, "0")}`;
    for (const vorlage of maerz) {
      // Webers Aprilmiete steht bereits als offener Bankumsatz zum Abgleich bereit.
      if (monat === 4 && vorlage.vertrag_id === 30) continue;
      const tag = Math.min(2 + vorlage.id % 3, monat === monatHeute ? tagHeute : 4);
      const teilzahlung = monat === monatHeute && vorlage.vertrag_id === 31;
      const guthaben = monat === monatHeute && vorlage.vertrag_id === 32;
      const zweck = `Miete ${MONATSNAMEN[monat - 1]} ${jahr}`;
      demoStore.buchungen.push({
        ...vorlage,
        id: nextDemoId(),
        bankumsatz_id: null,
        beleg_id: null,
        verwendungszweck: zweck,
        beschreibung: zweck + (teilzahlung ? " (Teilzahlung)" : guthaben ? " (50 € zu viel)" : ""),
        zahlungsdatum: `${ym}-${String(tag).padStart(2, "0")}`,
        leistungszeitraum_von: `${ym}-01`,
        leistungszeitraum_bis: `${ym}-${getDaysInMonth(jahr, monat - 1)}`,
        betrag_brutto_cent: vorlage.betrag_brutto_cent + (teilzahlung ? -20_000 : guthaben ? 5_000 : 0),
      });
    }
  }
}

function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

function parseIsoDateParts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map((n) => Number.parseInt(n, 10));
  return [y, m, d];
}

const MONATSNAMEN = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

function computeDemoMietkonto(
  vertragId: number,
  bisDatum?: string | null,
): MietkontoUebersicht {
  const vertrag = demoStore.vertraege.find((v) => v.id === vertragId);
  if (!vertrag) throw new Error(`Vertrag ${vertragId} nicht gefunden`);
  const einheit = demoStore.einheiten.find((e) => e.id === vertrag.einheit_id);
  const objekt = einheit
    ? demoStore.objekte.find((o) => o.id === einheit.objekt_id)
    : undefined;

  const startIso =
    vertrag.mietkonto_ab > vertrag.vertragsbeginn
      ? vertrag.mietkonto_ab
      : vertrag.vertragsbeginn;
  const heuteIso = bisDatum ?? getHeuteIso();
  const [hy, hm] = parseIsoDateParts(heuteIso);
  const bisMonatsendeIso = `${hy}-${String(hm).padStart(2, "0")}-${String(getDaysInMonth(hy, hm - 1)).padStart(2, "0")}`;
  const zahlungenBis = bisDatum ?? bisMonatsendeIso;
  const endeIso =
    vertrag.vertragsende && vertrag.vertragsende < bisMonatsendeIso
      ? vertrag.vertragsende
      : bisMonatsendeIso;

  const konditionen = demoStore.mietkonditionen
    .filter((k) => k.vertrag_id === vertragId)
    .sort((a, b) => a.gueltig_ab.localeCompare(b.gueltig_ab));

  const monate: MietkontoMonat[] = [];
  let laufenderSaldo = vertrag.startsaldo_cent;
  let summeSoll = 0;
  let summeIst = 0;

  const eingang = new Map<string, number>();
  for (const b of demoStore.buchungen) {
    if (b.vertrag_id !== vertragId || b.buchungsart !== "miete_ist" ||
        b.zahlungsstatus !== "bezahlt" || !b.zahlungsdatum ||
        b.zahlungsdatum < vertrag.mietkonto_ab || b.zahlungsdatum > zahlungenBis) continue;
    const monat = b.zahlungsdatum.slice(0, 7);
    eingang.set(monat, (eingang.get(monat) ?? 0) + b.betrag_brutto_cent);
  }

  // Nachzahlungen nach Auszug zählen weiter, ohne zusätzliches Soll.
  const monateMitUmsatz = new Set(eingang.keys());
  let [jahr, monat] = parseIsoDateParts(startIso);
  while (startIso <= endeIso) {
    const key = String(jahr) + "-" + String(monat).padStart(2, "0");
    if (key > endeIso.slice(0, 7)) break;
    monateMitUmsatz.add(key);
    if (++monat > 12) { monat = 1; jahr++; }
  }

  for (const monthKey of [...monateMitUmsatz].sort()) {
    const [y, m] = monthKey.split("-").map(Number);
    const tageImMonat = getDaysInMonth(y, m - 1);
    const monthStart = `${monthKey}-01`;
    const monthEnd = `${monthKey}-${String(tageImMonat).padStart(2, "0")}`;

    const effStart = startIso > monthStart ? startIso : monthStart;
    const effEnd = endeIso < monthEnd ? endeIso : monthEnd;

    let sollKalt = 0;
    let sollNk = 0;
    let aktiveTage = 0;

    if (effStart <= effEnd) {
      const startDay = parseIsoDateParts(effStart)[2];
      const endDay = parseIsoDateParts(effEnd)[2];
      for (let day = startDay; day <= endDay; day++) {
        aktiveTage += 1;
        const dayIso = `${monthKey}-${String(day).padStart(2, "0")}`;
        let aktivKond: Mietkondition | undefined;
        for (const k of konditionen) {
          if (k.gueltig_ab <= dayIso) aktivKond = k;
        }
        if (aktivKond) {
          sollKalt += aktivKond.kaltmiete_cent;
          sollNk += aktivKond.nk_vorauszahlung_cent;
        }
      }
      // Taggenaue Ganzzahlrundung nach echten Monatstagen
      sollKalt = Math.round(sollKalt / tageImMonat);
      sollNk = Math.round(sollNk / tageImMonat);
    }

    const sollGesamt = sollKalt + sollNk;
    const istBezahlt = eingang.get(monthKey) ?? 0;
    const diff = istBezahlt - sollGesamt;
    laufenderSaldo += diff;
    summeSoll += sollGesamt;
    summeIst += istBezahlt;

    monate.push({
      monat: monthKey,
      bezeichnung: `${MONATSNAMEN[m - 1]} ${y}`,
      tage_im_monat: tageImMonat,
      aktive_tage: aktiveTage,
      ist_teilmonat: (aktiveTage > 0 && aktiveTage < tageImMonat) ||
        konditionen.some(k => k.gueltig_ab > effStart && k.gueltig_ab <= effEnd),
      soll_kaltmiete_cent: sollKalt,
      soll_nk_cent: sollNk,
      soll_gesamt_cent: sollGesamt,
      ist_bezahlt_cent: istBezahlt,
      monatsdifferenz_cent: diff,
      laufender_saldo_cent: laufenderSaldo,
    });
  }

  const kautionBuchungen = demoStore.buchungen
    .filter(
      (b) =>
        b.vertrag_id === vertragId &&
        b.buchungsart === "kaution" &&
        b.zahlungsstatus === "bezahlt" && b.zahlungsdatum !== null &&
        b.zahlungsdatum >= vertrag.mietkonto_ab && b.zahlungsdatum <= zahlungenBis,
    )
    .reduce((acc, b) => acc + b.betrag_brutto_cent, 0);

  const kautionGesamt = vertrag.kaution_erhalten_cent + kautionBuchungen;
  const nkVorjahr = demoStore.buchungen.filter(
    (b) =>
      b.vertrag_id === vertragId && b.buchungsart === "nk_abrechnung_vorjahr" &&
      (b.zahlungsdatum ?? b.leistungszeitraum_von ?? "") <= zahlungenBis,
  );

  return {
    vertrag,
    einheit_bezeichnung: einheit?.bezeichnung ?? "Unbekannte Einheit",
    objekt_bezeichnung: objekt?.bezeichnung ?? "Unbekanntes Objekt",
    mietkonto_ab: vertrag.mietkonto_ab,
    bis_datum: zahlungenBis,
    startsaldo_cent: vertrag.startsaldo_cent,
    summe_soll_cent: summeSoll,
    summe_ist_cent: summeIst,
    aktueller_saldo_cent: laufenderSaldo,
    monate,
    kaution_soll_cent: vertrag.kaution_soll_cent,
    kaution_vor_stichtag_cent: vertrag.kaution_erhalten_cent,
    kaution_buchungen_cent: kautionBuchungen,
    kaution_erhalten_gesamt_cent: kautionGesamt,
    kaution_offen_cent: vertrag.kaution_soll_cent - kautionGesamt,
    nk_vorjahr_buchungen: nkVorjahr,
  };
}

function buildDemoGiroCode(buchung: Buchung): GiroCodeErgebnis {
  const empfaenger = (buchung.aussteller ?? "Zahlungsempfaenger").slice(0, 70);
  const iban = normalizeIban(buchung.empfaenger_iban);
  const absCent = Math.abs(buchung.betrag_brutto_cent);
  const eur = `${Math.floor(absCent / 100)}.${String(absCent % 100).padStart(2, "0")}`;
  const zweck = (buchung.verwendungszweck ?? buchung.beschreibung ?? "Rechnung").slice(0, 140);

  const payload = [
    "BCD",
    "002",
    "1",
    "SCT",
    "",
    empfaenger,
    iban,
    `EUR${eur}`,
    "",
    "",
    zweck,
    "",
  ].join("\n");

  // Deterministisches SVG-Muster für Browser-Vorschau (echtes EPC-QR wird im Rust-Backend via `qrcode` gerendert)
  const cells: string[] = [];
  const size = 25;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inTopLeft = r < 7 && c < 7;
      const inTopRight = r < 7 && c >= size - 7;
      const inBottomLeft = r >= size - 7 && c < 7;
      const isFinder = inTopLeft || inTopRight || inBottomLeft;
      let dark = false;
      if (isFinder) {
        const lr = r >= size - 7 ? r - (size - 7) : r;
        const lc = c >= size - 7 ? c - (size - 7) : c;
        dark =
          lr === 0 ||
          lr === 6 ||
          lc === 0 ||
          lc === 6 ||
          (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
      } else {
        const hashChar = payload.charCodeAt((r * size + c) % payload.length);
        dark = (hashChar + r * 3 + c * 5) % 2 === 0;
      }
      if (dark) {
        cells.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1" fill="#0f172a"/>`);
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 4} ${size + 4}" shape-rendering="crispEdges"><rect width="${size + 4}" height="${size + 4}" fill="#ffffff"/>${cells.join("")}</svg>`;

  return {
    payload,
    svg,
    empfaenger,
    iban,
    betrag_cent: absCent,
    verwendungszweck: zweck,
  };
}

function parseDemoCsvDatum(raw: string): string | null {
  const s = raw.trim();
  const de = /^(\d{2})\.(\d{2})\.(\d{2,4})$/.exec(s);
  if (de) {
    const year = de[3].length === 2 ? `20${de[3]}` : de[3];
    return `${year}-${de[2]}-${de[1]}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
}

// ============================================================================
// Leichter Read-Cache mit TTL + In-Flight-Deduplizierung & Mutations-Invalidierung
// ============================================================================

const READ_CACHE_TTL_MS = 10_000;
const readCache = new Map<string, { value: unknown; expiresAt: number }>();
const inFlightReads = new Map<string, Promise<unknown>>();
let cacheEpoch = 0;

export function invalidateReadCache(): void {
  cacheEpoch += 1;
  readCache.clear();
  inFlightReads.clear();
}

function cloneCached<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) =>
      item && typeof item === "object" ? { ...(item as Record<string, unknown>) } : item,
    ) as unknown as T;
  }
  if (value && typeof value === "object") {
    return { ...(value as Record<string, unknown>) } as T;
  }
  return value;
}

async function cachedRead<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = readCache.get(key);
  if (hit && hit.expiresAt > now) {
    return cloneCached(hit.value as T);
  }
  const pending = inFlightReads.get(key);
  if (pending) {
    return cloneCached((await pending) as T);
  }
  const epochAtStart = cacheEpoch;
  const promise = loader()
    .then((res) => {
      if (epochAtStart === cacheEpoch) {
        readCache.set(key, {
          value: cloneCached(res),
          expiresAt: Date.now() + READ_CACHE_TTL_MS,
        });
      }
      return res;
    })
    .finally(() => {
      if (inFlightReads.get(key) === promise) {
        inFlightReads.delete(key);
      }
    });
  inFlightReads.set(key, promise);
  return cloneCached(await promise);
}

async function withCacheInvalidation<T>(fn: () => Promise<T>): Promise<T> {
  invalidateReadCache();
  try {
    return await fn();
  } finally {
    invalidateReadCache();
  }
}

// ============================================================================
// Öffentliche IPC-API (delegiert an Tauri `invoke` oder Demo-Fallback)
// ============================================================================

export async function einstellungen_laden(): Promise<Einstellungen> {
  return cachedRead("einstellungen_laden", async () => {
    if (isTauriRuntime()) {
      return invoke<Einstellungen>("einstellungen_laden");
    }
    return {
      ...demoStore.einstellungen,
      hat_api_schluessel: demoStore.hatApiSchluessel,
      instandhaltung_ruecklage_aktiv:
        demoStore.einstellungen.instandhaltung_ruecklage_aktiv ?? false,
      instandhaltung_satz_cent_pro_qm:
        demoStore.einstellungen.instandhaltung_satz_cent_pro_qm ??
        STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM,
    };
  });
}

export async function einstellungen_speichern(
  einstellungen: Einstellungen,
): Promise<Einstellungen> {
  const satz = einstellungen.instandhaltung_satz_cent_pro_qm;
  if (!Number.isFinite(satz) || !Number.isInteger(satz) || satz < 0) {
    throw new Error("Der Instandhaltungssatz darf nicht negativ sein.");
  }
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Einstellungen>("einstellungen_speichern", { einstellungen });
    }
    demoStore.einstellungen = {
      ...einstellungen,
      hat_api_schluessel: demoStore.hatApiSchluessel,
      instandhaltung_ruecklage_aktiv: Boolean(
        einstellungen.instandhaltung_ruecklage_aktiv,
      ),
      instandhaltung_satz_cent_pro_qm: satz,
    };
    return { ...demoStore.einstellungen };
  });
}

export async function datenordner_waehlen_und_oeffnen(
  pfad: string,
): Promise<DatenordnerStatus> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<DatenordnerStatus>("datenordner_waehlen_und_oeffnen", {
        pfad,
      });
    }
    return aktiviereDemoOrdner(pfad, pfad.split(/[\\/]/).filter(Boolean).pop() ?? "Mein Bestand");
  });
}

export async function bestand_neu_anlegen(
  name: string,
  pfad?: string | null,
): Promise<DatenordnerStatus> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<DatenordnerStatus>("bestand_neu_anlegen", {
        name,
        pfad: pfad ?? null,
      });
    }
    const slug =
      name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "bestand";
    const basis =
      pfad?.trim() ||
      `C:\\Users\\Vermieter\\AppData\\Local\\Enhed\\bestaende\\${slug}`;
    let ziel = basis;
    let nr = 2;
    while (!pfad?.trim() && demoBestaende.has(normalizeBestandScopeKey(ziel)!)) {
      ziel = basis + "-" + nr++;
    }
    return aktiviereDemoOrdner(ziel, name.trim(), true);
  });
}

export async function bestand_pruefen(): Promise<BestandPruefErgebnis> {
  if (isTauriRuntime()) {
    return invoke<BestandPruefErgebnis>("bestand_pruefen");
  }
  return {
    datenordner: demoStore.einstellungen.datenordner ?? "",
    db_integritaet_ok: true,
    db_meldung: "ok",
    belege_gesamt: demoStore.belege.length,
    belege_ok: demoStore.belege.length,
    fehlende_belege: [],
    geaenderte_belege: [],
    medien_gesamt: demoStore.medien.length,
    medien_ok: demoStore.medien.length,
    fehlende_medien: [],
    geaenderte_medien: [],
    alles_ok: true,
  };
}

export async function bestand_zip_exportieren(
  zielPfad: string,
): Promise<ZipExportErgebnis> {
  if (isTauriRuntime()) {
    return invoke<ZipExportErgebnis>("bestand_zip_exportieren", {
      ziel_pfad: zielPfad,
    });
  }
  return {
    dateipfad: zielPfad,
    groesse_bytes: 245760,
    anzahl_belege: demoStore.belege.length,
    anzahl_medien: demoStore.medien.length,
  };
}

export async function dialog_datei_speichern(
  standardDateiname: string,
): Promise<string | null> {
  if (isTauriRuntime()) {
    const selected = await dialogSave({
      title: "Vollständige Sicherung (ZIP) speichern",
      defaultPath: standardDateiname,
      filters: [{ name: "ZIP-Archiv", extensions: ["zip"] }],
    });
    return typeof selected === "string" ? selected : null;
  }
  return `C:\\Users\\Vermieter\\Downloads\\${standardDateiname}`;
}

export async function datenordner_status(): Promise<DatenordnerStatus> {
  if (isTauriRuntime()) {
    return invoke<DatenordnerStatus>("datenordner_status");
  }
  return {
    datenordner: demoStore.einstellungen.datenordner,
    verbunden: demoStore.verbunden && demoStore.einstellungen.datenordner !== null,
    schema_version: 4,
    schreibgeschuetzt: false,
    fehler: null,
  };
}

export async function ki_api_schluessel_speichern(
  schluessel: string,
): Promise<boolean> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<boolean>("ki_api_schluessel_speichern", { schluessel });
    }
    demoStore.hatApiSchluessel = schluessel.trim().length > 0;
    demoStore.einstellungen.hat_api_schluessel = demoStore.hatApiSchluessel;
    return demoStore.hatApiSchluessel;
  });
}

export async function ki_api_schluessel_loeschen(): Promise<boolean> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<boolean>("ki_api_schluessel_loeschen");
    }
    demoStore.hatApiSchluessel = false;
    demoStore.einstellungen.hat_api_schluessel = false;
    return true;
  });
}

export async function sicherung_erstellen(): Promise<SicherungErgebnis> {
  if (isTauriRuntime()) {
    return invoke<SicherungErgebnis>("sicherung_erstellen");
  }
  const now = new Date();
  const stamp = now
    .toISOString()
    .replace(/[:T]/g, "-")
    .slice(0, 19);
  const dateiname = `enhed-sicherung-${stamp}.sqlite`;
  return {
    dateipfad: `${demoStore.einstellungen.datenordner ?? "C:\\Enhed"}\\sicherungen\\${dateiname}`,
    dateiname,
    groesse_bytes: 163840,
    integritaet_ok: true,
    erstellt_am: now.toISOString(),
  };
}

export async function beispielbestand_laden(
  ordner?: string | null,
): Promise<DatenordnerStatus> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<DatenordnerStatus>("beispielbestand_laden", {
        pfad: ordner ?? null,
      });
    }
    seedDemoBestand(ordner ?? undefined);
    return datenordner_status();
  });
}

export async function dialog_ordner_waehlen(): Promise<string | null> {
  if (isTauriRuntime()) {
    const selected = await dialogOpen({
      directory: true,
      multiple: false,
      title: "Datenordner für Enhed wählen",
    });
    return typeof selected === "string" ? selected : null;
  }
  return "C:\\Users\\Vermieter\\Dokumente\\Enhed-Daten";
}

export async function dialog_datei_waehlen(
  filters?: { name: string; extensions: string[] }[],
): Promise<string | null> {
  if (isTauriRuntime()) {
    const selected = await dialogOpen({
      directory: false,
      multiple: false,
      filters,
    });
    return typeof selected === "string" ? selected : null;
  }
  return null;
}

export async function dialog_medien_waehlen(): Promise<string[]> {
  if (isTauriRuntime()) {
    const selected = await dialogOpen({
      directory: false,
      multiple: true,
      title: "Medien & Dokumente auswählen",
      filters: [
        {
          name: "Bilder & PDFs",
          extensions: ["jpg", "jpeg", "png", "webp", "pdf"],
        },
      ],
    });
    if (Array.isArray(selected)) return selected;
    if (typeof selected === "string") return [selected];
    return [];
  }
  return [];
}

// ---- Objekte, Einheiten, Personen ----

export async function objekte_liste(): Promise<Objekt[]> {
  return cachedRead("objekte_liste", async () => {
    if (isTauriRuntime()) return invoke<Objekt[]>("objekte_liste");
    return [...demoStore.objekte];
  });
}

export async function objekt_speichern(
  id: number | null,
  input: ObjektInput,
): Promise<Objekt> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Objekt>("objekt_speichern", { id, input });
    }
    if (id !== null) {
      const idx = demoStore.objekte.findIndex((o) => o.id === id);
      if (idx >= 0) {
        demoStore.objekte[idx] = { id, ...input };
        return demoStore.objekte[idx];
      }
    }
    const created: Objekt = { id: nextDemoId(), ...input };
    demoStore.objekte.push(created);
    return created;
  });
}

export async function objekt_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) return invoke<void>("objekt_loeschen", { id });
    const einheitIds = new Set(
      demoStore.einheiten.filter((e) => e.objekt_id === id).map((e) => e.id),
    );
    const vertragIds = new Set(
      demoStore.vertraege
        .filter((v) => einheitIds.has(v.einheit_id))
        .map((v) => v.id),
    );
    const removedBuchungen = demoStore.buchungen.filter((b) => b.objekt_id === id);

    demoStore.objekte = demoStore.objekte.filter((o) => o.id !== id);
    demoStore.einheiten = demoStore.einheiten.filter((e) => e.objekt_id !== id);
    demoStore.personen = demoStore.personen.filter(
      (p) => !einheitIds.has(p.einheit_id),
    );
    demoStore.vertraege = demoStore.vertraege.filter(
      (v) => !einheitIds.has(v.einheit_id),
    );
    demoStore.mietkonditionen = demoStore.mietkonditionen.filter(
      (k) => !vertragIds.has(k.vertrag_id),
    );
    demoStore.buchungen = demoStore.buchungen.filter((b) => b.objekt_id !== id);
    cleanupDemoOrphanRefs(
      removedBuchungen.map((b) => b.bankumsatz_id),
      removedBuchungen.map((b) => b.beleg_id),
    );
    deleteDemoMedien(
      (m) =>
        m.objekt_id === id ||
        (m.einheit_id !== null && einheitIds.has(m.einheit_id)) ||
        (m.vertrag_id !== null && vertragIds.has(m.vertrag_id)),
    );
    for (const d of demoStore.darlehen) {
      d.objekte = d.objekte.filter((o) => o.objekt_id !== id);
    }
    const zaehlerIds = new Set(
      demoStore.zaehler.filter((z) => z.objekt_id === id).map((z) => z.id),
    );
    demoStore.zaehler = demoStore.zaehler.filter((z) => z.objekt_id !== id);
    demoStore.zaehlerstaende = demoStore.zaehlerstaende.filter(
      (s) => !zaehlerIds.has(s.zaehler_id),
    );
    demoStore.nkUmlageschluessel = demoStore.nkUmlageschluessel.filter(
      (s) => s.objekt_id !== id,
    );
    demoStore.nkDirektzuordnungen = demoStore.nkDirektzuordnungen.filter(
      (d) => d.objekt_id !== id,
    );
    const prefix = `${id}|`;
    for (const key of Object.keys(demoStore.nkAbrechnungen)) {
      if (key.startsWith(prefix)) {
        delete demoStore.nkAbrechnungen[key];
      }
    }
  });
}

export async function einheiten_liste(
  objektId?: number | null,
): Promise<Einheit[]> {
  return cachedRead(`einheiten_liste:${objektId ?? "all"}`, async () => {
    if (isTauriRuntime()) {
      return invoke<Einheit[]>("einheiten_liste", {
        objekt_id: objektId ?? null,
      });
    }
    return objektId
      ? demoStore.einheiten.filter((e) => e.objekt_id === objektId)
      : [...demoStore.einheiten];
  });
}

export async function einheit_speichern(
  id: number | null,
  input: EinheitInput,
): Promise<Einheit> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Einheit>("einheit_speichern", { id, input });
    }
    if (id !== null) {
      const idx = demoStore.einheiten.findIndex((e) => e.id === id);
      if (idx >= 0) {
        demoStore.einheiten[idx] = { id, ...input };
        return demoStore.einheiten[idx];
      }
    }
    const created: Einheit = { id: nextDemoId(), ...input };
    demoStore.einheiten.push(created);
    return created;
  });
}

export async function einheit_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) return invoke<void>("einheit_loeschen", { id });
    const vertragIds = new Set(
      demoStore.vertraege.filter((v) => v.einheit_id === id).map((v) => v.id),
    );
    demoStore.einheiten = demoStore.einheiten.filter((e) => e.id !== id);
    demoStore.personen = demoStore.personen.filter((p) => p.einheit_id !== id);
    demoStore.vertraege = demoStore.vertraege.filter((v) => v.einheit_id !== id);
    demoStore.mietkonditionen = demoStore.mietkonditionen.filter(
      (k) => !vertragIds.has(k.vertrag_id),
    );
    demoStore.buchungen = demoStore.buchungen.map((b) => ({
      ...b,
      einheit_id: b.einheit_id === id ? null : b.einheit_id,
      vertrag_id:
        b.vertrag_id !== null && vertragIds.has(b.vertrag_id) ? null : b.vertrag_id,
    }));
    deleteDemoMedien(
      (m) =>
        m.einheit_id === id ||
        (m.vertrag_id !== null && vertragIds.has(m.vertrag_id)),
    );
    demoStore.zaehler = demoStore.zaehler.map((z) =>
      z.einheit_id === id ? { ...z, einheit_id: null } : z,
    );
    demoStore.nkDirektzuordnungen = demoStore.nkDirektzuordnungen.filter(
      (d) => d.einheit_id !== id,
    );
  });
}

export async function einheit_personen_liste(
  einheitId: number,
): Promise<EinheitPerson[]> {
  if (isTauriRuntime()) {
    return invoke<EinheitPerson[]>("einheit_personen_liste", {
      einheit_id: einheitId,
    });
  }
  return demoStore.personen
    .filter((p) => p.einheit_id === einheitId)
    .sort((a, b) => b.gueltig_ab.localeCompare(a.gueltig_ab));
}

export async function einheit_personen_alle(): Promise<EinheitPerson[]> {
  return cachedRead("einheit_personen_alle", async () => {
    if (isTauriRuntime()) {
      return invoke<EinheitPerson[]>("einheit_personen_alle");
    }
    return [...demoStore.personen]
      .sort(
        (a, b) =>
          a.einheit_id - b.einheit_id ||
          b.gueltig_ab.localeCompare(a.gueltig_ab),
      )
      .map((p) => ({ ...p }));
  });
}

export async function einheit_person_speichern(
  input: EinheitPersonInput,
): Promise<EinheitPerson> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<EinheitPerson>("einheit_person_speichern", { input });
    }
    const created: EinheitPerson = { id: nextDemoId(), ...input };
    demoStore.personen.push(created);
    return created;
  });
}

export async function einheit_person_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) return invoke<void>("einheit_person_loeschen", { id });
    demoStore.personen = demoStore.personen.filter((p) => p.id !== id);
  });
}

// ---- Verträge & Mietkonditionen ----

export async function vertraege_liste(): Promise<Vertrag[]> {
  return cachedRead("vertraege_liste", async () => {
    if (isTauriRuntime()) return invoke<Vertrag[]>("vertraege_liste");
    return [...demoStore.vertraege];
  });
}

export async function vertrag_speichern(
  id: number | null,
  input: VertragInput,
): Promise<Vertrag> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Vertrag>("vertrag_speichern", { id, input });
    }
    const { erste_miete, ...vertrag } = input;
    if (id !== null) {
      if (erste_miete) throw new Error("Die erste Miete ist nur bei einem neuen Vertrag möglich.");
      const idx = demoStore.vertraege.findIndex((v) => v.id === id);
      if (idx < 0) throw new Error(`Vertrag ${id} nicht gefunden.`);
      demoStore.vertraege[idx] = { ...vertrag, id };
      return demoStore.vertraege[idx];
    }
    if (erste_miete) {
      const datum = parseIsoParts(erste_miete.gueltig_ab);
      const betraege = [erste_miete.kaltmiete_cent, erste_miete.nk_vorauszahlung_cent];
      if (!datum || datum[0] < 1900 || datum[0] > 2200 ||
          betraege.some(cent => !Number.isSafeInteger(cent) || cent < 0)) {
        throw new Error("Bitte prüfen Sie das Datum und die Beträge der ersten Miete.");
      }
    }
    const created: Vertrag = { ...vertrag, id: nextDemoId() };
    if (erste_miete) {
      demoStore.mietkonditionen.push({ ...erste_miete, id: nextDemoId(), vertrag_id: created.id });
    }
    demoStore.vertraege.push(created);
    return created;
  });
}

export async function vertrag_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) return invoke<void>("vertrag_loeschen", { id });
    demoStore.vertraege = demoStore.vertraege.filter((v) => v.id !== id);
    demoStore.mietkonditionen = demoStore.mietkonditionen.filter(
      (k) => k.vertrag_id !== id,
    );
    demoStore.buchungen = demoStore.buchungen.map((b) =>
      b.vertrag_id === id ? { ...b, vertrag_id: null } : b,
    );
    deleteDemoMedien((m) => m.vertrag_id === id);
  });
}

export async function mietkonditionen_liste(
  vertragId: number | null,
): Promise<Mietkondition[]> {
  return cachedRead(`mietkonditionen_liste:${vertragId ?? "all"}`, async () => {
    if (isTauriRuntime()) {
      return invoke<Mietkondition[]>("mietkonditionen_liste", {
        vertrag_id: vertragId,
      });
    }
    return demoStore.mietkonditionen
      .filter((k) => vertragId === null || k.vertrag_id === vertragId)
      .sort((a, b) => a.gueltig_ab.localeCompare(b.gueltig_ab));
  });
}

export async function mietkonditionen_nach_vertrag(): Promise<Record<number, Mietkondition[]>> {
  const gruppen: Record<number, Mietkondition[]> = {};
  for (const k of await mietkonditionen_liste(null)) {
    (gruppen[k.vertrag_id] ??= []).push(k);
  }
  return gruppen;
}

export async function mietkondition_speichern(
  input: MietkonditionInput,
): Promise<Mietkondition> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Mietkondition>("mietkondition_speichern", { input });
    }
    const vorhanden = demoStore.mietkonditionen.find(
      k => k.vertrag_id === input.vertrag_id && k.gueltig_ab === input.gueltig_ab,
    );
    if (vorhanden) return Object.assign(vorhanden, input);
    const created: Mietkondition = { id: nextDemoId(), ...input };
    demoStore.mietkonditionen.push(created);
    return created;
  });
}

export async function mietkondition_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) return invoke<void>("mietkondition_loeschen", { id });
    demoStore.mietkonditionen = demoStore.mietkonditionen.filter((k) => k.id !== id);
  });
}

// ---- Mietkonto ----

export async function mietkonto_berechnen(
  vertragId: number,
  bisDatum?: string | null,
): Promise<MietkontoUebersicht> {
  if (isTauriRuntime()) {
    return invoke<MietkontoUebersicht>("mietkonto_berechnen", {
      vertrag_id: vertragId,
      bis_datum: bisDatum ?? null,
    });
  }
  return computeDemoMietkonto(vertragId, bisDatum);
}

export async function mietkonten_alle_berechnen(bisDatum?: string | null): Promise<MietkontoUebersicht[]> {
  if (isTauriRuntime()) {
    return invoke<MietkontoUebersicht[]>("mietkonten_alle_berechnen", { bis_datum: bisDatum ?? null });
  }
  return demoStore.vertraege.map(v => computeDemoMietkonto(v.id, bisDatum));
}

// ---- Buchungen & GiroCode ----

export async function buchungen_liste(
  filter?: BuchungsFilter,
): Promise<Buchung[]> {
  if (isTauriRuntime()) {
    return invoke<Buchung[]>("buchungen_liste", { filter: filter ?? {} });
  }
  return demoStore.buchungen.filter((b) => {
    if (filter?.objekt_id && b.objekt_id !== filter.objekt_id) return false;
    if (filter?.vertrag_id && b.vertrag_id !== filter.vertrag_id) return false;
    if (filter?.einheit_id && b.einheit_id !== filter.einheit_id) return false;
    if (filter?.buchungsart && b.buchungsart !== filter.buchungsart)
      return false;
    if (filter?.zahlungsstatus && b.zahlungsstatus !== filter.zahlungsstatus)
      return false;
    if (filter?.kostenart && b.kostenart !== filter.kostenart) return false;
    if (filter?.jahr) {
      const refDatum = b.zahlungsdatum ?? b.leistungszeitraum_von;
      if (!refDatum || !refDatum.startsWith(String(filter.jahr))) return false;
    }
    if (filter?.suchtext) {
      const q = filter.suchtext.toLowerCase();
      const haystack = [
        b.aussteller,
        b.beschreibung,
        b.verwendungszweck,
        b.empfaenger_iban,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export async function buchung_speichern(
  id: number | null,
  input: BuchungInput,
): Promise<Buchung> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Buchung>("buchung_speichern", { id, input });
    }
    const normalized: BuchungInput = {
      ...input,
      zahlungsdatum: input.zahlungsstatus === "offen" ? null : input.zahlungsdatum,
    };
    if (id !== null) {
      const idx = demoStore.buchungen.findIndex((b) => b.id === id);
      if (idx >= 0) {
        const old = demoStore.buchungen[idx];
        demoStore.buchungen[idx] = { id, ...normalized };
        cleanupDemoOrphanRefs(
          old.bankumsatz_id !== normalized.bankumsatz_id ? [old.bankumsatz_id] : [],
          old.beleg_id !== normalized.beleg_id ? [old.beleg_id] : [],
        );
        return demoStore.buchungen[idx];
      }
    }
    const created: Buchung = { id: nextDemoId(), ...normalized };
    demoStore.buchungen.unshift(created);
    return created;
  });
}

export async function buchung_als_bezahlt_markieren(
  id: number,
  zahlungsdatum: string,
): Promise<Buchung> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Buchung>("buchung_als_bezahlt_markieren", {
        id,
        zahlungsdatum,
      });
    }
    const idx = demoStore.buchungen.findIndex((b) => b.id === id);
    if (idx < 0) throw new Error(`Buchung ${id} nicht gefunden`);
    demoStore.buchungen[idx] = {
      ...demoStore.buchungen[idx],
      zahlungsstatus: "bezahlt",
      zahlungsdatum,
    };
    return demoStore.buchungen[idx];
  });
}

export async function buchung_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) return invoke<void>("buchung_loeschen", { id });
    const old = demoStore.buchungen.find((b) => b.id === id);
    demoStore.buchungen = demoStore.buchungen.filter((b) => b.id !== id);
    if (old) {
      cleanupDemoOrphanRefs([old.bankumsatz_id], [old.beleg_id]);
    }
  });
}

export async function girocode_erzeugen(
  buchungId: number,
): Promise<GiroCodeErgebnis> {
  if (isTauriRuntime()) {
    return invoke<GiroCodeErgebnis>("girocode_erzeugen", {
      buchung_id: buchungId,
    });
  }
  const buchung = demoStore.buchungen.find((b) => b.id === buchungId);
  if (!buchung) throw new Error("Buchung nicht gefunden");
  if (!buchung.empfaenger_iban) {
    throw new Error("Keine Empfänger-IBAN für GiroCode hinterlegt");
  }
  return buildDemoGiroCode(buchung);
}

// ---- Belege, Archiv & Aussteller-Gedächtnis ----

export async function belege_liste(): Promise<Beleg[]> {
  return cachedRead("belege_liste", async () => {
    if (isTauriRuntime()) return invoke<Beleg[]>("belege_liste");
    return [...demoStore.belege];
  });
}

export async function beleg_datei_lesen(
  belegId: number,
): Promise<BelegDateiInhalt> {
  if (isTauriRuntime()) {
    return invoke<BelegDateiInhalt>("beleg_datei_lesen", {
      beleg_id: belegId,
    });
  }
  const inhalt = demoStore.belegDateien[belegId];
  if (!inhalt) throw new Error("Belegdatei in Demo-Bestand nicht vorhanden");
  return inhalt;
}

export async function beleg_und_buchungen_speichern(
  input: BelegUndBuchungenSpeichernInput,
): Promise<BelegUndBuchungenSpeichernErgebnis> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<BelegUndBuchungenSpeichernErgebnis>(
        "beleg_und_buchungen_speichern",
        { input },
      );
    }
  const belegId = nextDemoId();
  const safeName = input.original_dateiname.replace(/[^a-zA-Z0-9._-]/g, "_");
  const beleg: Beleg = {
    id: belegId,
    original_dateiname: input.original_dateiname,
    relativer_pfad: `belege/${(input.belegdatum ?? getHeuteIso()).slice(0, 4)}/Objekt_${input.objekt_id}/${safeName}`,
    sha256: `demo-sha256-${belegId}`,
    mime_type: input.mime_type,
  };
  demoStore.belege.unshift(beleg);
  if (input.datei_base64) {
    demoStore.belegDateien[belegId] = {
      beleg_id: belegId,
      dateiname: input.original_dateiname,
      mime_type: input.mime_type,
      base64_daten: input.datei_base64,
    };
  }
  const createdBuchungen: Buchung[] = input.buchungen.map((b) => ({
    id: nextDemoId(),
    objekt_id: b.objekt_id,
    einheit_id: b.einheit_id,
    vertrag_id: b.vertrag_id,
    beleg_id: belegId,
    bankumsatz_id: null,
    buchungsart: b.buchungsart,
    zahlungsstatus: b.zahlungsstatus,
    kostenart: b.kostenart,
    aussteller: b.aussteller,
    empfaenger_iban: b.empfaenger_iban,
    verwendungszweck: b.verwendungszweck,
    beschreibung: b.beschreibung,
    zahlungsdatum: b.zahlungsstatus === "offen" ? null : b.zahlungsdatum,
    leistungszeitraum_von: b.leistungszeitraum_von,
    leistungszeitraum_bis: b.leistungszeitraum_bis,
    betrag_brutto_cent: b.betrag_brutto_cent,
    lohnanteil_35a_cent: b.lohnanteil_35a_cent,
  }));
  demoStore.buchungen.unshift(...createdBuchungen);
  return { beleg, buchungen: createdBuchungen };
  });
}

export async function aussteller_gedaechtnis(
  aussteller: string,
): Promise<AusstellerGedaechtnis | null> {
  if (isTauriRuntime()) {
    return invoke<AusstellerGedaechtnis | null>("aussteller_gedaechtnis", {
      aussteller,
    });
  }
  const norm = aussteller.trim().toLowerCase();
  if (!norm) return null;
  const match = demoStore.buchungen.find(
    (b) =>
      b.aussteller &&
      b.aussteller.trim().toLowerCase().includes(norm) &&
      (b.buchungsart === "ausgabe" || b.buchungsart === "gutschrift"),
  );
  if (!match) return null;
  return {
    aussteller: match.aussteller ?? aussteller,
    letzte_buchung_id: match.id,
    kostenart: match.kostenart,
    objekt_id: match.objekt_id,
    einheit_id: match.einheit_id,
    beschreibung: match.beschreibung,
    empfaenger_iban: match.empfaenger_iban,
    letztes_datum: match.zahlungsdatum ?? match.leistungszeitraum_von,
  };
}

// ---- KI-Auslesung ----

export type FormularArt = "objekt" | "einheit" | "darlehen" | "buchung";
export type Vorschlag = Record<string, string>;

export async function ki_formular(art: FormularArt, input: KiDateiInput): Promise<{ vorschlaege: Vorschlag[]; einheiten: Vorschlag[] }> {
  if (isTauriRuntime()) return kiAuftrag(art, input);
  return { vorschlaege: musterFormular(art), einheiten: art === "objekt" ? musterFormular("einheit") : [] };
}

function musterFormular(art: FormularArt): Vorschlag[] {
  // Gleiche Beispiele wie im lokalen Musterbestand, einschließlich unvollständiger Angaben.
  switch (art) {
    case "objekt": return [{ bezeichnung: "Lindenstraße 14", strasse: "Lindenstraße 14", plz: "80331", ort: "München", baujahr: "1998", heizungsart: "Gas" }];
    case "einheit": return [
      { bezeichnung: "OG links", wohnflaeche: "65,50", zimmer: "3", etage: "1. OG", balkon: "Südbalkon" },
      { bezeichnung: "DG", etage: "Dachgeschoss" },
    ];
    case "darlehen": return [{ bezeichnung: "Hauptdarlehen Lindenstraße 14", ursprungssumme: "180000,00", sollzins: "2,50" }];
    case "buchung": return [{ aussteller: "Handwerksbetrieb Beispiel GmbH", betrag: "189,00", art: "ausgabe", status: "offen" }];
  }
}

export async function ki_beleg_auslesen(
  input: KiDateiInput,
): Promise<KiBelegVorschlag> {
  if (isTauriRuntime()) {
    return kiAuftrag<KiBelegVorschlag>("beleg", input);
  }
  const heute = getHeuteIso();
  return {
    aussteller: "Handwerksbetrieb Beispiel GmbH",
    rechnungsdatum: heute,
    leistungszeitraum_von: heute,
    leistungszeitraum_bis: heute,
    betrag_brutto_cent: -18900,
    lohnanteil_35a_cent: 14500,
    kostenart: "instandhaltung",
    iban: "DE89370400440532013000",
    verwendungszweck: "RE-2026-DEMO",
    hinweis: "Demo-KI-Vorschlag im Browser-Modus (bitte Werte prüfen).",
  };
}

export async function ki_vertrag_auslesen(
  input: KiDateiInput,
): Promise<KiVertragVorschlag> {
  if (isTauriRuntime()) {
    return kiAuftrag<KiVertragVorschlag>("vertrag", input);
  }
  return {
    mietername: "Max Mustermann",
    mitmieter: null,
    kontaktdaten: "max.mustermann@beispiel.de",
    mieter_iban: "DE44500105175407324931",
    vertragsbeginn: getStandardStichtag(),
    vertragsende: null,
    kaltmiete_cent: 78000,
    nk_vorauszahlung_cent: 19000,
    kaution_soll_cent: 234000,
    hinweis: "Demo-KI-Vorschlag aus Mietvertrag (bitte Werte prüfen).",
  };
}

// ---- CSV-Bankimport ----

export async function csv_vorschau(
  dateiPfad: string,
  trennzeichen?: string | null,
  encoding?: string | null,
  ueberspringeZeilen?: number | null,
  browserInhalt?: string | null,
): Promise<CsvVorschau> {
  if (isTauriRuntime()) {
    return invoke<CsvVorschau>("csv_vorschau", {
      datei_pfad: dateiPfad,
      trennzeichen: trennzeichen ?? null,
      encoding: encoding ?? null,
      ueberspringe_zeilen: ueberspringeZeilen ?? null,
    });
  }
  const text = (
    browserInhalt ??
    "Buchungstag;Beguenstigter/Zahlungspflichtiger;Kontonummer/IBAN;Verwendungszweck;Betrag\n02.04.2026;Hannah Weber;DE44500105175407324931;Miete April 2026;1.090,00\n03.04.2026;Sanitaer Becker GmbH;DE89370400440532013000;Rechnung RE-2026-0412;-249,00"
  ).replace(/\r\n/g, "\n");
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  const skip = ueberspringeZeilen ?? 0;
  const relevant = lines.slice(skip);
  const sep =
    trennzeichen ??
    ((relevant[0] ?? "").includes(";")
      ? ";"
      : (relevant[0] ?? "").includes("\t")
        ? "\t"
        : ",");
  const spalten = (relevant[0] ?? "")
    .split(sep)
    .map((s) => s.replace(/^"|"$/g, "").trim());
  const beispielzeilen = relevant
    .slice(1, 6)
    .map((row) => row.split(sep).map((s) => s.replace(/^"|"$/g, "").trim()));
  return {
    erkanntes_trennzeichen: sep,
    erkanntes_encoding: encoding ?? "utf-8",
    spalten,
    beispielzeilen,
    gesamtzeilen: Math.max(0, relevant.length - 1),
  };
}

export async function csv_importieren(
  dateiPfad: string,
  profil: CsvProfil,
  browserInhalt?: string | null,
): Promise<CsvImportErgebnis> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<CsvImportErgebnis>("csv_importieren", {
        datei_pfad: dateiPfad,
        profil,
      });
    }
  const text = (browserInhalt ?? "").replace(/\r\n/g, "\n");
  const lines = text
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .slice(profil.ueberspringe_zeilen);
  if (lines.length < 2) {
    return {
      gesamt_zeilen: 0,
      neu_importiert: 0,
      duplikate_uebersprungen: 0,
      fehler_zeilen: [],
    };
  }
  const sep = profil.trennzeichen || ";";
  const headers = lines[0]
    .split(sep)
    .map((s) => s.replace(/^"|"$/g, "").trim());
  const idxDatum = headers.indexOf(profil.spalte_buchungstag);
  const idxBetrag = headers.indexOf(profil.spalte_betrag);
  const idxPartei = profil.spalte_gegenpartei
    ? headers.indexOf(profil.spalte_gegenpartei)
    : -1;
  const idxIban = profil.spalte_iban
    ? headers.indexOf(profil.spalte_iban)
    : -1;
  const idxZweck = profil.spalte_verwendungszweck
    ? headers.indexOf(profil.spalte_verwendungszweck)
    : -1;

  let neu = 0;
  let dup = 0;
  const fehler: CsvImportErgebnis["fehler_zeilen"] = [];
  const tagesCounts = new Map<string, number>();

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i]
      .split(sep)
      .map((s) => s.replace(/^"|"$/g, "").trim());
    const datum = parseDemoCsvDatum(cols[idxDatum] ?? "");
    const betrag = parseEuroToCent(cols[idxBetrag] ?? "");
    if (!datum || betrag === null) {
      fehler.push({
        zeile: i + 1 + profil.ueberspringe_zeilen,
        grund: "Ungültiges Datum oder ungültiger Betrag",
        rohdaten: lines[i],
      });
      continue;
    }
    const gegenpartei = idxPartei >= 0 ? cols[idxPartei] || null : null;
    const iban = idxIban >= 0 ? normalizeIban(cols[idxIban]) || null : null;
    const zweck = idxZweck >= 0 ? cols[idxZweck] || null : null;

    const baseKey = `${datum}|${betrag}|${iban ?? ""}|${zweck ?? ""}`;
    const lfd = (tagesCounts.get(baseKey) ?? 0) + 1;
    tagesCounts.set(baseKey, lfd);
    const hash = `${baseKey}#${lfd}`;

    if (demoStore.bankumsaetze.some((u) => u.duplikat_hash === hash)) {
      dup += 1;
    } else {
      demoStore.bankumsaetze.unshift({
        id: nextDemoId(),
        buchungstag: datum,
        betrag_cent: betrag,
        gegenpartei,
        iban,
        verwendungszweck: zweck,
        duplikat_hash: hash,
        status: "offen",
      });
      neu += 1;
    }
  }

  return {
    gesamt_zeilen: lines.length - 1,
    neu_importiert: neu,
    duplikate_uebersprungen: dup,
    fehler_zeilen: fehler,
  };
  });
}

export async function bankumsaetze_mit_vorschlaegen(
  statusFilter?: BankumsatzStatus | null,
): Promise<BankumsatzMitVorschlag[]> {
  if (isTauriRuntime()) {
    return invoke<BankumsatzMitVorschlag[]>("bankumsaetze_mit_vorschlaegen", {
      status_filter: statusFilter ?? null,
    });
  }
  const items = statusFilter
    ? demoStore.bankumsaetze.filter((u) => u.status === statusFilter)
    : demoStore.bankumsaetze;

  return items.map((u) => {
    const vorschlaege: ZuordnungsVorschlag[] = [];
    const uIban = normalizeIban(u.iban);

    if (u.betrag_cent > 0 && uIban) {
      for (const v of demoStore.vertraege) {
        if (normalizeIban(v.mieter_iban) === uIban) {
          const einheit = demoStore.einheiten.find((e) => e.id === v.einheit_id);
          vorschlaege.push({
            typ: "miete_ist",
            grund: "Übereinstimmung mit Mieter-IBAN",
            vertrag_id: v.id,
            einheit_id: v.einheit_id,
            objekt_id: einheit?.objekt_id ?? null,
            mietername: v.mietername,
            buchung_id: null,
            aussteller: null,
            kostenart: null,
            verwendungszweck: null,
          });
        }
      }
    }

    if (u.betrag_cent < 0) {
      for (const b of demoStore.buchungen) {
        if (
          b.zahlungsstatus === "offen" &&
          b.betrag_brutto_cent === u.betrag_cent
        ) {
          const bIban = normalizeIban(b.empfaenger_iban);
          const ibanMatch = Boolean(uIban && bIban && uIban === bIban);
          const zweckMatch = Boolean(
            b.verwendungszweck &&
              u.verwendungszweck &&
              u.verwendungszweck
                .toLowerCase()
                .includes(b.verwendungszweck.toLowerCase()),
          );
          if (ibanMatch || zweckMatch) {
            vorschlaege.push({
              typ: "offene_buchung",
              grund: ibanMatch
                ? "Betrag + Empfänger-IBAN stimmen überein"
                : "Betrag + Verwendungszweck stimmen überein",
              vertrag_id: b.vertrag_id,
              einheit_id: b.einheit_id,
              objekt_id: b.objekt_id,
              mietername: null,
              buchung_id: b.id,
              aussteller: b.aussteller,
              kostenart: b.kostenart,
              verwendungszweck: b.verwendungszweck,
            });
          }
        }
      }
    }

    return { bankumsatz: u, vorschlaege };
  });
}

export async function bankumsatz_mit_offener_buchung_abgleichen(
  bankumsatzId: number,
  buchungId: number,
): Promise<Buchung> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Buchung>("bankumsatz_mit_offener_buchung_abgleichen", {
        bankumsatz_id: bankumsatzId,
        buchung_id: buchungId,
      });
    }
    const u = demoStore.bankumsaetze.find((item) => item.id === bankumsatzId);
    const bIdx = demoStore.buchungen.findIndex((item) => item.id === buchungId);
    if (!u || bIdx < 0) throw new Error("Bankumsatz oder Buchung nicht gefunden");

    u.status = "zugeordnet";
    demoStore.buchungen[bIdx] = {
      ...demoStore.buchungen[bIdx],
      zahlungsstatus: "bezahlt",
      zahlungsdatum: u.buchungstag,
      bankumsatz_id: u.id,
    };
    return demoStore.buchungen[bIdx];
  });
}

export async function bankumsatz_als_buchung_zuordnen(
  input: BankumsatzZuordnungInput,
): Promise<Buchung> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Buchung>("bankumsatz_als_buchung_zuordnen", { input });
    }
    const u = demoStore.bankumsaetze.find(
      (item) => item.id === input.bankumsatz_id,
    );
    if (!u) throw new Error("Bankumsatz nicht gefunden");

    u.status = "zugeordnet";
    const created: Buchung = {
      id: nextDemoId(),
      objekt_id: input.objekt_id,
      einheit_id: input.einheit_id,
      vertrag_id: input.vertrag_id,
      beleg_id: null,
      bankumsatz_id: u.id,
      buchungsart: input.buchungsart,
      zahlungsstatus: "bezahlt",
      kostenart: input.kostenart,
      aussteller: input.aussteller ?? u.gegenpartei,
      empfaenger_iban: u.iban,
      verwendungszweck: u.verwendungszweck,
      beschreibung: input.beschreibung ?? u.verwendungszweck,
      zahlungsdatum: u.buchungstag,
      leistungszeitraum_von: input.leistungszeitraum_von,
      leistungszeitraum_bis: input.leistungszeitraum_bis,
      betrag_brutto_cent: u.betrag_cent,
      lohnanteil_35a_cent: input.lohnanteil_35a_cent ?? 0,
    };
    demoStore.buchungen.unshift(created);
    if (input.buchungsart === "miete_ist" && input.vertrag_id !== null && u.iban) {
      const normIban = normalizeIban(u.iban);
      const vIdx = demoStore.vertraege.findIndex((v) => v.id === input.vertrag_id);
      if (normIban && vIdx >= 0 && !demoStore.vertraege[vIdx].mieter_iban?.trim()) {
        demoStore.vertraege[vIdx] = {
          ...demoStore.vertraege[vIdx],
          mieter_iban: normIban,
        };
      }
    }
    return created;
  });
}

export async function extern_oeffnen(url: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("extern_oeffnen", { url });
  }
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function frontend_fehler_loggen(
  quelle: string,
  fehlertyp: string,
): Promise<void> {
  if (isTauriRuntime()) {
    try {
      await invoke<void>("frontend_fehler_loggen", { quelle, fehlertyp });
    } catch {
      // Best-effort Logging
    }
  }
}

export async function bankumsatz_ignorieren(
  bankumsatzId: number,
): Promise<Bankumsatz> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Bankumsatz>("bankumsatz_ignorieren", {
        bankumsatz_id: bankumsatzId,
      });
    }
    const u = demoStore.bankumsaetze.find((item) => item.id === bankumsatzId);
    if (!u) throw new Error("Bankumsatz nicht gefunden");
    u.status = "ignoriert";
    return { ...u };
  });
}

export async function bankumsatz_status_zuruecksetzen(
  bankumsatzId: number,
): Promise<Bankumsatz> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Bankumsatz>("bankumsatz_status_zuruecksetzen", {
        bankumsatz_id: bankumsatzId,
      });
    }
    const u = demoStore.bankumsaetze.find((item) => item.id === bankumsatzId);
    if (!u) throw new Error("Bankumsatz nicht gefunden");

    demoStore.buchungen = demoStore.buchungen
      .filter((b) => !(b.bankumsatz_id === bankumsatzId && b.beleg_id === null))
      .map((b) =>
        b.bankumsatz_id === bankumsatzId
          ? {
              ...b,
              zahlungsstatus: "offen",
              zahlungsdatum: null,
              bankumsatz_id: null,
            }
          : b,
      );

    u.status = "offen";
    return { ...u };
  });
}

// ---- Steuer-Auswertung (Anlage V, Stufe 2A) ----

function demoTeileMieteIstCent(
  betragCent: number,
  kondition: Mietkondition | undefined,
): [number, number] {
  if (!kondition) return [betragCent, 0];
  const sollGesamt = kondition.kaltmiete_cent + kondition.nk_vorauszahlung_cent;
  if (sollGesamt <= 0 || kondition.nk_vorauszahlung_cent <= 0) {
    return [betragCent, 0];
  }
  if (betragCent === sollGesamt) {
    return [kondition.kaltmiete_cent, kondition.nk_vorauszahlung_cent];
  }
  const nkAnteil =
    betragCent >= 0
      ? Math.trunc(
          (betragCent * kondition.nk_vorauszahlung_cent +
            Math.trunc(sollGesamt / 2)) /
            sollGesamt,
        )
      : Math.trunc(
          (betragCent * kondition.nk_vorauszahlung_cent -
            Math.trunc(sollGesamt / 2)) /
            sollGesamt,
        );
  return [betragCent - nkAnteil, nkAnteil];
}

function demoPruefeZehnTage(
  zahlungsdatum: string,
  steuerjahr: number,
): string | null {
  if (zahlungsdatum >= `${steuerjahr - 1}-12-22` && zahlungsdatum <= `${steuerjahr - 1}-12-31`) {
    return "Zahlung zwischen 22.12. und 31.12. des Vorjahres: Bei regelmäßig wiederkehrenden Zahlungen (z. B. Miete/Grundsteuer) wirtschaftliche Zugehörigkeit zum Steuerjahr prüfen (§ 11 Abs. 1 S. 2 EStG). Aktuell im Steuerjahr nicht enthalten.";
  }
  if (zahlungsdatum >= `${steuerjahr}-01-01` && zahlungsdatum <= `${steuerjahr}-01-10`) {
    return "Zahlung zwischen 01.01. und 10.01. des Steuerjahres: Bei regelmäßig wiederkehrenden Zahlungen prüfen, ob die Zahlung wirtschaftlich zum Vorjahr gehört (§ 11 Abs. 1 S. 2 EStG). Aktuell im Steuerjahr enthalten.";
  }
  if (zahlungsdatum >= `${steuerjahr}-12-22` && zahlungsdatum <= `${steuerjahr}-12-31`) {
    return "Zahlung zwischen 22.12. und 31.12. des Steuerjahres: Bei regelmäßig wiederkehrenden Zahlungen prüfen, ob sie wirtschaftlich dem Folgejahr zuzurechnen ist (§ 11 Abs. 1 S. 2 EStG). Aktuell im Steuerjahr enthalten.";
  }
  if (zahlungsdatum >= `${steuerjahr + 1}-01-01` && zahlungsdatum <= `${steuerjahr + 1}-01-10`) {
    return "Zahlung zwischen 01.01. und 10.01. des Folgejahres: Bei regelmäßig wiederkehrenden Zahlungen prüfen, ob sie wirtschaftlich zum Steuerjahr gehört (§ 11 Abs. 1 S. 2 EStG). Aktuell im Steuerjahr nicht enthalten.";
  }
  return null;
}

function demoBauePosition(
  schluessel: string,
  bezeichnung: string,
  untertitel: string,
  buchungen: AnlageVBuchungPosten[],
): AnlageVPosition {
  const sortiert = [...buchungen].sort(
    (a, b) =>
      a.zahlungsdatum.localeCompare(b.zahlungsdatum) ||
      a.buchung_id - b.buchung_id,
  );
  return {
    schluessel,
    bezeichnung,
    untertitel,
    betrag_cent: sortiert.reduce((acc, p) => acc + p.betrag_cent, 0),
    anzahl_buchungen: sortiert.length,
    buchungen: sortiert,
  };
}

export async function anlage_v_berechnen(
  jahr: number,
  objektId: number | null,
): Promise<AnlageVAuswertung> {
  if (isTauriRuntime()) {
    return invoke<AnlageVAuswertung>("anlage_v_berechnen", {
      jahr,
      objekt_id: objektId,
    });
  }

  const objMap = new Map(demoStore.objekte.map((o) => [o.id, o]));
  const einhMap = new Map(demoStore.einheiten.map((e) => [e.id, e]));
  const vertMap = new Map(demoStore.vertraege.map((v) => [v.id, v]));

  const kondNachVertrag = new Map<number, Mietkondition[]>();
  for (const k of demoStore.mietkonditionen) {
    const arr = kondNachVertrag.get(k.vertrag_id) ?? [];
    arr.push(k);
    arr.sort((a, b) => a.gueltig_ab.localeCompare(b.gueltig_ab));
    kondNachVertrag.set(k.vertrag_id, arr);
  }

  const jahreSet = new Set<number>([jahr, new Date().getFullYear()]);
  for (const b of demoStore.buchungen) {
    const zj = b.zahlungsdatum?.slice(0, 4);
    if (zj && /^\d{4}$/.test(zj)) jahreSet.add(Number(zj));
    const lj = b.leistungszeitraum_von?.slice(0, 4);
    if (lj && /^\d{4}$/.test(lj)) jahreSet.add(Number(lj));
  }
  const verfuegbare_jahre = [...jahreSet].sort((a, b) => b - a);

  const jahrStart = `${String(jahr).padStart(4, "0")}-01-01`;
  const jahrEnde = `${String(jahr).padStart(4, "0")}-12-31`;

  interface Sammler {
    kaltmieten: AnlageVBuchungPosten[];
    nebenkosten_umlagen: AnlageVBuchungPosten[];
    sonstige_einnahmen: AnlageVBuchungPosten[];
    schuldzinsen: AnlageVBuchungPosten[];
    erhaltungsaufwand: AnlageVBuchungPosten[];
    betriebskosten: AnlageVBuchungPosten[];
    verwaltung_sonstige: AnlageVBuchungPosten[];
    ohne_kostenart: AnlageVBuchungPosten[];
    summe35a: number;
  }

  const neuSammler = (): Sammler => ({
    kaltmieten: [],
    nebenkosten_umlagen: [],
    sonstige_einnahmen: [],
    schuldzinsen: [],
    erhaltungsaufwand: [],
    betriebskosten: [],
    verwaltung_sonstige: [],
    ohne_kostenart: [],
    summe35a: 0,
  });

  const gesamt = neuSammler();
  const proObj = new Map<number, Sammler>();
  for (const o of demoStore.objekte) {
    if (objektId === null || objektId === o.id) {
      proObj.set(o.id, neuSammler());
    }
  }

  const paragraph_35a_eintraege: AnlageVParagraph35aEintrag[] = [];
  const pruef_hinweise: AnlageVPruefHinweis[] = [];

  for (const b of demoStore.buchungen) {
    if (objektId !== null && b.objekt_id !== objektId) continue;
    if (b.buchungsart === "kaution") continue;

    const obj = objMap.get(b.objekt_id);
    const objekt_bezeichnung = obj?.bezeichnung ?? "Ohne Objekt";
    const einheit_bezeichnung =
      (b.einheit_id ? einhMap.get(b.einheit_id)?.bezeichnung : undefined) ??
      (b.vertrag_id
        ? einhMap.get(vertMap.get(b.vertrag_id)?.einheit_id ?? -1)?.bezeichnung
        : undefined) ??
      null;
    const kaInfo = getKostenartInfo(b.kostenart);
    const kaBez = kaInfo?.bezeichnung ?? null;

    if (b.zahlungsstatus !== "bezahlt") {
      const refDatum = b.leistungszeitraum_von ?? b.leistungszeitraum_bis ?? null;
      if (refDatum && refDatum.slice(0, 4) === String(jahr).padStart(4, "0")) {
        pruef_hinweise.push({
          kategorie: "offene_buchung",
          schweregrad: "warnung",
          titel:
            b.buchungsart === "ausgabe"
              ? "Offene Ausgabe im Steuerjahr"
              : "Offene Buchung im Steuerjahr",
          beschreibung: `${b.aussteller?.trim() || "Unbekannter Aussteller"} (${b.beschreibung ?? "ohne Beschreibung"}) ist als „offen“ markiert und zählt nach § 11 EStG noch nicht für ${jahr}.`,
          buchung_id: b.id,
          objekt_id: b.objekt_id,
          objekt_bezeichnung,
          datum: refDatum,
          betrag_cent: b.betrag_brutto_cent,
          beleg_id: b.beleg_id,
        });
      }
      continue;
    }

    const zDatum = b.zahlungsdatum;
    if (!zDatum) continue;

    const zehnTageText = demoPruefeZehnTage(zDatum, jahr);
    if (zehnTageText) {
      pruef_hinweise.push({
        kategorie: "zehn_tage_regel",
        schweregrad: "hinweis",
        titel: `10-Tage-Regel prüfen (${formatDatum(zDatum)})`,
        beschreibung: `${b.aussteller?.trim() || "Buchung"}: ${zehnTageText}`,
        buchung_id: b.id,
        objekt_id: b.objekt_id,
        objekt_bezeichnung,
        datum: zDatum,
        betrag_cent: b.betrag_brutto_cent,
        beleg_id: b.beleg_id,
      });
    }

    if (zDatum < jahrStart || zDatum > jahrEnde) continue;

    if (!proObj.has(b.objekt_id)) {
      proObj.set(b.objekt_id, neuSammler());
    }
    const os = proObj.get(b.objekt_id)!;

    if (b.lohnanteil_35a_cent > 0) {
      gesamt.summe35a += b.lohnanteil_35a_cent;
      os.summe35a += b.lohnanteil_35a_cent;
      paragraph_35a_eintraege.push({
        buchung_id: b.id,
        objekt_id: b.objekt_id,
        objekt_bezeichnung,
        einheit_bezeichnung,
        zahlungsdatum: zDatum,
        aussteller: b.aussteller,
        beschreibung: b.beschreibung,
        kostenart_bezeichnung: kaBez,
        betrag_brutto_cent: b.betrag_brutto_cent,
        lohnanteil_35a_cent: b.lohnanteil_35a_cent,
        beleg_id: b.beleg_id,
      });
    }

    const mkPosten = (betragCent: number): AnlageVBuchungPosten => ({
      buchung_id: b.id,
      objekt_id: b.objekt_id,
      objekt_bezeichnung,
      einheit_bezeichnung,
      zahlungsdatum: zDatum,
      buchungsart: b.buchungsart,
      kostenart: b.kostenart,
      kostenart_bezeichnung: kaBez,
      aussteller: b.aussteller,
      beschreibung: b.beschreibung,
      betrag_cent: betragCent,
      original_betrag_cent: b.betrag_brutto_cent,
      beleg_id: b.beleg_id,
    });

    if (b.buchungsart === "miete_ist") {
      const stichtag = b.leistungszeitraum_von ?? zDatum;
      const kListe = b.vertrag_id ? (kondNachVertrag.get(b.vertrag_id) ?? []) : [];
      let kond: Mietkondition | undefined;
      for (const k of kListe) {
        if (k.gueltig_ab <= stichtag) kond = k;
        else break;
      }
      if (!kond && kListe.length > 0) kond = kListe[0];
      const [kalt, nk] = demoTeileMieteIstCent(b.betrag_brutto_cent, kond);
      if (kalt !== 0 || nk === 0) {
        const p = mkPosten(kalt);
        gesamt.kaltmieten.push(p);
        os.kaltmieten.push(p);
      }
      if (nk !== 0) {
        const p = mkPosten(nk);
        gesamt.nebenkosten_umlagen.push(p);
        os.nebenkosten_umlagen.push(p);
      }
    } else if (b.buchungsart === "nk_abrechnung_vorjahr") {
      const p = mkPosten(b.betrag_brutto_cent);
      gesamt.nebenkosten_umlagen.push(p);
      os.nebenkosten_umlagen.push(p);
    } else if (b.buchungsart === "gutschrift") {
      const p = mkPosten(b.betrag_brutto_cent);
      gesamt.sonstige_einnahmen.push(p);
      os.sonstige_einnahmen.push(p);
    } else if (b.buchungsart === "ausgabe") {
      const p = mkPosten(-b.betrag_brutto_cent);
      switch (kaInfo?.anlage_v_gruppe) {
        case "Schuldzinsen":
          gesamt.schuldzinsen.push(p);
          os.schuldzinsen.push(p);
          break;
        case "Erhaltungsaufwand":
          gesamt.erhaltungsaufwand.push(p);
          os.erhaltungsaufwand.push(p);
          break;
        case "Betriebskosten":
          gesamt.betriebskosten.push(p);
          os.betriebskosten.push(p);
          break;
        case "Verwaltungskosten":
          gesamt.verwaltung_sonstige.push(p);
          os.verwaltung_sonstige.push(p);
          break;
        default:
          gesamt.ohne_kostenart.push(p);
          os.ohne_kostenart.push(p);
          pruef_hinweise.push({
            kategorie: "fehlende_kostenart",
            schweregrad: "warnung",
            titel: "Bezahlte Ausgabe ohne Kostenart",
            beschreibung: `${b.aussteller ?? "Ausgabe"} (${b.beschreibung ?? "ohne Beschreibung"}) hat keine zugeordnete Kostenart und kann keiner Anlage-V-Zeile fest zugeordnet werden.`,
            buchung_id: b.id,
            objekt_id: b.objekt_id,
            objekt_bezeichnung,
            datum: zDatum,
            betrag_cent: b.betrag_brutto_cent,
            beleg_id: b.beleg_id,
          });
      }
    }
  }

  const baueEinnahmen = (s: Sammler): [AnlageVPosition[], number] => {
    const pos = [
      demoBauePosition(
        "kaltmieten",
        "Kaltmieten / Mieteinnahmen",
        "Vereinnahmte Grundmieten gemäß aktiver Mietkondition",
        s.kaltmieten,
      ),
      demoBauePosition(
        "nebenkosten_umlagen",
        "Vereinnahmte Nebenkostenvorauszahlungen / NK-Nachzahlungen",
        "Anteilige NK-Vorauszahlungen und Vorjahres-Abrechnungen (§ 11 EStG)",
        s.nebenkosten_umlagen,
      ),
      demoBauePosition(
        "sonstige_einnahmen",
        "Sonstige Einnahmen / Gutschriften",
        "Erstattungen, Rückvergütungen und sonstige Einnahmen",
        s.sonstige_einnahmen,
      ),
    ];
    return [pos, pos.reduce((a, p) => a + p.betrag_cent, 0)];
  };

  const baueWk = (s: Sammler): [AnlageVPosition[], number] => {
    const pos = [
      demoBauePosition(
        "schuldzinsen",
        "Schuldzinsen / Darlehenszinsen",
        "Finanzierungskosten und Darlehenszinsen",
        s.schuldzinsen,
      ),
      demoBauePosition(
        "erhaltungsaufwand",
        "Erhaltungsaufwendungen (Reparatur & Instandhaltung)",
        "Sofort abzugsfähige Instandhaltungs- und Reparaturkosten",
        s.erhaltungsaufwand,
      ),
      demoBauePosition(
        "betriebskosten",
        "Betriebskosten (umlagefähige Nebenkosten)",
        "Grundsteuer, Wasser, Heizung, Müll, Versicherung, Allgemeinstrom u. a.",
        s.betriebskosten,
      ),
      demoBauePosition(
        "verwaltung_sonstige",
        "Verwaltung, Bank & Beratung / Sonstige Werbungskosten",
        "Kontoführung, Hausverwaltung, Steuer-/Rechtsberatung",
        s.verwaltung_sonstige,
      ),
    ];
    if (s.ohne_kostenart.length > 0) {
      pos.push(
        demoBauePosition(
          "ohne_kostenart",
          "Ausgaben ohne Kostenart (bitte zuordnen)",
          "Bezahlte Ausgaben ohne hinterlegte Kostenart",
          s.ohne_kostenart,
        ),
      );
    }
    return [pos, pos.reduce((a, p) => a + p.betrag_cent, 0)];
  };

  const [einnahmen, summe_einnahmen_cent] = baueEinnahmen(gesamt);
  const [werbungskosten, summe_werbungskosten_cent] = baueWk(gesamt);

  // Zinsabgleich mit bestätigten Darlehen-Jahreskontoauszügen
  let bestaetigteZinsenJahrCent = 0;
  for (const d of demoStore.darlehen) {
    const anteilProzent =
      objektId === null
        ? 100
        : (d.objekte.find((o) => o.objekt_id === objektId)?.anteil_prozent ?? 0);
    if (anteilProzent <= 0) continue;
    for (const s of d.staende) {
      if (s.stichtag.startsWith(`${jahr}-`) && s.zinsen_jahr_cent > 0) {
        bestaetigteZinsenJahrCent += Math.trunc(
          (s.zinsen_jahr_cent * anteilProzent + 50) / 100,
        );
      }
    }
  }
  const gebuchteSchuldzinsenCent =
    werbungskosten.find((p) => p.schluessel === "schuldzinsen")?.betrag_cent ?? 0;
  if (
    bestaetigteZinsenJahrCent > 0 &&
    bestaetigteZinsenJahrCent !== gebuchteSchuldzinsenCent
  ) {
    const diff = bestaetigteZinsenJahrCent - gebuchteSchuldzinsenCent;
    pruef_hinweise.push({
      kategorie: "zinsabgleich",
      schweregrad: "hinweis",
      titel: `Zinsabgleich Darlehen (${jahr})`,
      beschreibung: `Bestätigte Darlehenszinsen laut Jahreskontoauszug (${bestaetigteZinsenJahrCent} Cent) weichen von gebuchten Schuldzinsen (${gebuchteSchuldzinsenCent} Cent) ab.`,
      buchung_id: 0,
      objekt_id: objektId ?? 0,
      objekt_bezeichnung:
        objektId !== null
          ? (objMap.get(objektId)?.bezeichnung ?? `Objekt #${objektId}`)
          : "Alle Objekte",
      datum: `${jahr}-12-31`,
      betrag_cent: diff,
      beleg_id: null,
    });
  }

  // Vorjahres-Vollständigkeitsprüfung pro Objekt & Kostenart (ohne Instandhaltung)
  const vorjahr = jahr - 1;
  const vorjahrZaehler = new Map<string, number>();
  const aktuellZaehler = new Map<string, number>();
  for (const b of demoStore.buchungen) {
    if (
      b.zahlungsstatus !== "bezahlt" ||
      !b.zahlungsdatum ||
      b.buchungsart !== "ausgabe" ||
      !b.kostenart ||
      b.kostenart === "instandhaltung"
    ) {
      continue;
    }
    if (objektId !== null && b.objekt_id !== objektId) continue;
    const bJahr = Number.parseInt(b.zahlungsdatum.slice(0, 4), 10);
    const mapKey = `${b.objekt_id}|${b.kostenart}`;
    if (bJahr === vorjahr) {
      vorjahrZaehler.set(mapKey, (vorjahrZaehler.get(mapKey) ?? 0) + 1);
    } else if (bJahr === jahr) {
      aktuellZaehler.set(mapKey, (aktuellZaehler.get(mapKey) ?? 0) + 1);
    }
  }
  for (const [mapKey, vjAnzahl] of vorjahrZaehler.entries()) {
    const [oidStr, ka] = mapKey.split("|");
    const oid = Number.parseInt(oidStr, 10);
    const aktAnzahl = aktuellZaehler.get(mapKey) ?? 0;
    const objBez = objMap.get(oid)?.bezeichnung ?? `Objekt #${oid}`;
    const kaLabel = getKostenartInfo(ka)?.bezeichnung ?? ka;
    if (aktAnzahl === 0) {
      pruef_hinweise.push({
        kategorie: "vorjahr_fehlend",
        schweregrad: "hinweis",
        titel: `${objBez}: ${kaLabel} fehlt bisher für ${jahr}`,
        beschreibung: `${objBez}: ${kaLabel} war im Vorjahr ${vorjahr} (${vjAnzahl}×) erfasst, fehlt bisher für ${jahr}.`,
        buchung_id: 0,
        objekt_id: oid,
        objekt_bezeichnung: objBez,
        datum: `${jahr}-12-31`,
        betrag_cent: 0,
        beleg_id: null,
      });
    } else if (vjAnzahl >= 2 && aktAnzahl < vjAnzahl) {
      pruef_hinweise.push({
        kategorie: "vorjahr_unvollstaendig",
        schweregrad: "hinweis",
        titel: `${objBez}: ${kaLabel} (${aktAnzahl} von ${vjAnzahl} Zahlungen)`,
        beschreibung: `${objBez}: ${kaLabel} — bisher ${aktAnzahl} von ${vjAnzahl} Zahlungen gegenüber dem Vorjahr ${vorjahr}.`,
        buchung_id: 0,
        objekt_id: oid,
        objekt_bezeichnung: objBez,
        datum: `${jahr}-12-31`,
        betrag_cent: 0,
        beleg_id: null,
      });
    }
  }

  const objekteAuswertung: AnlageVObjektAuswertung[] = [];
  for (const o of demoStore.objekte) {
    if (objektId !== null && o.id !== objektId) continue;
    const os = proObj.get(o.id) ?? neuSammler();
    const [oe, oSumE] = baueEinnahmen(os);
    const [ow, oSumW] = baueWk(os);
    objekteAuswertung.push({
      objekt_id: o.id,
      objekt_bezeichnung: o.bezeichnung,
      einnahmen: oe,
      summe_einnahmen_cent: oSumE,
      werbungskosten: ow,
      summe_werbungskosten_cent: oSumW,
      ergebnis_cent: oSumE - oSumW,
      summe_lohnanteil_35a_cent: os.summe35a,
    });
  }

  return {
    jahr,
    objekt_id: objektId,
    verfuegbare_jahre,
    einnahmen,
    summe_einnahmen_cent,
    werbungskosten,
    summe_werbungskosten_cent,
    ergebnis_cent: summe_einnahmen_cent - summe_werbungskosten_cent,
    objekte: objekteAuswertung,
    summe_lohnanteil_35a_cent: gesamt.summe35a,
    paragraph_35a_eintraege: [...paragraph_35a_eintraege].sort(
      (a, b) =>
        a.objekt_bezeichnung.localeCompare(b.objekt_bezeichnung) ||
        a.zahlungsdatum.localeCompare(b.zahlungsdatum) ||
        a.buchung_id - b.buchung_id,
    ),
    pruef_hinweise: [...pruef_hinweise].sort((a, b) => {
      const pa = a.schweregrad === "warnung" ? 0 : 1;
      const pb = b.schweregrad === "warnung" ? 0 : 1;
      return pa - pb || (a.datum ?? "").localeCompare(b.datum ?? "") || a.buchung_id - b.buchung_id;
    }),
    afa_hinweis:
      "Hinweis: Die Gebäude-AfA (Absetzung für Abnutzung) wird nicht automatisch berechnet und ist separat im Steuerprogramm / in ELSTER zu ergänzen. Erhaltene oder zurückgezahlte Kautionen sind erfolgsneutral und bleiben unberücksichtigt.",
  };
}

export async function csv_datei_exportieren(
  standardDateiname: string,
  inhaltMitBom: string,
): Promise<string | null> {
  if (isTauriRuntime()) {
    const selected = await dialogSave({
      title: "Anlage-V-Auswertung als CSV speichern",
      defaultPath: standardDateiname,
      filters: [{ name: "CSV-Datei", extensions: ["csv"] }],
    });
    if (typeof selected !== "string" || !selected.trim()) {
      return null;
    }
    await invoke<void>("text_datei_speichern", {
      ziel_pfad: selected,
      inhalt: inhaltMitBom,
    });
    return selected;
  }

  if (typeof document !== "undefined" && typeof URL !== "undefined") {
    const blob = new Blob([inhaltMitBom], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = standardDateiname;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
  return standardDateiname;
}

// ---- Objekt- & Einheits-Akte (Medien, Grundrisse, Pflichtdokumente) ----

function demoSameScope(
  a: Medium,
  b: {
    objekt_id: number | null;
    einheit_id: number | null;
    vertrag_id: number | null;
    darlehen_id?: number | null;
  },
): boolean {
  if (b.einheit_id !== null) return a.einheit_id === b.einheit_id;
  if (b.vertrag_id !== null) return a.vertrag_id === b.vertrag_id;
  if (b.darlehen_id !== undefined && b.darlehen_id !== null) {
    return a.darlehen_id === b.darlehen_id;
  }
  if (b.objekt_id !== null) {
    return (
      a.objekt_id === b.objekt_id &&
      a.einheit_id === null &&
      a.vertrag_id === null &&
      (a.darlehen_id ?? null) === null
    );
  }
  return (
    a.objekt_id === null &&
    a.einheit_id === null &&
    a.vertrag_id === null &&
    (a.darlehen_id ?? null) === null
  );
}

function demoNormalizeMime(name: string, hint?: string | null): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "pdf") return "application/pdf";
  if (hint) return hint;
  throw new Error("Nur JPG, PNG, WebP und PDF-Dateien sind in der Akte erlaubt.");
}

export async function medien_auflisten(
  objektId?: number | null,
  einheitId?: number | null,
  vertragId?: number | null,
  darlehenId?: number | null,
): Promise<Medium[]> {
  if (isTauriRuntime()) {
    return invoke<Medium[]>("medien_auflisten", {
      objekt_id: objektId ?? null,
      einheit_id: einheitId ?? null,
      vertrag_id: vertragId ?? null,
      darlehen_id: darlehenId ?? null,
    });
  }
  return demoStore.medien
    .filter((m) => {
      if (objektId !== undefined && objektId !== null && m.objekt_id !== objektId) return false;
      if (einheitId !== undefined && einheitId !== null && m.einheit_id !== einheitId) return false;
      if (vertragId !== undefined && vertragId !== null && m.vertrag_id !== vertragId) return false;
      if (darlehenId !== undefined && darlehenId !== null && (m.darlehen_id ?? null) !== darlehenId) return false;
      return true;
    })
    .sort((a, b) => a.sortierung - b.sortierung || a.id - b.id);
}

export async function medium_hinzufuegen(
  input: MediumHinzufuegenInput,
): Promise<Medium> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Medium>("medium_hinzufuegen", { input });
    }
  const mime = demoNormalizeMime(input.original_dateiname, input.mime_type);
  const istBild = mime === "image/jpeg" || mime === "image/png" || mime === "image/webp";
  const resolvedObjId =
    input.objekt_id ??
    (input.einheit_id
      ? demoStore.einheiten.find((e) => e.id === input.einheit_id)?.objekt_id ?? null
      : null);
  const fuerInserat =
    input.kategorie === "grundriss_original"
      ? false
      : (input.fuer_inserat ??
        (input.kategorie === "grundriss_inserat" || input.kategorie === "foto"));
  const istTitelbild =
    input.kategorie === "grundriss_original" || !istBild
      ? false
      : Boolean(input.ist_titelbild);

  const scope = {
    objekt_id: resolvedObjId,
    einheit_id: input.einheit_id ?? null,
    vertrag_id: input.vertrag_id ?? null,
    darlehen_id: input.darlehen_id ?? null,
  };
  if (istTitelbild) {
    demoStore.medien = demoStore.medien.map((m) =>
      demoSameScope(m, scope) ? { ...m, ist_titelbild: false } : m,
    );
  }

  const id = nextDemoId();
  const base64Clean = (input.datei_base64 ?? "").split(",").pop() ?? "";
  const approxBytes = Math.max(1, Math.floor((base64Clean.length * 3) / 4));
  const titel =
    input.titel?.trim() ||
    input.original_dateiname.replace(/\.[^.]+$/, "") ||
    input.original_dateiname;
  const sortierung =
    demoStore.medien.reduce(
      (max, m) => (demoSameScope(m, scope) ? Math.max(max, m.sortierung) : max),
      0,
    ) + 1;

  const created: Medium = {
    id,
    objekt_id: resolvedObjId,
    einheit_id: input.einheit_id ?? null,
    vertrag_id: input.vertrag_id ?? null,
    darlehen_id: input.darlehen_id ?? null,
    kategorie: input.kategorie,
    titel,
    fuer_inserat: fuerInserat,
    ist_titelbild: istTitelbild,
    sortierung,
    gueltig_bis: input.gueltig_bis?.trim() || null,
    datei_relativ: `medien/demo/${id}_${input.original_dateiname}`,
    original_dateiname: input.original_dateiname,
    mime_type: mime,
    groesse_bytes: approxBytes,
    sha256: "0".repeat(64),
    erstellt_am: `${getHeuteIso()} 12:00:00`,
  };
  demoStore.medien.push(created);
  demoStore.medienDateien[id] = {
    medium_id: id,
    dateiname: input.original_dateiname,
    mime_type: mime,
    base64_daten: base64Clean,
  };
  return created;
  });
}

export async function medium_aktualisieren(
  id: number,
  input: MediumAktualisierenInput,
): Promise<Medium> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Medium>("medium_aktualisieren", { id, input });
    }
  const idx = demoStore.medien.findIndex((m) => m.id === id);
  if (idx < 0) throw new Error(`Medium ID ${id} nicht gefunden`);
  const alt = demoStore.medien[idx];
  const istBild =
    alt.mime_type === "image/jpeg" ||
    alt.mime_type === "image/png" ||
    alt.mime_type === "image/webp";
  const fuerInserat =
    input.kategorie === "grundriss_original" ? false : input.fuer_inserat;
  const istTitelbild =
    input.kategorie === "grundriss_original" || !istBild
      ? false
      : input.ist_titelbild;

  if (istTitelbild) {
    demoStore.medien = demoStore.medien.map((m) =>
      m.id !== id && demoSameScope(m, alt) ? { ...m, ist_titelbild: false } : m,
    );
  }
  const updated: Medium = {
    ...alt,
    titel: input.titel.trim(),
    kategorie: input.kategorie,
    fuer_inserat: fuerInserat,
    ist_titelbild: istTitelbild,
    sortierung: input.sortierung,
    gueltig_bis: input.gueltig_bis?.trim() || null,
  };
  demoStore.medien[idx] = updated;
  return updated;
  });
}

export async function medium_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<void>("medium_loeschen", { id });
    }
    demoStore.medien = demoStore.medien.filter((m) => m.id !== id);
    delete demoStore.medienDateien[id];
  });
}

export async function medium_datei_lesen(id: number): Promise<MediumDateiInhalt> {
  if (isTauriRuntime()) {
    return invoke<MediumDateiInhalt>("medium_datei_lesen", { id });
  }
  const found = demoStore.medienDateien[id];
  if (!found) throw new Error("Mediendatei im Demo-Bestand nicht gefunden.");
  return found;
}

// ---- Inserats-Paket & KI-Textformulierung ----

function demoAsciiSlug(text: string): string {
  const mapped = text
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return mapped || "datei";
}

function demoMedienExt(medium: Medium): string {
  const fromName = medium.original_dateiname.split(".").pop()?.toLowerCase();
  if (fromName && ["jpg", "jpeg", "png", "webp", "pdf"].includes(fromName)) {
    return fromName;
  }
  if (medium.mime_type === "image/png") return "png";
  if (medium.mime_type === "image/webp") return "webp";
  if (medium.mime_type === "application/pdf") return "pdf";
  return "jpg";
}

export async function ki_inseratstext_formulieren(
  faktenText: string,
): Promise<string> {
  if (isTauriRuntime()) {
    return kiAuftrag<string>("inserat", faktenText);
  }
  const zeilen = faktenText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (zeilen.length === 0) {
    return "Gepflegte Mietwohnung in ruhiger Lage. Alle Eckdaten gemäß Exposé.";
  }
  const kopf = zeilen[0];
  const details = zeilen.slice(1).join("\n");
  return [
    `Objektbeschreibung (${kopf})`,
    "",
    "Zur Vermietung steht eine gepflegte Wohneinheit mit folgender Ausstattung und den wichtigsten Eckdaten auf einen Blick:",
    "",
    details,
    "",
    "Bei Interesse freuen wir uns über eine kurze Vorstellung per Nachricht.",
  ]
    .filter((l, idx, arr) => !(l === "" && arr[idx - 1] === ""))
    .join("\n")
    .trim();
}

export async function inserat_paket_exportieren(
  input: InseratExportInput,
): Promise<InseratExportErgebnis> {
  if (isTauriRuntime()) {
    return invoke<InseratExportErgebnis>("inserat_paket_exportieren", {
      input,
    });
  }
  const einheit = demoStore.einheiten.find((e) => e.id === input.einheit_id);
  if (!einheit) {
    throw new Error(`Einheit ID ${input.einheit_id} nicht gefunden.`);
  }
  const objekt = demoStore.objekte.find((o) => o.id === einheit.objekt_id);
  if (!objekt) {
    throw new Error(`Objekt ID ${einheit.objekt_id} nicht gefunden.`);
  }

  const ordnerName = `${demoAsciiSlug(objekt.bezeichnung)}_${demoAsciiSlug(einheit.bezeichnung)}_Inserat`;
  const sep = input.ziel_ordner.includes("/") ? "/" : "\\";
  const base = input.ziel_ordner.replace(/[\\/]+$/, "");
  const exportOrdner = `${base}${sep}${ordnerName}`;
  const textDatei = `${exportOrdner}${sep}inseratstext.txt`;

  const exportierteMedien: string[] = [];
  let uebersprungen = 0;
  let nummer = 1;

  for (const medId of input.medien_ids) {
    const medium = demoStore.medien.find((m) => m.id === medId);
    const gehoertZuEinheit =
      medium &&
      (medium.einheit_id === einheit.id ||
        (medium.objekt_id === objekt.id && medium.einheit_id === null));
    if (
      !medium ||
      !gehoertZuEinheit ||
      !medium.fuer_inserat ||
      ["grundriss_original", "vertrag", "uebergabe"].includes(medium.kategorie)
    ) {
      uebersprungen += 1;
      continue;
    }
    const slug = medium.ist_titelbild
      ? "titelbild"
      : demoAsciiSlug(medium.titel);
    const ext = demoMedienExt(medium);
    const dateiName = `${String(nummer).padStart(2, "0")}_${slug}.${ext}`;
    exportierteMedien.push(`${exportOrdner}${sep}${dateiName}`);
    nummer += 1;
  }

  return {
    export_ordner: exportOrdner,
    text_datei: textDatei,
    exportierte_medien: exportierteMedien,
    uebersprungene_medien: uebersprungen,
  };
}

// ---- Finanzierungen & Darlehen (Phase 2) ----

function demoMonatsZinsCent(restschuldCent: number, zinssatzBp: number): number {
  if (restschuldCent <= 0 || zinssatzBp <= 0) return 0;
  return Math.trunc((restschuldCent * zinssatzBp + 60000) / 120000);
}

function demoSimuliereDarlehen(
  d: Darlehen,
  zielStichtag?: string | null,
): DarlehenBerechnung {
  const stichtag = zielStichtag?.trim() || getHeuteIso();
  const staendeSortiert = [...d.staende].sort((a, b) =>
    a.stichtag.localeCompare(b.stichtag),
  );
  const letzterStand = [...staendeSortiert]
    .reverse()
    .find((s) => s.stichtag <= stichtag && s.stichtag >= d.stichtag);

  const basisStichtag = letzterStand ? letzterStand.stichtag : d.stichtag;
  const basisRestschuld = letzterStand
    ? letzterStand.restschuld_cent
    : d.restschuld_stichtag_cent;

  const monatlicheRate =
    d.zahlungsrhythmus === "quartalsweise"
      ? Math.trunc((d.rate_cent + 1) / 3)
      : d.rate_cent;

  const [basisJahr, basisMonat, basisTag] = parseIsoDateParts(basisStichtag);
  const [zielJahr, zielMonat] = parseIsoDateParts(stichtag);
  const zinsbEndeYm = d.zinsbindung_ende ? d.zinsbindung_ende.slice(0, 7) : null;
  const zinsbEndeJahr = d.zinsbindung_ende
    ? Number.parseInt(d.zinsbindung_ende.slice(0, 4), 10)
    : zielJahr;
  const planEndJahr = Math.max(zielJahr + 10, zinsbEndeJahr, basisJahr + 10);

  let startY = basisJahr;
  let startM = basisMonat;
  // Wenn Basis-Stichtag am Monatsende (>= 28) liegt, beginnt die Fortschreibung im Folgemonat
  if (basisTag >= 28) {
    startM += 1;
    if (startM > 12) {
      startM = 1;
      startY += 1;
    }
  }

  let schuld = d.status === "abgeloest" ? 0 : Math.max(0, basisRestschuld);
  let aktuelleRestschuld = schuld;
  let aktuellerZins =
    d.status === "abgeloest" ? 0 : demoMonatsZinsCent(schuld, d.zinssatz_bp);
  let aktuellerTilgung =
    d.status === "abgeloest" || d.typ === "endfaellig"
      ? 0
      : Math.min(schuld, Math.max(0, monatlicheRate - aktuellerZins));
  let restschuldZinsbindungEnde: number | null = null;

  const planByJahr = new Map<number, TilgungsplanJahr>();
  const startYm = `${startY}-${String(startM).padStart(2, "0")}`;
  const zielYm = `${zielJahr}-${String(zielMonat).padStart(2, "0")}`;

  if (zinsbEndeYm && zinsbEndeYm < startYm) {
    restschuldZinsbindungEnde = schuld;
  }

  let y = startY;
  let m = startM;
  while (y <= planEndJahr) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    let eintrag = planByJahr.get(y);
    if (!eintrag) {
      eintrag = {
        jahr: y,
        anfangsschuld_cent: schuld,
        zinsen_cent: 0,
        tilgung_cent: 0,
        sondertilgung_cent: 0,
        restschuld_ende_cent: schuld,
      };
      planByJahr.set(y, eintrag);
    }

    let zinsMonat = 0;
    let tilgMonat = 0;
    if (d.status === "aktiv" && schuld > 0) {
      zinsMonat = demoMonatsZinsCent(schuld, d.zinssatz_bp);
      if (d.typ !== "endfaellig") {
        tilgMonat = Math.min(schuld, Math.max(0, monatlicheRate - zinsMonat));
        schuld -= tilgMonat;
      }
      eintrag.zinsen_cent += zinsMonat;
      eintrag.tilgung_cent += tilgMonat;

      if (m === 12 && d.sondertilgung_jahr_cent > 0 && schuld > 0) {
        const sonder = Math.min(schuld, d.sondertilgung_jahr_cent);
        schuld -= sonder;
        eintrag.sondertilgung_cent += sonder;
      }
    }
    eintrag.restschuld_ende_cent = schuld;

    if (ym === zielYm) {
      aktuelleRestschuld = schuld;
      aktuellerZins = zinsMonat;
      aktuellerTilgung = tilgMonat;
    }
    if (zinsbEndeYm && ym === zinsbEndeYm) {
      restschuldZinsbindungEnde = schuld;
    }

    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }

  if (zielYm < startYm) {
    aktuelleRestschuld = basisRestschuld;
  }

  const getilgtBp =
    d.ursprungsbetrag_cent > 0
      ? Math.max(
          0,
          Math.min(
            10000,
            Math.trunc(
              ((d.ursprungsbetrag_cent - aktuelleRestschuld) * 10000 +
                Math.trunc(d.ursprungsbetrag_cent / 2)) /
                d.ursprungsbetrag_cent,
            ),
          ),
        )
      : 0;

  return {
    darlehen: { ...d, staende: staendeSortiert },
    basis_stichtag: basisStichtag,
    basis_restschuld_cent: basisRestschuld,
    aktuelle_restschuld_cent: aktuelleRestschuld,
    aktueller_monat_zins_cent: aktuellerZins,
    aktueller_monat_tilgung_cent: aktuellerTilgung,
    monatliche_rate_cent: d.status === "abgeloest" ? 0 : monatlicheRate,
    restschuld_zinsbindung_ende_cent: restschuldZinsbindungEnde,
    getilgt_prozent_bp: getilgtBp,
    tilgungsplan: Array.from(planByJahr.values()).filter(
      (j) => j.jahr >= basisJahr && j.jahr <= zielJahr + 10,
    ),
  };
}

export async function darlehen_liste(
  objektId?: number | null,
): Promise<Darlehen[]> {
  if (isTauriRuntime()) {
    return invoke<Darlehen[]>("darlehen_liste", {
      objekt_id: objektId ?? null,
    });
  }
  const liste =
    objektId !== undefined && objektId !== null
      ? demoStore.darlehen.filter((d) =>
          d.objekte.some((o) => o.objekt_id === objektId),
        )
      : demoStore.darlehen;
  return liste.map((d) => ({
    ...d,
    objekte: [...d.objekte],
    staende: [...d.staende],
  }));
}

export async function darlehen_speichern(
  id: number | null,
  input: DarlehenInput,
): Promise<Darlehen> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Darlehen>("darlehen_speichern", { id, input });
    }
  const summeProzent = input.objekte.reduce(
    (acc, o) => acc + o.anteil_prozent,
    0,
  );
  if (summeProzent > 100) {
    throw new Error("Die Summe der Objektanteile darf 100 % nicht überschreiten.");
  }
  const objAnteile: DarlehenObjektAnteil[] = input.objekte.map((o) => ({
    objekt_id: o.objekt_id,
    objekt_bezeichnung:
      demoStore.objekte.find((obj) => obj.id === o.objekt_id)?.bezeichnung ??
      `Objekt #${o.objekt_id}`,
    anteil_prozent: o.anteil_prozent,
  }));

  if (id !== null) {
    const idx = demoStore.darlehen.findIndex((d) => d.id === id);
    if (idx < 0) throw new Error(`Darlehen ID ${id} nicht gefunden.`);
    const updated: Darlehen = {
      ...demoStore.darlehen[idx],
      ...input,
      objekte: objAnteile,
    };
    demoStore.darlehen[idx] = updated;
    return updated;
  }

  const neu: Darlehen = {
    id: nextDemoId(),
    ...input,
    objekte: objAnteile,
    staende: [],
  };
  demoStore.darlehen.push(neu);
  return neu;
  });
}

export async function darlehen_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<void>("darlehen_loeschen", { id });
    }
    demoStore.darlehen = demoStore.darlehen.filter((d) => d.id !== id);
    deleteDemoMedien((m) => m.darlehen_id === id);
  });
}

export async function darlehen_stand_speichern(
  input: DarlehenStandInput,
): Promise<DarlehenStand> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<DarlehenStand>("darlehen_stand_speichern", { input });
    }
    const d = demoStore.darlehen.find((item) => item.id === input.darlehen_id);
    if (!d) throw new Error(`Darlehen ID ${input.darlehen_id} nicht gefunden.`);

    const existingIdx = d.staende.findIndex((s) => s.stichtag === input.stichtag);
    if (existingIdx >= 0) {
      const updated: DarlehenStand = {
        ...d.staende[existingIdx],
        ...input,
      };
      d.staende[existingIdx] = updated;
      return updated;
    }
    const created: DarlehenStand = {
      id: nextDemoId(),
      ...input,
    };
    d.staende.push(created);
    return created;
  });
}

export async function darlehen_stand_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<void>("darlehen_stand_loeschen", { id });
    }
    for (const d of demoStore.darlehen) {
      d.staende = d.staende.filter((s) => s.id !== id);
    }
  });
}

export async function darlehen_berechnen(
  id: number,
  stichtag?: string | null,
): Promise<DarlehenBerechnung> {
  if (isTauriRuntime()) {
    return invoke<DarlehenBerechnung>("darlehen_berechnen", {
      id,
      stichtag: stichtag ?? null,
    });
  }
  const d = demoStore.darlehen.find((item) => item.id === id);
  if (!d) throw new Error(`Darlehen ID ${id} nicht gefunden.`);
  return demoSimuliereDarlehen(d, stichtag);
}

export async function finanzierungen_uebersicht(
  stichtag?: string | null,
  objektId?: number | null,
): Promise<FinanzierungenUebersicht> {
  if (isTauriRuntime()) {
    return invoke<FinanzierungenUebersicht>("finanzierungen_uebersicht", {
      stichtag: stichtag ?? null,
      objekt_id: objektId ?? null,
    });
  }
  const zielStichtag = stichtag?.trim() || getHeuteIso();
  const gefiltert =
    objektId !== undefined && objektId !== null
      ? demoStore.darlehen.filter((d) =>
          d.objekte.some((o) => o.objekt_id === objektId),
        )
      : demoStore.darlehen;

  const berechnungen = gefiltert.map((d) =>
    demoSimuliereDarlehen(d, zielStichtag),
  );

  const anteilFaktor = (d: Darlehen): number => {
    if (objektId === undefined || objektId === null) return 100;
    return d.objekte.find((o) => o.objekt_id === objektId)?.anteil_prozent ?? 0;
  };
  const gewichtet = (cent: number, faktor: number): number =>
    faktor === 100 ? cent : Math.trunc((cent * faktor + 50) / 100);

  let gesamtRestschuld = 0;
  let monBelastung = 0;
  let monZins = 0;
  let monTilg = 0;
  let naechsteZinsbindung: string | null = null;
  let naechstesDarlehen: string | null = null;

  for (const b of berechnungen) {
    if (b.darlehen.status !== "aktiv") continue;
    const f = anteilFaktor(b.darlehen);
    gesamtRestschuld += gewichtet(b.aktuelle_restschuld_cent, f);
    monBelastung += gewichtet(b.monatliche_rate_cent, f);
    monZins += gewichtet(b.aktueller_monat_zins_cent, f);
    monTilg += gewichtet(b.aktueller_monat_tilgung_cent, f);

    const zb = b.darlehen.zinsbindung_ende;
    if (
      zb &&
      zb >= zielStichtag &&
      (!naechsteZinsbindung || zb < naechsteZinsbindung)
    ) {
      naechsteZinsbindung = zb;
      naechstesDarlehen = b.darlehen.bezeichnung;
    }
  }

  const startJahr = Number.parseInt(zielStichtag.slice(0, 4), 10);
  const verlauf: RestschuldVerlaufPunkt[] = [];
  for (let offset = 0; offset <= 10; offset++) {
    const jahr = startJahr + offset;
    let summeJahr = 0;
    for (const b of berechnungen) {
      if (b.darlehen.status !== "aktiv") continue;
      const f = anteilFaktor(b.darlehen);
      const punkt = b.tilgungsplan.find((p) => p.jahr === jahr);
      if (punkt) {
        summeJahr += gewichtet(punkt.restschuld_ende_cent, f);
      }
    }
    verlauf.push({
      jahr,
      datum: `${jahr}-12-31`,
      gesamt_restschuld_cent: summeJahr,
    });
  }

  return {
    stichtag: zielStichtag,
    gesamt_restschuld_cent: gesamtRestschuld,
    monatliche_belastung_cent: monBelastung,
    monatliche_zinsen_cent: monZins,
    monatliche_tilgung_cent: monTilg,
    naechste_zinsbindung: naechsteZinsbindung,
    naechstes_darlehen_bezeichnung: naechstesDarlehen,
    darlehen: berechnungen,
    verlauf,
  };
}

// ---- Zähler & Verbräuche (Phase 3) ----

function demoZaehlerKette(startZaehlerId: number): Zaehler[] {
  const seenBack = new Set<number>();
  let wurzel = demoStore.zaehler.find((z) => z.id === startZaehlerId);
  while (wurzel && !seenBack.has(wurzel.id)) {
    seenBack.add(wurzel.id);
    const vorgaenger = demoStore.zaehler.find(
      (z) => z.ersetzt_durch_id === wurzel!.id,
    );
    if (!vorgaenger) break;
    wurzel = vorgaenger;
  }

  const kette: Zaehler[] = [];
  const seen = new Set<number>();
  let curr = wurzel;
  while (curr && !seen.has(curr.id)) {
    seen.add(curr.id);
    kette.push(curr);
    curr = curr.ersetzt_durch_id
      ? demoStore.zaehler.find((z) => z.id === curr!.ersetzt_durch_id)
      : undefined;
  }
  return kette;
}

function demoPeriodenVerbrauchEinzel(
  zaehlerId: number,
  von: string,
  bis: string,
): number | null {
  const staende = demoStore.zaehlerstaende
    .filter((s) => s.zaehler_id === zaehlerId)
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.id - b.id);
  if (staende.length < 2) return null;

  // Startstand: letzter Stand <= von, sonst erster Stand innerhalb [von, bis]
  let start = [...staende].reverse().find((s) => s.datum <= von);
  if (!start) {
    start = staende.find((s) => s.datum >= von && s.datum <= bis);
  }
  // Endstand: letzter Stand <= bis
  const ende = [...staende].reverse().find((s) => s.datum <= bis);
  if (!start || !ende || ende.datum <= start.datum) return null;
  if (ende.stand_tausendstel < start.stand_tausendstel) return null;
  return ende.stand_tausendstel - start.stand_tausendstel;
}

function demoPeriodenVerbrauchKette(
  startZaehlerId: number,
  von: string,
  bis: string,
): number | null {
  const kette = demoZaehlerKette(startZaehlerId);
  let summe = 0;
  let hatWert = false;
  for (const z of kette) {
    const v = demoPeriodenVerbrauchEinzel(z.id, von, bis);
    if (v !== null) {
      summe += v;
      hatWert = true;
    }
  }
  return hatWert ? summe : null;
}

export async function zaehler_liste(
  objektId?: number | null,
  einheitId?: number | null,
  nurAktive?: boolean,
): Promise<Zaehler[]> {
  if (isTauriRuntime()) {
    const liste = await invoke<Zaehler[]>("zaehler_liste", {
      objekt_id: objektId ?? null,
      einheit_id: einheitId ?? null,
    });
    return nurAktive ? liste.filter((z) => z.aktiv) : liste;
  }
  return demoStore.zaehler
    .filter((z) => {
      if (objektId !== undefined && objektId !== null && z.objekt_id !== objektId) return false;
      if (einheitId !== undefined && einheitId !== null && z.einheit_id !== einheitId) return false;
      if (nurAktive && !z.aktiv) return false;
      return true;
    })
    .map((z) => ({ ...z }));
}

export async function zaehler_speichern(
  id: number | null,
  input: ZaehlerInput,
): Promise<Zaehler> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Zaehler>("zaehler_speichern", { id, input });
    }
    if (id !== null) {
      const idx = demoStore.zaehler.findIndex((z) => z.id === id);
      if (idx < 0) throw new Error(`Zähler ID ${id} nicht gefunden.`);
      const updated: Zaehler = {
        ...demoStore.zaehler[idx],
        ...input,
        bezeichnung: input.bezeichnung.trim(),
        zaehlernummer: input.zaehlernummer.trim(),
        eichfrist_bis: input.eichfrist_bis?.trim() || null,
      };
      demoStore.zaehler[idx] = updated;
      return { ...updated };
    }
    const created: Zaehler = {
      id: nextDemoId(),
      ...input,
      bezeichnung: input.bezeichnung.trim(),
      zaehlernummer: input.zaehlernummer.trim(),
      eichfrist_bis: input.eichfrist_bis?.trim() || null,
      ersetzt_durch_id: null,
    };
    demoStore.zaehler.push(created);
    return { ...created };
  });
}

export async function zaehler_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<void>("zaehler_loeschen", { id });
    }
    demoStore.zaehler = demoStore.zaehler
      .filter((z) => z.id !== id)
      .map((z) => (z.ersetzt_durch_id === id ? { ...z, ersetzt_durch_id: null } : z));
    demoStore.zaehlerstaende = demoStore.zaehlerstaende.filter(
      (s) => s.zaehler_id !== id,
    );
  });
}

export async function zaehler_wechseln(
  input: ZaehlerWechselnInput,
): Promise<ZaehlerWechselnErgebnis> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<ZaehlerWechselnErgebnis>("zaehler_wechseln", { input });
    }
  const altIdx = demoStore.zaehler.findIndex(
    (z) => z.id === input.alter_zaehler_id,
  );
  if (altIdx < 0) {
    throw new Error(`Zähler ID ${input.alter_zaehler_id} nicht gefunden.`);
  }
  const alt = demoStore.zaehler[altIdx];
  const neuerId = nextDemoId();
  const neuer: Zaehler = {
    id: neuerId,
    objekt_id: alt.objekt_id,
    einheit_id: alt.einheit_id,
    art: alt.art,
    zaehlernummer: input.neue_zaehlernummer.trim(),
    bezeichnung: input.neue_bezeichnung.trim() || alt.bezeichnung,
    einheit_label: alt.einheit_label,
    eichfrist_bis: input.neue_eichfrist_bis?.trim() || null,
    aktiv: true,
    ersetzt_durch_id: null,
  };
  const updatedAlt: Zaehler = {
    ...alt,
    aktiv: false,
    ersetzt_durch_id: neuerId,
  };
  demoStore.zaehler[altIdx] = updatedAlt;
  demoStore.zaehler.push(neuer);
  demoStore.zaehlerstaende.push(
    {
      id: nextDemoId(),
      zaehler_id: alt.id,
      datum: input.wechsel_datum,
      stand_tausendstel: input.endstand_alt_tausendstel,
      anlass: "zaehlerwechsel",
      notiz: input.notiz?.trim() || "Endstand bei Zählerwechsel",
    },
    {
      id: nextDemoId(),
      zaehler_id: neuerId,
      datum: input.wechsel_datum,
      stand_tausendstel: input.anfangsstand_neu_tausendstel,
      anlass: "zaehlerwechsel",
      notiz: input.notiz?.trim() || "Anfangsstand bei Zählerwechsel",
    },
  );
  return { alter_zaehler: updatedAlt, neuer_zaehler: neuer };
  });
}

export async function zaehlerstaende_liste(
  zaehlerId: number,
): Promise<Zaehlerstand[]> {
  if (isTauriRuntime()) {
    return invoke<Zaehlerstand[]>("zaehlerstaende_liste", {
      zaehler_id: zaehlerId,
    });
  }
  return demoStore.zaehlerstaende
    .filter((s) => s.zaehler_id === zaehlerId)
    .sort((a, b) => b.datum.localeCompare(a.datum) || b.id - a.id)
    .map((s) => ({ ...s }));
}

export async function zaehlerstand_speichern(
  input: ZaehlerstandInput,
): Promise<ZaehlerstandSpeichernErgebnis> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<ZaehlerstandSpeichernErgebnis>("zaehlerstand_speichern", {
        input,
      });
    }
    const vorher = demoStore.zaehlerstaende
      .filter((s) => s.zaehler_id === input.zaehler_id && s.datum <= input.datum)
      .sort((a, b) => b.datum.localeCompare(a.datum) || b.id - a.id)[0];

    let warnung: string | null = null;
    if (vorher && input.stand_tausendstel < vorher.stand_tausendstel) {
      warnung = `Der neue Stand liegt unter dem vorherigen Stand vom ${formatDatum(vorher.datum)}.`;
    }

    const created: Zaehlerstand = {
      id: nextDemoId(),
      zaehler_id: input.zaehler_id,
      datum: input.datum,
      stand_tausendstel: input.stand_tausendstel,
      anlass: input.anlass,
      notiz: input.notiz?.trim() || null,
    };
    demoStore.zaehlerstaende.push(created);
    return { stand: created, warnung_ruecklaeufig: warnung };
  });
}

export async function zaehlerstaende_stapel_speichern(
  input: ZaehlerStapelInput,
): Promise<ZaehlerStapelErgebnis> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<ZaehlerStapelErgebnis>("zaehlerstaende_stapel_speichern", {
        input,
      });
    }
    let gespeichert = 0;
    const warnungen: string[] = [];
    for (const e of input.eintraege) {
      const res = await zaehlerstand_speichern({
        zaehler_id: e.zaehler_id,
        datum: input.datum,
        stand_tausendstel: e.stand_tausendstel,
        anlass: input.anlass,
        notiz: e.notiz,
      });
      gespeichert += 1;
      if (res.warnung_ruecklaeufig) {
        const z = demoStore.zaehler.find((item) => item.id === e.zaehler_id);
        warnungen.push(
          `${z?.bezeichnung ?? `Zähler #${e.zaehler_id}`}: ${res.warnung_ruecklaeufig}`,
        );
      }
    }
    return { gespeichert, warnungen };
  });
}

export async function zaehlerstand_loeschen(id: number): Promise<void> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<void>("zaehlerstand_loeschen", { id });
    }
    demoStore.zaehlerstaende = demoStore.zaehlerstaende.filter((s) => s.id !== id);
  });
}

export async function zaehler_verbrauch_uebersicht(
  objektId: number | null,
  jahr: number,
): Promise<ZaehlerVerbrauchUebersicht> {
  if (isTauriRuntime()) {
    return invoke<ZaehlerVerbrauchUebersicht>("zaehler_verbrauch_uebersicht", {
      objekt_id: objektId,
      jahr,
    });
  }
  const vorjahr = jahr - 1;
  const aktVon = `${jahr - 1}-12-31`;
  const aktBis = `${jahr}-12-31`;
  const vjVon = `${vorjahr - 1}-12-31`;
  const vjBis = `${vorjahr}-12-31`;

  const gefiltert =
    objektId !== null
      ? demoStore.zaehler.filter((z) => z.objekt_id === objektId)
      : demoStore.zaehler;

  const zeilen: ZaehlerVerbrauchZeile[] = gefiltert.map((z) => {
    const einh = z.einheit_id
      ? demoStore.einheiten.find((e) => e.id === z.einheit_id)
      : undefined;
    const akt = demoPeriodenVerbrauchKette(z.id, aktVon, aktBis);
    const vj = demoPeriodenVerbrauchKette(z.id, vjVon, vjBis);
    let abweichung: number | null = null;
    if (akt !== null && vj !== null && vj > 0) {
      const diff = akt - vj;
      const half = diff >= 0 ? Math.trunc(vj / 2) : -Math.trunc(vj / 2);
      abweichung = Math.trunc((diff * 1000 + half) / vj);
    }
    const letzter =
      demoStore.zaehlerstaende
        .filter((s) => s.zaehler_id === z.id)
        .sort((a, b) => b.datum.localeCompare(a.datum) || b.id - a.id)[0] ??
      null;

    return {
      zaehler_id: z.id,
      objekt_id: z.objekt_id,
      einheit_id: z.einheit_id,
      einheit_bezeichnung: einh?.bezeichnung ?? null,
      art: z.art,
      zaehlernummer: z.zaehlernummer,
      bezeichnung: z.bezeichnung,
      einheit_label: z.einheit_label,
      eichfrist_bis: z.eichfrist_bis,
      aktiv: z.aktiv,
      ersetzt_durch_id: z.ersetzt_durch_id,
      verbrauch_aktuell_tausendstel: akt,
      verbrauch_vorjahr_tausendstel: vj,
      abweichung_prozent_zehntel: abweichung,
      letzter_stand: letzter,
    };
  });

  return { objekt_id: objektId, jahr, vorjahr, zeilen };
}

// ---- Nebenkostenabrechnung nach BetrKV (Phase 4) ----

function demoRoundRatio(wert: number, zaehler: number, nenner: number): number {
  if (nenner <= 0 || zaehler === 0 || wert === 0) return 0;
  const produkt = wert * zaehler;
  const half = produkt >= 0 ? Math.trunc(nenner / 2) : -Math.trunc(nenner / 2);
  return Math.trunc((produkt + half) / nenner);
}

function demoDefaultUmlageschluessel(objektId: number): NkUmlageschluessel[] {
  return KOSTENARTEN_KATALOG.map((ka) => {
    const gespeichert = demoStore.nkUmlageschluessel.find(
      (s) => s.objekt_id === objektId && s.kostenart === ka.schluessel,
    );
    const betrkvMatch = /^Ja\s*\(([^)]+)\)/.exec(ka.betrkv_hinweis);
    return {
      id: gespeichert?.id ?? null,
      objekt_id: objektId,
      kostenart: ka.schluessel,
      kostenart_bezeichnung: ka.bezeichnung,
      umlagefaehig_standard: ka.umlagefaehig,
      betrkv_nr: betrkvMatch ? betrkvMatch[1] : null,
      schluessel:
        gespeichert?.schluessel ??
        (ka.umlagefaehig ? "flaeche" : "nicht_umlagefaehig"),
      zaehler_art: gespeichert?.zaehler_art ?? null,
    };
  });
}

function demoPersonenTageEinheit(
  einheitId: number,
  von: string,
  bis: string,
): number {
  const historie = demoStore.personen
    .filter((p) => p.einheit_id === einheitId)
    .sort((a, b) => a.gueltig_ab.localeCompare(b.gueltig_ab));
  if (historie.length === 0) return 0;
  let summe = 0;
  const startDate = new Date(`${von}T00:00:00Z`);
  const endDate = new Date(`${bis}T00:00:00Z`);
  for (
    let cur = new Date(startDate);
    cur <= endDate;
    cur.setUTCDate(cur.getUTCDate() + 1)
  ) {
    const iso = cur.toISOString().slice(0, 10);
    let anzahl = 0;
    for (const p of historie) {
      if (p.gueltig_ab <= iso) anzahl = p.anzahl;
      else break;
    }
    summe += anzahl;
  }
  return summe;
}

export async function nk_umlageschluessel_liste(
  objektId: number,
): Promise<NkUmlageschluessel[]> {
  if (isTauriRuntime()) {
    return invoke<NkUmlageschluessel[]>("nk_umlageschluessel_liste", {
      objekt_id: objektId,
    });
  }
  return demoDefaultUmlageschluessel(objektId);
}

export async function nk_umlageschluessel_speichern(
  objektId: number,
  eintraege: NkUmlageschluesselInput[],
): Promise<NkUmlageschluessel[]> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<NkUmlageschluessel[]>("nk_umlageschluessel_speichern", {
        objekt_id: objektId,
        eintraege,
      });
    }
  for (const e of eintraege) {
    const kaInfo = getKostenartInfo(e.kostenart);
    const betrkvMatch = kaInfo
      ? /^Ja\s*\(([^)]+)\)/.exec(kaInfo.betrkv_hinweis)
      : null;
    const item: NkUmlageschluessel = {
      id: nextDemoId(),
      objekt_id: e.objekt_id,
      kostenart: e.kostenart,
      kostenart_bezeichnung: kaInfo?.bezeichnung ?? e.kostenart,
      umlagefaehig_standard: kaInfo?.umlagefaehig ?? false,
      betrkv_nr: betrkvMatch ? betrkvMatch[1] : null,
      schluessel: e.schluessel,
      zaehler_art:
        e.schluessel === "verbrauch_zaehler" ? (e.zaehler_art ?? "kaltwasser") : null,
    };
    const idx = demoStore.nkUmlageschluessel.findIndex(
      (s) => s.objekt_id === e.objekt_id && s.kostenart === e.kostenart,
    );
    if (idx >= 0) demoStore.nkUmlageschluessel[idx] = item;
    else demoStore.nkUmlageschluessel.push(item);
  }
  return demoDefaultUmlageschluessel(objektId);
  });
}

export async function nk_direktzuordnungen_liste(
  objektId: number,
  zeitraumVon: string,
  zeitraumBis: string,
): Promise<NkDirektzuordnung[]> {
  if (isTauriRuntime()) {
    return invoke<NkDirektzuordnung[]>("nk_direktzuordnungen_liste", {
      objekt_id: objektId,
      zeitraum_von: zeitraumVon,
      zeitraum_bis: zeitraumBis,
    });
  }
  return demoStore.nkDirektzuordnungen
    .filter(
      (d) =>
        d.objekt_id === objektId &&
        d.zeitraum_von === zeitraumVon &&
        d.zeitraum_bis === zeitraumBis,
    )
    .map((d) => ({ ...d }));
}

export async function nk_direktzuordnungen_speichern(
  objektId: number,
  zeitraumVon: string,
  zeitraumBis: string,
  eintraege: NkDirektzuordnungInput[],
): Promise<NkDirektzuordnung[]> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<NkDirektzuordnung[]>("nk_direktzuordnungen_speichern", {
        objekt_id: objektId,
        zeitraum_von: zeitraumVon,
        zeitraum_bis: zeitraumBis,
        eintraege,
      });
    }
    demoStore.nkDirektzuordnungen = demoStore.nkDirektzuordnungen.filter(
      (d) =>
        !(
          d.objekt_id === objektId &&
          d.zeitraum_von === zeitraumVon &&
          d.zeitraum_bis === zeitraumBis
        ),
    );
    for (const e of eintraege) {
      demoStore.nkDirektzuordnungen.push({
        id: nextDemoId(),
        ...e,
      });
    }
    return nk_direktzuordnungen_liste(objektId, zeitraumVon, zeitraumBis);
  });
}

export async function nk_abrechnung_berechnen(
  objektId: number,
  zeitraumVon: string,
  zeitraumBis: string,
): Promise<NkAbrechnungErgebnis> {
  if (isTauriRuntime()) {
    return invoke<NkAbrechnungErgebnis>("nk_abrechnung_berechnen", {
      objekt_id: objektId,
      zeitraum_von: zeitraumVon,
      zeitraum_bis: zeitraumBis,
    });
  }
  const objekt = demoStore.objekte.find((o) => o.id === objektId);
  if (!objekt) throw new Error(`Objekt ID ${objektId} nicht gefunden.`);

  const objEinheiten = demoStore.einheiten.filter((e) => e.objekt_id === objektId);
  const periodeTage = Math.max(1, diffDaysInclusive(zeitraumVon, zeitraumBis));
  const gesamtFlaeche = objEinheiten.reduce(
    (acc, e) => acc + e.wohnflaeche_hundertstel,
    0,
  );
  const schluesselListe = demoDefaultUmlageschluessel(objektId);
  const schluesselMap = new Map(schluesselListe.map((s) => [s.kostenart, s]));

  const pruefHinweise: NkPruefHinweis[] = [];
  const kostenSammler = new Map<
    string,
    { sumCent: number; sum35a: number; anzahl: number }
  >();

  for (const b of demoStore.buchungen) {
    if (b.objekt_id !== objektId) continue;
    if (
      b.buchungsart !== "ausgabe" &&
      !(b.buchungsart === "gutschrift" && b.kostenart !== null)
    ) {
      continue;
    }

    const kostenCent = -b.betrag_brutto_cent;
    let anteilCent = 0;
    let anteil35a = 0;
    let inPeriode = false;

    if (b.leistungszeitraum_von && b.leistungszeitraum_bis) {
      const effVon =
        b.leistungszeitraum_von > zeitraumVon
          ? b.leistungszeitraum_von
          : zeitraumVon;
      const effBis =
        b.leistungszeitraum_bis < zeitraumBis
          ? b.leistungszeitraum_bis
          : zeitraumBis;
      if (effVon <= effBis) {
        inPeriode = true;
        const schnittTage = diffDaysInclusive(effVon, effBis);
        const gesamtTage = Math.max(
          1,
          diffDaysInclusive(b.leistungszeitraum_von, b.leistungszeitraum_bis),
        );
        anteilCent = demoRoundRatio(kostenCent, schnittTage, gesamtTage);
        anteil35a = demoRoundRatio(b.lohnanteil_35a_cent, schnittTage, gesamtTage);
      }
    } else {
      const refDatum = b.zahlungsdatum ?? b.leistungszeitraum_von ?? getHeuteIso();
      if (refDatum >= zeitraumVon && refDatum <= zeitraumBis) {
        inPeriode = true;
        anteilCent = kostenCent;
        anteil35a = b.lohnanteil_35a_cent;
        pruefHinweise.push({
          schweregrad: "hinweis",
          titel: "Buchung ohne Leistungszeitraum",
          beschreibung: `${b.aussteller ?? "Buchung"}: Leistungszeitraum fehlt, daher nach Datum ${formatDatum(refDatum)} zugeordnet.`,
          buchung_id: b.id,
        });
      }
    }

    if (!inPeriode) continue;
    if (b.zahlungsstatus === "offen") {
      pruefHinweise.push({
        schweregrad: "warnung",
        titel: "Offene Ausgabe im Abrechnungszeitraum",
        beschreibung: `${b.aussteller ?? "Ausgabe"} (${b.beschreibung ?? "ohne Beschreibung"}) ist noch als „offen“ markiert.`,
        buchung_id: b.id,
      });
    }

    const ka = b.kostenart ?? "sonstige_betriebskosten";
    const prev = kostenSammler.get(ka) ?? { sumCent: 0, sum35a: 0, anzahl: 0 };
    kostenSammler.set(ka, {
      sumCent: prev.sumCent + anteilCent,
      sum35a: prev.sum35a + anteil35a,
      anzahl: prev.anzahl + 1,
    });
  }

  // Aktive Verträge im Zeitraum ermitteln
  const vertragSegmente = demoStore.vertraege
    .filter((v) => objEinheiten.some((e) => e.id === v.einheit_id))
    .map((v) => {
      const effVon = v.vertragsbeginn > zeitraumVon ? v.vertragsbeginn : zeitraumVon;
      const vEnde = v.vertragsende ?? zeitraumBis;
      const effBis = vEnde < zeitraumBis ? vEnde : zeitraumBis;
      return { vertrag: v, effVon, effBis };
    })
    .filter((seg) => seg.effVon <= seg.effBis);

  const mieterPosByVertrag = new Map<number, NkMieterKostenPosition[]>();
  for (const seg of vertragSegmente) {
    mieterPosByVertrag.set(seg.vertrag.id, []);
  }

  const kostenartenErgebnisse: NkKostenartErgebnis[] = [];
  let gesamtObjektkosten = 0;
  let summeUmlagefaehigMieter = 0;
  let summeVermieterAnteil = 0;

  for (const kaInfo of KOSTENARTEN_KATALOG) {
    const sammler = kostenSammler.get(kaInfo.schluessel);
    if (!sammler) continue;
    const schl = schluesselMap.get(kaInfo.schluessel)!;
    gesamtObjektkosten += sammler.sumCent;

    let summeMieterDieserKa = 0;
    if (schl.schluessel !== "nicht_umlagefaehig") {
      // Nenner über alle Einheiten bestimmen
      const einheitGewicht = new Map<number, number>();
      let gesamtGewicht = 0;
      let basisLabel = "";

      if (schl.schluessel === "flaeche") {
        for (const e of objEinheiten) {
          einheitGewicht.set(e.id, e.wohnflaeche_hundertstel);
          gesamtGewicht += e.wohnflaeche_hundertstel;
        }
        basisLabel = `Wohnfläche (${formatWohnflaeche(gesamtGewicht)})`;
      } else if (schl.schluessel === "einheiten") {
        for (const e of objEinheiten) {
          einheitGewicht.set(e.id, 1);
          gesamtGewicht += 1;
        }
        basisLabel = `${gesamtGewicht} Einheiten`;
      } else if (schl.schluessel === "personen_tage") {
        for (const e of objEinheiten) {
          const pt = demoPersonenTageEinheit(e.id, zeitraumVon, zeitraumBis);
          einheitGewicht.set(e.id, pt);
          gesamtGewicht += pt;
        }
        basisLabel = `${gesamtGewicht} Personentage`;
      } else if (schl.schluessel === "verbrauch_zaehler") {
        const art = schl.zaehler_art ?? "kaltwasser";
        for (const e of objEinheiten) {
          const z = demoStore.zaehler.find(
            (item) =>
              item.objekt_id === objektId &&
              item.einheit_id === e.id &&
              item.art === art,
          );
          const v = z
            ? (demoPeriodenVerbrauchKette(z.id, zeitraumVon, zeitraumBis) ?? 0)
            : 0;
          einheitGewicht.set(e.id, v);
          gesamtGewicht += v;
        }
        basisLabel = `Zählerverbrauch (${art})`;
      } else if (schl.schluessel === "direkt") {
        basisLabel = "Direktzuordnung";
      }

      for (const seg of vertragSegmente) {
        const e = objEinheiten.find((item) => item.id === seg.vertrag.einheit_id)!;
        if (e.nutzungsart === "eigengenutzt") continue;

        let anteilEinheitCent = 0;
        let anteilEinheit35a = 0;
        let einheitAnteilLabel = "—";

        if (schl.schluessel === "direkt") {
          const direkt = demoStore.nkDirektzuordnungen.find(
            (d) =>
              d.objekt_id === objektId &&
              d.zeitraum_von === zeitraumVon &&
              d.zeitraum_bis === zeitraumBis &&
              d.kostenart === kaInfo.schluessel &&
              d.einheit_id === e.id,
          );
          anteilEinheitCent = direkt?.betrag_cent ?? 0;
          einheitAnteilLabel = "Direktbetrag";
        } else if (gesamtGewicht > 0) {
          const g = einheitGewicht.get(e.id) ?? 0;
          anteilEinheitCent = demoRoundRatio(sammler.sumCent, g, gesamtGewicht);
          anteilEinheit35a = demoRoundRatio(sammler.sum35a, g, gesamtGewicht);
          einheitAnteilLabel =
            schl.schluessel === "flaeche"
              ? formatWohnflaeche(g)
              : String(g);
        }

        const aktiveTage = diffDaysInclusive(seg.effVon, seg.effBis);
        const mieterBetragCent = demoRoundRatio(
          anteilEinheitCent,
          aktiveTage,
          periodeTage,
        );
        const mieter35aCent = demoRoundRatio(
          anteilEinheit35a,
          aktiveTage,
          periodeTage,
        );

        summeMieterDieserKa += mieterBetragCent;
        mieterPosByVertrag.get(seg.vertrag.id)!.push({
          kostenart: kaInfo.schluessel,
          kostenart_bezeichnung: kaInfo.bezeichnung,
          schluessel: schl.schluessel,
          gesamtkosten_cent: sammler.sumCent,
          verteilungsbasis_label: basisLabel,
          einheit_anteil_label: einheitAnteilLabel,
          anteil_einheit_cent: anteilEinheitCent,
          zeitanteil_tage: aktiveTage,
          periode_tage: periodeTage,
          mieter_betrag_cent: mieterBetragCent,
          lohnanteil_35a_cent: mieter35aCent,
        });
      }
    }

    const vermieterAnteil = sammler.sumCent - summeMieterDieserKa;
    summeUmlagefaehigMieter += summeMieterDieserKa;
    summeVermieterAnteil += vermieterAnteil;

    kostenartenErgebnisse.push({
      kostenart: kaInfo.schluessel,
      kostenart_bezeichnung: kaInfo.bezeichnung,
      schluessel: schl.schluessel,
      zaehler_art: schl.zaehler_art,
      gesamt_kosten_cent: sammler.sumCent,
      umlagefaehig_an_mieter_cent: summeMieterDieserKa,
      vermieter_anteil_cent: vermieterAnteil,
      anzahl_buchungen: sammler.anzahl,
    });
  }

  const mieterAbrechnungen: NkMieterAbrechnung[] = vertragSegmente.map((seg) => {
    const e = objEinheiten.find((item) => item.id === seg.vertrag.einheit_id)!;
    const positionen = mieterPosByVertrag.get(seg.vertrag.id) ?? [];
    const summeKosten = positionen.reduce((acc, p) => acc + p.mieter_betrag_cent, 0);
    const summe35a = positionen.reduce((acc, p) => acc + p.lohnanteil_35a_cent, 0);
    const aktiveTage = diffDaysInclusive(seg.effVon, seg.effBis);

    const kListe = demoStore.mietkonditionen
      .filter((k) => k.vertrag_id === seg.vertrag.id)
      .sort((a, b) => a.gueltig_ab.localeCompare(b.gueltig_ab));

    let vorauszahlungen = 0;
    for (const b of demoStore.buchungen) {
      if (
        b.vertrag_id !== seg.vertrag.id ||
        b.buchungsart !== "miete_ist" ||
        b.zahlungsstatus !== "bezahlt"
      ) {
        continue;
      }
      const refDatum = b.leistungszeitraum_von ?? b.zahlungsdatum;
      if (!refDatum || refDatum < zeitraumVon || refDatum > zeitraumBis) continue;
      let kond: Mietkondition | undefined;
      for (const k of kListe) {
        if (k.gueltig_ab <= refDatum) kond = k;
        else break;
      }
      if (!kond && kListe.length > 0) kond = kListe[0];
      const [, nkAnteil] = demoTeileMieteIstCent(b.betrag_brutto_cent, kond);
      vorauszahlungen += nkAnteil;
    }

    const bestehendeBuchung = demoStore.buchungen.find(
      (b) =>
        b.buchungsart === "nk_abrechnung_vorjahr" &&
        b.vertrag_id === seg.vertrag.id &&
        b.leistungszeitraum_von === zeitraumVon &&
        b.leistungszeitraum_bis === zeitraumBis,
    );

    return {
      vertrag_id: seg.vertrag.id,
      einheit_id: e.id,
      einheit_bezeichnung: e.bezeichnung,
      mietername: seg.vertrag.mietername,
      mitmieter: seg.vertrag.mitmieter,
      zeitraum_von: seg.effVon,
      zeitraum_bis: seg.effBis,
      aktive_tage: aktiveTage,
      periode_tage: periodeTage,
      wohnflaeche_hundertstel: e.wohnflaeche_hundertstel,
      summe_kosten_cent: summeKosten,
      vorauszahlungen_cent: vorauszahlungen,
      saldo_cent: summeKosten - vorauszahlungen,
      lohnanteil_35a_cent: summe35a,
      bereits_abgeschlossen: Boolean(bestehendeBuchung),
      buchung_id_mietkonto: bestehendeBuchung?.id ?? null,
      positionen,
    };
  });

  const key = `${objektId}|${zeitraumVon}|${zeitraumBis}`;
  const statusInfo = demoStore.nkAbrechnungen[key] ?? {
    id: null,
    status: "entwurf",
    abgeschlossen_am: null,
  };

  // Vorjahres-Vollständigkeitsprüfung für umlagefähige Kostenarten (ohne Instandhaltung)
  const vjVonJahr = Number.parseInt(zeitraumVon.slice(0, 4), 10) - 1;
  const vjBisJahr = Number.parseInt(zeitraumBis.slice(0, 4), 10) - 1;
  if (Number.isFinite(vjVonJahr) && Number.isFinite(vjBisJahr) && vjVonJahr >= 1900) {
    const vjVon = `${vjVonJahr}${zeitraumVon.slice(4)}`;
    const vjBis = `${vjBisJahr}${zeitraumBis.slice(4)}`;
    const vjAnzahl = new Map<string, number>();
    for (const b of demoStore.buchungen) {
      if (b.objekt_id !== objektId || b.buchungsart !== "ausgabe" || !b.kostenart) continue;
      if (b.kostenart === "instandhaltung") continue;
      const schl = schluesselMap.get(b.kostenart);
      if (!schl || schl.schluessel === "nicht_umlagefaehig") continue;
      let imVj = false;
      if (b.leistungszeitraum_von && b.leistungszeitraum_bis) {
        imVj = b.leistungszeitraum_von <= vjBis && b.leistungszeitraum_bis >= vjVon;
      } else {
        const refD = b.zahlungsdatum ?? b.leistungszeitraum_von;
        imVj = Boolean(refD && refD >= vjVon && refD <= vjBis);
      }
      if (imVj) {
        vjAnzahl.set(b.kostenart, (vjAnzahl.get(b.kostenart) ?? 0) + 1);
      }
    }
    for (const [ka, anzahlVj] of vjAnzahl.entries()) {
      const kaInfo = getKostenartInfo(ka);
      const label = kaInfo?.bezeichnung ?? ka;
      const akt = kostenSammler.get(ka)?.anzahl ?? 0;
      if (akt === 0) {
        pruefHinweise.push({
          schweregrad: "hinweis",
          titel: `${label} fehlt bisher im Zeitraum`,
          beschreibung: `${objekt.bezeichnung}: ${label} war im Vorjahreszeitraum (${anzahlVj}×) erfasst, fehlt im gewählten Zeitraum aber bisher vollständig.`,
          buchung_id: null,
        });
      } else if (anzahlVj >= 2 && akt < anzahlVj) {
        pruefHinweise.push({
          schweregrad: "hinweis",
          titel: `${label} unvollständig (${akt} von ${anzahlVj})`,
          beschreibung: `${objekt.bezeichnung}: ${label} — bisher ${akt} von ${anzahlVj} Buchungen gegenüber dem Vorjahreszeitraum.`,
          buchung_id: null,
        });
      }
    }
  }

  return {
    objekt_id: objektId,
    objekt_bezeichnung: objekt.bezeichnung,
    objekt_adresse: [objekt.strasse, `${objekt.plz} ${objekt.ort}`.trim()]
      .filter(Boolean)
      .join(", "),
    zeitraum_von: zeitraumVon,
    zeitraum_bis: zeitraumBis,
    periode_tage: periodeTage,
    gesamt_flaeche_hundertstel: gesamtFlaeche,
    gesamt_objektkosten_cent: gesamtObjektkosten,
    summe_umlagefaehig_mieter_cent: summeUmlagefaehigMieter,
    summe_vermieter_anteil_cent: summeVermieterAnteil,
    summe_vorauszahlungen_cent: mieterAbrechnungen.reduce(
      (a, m) => a + m.vorauszahlungen_cent,
      0,
    ),
    summe_saldo_cent: mieterAbrechnungen.reduce((a, m) => a + m.saldo_cent, 0),
    summe_35a_mieter_cent: mieterAbrechnungen.reduce(
      (a, m) => a + m.lohnanteil_35a_cent,
      0,
    ),
    status: statusInfo,
    kostenarten: kostenartenErgebnisse,
    mieter_abrechnungen: mieterAbrechnungen,
    pruef_hinweise: pruefHinweise,
  };
}

export async function nk_abrechnung_abschliessen(
  objektId: number,
  zeitraumVon: string,
  zeitraumBis: string,
): Promise<NkAbschliessenErgebnis> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<NkAbschliessenErgebnis>("nk_abrechnung_abschliessen", {
        objekt_id: objektId,
        zeitraum_von: zeitraumVon,
        zeitraum_bis: zeitraumBis,
      });
    }
  const erg = await nk_abrechnung_berechnen(objektId, zeitraumVon, zeitraumBis);
  let erzeugt = 0;
  let aktualisiert = 0;

  for (const m of erg.mieter_abrechnungen) {
    if (m.saldo_cent === 0) continue;
    const idx = demoStore.buchungen.findIndex(
      (b) =>
        b.buchungsart === "nk_abrechnung_vorjahr" &&
        b.vertrag_id === m.vertrag_id &&
        b.leistungszeitraum_von === zeitraumVon &&
        b.leistungszeitraum_bis === zeitraumBis,
    );
    const beschreibung = `NK-Abrechnung ${formatDatum(zeitraumVon)} – ${formatDatum(zeitraumBis)} (${m.einheit_bezeichnung})`;
    if (idx >= 0) {
      demoStore.buchungen[idx] = {
        ...demoStore.buchungen[idx],
        betrag_brutto_cent: m.saldo_cent,
        lohnanteil_35a_cent: m.lohnanteil_35a_cent,
        beschreibung,
      };
      aktualisiert += 1;
    } else {
      demoStore.buchungen.unshift({
        id: nextDemoId(),
        objekt_id: objektId,
        einheit_id: m.einheit_id,
        vertrag_id: m.vertrag_id,
        beleg_id: null,
        bankumsatz_id: null,
        buchungsart: "nk_abrechnung_vorjahr",
        zahlungsstatus: "offen",
        kostenart: null,
        aussteller: m.mietername,
        empfaenger_iban: null,
        verwendungszweck: null,
        beschreibung,
        zahlungsdatum: null,
        leistungszeitraum_von: zeitraumVon,
        leistungszeitraum_bis: zeitraumBis,
        betrag_brutto_cent: m.saldo_cent,
        lohnanteil_35a_cent: m.lohnanteil_35a_cent,
      });
      erzeugt += 1;
    }
  }

  const key = `${objektId}|${zeitraumVon}|${zeitraumBis}`;
  const statusInfo: NkAbrechnungStatusInfo = {
    id: demoStore.nkAbrechnungen[key]?.id ?? nextDemoId(),
    status: "abgeschlossen",
    abgeschlossen_am: getHeuteIso(),
  };
  demoStore.nkAbrechnungen[key] = statusInfo;

  return {
    abrechnung_status: statusInfo,
    erzeugte_buchungen: erzeugt,
    aktualisierte_buchungen: aktualisiert,
  };
  });
}

// ---- Dashboard (Workstream 2) ----

const DEMO_INSTANDHALTUNG_SATZ_CENT_PRO_QM =
  STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM;

function demoBerechneDeltaBp(aktuell: number, vorjahr: number): number | null {
  if (vorjahr <= 0) return null;
  const diff = Math.trunc(aktuell) - Math.trunc(vorjahr);
  const prev = Math.trunc(vorjahr);
  if (diff >= 0) {
    return Math.trunc((diff * 10_000 + Math.trunc(prev / 2)) / prev);
  }
  return -Math.trunc((-diff * 10_000 + Math.trunc(prev / 2)) / prev);
}

function demoMonateZwischen(vonIso: string, bisIso: string): number {
  if (bisIso <= vonIso) return 0;
  const [vy, vm, vd] = vonIso.split("-").map((s) => Number.parseInt(s, 10));
  const [by, bm, bd] = bisIso.split("-").map((s) => Number.parseInt(s, 10));
  let m = (by - vy) * 12 + (bm - vm);
  if (bd < vd) m -= 1;
  return Math.max(0, m);
}

export async function dashboard_daten(
  stichtag?: string | null,
): Promise<DashboardDaten> {
  if (isTauriRuntime()) {
    return invoke<DashboardDaten>("dashboard_daten", {
      stichtag: stichtag ?? null,
    });
  }

  const zielStichtag = stichtag?.trim() || getHeuteIso();
  const aktuellesJahr = Number.parseInt(zielStichtag.slice(0, 4), 10) || new Date().getFullYear();
  const zielMonat = Number.parseInt(zielStichtag.slice(5, 7), 10) || 1;

  // 1. 12-Monats-Fenster
  const monatsKeys: string[] = [];
  let y = aktuellesJahr;
  let m = zielMonat;
  for (let i = 0; i < 12; i++) {
    monatsKeys.unshift(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
  }
  const monatsSet = new Set(monatsKeys);

  const jahresMap = new Map<number, { ein: number; aus: number }>();
  jahresMap.set(aktuellesJahr, { ein: 0, aus: 0 });
  const monatsMap = new Map<string, { ein: number; aus: number }>();
  const objektJahrMap = new Map<number, { ein: number; aus: number }>();

  for (const b of demoStore.buchungen) {
    if (b.zahlungsstatus !== "bezahlt" || !b.zahlungsdatum || b.zahlungsdatum > zielStichtag || b.buchungsart === "kaution") {
      continue;
    }
    const bJahr = Number.parseInt(b.zahlungsdatum.slice(0, 4), 10);
    if (!Number.isFinite(bJahr)) continue;
    const ein = b.betrag_brutto_cent > 0 ? b.betrag_brutto_cent : 0;
    const aus = b.betrag_brutto_cent < 0 ? -b.betrag_brutto_cent : 0;

    const jEntry = jahresMap.get(bJahr) ?? { ein: 0, aus: 0 };
    jEntry.ein += ein;
    jEntry.aus += aus;
    jahresMap.set(bJahr, jEntry);

    const mKey = b.zahlungsdatum.slice(0, 7);
    if (monatsSet.has(mKey)) {
      const mEntry = monatsMap.get(mKey) ?? { ein: 0, aus: 0 };
      mEntry.ein += ein;
      mEntry.aus += aus;
      monatsMap.set(mKey, mEntry);
    }

    if (bJahr === aktuellesJahr) {
      const oEntry = objektJahrMap.get(b.objekt_id) ?? { ein: 0, aus: 0 };
      oEntry.ein += ein;
      oEntry.aus += aus;
      objektJahrMap.set(b.objekt_id, oEntry);
    }
  }

  const sortierteJahre = Array.from(jahresMap.keys()).sort((a, b) => a - b);
  const jahres_entwicklung: DashboardJahresPunkt[] = sortierteJahre.map((jahr) => {
    const curr = jahresMap.get(jahr)!;
    const prev = jahresMap.get(jahr - 1);
    return {
      jahr,
      einnahmen_cent: curr.ein,
      ausgaben_cent: curr.aus,
      netto_cent: curr.ein - curr.aus,
      einnahmen_delta_bp: prev ? demoBerechneDeltaBp(curr.ein, prev.ein) : null,
    };
  });

  const currJahrPunkt = jahres_entwicklung.find((p) => p.jahr === aktuellesJahr);
  const monats_entwicklung_12m: DashboardMonatsPunkt[] = monatsKeys.map((monat_key) => {
    const val = monatsMap.get(monat_key) ?? { ein: 0, aus: 0 };
    return {
      monat_key,
      einnahmen_cent: val.ein,
      ausgaben_cent: val.aus,
      netto_cent: val.ein - val.aus,
    };
  });

  // 2. Finanzierungs-Snapshot
  const finanzUebersicht = await finanzierungen_uebersicht(zielStichtag, null);
  let anzahlAktiv = 0;
  let ursprungssummeCent = 0;
  const zinsbindungen: DashboardNaechsteZinsbindung[] = [];

  for (const ber of finanzUebersicht.darlehen) {
    if (ber.darlehen.status !== "aktiv") continue;
    anzahlAktiv += 1;
    ursprungssummeCent += ber.darlehen.ursprungsbetrag_cent;
    const zb = ber.darlehen.zinsbindung_ende;
    if (zb && zb >= zielStichtag) {
      zinsbindungen.push({
        darlehen_id: ber.darlehen.id,
        bezeichnung: ber.darlehen.bezeichnung,
        datum: zb,
        monate_verbleibend: demoMonateZwischen(zielStichtag, zb),
        restschuld_bei_ende_cent:
          ber.restschuld_zinsbindung_ende_cent ?? ber.aktuelle_restschuld_cent,
      });
    }
  }
  zinsbindungen.sort(
    (a, b) => a.datum.localeCompare(b.datum) || a.darlehen_id - b.darlehen_id,
  );

  let getilgtProzentBp = 0;
  if (ursprungssummeCent > 0) {
    if (finanzUebersicht.gesamt_restschuld_cent <= 0) {
      getilgtProzentBp = 10_000;
    } else if (finanzUebersicht.gesamt_restschuld_cent < ursprungssummeCent) {
      const getilgt = ursprungssummeCent - finanzUebersicht.gesamt_restschuld_cent;
      getilgtProzentBp = Math.trunc(
        (getilgt * 10_000 + Math.trunc(ursprungssummeCent / 2)) / ursprungssummeCent,
      );
    }
  }

  const finanzierungen: DashboardFinanzierungSnapshot = {
    anzahl_aktiv: anzahlAktiv,
    ursprungssumme_cent: ursprungssummeCent,
    gesamt_restschuld_cent: finanzUebersicht.gesamt_restschuld_cent,
    getilgt_prozent_bp: getilgtProzentBp,
    monatliche_rate_cent: finanzUebersicht.monatliche_belastung_cent,
    monatlicher_zins_cent: finanzUebersicht.monatliche_zinsen_cent,
    monatliche_tilgung_cent: finanzUebersicht.monatliche_tilgung_cent,
    naechste_zinsbindung: zinsbindungen[0] ?? null,
    auslaufende_zinsbindungen: zinsbindungen.filter(
      (z) => z.monate_verbleibend <= 12,
    ),
  };

  // 3. Objekte, Einheiten, aktive Kaltmieten
  const einheitMap = new Map(demoStore.einheiten.map((e) => [e.id, e]));
  let sollKaltmieteMonatCent = 0;
  const objKaltSumme = new Map<number, number>();
  const objVermieteteEinheiten = new Map<number, Set<number>>();

  for (const v of demoStore.vertraege) {
    const aktiv =
      v.vertragsbeginn <= zielStichtag &&
      (!v.vertragsende || v.vertragsende >= zielStichtag);
    if (!aktiv) continue;
    const aktKond = demoStore.mietkonditionen
      .filter(k => k.vertrag_id === v.id && k.gueltig_ab <= zielStichtag)
      .sort((a, b) => b.gueltig_ab.localeCompare(a.gueltig_ab) || b.id - a.id)[0];
    const kaltCent = aktKond?.kaltmiete_cent ?? 0;
    sollKaltmieteMonatCent += kaltCent;
    const einheit = einheitMap.get(v.einheit_id);
    if (einheit) {
      objKaltSumme.set(
        einheit.objekt_id,
        (objKaltSumme.get(einheit.objekt_id) ?? 0) + kaltCent,
      );
      const set = objVermieteteEinheiten.get(einheit.objekt_id) ?? new Set<number>();
      set.add(einheit.id);
      objVermieteteEinheiten.set(einheit.objekt_id, set);
    }
  }

  let gesamtFlaecheHundertstel = 0;
  const objFlaecheMap = new Map<number, number>();
  for (const e of demoStore.einheiten) {
    gesamtFlaecheHundertstel += e.wohnflaeche_hundertstel;
    objFlaecheMap.set(
      e.objekt_id,
      (objFlaecheMap.get(e.objekt_id) ?? 0) + e.wohnflaeche_hundertstel,
    );
  }

  const sortierteObjekte = [...demoStore.objekte].sort(
    (a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de") || a.id - b.id,
  );
  const objekt_ertraege: DashboardObjektErtrag[] = sortierteObjekte.map((o) => {
    const jahresVals = objektJahrMap.get(o.id) ?? { ein: 0, aus: 0 };
    const flaecheGesamt = objFlaecheMap.get(o.id) ?? 0;
    const sumKalt = objKaltSumme.get(o.id) ?? 0;
    const vermieteteIds = objVermieteteEinheiten.get(o.id);
    let vermieteteFlaeche = 0;
    if (vermieteteIds) {
      for (const eid of vermieteteIds) {
        vermieteteFlaeche += einheitMap.get(eid)?.wohnflaeche_hundertstel ?? 0;
      }
    }
    const avgKaltProQm =
      vermieteteFlaeche > 0
        ? Math.trunc(
            (sumKalt * 100 + Math.trunc(vermieteteFlaeche / 2)) / vermieteteFlaeche,
          )
        : null;
    const plzOrt = `${o.plz.trim()} ${o.ort.trim()}`.trim();
    const adresse = [o.strasse.trim(), plzOrt].filter(Boolean).join(", ");
    return {
      objekt_id: o.id,
      bezeichnung: o.bezeichnung,
      adresse,
      einnahmen_jahr_cent: jahresVals.ein,
      ausgaben_jahr_cent: jahresVals.aus,
      netto_jahr_cent: jahresVals.ein - jahresVals.aus,
      durchschnitt_kaltmiete_pro_qm_cent: avgKaltProQm,
      flaeche_hundertstel_qm: flaecheGesamt,
    };
  });

  // 4. Abschluss-Kurzstatus
  const anlageV = await anlage_v_berechnen(aktuellesJahr, null);
  const nkVorjahr = aktuellesJahr - 1;
  const vorjahrPrefix = `${nkVorjahr}-`;
  const abgeschlosseneNk = new Set<number>();
  for (const [key, info] of Object.entries(demoStore.nkAbrechnungen)) {
    if (info.status !== "abgeschlossen") continue;
    const [oidStr, vonStr] = key.split("|");
    if (vonStr?.startsWith(vorjahrPrefix)) {
      abgeschlosseneNk.add(Number.parseInt(oidStr, 10));
    }
  }
  const nkVorjahrOffenAnzahl = sortierteObjekte.filter(
    (o) => !abgeschlosseneNk.has(o.id),
  ).length;
  const abschluss_status: DashboardAbschlussStatus = {
    steuer_jahr: aktuellesJahr,
    anlage_v_pruefpunkte_offen: anlageV.pruef_hinweise.length,
    nk_vorjahr: nkVorjahr,
    nk_vorjahr_offen_anzahl: nkVorjahrOffenAnzahl,
    nk_vorjahr_gesamt_objekte: sortierteObjekte.length,
  };

  const satzCentProQm = Math.max(
    0,
    Math.trunc(
      demoStore.einstellungen.instandhaltung_satz_cent_pro_qm ??
        DEMO_INSTANDHALTUNG_SATZ_CENT_PRO_QM,
    ),
  );

  return {
    stichtag: zielStichtag,
    aktuelles_jahr: aktuellesJahr,
    aktuelles_jahr_einnahmen_cent: currJahrPunkt?.einnahmen_cent ?? 0,
    aktuelles_jahr_ausgaben_cent: currJahrPunkt?.ausgaben_cent ?? 0,
    aktuelles_jahr_netto_cent: currJahrPunkt?.netto_cent ?? 0,
    aktuelles_jahr_einnahmen_delta_bp: currJahrPunkt?.einnahmen_delta_bp ?? null,
    soll_kaltmiete_monat_cent: sollKaltmieteMonatCent,
    freier_cashflow_monat_cent:
      sollKaltmieteMonatCent - finanzierungen.monatliche_rate_cent,
    gesamt_flaeche_hundertstel_qm: gesamtFlaecheHundertstel,
    instandhaltung_satz_cent_pro_qm: satzCentProQm,
    instandhaltung_puffer_jahr_cent: Math.trunc(
      (gesamtFlaecheHundertstel * satzCentProQm + 50) / 100,
    ),
    jahres_entwicklung,
    monats_entwicklung_12m,
    finanzierungen,
    objekt_ertraege,
    abschluss_status,
  };
}

// ---- Steuerberater-Koffer (Workstream 3C) ----

export async function anlage_v_koffer_exportieren(
  jahr: number,
  objektId: number | null,
): Promise<AnlageVKofferErgebnis | null> {
  const defaultName = `Steuerberater_AnlageV_${jahr}.zip`;
  if (isTauriRuntime()) {
    const selected = await dialogSave({
      title: "Steuerberater-Koffer als ZIP speichern",
      defaultPath: defaultName,
      filters: [{ name: "ZIP-Archiv", extensions: ["zip"] }],
    });
    if (typeof selected !== "string" || !selected.trim()) {
      return null;
    }
    return invoke<AnlageVKofferErgebnis>("anlage_v_koffer_exportieren", {
      jahr,
      objekt_id: objektId,
      zielpfad: selected,
    });
  }

  const auswertung = await anlage_v_berechnen(jahr, objektId);
  const belegIds = new Set<number>();
  for (const p of [...auswertung.einnahmen, ...auswertung.werbungskosten]) {
    for (const b of p.buchungen) {
      if (b.beleg_id !== null) belegIds.add(b.beleg_id);
    }
  }
  return {
    ziel_pfad: defaultName,
    anzahl_belege: belegIds.size,
    fehlende_belege: [],
    groesse_bytes: Math.max(2048, belegIds.size * 4096),
  };
}

// ---- Grundriss-Entwürfe ----
// Bindung an die konkrete Mediendatei trennt gleiche IDs in verschiedenen Beständen.
const demoEntwuerfe = new WeakMap<MediumDateiInhalt, GrundrissPlan>();

function demoXmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function demoRenderGrundrissSvg(plan: GrundrissPlan): string {
  if (!plan.titel?.trim() || !plan.raeume?.length || !Array.isArray(plan.waende)) {
    throw new Error("Bitte Titel, Räume und Wände prüfen.");
  }
  const geprueft = plan.massstab_bekannt === true;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const r of plan.raeume) {
    if (!r.name?.trim() || r.polygon_cm?.length < 3) throw new Error("Ein Raum braucht einen Namen und mindestens drei Eckpunkte.");
    for (const [x, y] of r.polygon_cm) {
      if (![x, y].every(n => Number.isInteger(n) && Math.abs(n) <= 100000)) {
        throw new Error("Bitte die Koordinaten in ganzen Zentimetern angeben.");
      }
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  const spanX = Math.max(100, maxX - minX);
  const spanY = Math.max(100, maxY - minY);
  const scale = Math.min(980 / spanX, 640 / spanY);
  const offX = (1200 - spanX * scale) / 2 - minX * scale;
  const offY = (900 - spanY * scale) / 2 - minY * scale + 10;

  const raumFarben: Record<string, string> = {
    wohnen: "#F4F2EC",
    schlafen: "#EEF2EE",
    kueche: "#F7F3EA",
    bad: "#EAF0F2",
    flur: "#F1EFEA",
    balkon: "#E7EFE9",
    abstell: "#ECEAE3",
    sonstiges: "#F3F2EE",
  };

  const raeumeSvg = plan.raeume
    .map((r) => {
      if (r.polygon_cm.length < 3) return "";
      const pts = r.polygon_cm
        .map(([x, y]) => `${(x * scale + offX).toFixed(1)},${(y * scale + offY).toFixed(1)}`)
        .join(" ");
      const cx =
        (r.label_pos_cm?.[0] ??
          r.polygon_cm.reduce((a, [x]) => a + x, 0) / r.polygon_cm.length) *
          scale +
        offX;
      const cy =
        (r.label_pos_cm?.[1] ??
          r.polygon_cm.reduce((a, [, y]) => a + y, 0) / r.polygon_cm.length) *
          scale +
        offY;
      const polygon = r.polygon_cm;
      const doppelteFlaeche = polygon.reduce((summe, [x, y], i) => {
        const [nx, ny] = polygon[(i + 1) % polygon.length];
        return summe + x * ny - nx * y;
      }, 0);
      const flaeche = r.flaeche_hundertstel_qm ?? Math.round(Math.abs(doppelteFlaeche) / 200);
      const flaecheText = geprueft ? `${(flaeche / 100).toFixed(2).replace(".", ",")} m²` : "";
      const farbe = plan.stil === "klassisch" ? "#fff" : raumFarben[r.kategorie] ?? "#F3F2EE";
      let moebel = "";
      if (plan.stil === "moebliert" && polygon.length === 4) {
        const [x, y] = polygon[0];
        const form = r.kategorie === "wohnen" ? '<rect width="190" height="85" rx="10"/><path d="M16 85V16H174V85M95 16V85"/>'
          : r.kategorie === "schlafen" ? '<rect width="90" height="200" rx="6"/><path d="M0 54H90M0 68H90"/><rect x="14" y="9" width="62" height="35" rx="7"/>' : "";
        if (form && polygon[1][0] - x > 300 && polygon[3][1] - y > 260) {
          moebel = `<g transform="translate(${(x + 18) * scale + offX} ${(y + 18) * scale + offY}) scale(${scale})" stroke="#859486" stroke-width="2" fill="#FCFBF7">${form}</g>`;
        }
      }
      return `<polygon points="${pts}" fill="${farbe}" stroke="#D1CCC0" stroke-width="1"/>${moebel}
<text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="600" fill="#1F2421">${demoXmlEscape(r.name)}</text>${
        flaecheText
          ? `<text x="${cx.toFixed(1)}" y="${(cy + 20).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#5C5A52">${flaecheText}</text>`
          : ""
      }`;
    })
    .join("\n");

  const waendeSvg = plan.waende
    .map((w) => {
      const sw = w.typ === "aussen" ? 7 : w.typ === "innen" ? 4 : 3;
      const col = w.typ === "aussen" ? "#1F2421" : "#3D4440";
      const dash = w.typ === "bruestung" ? ' stroke-dasharray="8 6"' : "";
      return `<line x1="${(w.x1_cm * scale + offX).toFixed(1)}" y1="${(w.y1_cm * scale + offY).toFixed(1)}" x2="${(w.x2_cm * scale + offX).toFixed(1)}" y2="${(w.y2_cm * scale + offY).toFixed(1)}" stroke="${col}" stroke-width="${sw}" stroke-linecap="square"${dash}/>`;
    })
    .join("\n");

  const oeffnungen = (plan.oeffnungen ?? []).map(o => {
    const fenster = o.typ.includes("fenster");
    const linie = `x1="${o.x1_cm * scale + offX}" y1="${o.y1_cm * scale + offY}" x2="${o.x2_cm * scale + offX}" y2="${o.y2_cm * scale + offY}"`;
    return `<line ${linie} stroke="#fff" stroke-width="9"/><line ${linie} stroke="${fenster ? "#759999" : "#BDB6A3"}" stroke-width="${fenster ? 4 : 1}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900" width="1200" height="900">
<rect width="1200" height="900" fill="#FFFFFF"/>
<text x="64" y="54" font-family="sans-serif" font-size="24" font-weight="700" fill="#141413">${demoXmlEscape(plan.titel)}</text>
${plan.untertitel ? `<text x="64" y="80" font-family="sans-serif" font-size="14" fill="#5C5A52">${demoXmlEscape(plan.untertitel)}</text>` : ""}
${raeumeSvg}
${waendeSvg}
${oeffnungen}
${plan.stil === "moebliert" ? '<text x="1136" y="54" text-anchor="end" font-family="sans-serif" font-size="16">Möblierungsbeispiel</text>' : ""}
${geprueft ? `<line x1="64" y1="846" x2="${(64 + 200 * scale).toFixed(1)}" y2="846" stroke="#1F2421" stroke-width="3"/>
<text x="64" y="866" font-family="sans-serif" font-size="12" fill="#5C5A52">0 — 1 m — 2 m</text>
<text x="1136" y="866" text-anchor="end" font-family="sans-serif" font-size="12" fill="#8A877D">Schematische Darstellung – Maße und Flächen ca.-Angaben</text>`
: '<text x="64" y="866" font-family="sans-serif" font-size="14" fill="#5C5A52">Schematische Darstellung · nicht maßstabsgetreu</text>'}
</svg>`;
}

export async function ki_grundriss_plan_erstellen(
  input: KiGrundrissPlanInput,
): Promise<GrundrissRenderErgebnis> {
  if (isTauriRuntime()) {
    return kiAuftrag<GrundrissRenderErgebnis>("grundriss", input);
  }

  let plan: GrundrissPlan;
  if (input.vorheriger_plan_json?.trim()) {
    plan = JSON.parse(input.vorheriger_plan_json) as GrundrissPlan;
    if (input.korrektur_hinweis?.trim()) {
      plan = {
        ...plan,
        untertitel: `${plan.untertitel ? `${plan.untertitel} · ` : ""}Angepasst: ${input.korrektur_hinweis.trim()}`,
      };
    }
  } else {
    plan = {
      ...structuredClone(muster as GrundrissPlan),
      titel: input.einheit_name || "Grundriss",
      untertitel: "Beispielzeichnung · keine echte KI-Analyse",
      massstab_bekannt: false,
    };
  }

  return {
    plan,
    svg: demoRenderGrundrissSvg(plan),
  };
}

export async function grundriss_plan_rendern(
  plan: GrundrissPlan,
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("grundriss_plan_rendern", { plan });
  }
  return demoRenderGrundrissSvg(plan);
}

export async function grundriss_als_inserat_speichern(
  input: GrundrissInseratSpeichernInput,
): Promise<Medium> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) {
      return invoke<Medium>("grundriss_als_inserat_speichern", { input });
    }
    return demoGrundrissSpeichern(input, true);
  });
}

function demoGrundrissSpeichern(input: GrundrissInseratSpeichernInput, freigabe: boolean) {
  return medium_hinzufuegen({
    objekt_id: input.objekt_id,
    einheit_id: input.einheit_id ?? null,
    kategorie: "grundriss_inserat",
    titel: input.titel,
    fuer_inserat: freigabe,
    ist_titelbild: false,
    original_dateiname: `${input.titel.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "grundriss"}.png`,
    mime_type: "image/png",
    datei_base64: input.png_base64,
  });
}

export async function grundriss_entwurf_speichern(input: GrundrissEntwurfInput): Promise<Medium> {
  return withCacheInvalidation(async () => {
    if (isTauriRuntime()) return invoke("grundriss_entwurf_speichern", { input });
    if (!input.titel.trim() || input.titel.trim().length > 120) {
      throw new Error("Bitte einen Titel mit 1 bis 120 Zeichen angeben.");
    }
    const store = demoStore;
    if (!store.objekte.some(o => o.id === input.objekt_id) ||
        (input.einheit_id != null && !store.einheiten.some(e => e.id === input.einheit_id && e.objekt_id === input.objekt_id))) {
      throw new Error("Bitte die zugehörige Wohnung und das Objekt prüfen.");
    }
    demoRenderGrundrissSvg(input.plan);
    const medium = await demoGrundrissSpeichern(input, input.fuer_inserat ?? false);
    demoEntwuerfe.set(store.medienDateien[medium.id], structuredClone(input.plan));
    return medium;
  });
}

export async function grundriss_entwurf_laden(mediumId: number): Promise<GrundrissRenderErgebnis | null> {
  if (isTauriRuntime()) return invoke("grundriss_entwurf_laden", { medium_id: mediumId });
  const medium = demoStore.medien.find(m => m.id === mediumId);
  if (!medium) throw new Error("Diese Datei ist nicht mehr in der Akte.");
  if (medium.kategorie !== "grundriss_inserat") return null;
  const plan = demoEntwuerfe.get(demoStore.medienDateien[mediumId]);
  return plan ? { plan: structuredClone(plan), svg: demoRenderGrundrissSvg(plan) } : null;
}

export async function grundriss_svg_exportieren(plan: GrundrissPlan): Promise<string | null> {
  if (isTauriRuntime()) return invoke("grundriss_svg_exportieren", { plan });
  const blob = new Blob([demoRenderGrundrissSvg(plan)], { type: "image/svg+xml" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = (demoAsciiSlug(plan.titel) || "grundriss") + ".svg";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  return link.download;
}
