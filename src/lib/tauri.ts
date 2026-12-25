import { invoke } from "@tauri-apps/api/core";
import { open as dialogOpen, save as dialogSave } from "@tauri-apps/plugin-dialog";
import {
  formatDatum,
  getHeuteIso,
  getStandardStichtag,
  normalizeIban,
  parseEuroToCent,
} from "./format";
import { getKostenartInfo } from "./kostenarten";
import type {
  AnlageVAuswertung,
  AnlageVBuchungPosten,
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
  DatenordnerStatus,
  Einheit,
  EinheitInput,
  EinheitPerson,
  EinheitPersonInput,
  Einstellungen,
  GiroCodeErgebnis,
  KiBelegVorschlag,
  KiDateiInput,
  KiVertragVorschlag,
  Medium,
  MediumAktualisierenInput,
  MediumDateiInhalt,
  MediumHinzufuegenInput,
  Mietkondition,
  MietkonditionInput,
  MietkontoMonat,
  MietkontoUebersicht,
  Objekt,
  ObjektInput,
  SicherungErgebnis,
  Vertrag,
  VertragInput,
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
}

function createEmptyStore(): DemoStore {
  return {
    einstellungen: {
      datenordner: null,
      bekannte_bestaende: [],
      ki_konfiguration: {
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
  };
}

let demoStore: DemoStore = createEmptyStore();

function nextDemoId(): number {
  demoStore.nextId += 1;
  return demoStore.nextId;
}

function seedDemoBestand(ordner?: string): void {
  const jahr = new Date().getFullYear();
  const stichtag = `${jahr}-01-01`;
  const targetOrdner =
    ordner ??
    demoStore.einstellungen.datenordner ??
    "C:\\Users\\Vermieter\\AppData\\Local\\Enhed\\bestaende\\beispiel";

  const bekannte = demoStore.einstellungen.bekannte_bestaende ?? [];
  if (!bekannte.some((b) => b.pfad.toLowerCase() === targetOrdner.toLowerCase())) {
    demoStore.einstellungen.bekannte_bestaende = [
      ...bekannte,
      { name: "Beispielbestand", pfad: targetOrdner },
    ];
  }

  const sampleSvg = btoa(
    unescape(
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="420" viewBox="0 0 600 420">
          <rect width="600" height="420" fill="#ffffff" stroke="#cbd5e1"/>
          <text x="40" y="60" font-family="sans-serif" font-size="22" font-weight="bold" fill="#0f172a">Meisterbetrieb Sanitär Becker GmbH</text>
          <text x="40" y="95" font-family="sans-serif" font-size="14" fill="#475569">Rechnung RE-${jahr}-0412 · Datum: 14.03.${jahr}</text>
          <line x1="40" y1="115" x2="560" y2="115" stroke="#e2e8f0"/>
          <text x="40" y="155" font-family="sans-serif" font-size="15" fill="#0f172a">Reparatur Eckventil &amp; Armatur Küche (EG links)</text>
          <text x="40" y="190" font-family="sans-serif" font-size="14" fill="#334155">Arbeits- und Fahrtkosten (§ 35a EStG): 185,00 €</text>
          <text x="40" y="218" font-family="sans-serif" font-size="14" fill="#334155">Materialkosten: 64,00 €</text>
          <text x="40" y="265" font-family="sans-serif" font-size="18" font-weight="bold" fill="#0f172a">Gesamtbetrag brutto: 249,00 €</text>
          <text x="40" y="315" font-family="monospace" font-size="13" fill="#475569">IBAN: DE89370400440532013000</text>
          <text x="40" y="340" font-family="monospace" font-size="13" fill="#475569">Verwendungszweck: RE-${jahr}-0412</text>
        </svg>`,
      ),
    ),
  );

  demoStore = {
    einstellungen: {
      datenordner: targetOrdner,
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
    },
    hatApiSchluessel: demoStore.hatApiSchluessel,
    verbunden: true,
    nextId: 200,
    objekte: [
      {
        id: 1,
        bezeichnung: "Lindenstraße 14",
        strasse: "Lindenstraße 14",
        plz: "48143",
        ort: "Münster",
        notizen: "Zweifamilienhaus Baujahr 1998, Gas-Zentralheizung",
        baujahr: 1998,
        heizungsart: "Gas",
        energieausweis_typ: "bedarf",
        energiekennwert: 112,
        energie_gueltig_bis: `${jahr + 4}-05-31`,
      },
    ],
    einheiten: [
      {
        id: 10,
        objekt_id: 1,
        bezeichnung: "EG links (3-Zimmer)",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 7450, // 74,50 m²
        zimmerzahl_zehntel: 30,
        etage: "EG",
        balkon_terrasse: "Terrasse",
        stellplatz: "Außenstellplatz",
        ausstattung_kurz: "EBK, Parkett, Kellerabteil",
      },
      {
        id: 11,
        objekt_id: 1,
        bezeichnung: "OG rechts (Eigentümerwohnung)",
        nutzungsart: "eigengenutzt",
        wohnflaeche_hundertstel: 8550, // 85,50 m²
        zimmerzahl_zehntel: 35,
        etage: "OG",
        balkon_terrasse: "Balkon",
        stellplatz: "Tiefgarage",
        ausstattung_kurz: "Fußbodenheizung",
      },
      {
        id: 12,
        objekt_id: 1,
        bezeichnung: "DG Studio",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 4200, // 42,00 m²
        zimmerzahl_zehntel: 15,
        etage: "DG",
        balkon_terrasse: "Kein",
        stellplatz: "Kein",
        ausstattung_kurz: "Dachfenster, Einbauküche",
      },
    ],
    personen: [
      { id: 20, einheit_id: 10, gueltig_ab: stichtag, anzahl: 2 },
      { id: 21, einheit_id: 11, gueltig_ab: stichtag, anzahl: 2 },
      { id: 22, einheit_id: 12, gueltig_ab: `${jahr}-02-15`, anzahl: 1 },
    ],
    vertraege: [
      {
        id: 30,
        einheit_id: 10,
        mietername: "Hannah & Lukas Weber",
        mitmieter: "Lukas Weber",
        kontaktdaten: "weber@beispiel.de · 0176 5550192",
        mieter_iban: "DE44500105175407324931",
        vertragsbeginn: "2022-05-01",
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
    ],
    mietkonditionen: [
      {
        id: 40,
        vertrag_id: 30,
        gueltig_ab: "2022-05-01",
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
        einheit_id: 10,
        vertrag_id: null,
        kategorie: "grundriss_inserat",
        titel: "Grundriss EG links (vermarktet)",
        fuer_inserat: true,
        ist_titelbild: true,
        sortierung: 1,
        gueltig_bis: null,
        datei_relativ: "medien/lindenstrasse-14/grundriss-inserat_eg-links.png",
        original_dateiname: "grundriss-eg-links.png",
        mime_type: "image/png",
        groesse_bytes: 68,
        sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        erstellt_am: `${jahr}-01-10 10:00:00`,
      },
      {
        id: 81,
        objekt_id: 1,
        einheit_id: null,
        vertrag_id: null,
        kategorie: "energieausweis",
        titel: "Bedarfsausweis Lindenstraße 14",
        fuer_inserat: true,
        ist_titelbild: false,
        sortierung: 1,
        gueltig_bis: `${jahr + 4}-05-31`,
        datei_relativ: "medien/lindenstrasse-14/energieausweis_lindenstrasse-14.pdf",
        original_dateiname: "Energieausweis_Lindenstrasse_14.pdf",
        mime_type: "application/pdf",
        groesse_bytes: 120,
        sha256: "a3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        erstellt_am: `${jahr}-01-10 10:05:00`,
      },
    ],
    medienDateien: {
      80: {
        medium_id: 80,
        dateiname: "grundriss-eg-links.png",
        mime_type: "image/png",
        // 1x1 transparentes PNG
        base64_daten:
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      },
      81: {
        medium_id: 81,
        dateiname: "Energieausweis_Lindenstrasse_14.pdf",
        mime_type: "application/pdf",
        base64_daten: btoa("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"),
      },
    },
    bankumsaetze: [
      {
        id: 60,
        buchungstag: `${jahr}-04-02`,
        betrag_cent: 109000,
        gegenpartei: "Hannah Weber",
        iban: "DE44500105175407324931",
        verwendungszweck: `Miete April ${jahr} Lindenstr. 14`,
        duplikat_hash: "demo-hash-1",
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
      {
        id: 70,
        objekt_id: 1,
        einheit_id: 10,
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
        einheit_id: 10,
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
        einheit_id: 10,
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
        beschreibung: "Kaution 1. Rate (DG Studio)",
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
        beschreibung: `Miete März ${jahr} (inkl. Anteil Feb)`,
        zahlungsdatum: `${jahr}-03-02`,
        leistungszeitraum_von: `${jahr}-03-01`,
        leistungszeitraum_bis: `${jahr}-03-31`,
        betrag_brutto_cent: 67000,
        lohnanteil_35a_cent: 0,
      },
      {
        id: 75,
        objekt_id: 1,
        einheit_id: 10,
        vertrag_id: null,
        beleg_id: 50,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "offen",
        kostenart: "instandhaltung",
        aussteller: "Sanitär Becker GmbH",
        empfaenger_iban: "DE89370400440532013000",
        verwendungszweck: `RE-${jahr}-0412`,
        beschreibung: "Reparatur Eckventil & Armatur Küche EG links",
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
        beschreibung: `Wohngebäudeversicherung ${jahr} (Gesamtobjekt)`,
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
    ],
  };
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

  if (startIso <= endeIso) {
    const [sy, sm] = parseIsoDateParts(startIso);
    const [ey, em] = parseIsoDateParts(endeIso);

    let y = sy;
    let m = sm;
    while (y < ey || (y === ey && m <= em)) {
      const monthKey = `${y}-${String(m).padStart(2, "0")}`;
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
      const istBezahlt = demoStore.buchungen
        .filter(
          (b) =>
            b.vertrag_id === vertragId &&
            b.buchungsart === "miete_ist" &&
            b.zahlungsstatus === "bezahlt" &&
            b.zahlungsdatum !== null &&
            b.zahlungsdatum >= vertrag.mietkonto_ab &&
            b.zahlungsdatum.startsWith(monthKey),
        )
        .reduce((acc, b) => acc + b.betrag_brutto_cent, 0);

      const diff = istBezahlt - sollGesamt;
      laufenderSaldo += diff;
      summeSoll += sollGesamt;
      summeIst += istBezahlt;

      monate.push({
        monat: monthKey,
        bezeichnung: `${MONATSNAMEN[m - 1]} ${y}`,
        tage_im_monat: tageImMonat,
        aktive_tage: aktiveTage,
        ist_teilmonat: aktiveTage > 0 && aktiveTage < tageImMonat,
        soll_kaltmiete_cent: sollKalt,
        soll_nk_cent: sollNk,
        soll_gesamt_cent: sollGesamt,
        ist_bezahlt_cent: istBezahlt,
        monatsdifferenz_cent: diff,
        laufender_saldo_cent: laufenderSaldo,
      });

      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
  }

  const kautionBuchungen = demoStore.buchungen
    .filter(
      (b) =>
        b.vertrag_id === vertragId &&
        b.buchungsart === "kaution" &&
        b.zahlungsstatus === "bezahlt",
    )
    .reduce((acc, b) => acc + b.betrag_brutto_cent, 0);

  const kautionGesamt = vertrag.kaution_erhalten_cent + kautionBuchungen;
  const nkVorjahr = demoStore.buchungen.filter(
    (b) =>
      b.vertrag_id === vertragId && b.buchungsart === "nk_abrechnung_vorjahr",
  );

  return {
    vertrag,
    einheit_bezeichnung: einheit?.bezeichnung ?? "Unbekannte Einheit",
    objekt_bezeichnung: objekt?.bezeichnung ?? "Unbekanntes Objekt",
    mietkonto_ab: vertrag.mietkonto_ab,
    bis_datum: endeIso,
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
// Öffentliche IPC-API (delegiert an Tauri `invoke` oder Demo-Fallback)
// ============================================================================

export async function einstellungen_laden(): Promise<Einstellungen> {
  if (isTauriRuntime()) {
    return invoke<Einstellungen>("einstellungen_laden");
  }
  return {
    ...demoStore.einstellungen,
    hat_api_schluessel: demoStore.hatApiSchluessel,
  };
}

export async function einstellungen_speichern(
  einstellungen: Einstellungen,
): Promise<Einstellungen> {
  if (isTauriRuntime()) {
    return invoke<Einstellungen>("einstellungen_speichern", { einstellungen });
  }
  demoStore.einstellungen = {
    ...einstellungen,
    hat_api_schluessel: demoStore.hatApiSchluessel,
  };
  return { ...demoStore.einstellungen };
}

export async function datenordner_waehlen_und_oeffnen(
  pfad: string,
): Promise<DatenordnerStatus> {
  if (isTauriRuntime()) {
    return invoke<DatenordnerStatus>("datenordner_waehlen_und_oeffnen", {
      pfad,
    });
  }
  demoStore.einstellungen.datenordner = pfad;
  const bekannte = demoStore.einstellungen.bekannte_bestaende ?? [];
  if (!bekannte.some((b) => b.pfad.toLowerCase() === pfad.toLowerCase())) {
    const name = pfad.split(/[\\/]/).filter(Boolean).pop() ?? "Mein Bestand";
    demoStore.einstellungen.bekannte_bestaende = [...bekannte, { name, pfad }];
  }
  demoStore.verbunden = true;
  return {
    datenordner: pfad,
    verbunden: true,
    schema_version: 2,
    schreibgeschuetzt: false,
    fehler: null,
  };
}

export async function bestand_neu_anlegen(
  name: string,
  pfad?: string | null,
): Promise<DatenordnerStatus> {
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
  const ziel =
    pfad?.trim() ||
    `C:\\Users\\Vermieter\\AppData\\Local\\Enhed\\bestaende\\${slug}`;
  demoStore = {
    ...createEmptyStore(),
    einstellungen: {
      ...demoStore.einstellungen,
      datenordner: ziel,
      bekannte_bestaende: [
        ...(demoStore.einstellungen.bekannte_bestaende ?? []),
        { name: name.trim(), pfad: ziel },
      ],
    },
    verbunden: true,
  };
  return {
    datenordner: ziel,
    verbunden: true,
    schema_version: 2,
    schreibgeschuetzt: false,
    fehler: null,
  };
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
      title: "Komplett-Backup als ZIP speichern",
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
    schema_version: 2,
    schreibgeschuetzt: false,
    fehler: null,
  };
}

export async function ki_api_schluessel_speichern(
  schluessel: string,
): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>("ki_api_schluessel_speichern", { schluessel });
  }
  demoStore.hatApiSchluessel = schluessel.trim().length > 0;
  demoStore.einstellungen.hat_api_schluessel = demoStore.hatApiSchluessel;
  return demoStore.hatApiSchluessel;
}

export async function ki_api_schluessel_loeschen(): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>("ki_api_schluessel_loeschen");
  }
  demoStore.hatApiSchluessel = false;
  demoStore.einstellungen.hat_api_schluessel = false;
  return true;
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
  if (isTauriRuntime()) {
    return invoke<DatenordnerStatus>("beispielbestand_laden", {
      pfad: ordner ?? null,
    });
  }
  seedDemoBestand(ordner ?? undefined);
  return datenordner_status();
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
  if (isTauriRuntime()) return invoke<Objekt[]>("objekte_liste");
  return [...demoStore.objekte];
}

export async function objekt_speichern(
  id: number | null,
  input: ObjektInput,
): Promise<Objekt> {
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
}

export async function objekt_loeschen(id: number): Promise<void> {
  if (isTauriRuntime()) return invoke<void>("objekt_loeschen", { id });
  demoStore.objekte = demoStore.objekte.filter((o) => o.id !== id);
}

export async function einheiten_liste(
  objektId?: number | null,
): Promise<Einheit[]> {
  if (isTauriRuntime()) {
    return invoke<Einheit[]>("einheiten_liste", {
      objekt_id: objektId ?? null,
    });
  }
  return objektId
    ? demoStore.einheiten.filter((e) => e.objekt_id === objektId)
    : [...demoStore.einheiten];
}

export async function einheit_speichern(
  id: number | null,
  input: EinheitInput,
): Promise<Einheit> {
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
}

export async function einheit_loeschen(id: number): Promise<void> {
  if (isTauriRuntime()) return invoke<void>("einheit_loeschen", { id });
  demoStore.einheiten = demoStore.einheiten.filter((e) => e.id !== id);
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

export async function einheit_person_speichern(
  input: EinheitPersonInput,
): Promise<EinheitPerson> {
  if (isTauriRuntime()) {
    return invoke<EinheitPerson>("einheit_person_speichern", { input });
  }
  const created: EinheitPerson = { id: nextDemoId(), ...input };
  demoStore.personen.push(created);
  return created;
}

export async function einheit_person_loeschen(id: number): Promise<void> {
  if (isTauriRuntime()) return invoke<void>("einheit_person_loeschen", { id });
  demoStore.personen = demoStore.personen.filter((p) => p.id !== id);
}

// ---- Verträge & Mietkonditionen ----

export async function vertraege_liste(): Promise<Vertrag[]> {
  if (isTauriRuntime()) return invoke<Vertrag[]>("vertraege_liste");
  return [...demoStore.vertraege];
}

export async function vertrag_speichern(
  id: number | null,
  input: VertragInput,
): Promise<Vertrag> {
  if (isTauriRuntime()) {
    return invoke<Vertrag>("vertrag_speichern", { id, input });
  }
  if (id !== null) {
    const idx = demoStore.vertraege.findIndex((v) => v.id === id);
    if (idx >= 0) {
      demoStore.vertraege[idx] = { id, ...input };
      return demoStore.vertraege[idx];
    }
  }
  const created: Vertrag = { id: nextDemoId(), ...input };
  demoStore.vertraege.push(created);
  return created;
}

export async function vertrag_loeschen(id: number): Promise<void> {
  if (isTauriRuntime()) return invoke<void>("vertrag_loeschen", { id });
  demoStore.vertraege = demoStore.vertraege.filter((v) => v.id !== id);
}

export async function mietkonditionen_liste(
  vertragId: number,
): Promise<Mietkondition[]> {
  if (isTauriRuntime()) {
    return invoke<Mietkondition[]>("mietkonditionen_liste", {
      vertrag_id: vertragId,
    });
  }
  return demoStore.mietkonditionen
    .filter((k) => k.vertrag_id === vertragId)
    .sort((a, b) => a.gueltig_ab.localeCompare(b.gueltig_ab));
}

export async function mietkondition_speichern(
  input: MietkonditionInput,
): Promise<Mietkondition> {
  if (isTauriRuntime()) {
    return invoke<Mietkondition>("mietkondition_speichern", { input });
  }
  const created: Mietkondition = { id: nextDemoId(), ...input };
  demoStore.mietkonditionen.push(created);
  return created;
}

export async function mietkondition_loeschen(id: number): Promise<void> {
  if (isTauriRuntime()) return invoke<void>("mietkondition_loeschen", { id });
  demoStore.mietkonditionen = demoStore.mietkonditionen.filter((k) => k.id !== id);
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

// ---- Buchungen & GiroCode ----

export async function buchungen_liste(
  filter?: BuchungsFilter,
): Promise<Buchung[]> {
  if (isTauriRuntime()) {
    return invoke<Buchung[]>("buchungen_liste", { filter: filter ?? {} });
  }
  return demoStore.buchungen.filter((b) => {
    if (filter?.objekt_id && b.objekt_id !== filter.objekt_id) return false;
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
      demoStore.buchungen[idx] = { id, ...normalized };
      return demoStore.buchungen[idx];
    }
  }
  const created: Buchung = { id: nextDemoId(), ...normalized };
  demoStore.buchungen.unshift(created);
  return created;
}

export async function buchung_als_bezahlt_markieren(
  id: number,
  zahlungsdatum: string,
): Promise<Buchung> {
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
}

export async function buchung_loeschen(id: number): Promise<void> {
  if (isTauriRuntime()) return invoke<void>("buchung_loeschen", { id });
  demoStore.buchungen = demoStore.buchungen.filter((b) => b.id !== id);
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
  if (isTauriRuntime()) return invoke<Beleg[]>("belege_liste");
  return [...demoStore.belege];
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

export async function ki_beleg_auslesen(
  input: KiDateiInput,
): Promise<KiBelegVorschlag> {
  if (isTauriRuntime()) {
    return invoke<KiBelegVorschlag>("ki_beleg_auslesen", { input });
  }
  if (!demoStore.hatApiSchluessel) {
    throw new Error(
      "Kein KI-API-Schlüssel hinterlegt. Bitte in den Einstellungen speichern oder manuell ausfüllen.",
    );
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
    return invoke<KiVertragVorschlag>("ki_vertrag_auslesen", { input });
  }
  if (!demoStore.hatApiSchluessel) {
    throw new Error(
      "Kein KI-API-Schlüssel hinterlegt. Bitte in den Einstellungen speichern oder Felder manuell ausfüllen.",
    );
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
}

export async function bankumsatz_als_buchung_zuordnen(
  input: BankumsatzZuordnungInput,
): Promise<Buchung> {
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
  if (isTauriRuntime()) {
    return invoke<Bankumsatz>("bankumsatz_ignorieren", {
      bankumsatz_id: bankumsatzId,
    });
  }
  const u = demoStore.bankumsaetze.find((item) => item.id === bankumsatzId);
  if (!u) throw new Error("Bankumsatz nicht gefunden");
  u.status = "ignoriert";
  return { ...u };
}

export async function bankumsatz_status_zuruecksetzen(
  bankumsatzId: number,
): Promise<Bankumsatz> {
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

function demoSameScope(a: Medium, b: { objekt_id: number | null; einheit_id: number | null; vertrag_id: number | null }): boolean {
  if (b.einheit_id !== null) return a.einheit_id === b.einheit_id;
  if (b.vertrag_id !== null) return a.vertrag_id === b.vertrag_id;
  if (b.objekt_id !== null) {
    return a.objekt_id === b.objekt_id && a.einheit_id === null && a.vertrag_id === null;
  }
  return a.objekt_id === null && a.einheit_id === null && a.vertrag_id === null;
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
): Promise<Medium[]> {
  if (isTauriRuntime()) {
    return invoke<Medium[]>("medien_auflisten", {
      objekt_id: objektId ?? null,
      einheit_id: einheitId ?? null,
      vertrag_id: vertragId ?? null,
    });
  }
  return demoStore.medien
    .filter((m) => {
      if (objektId !== undefined && objektId !== null && m.objekt_id !== objektId) return false;
      if (einheitId !== undefined && einheitId !== null && m.einheit_id !== einheitId) return false;
      if (vertragId !== undefined && vertragId !== null && m.vertrag_id !== vertragId) return false;
      return true;
    })
    .sort((a, b) => a.sortierung - b.sortierung || a.id - b.id);
}

export async function medium_hinzufuegen(
  input: MediumHinzufuegenInput,
): Promise<Medium> {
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
}

export async function medium_aktualisieren(
  id: number,
  input: MediumAktualisierenInput,
): Promise<Medium> {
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
}

export async function medium_loeschen(id: number): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("medium_loeschen", { id });
  }
  demoStore.medien = demoStore.medien.filter((m) => m.id !== id);
  delete demoStore.medienDateien[id];
}

export async function medium_datei_lesen(id: number): Promise<MediumDateiInhalt> {
  if (isTauriRuntime()) {
    return invoke<MediumDateiInhalt>("medium_datei_lesen", { id });
  }
  const found = demoStore.medienDateien[id];
  if (!found) throw new Error("Mediendatei im Demo-Bestand nicht gefunden.");
  return found;
}
