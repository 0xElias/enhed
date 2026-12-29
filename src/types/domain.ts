export type Nutzungsart = "vermietet" | "eigengenutzt" | "leerstand";

export type Buchungsart =
  | "miete_ist"
  | "ausgabe"
  | "gutschrift"
  | "kaution"
  | "nk_abrechnung_vorjahr";

export type Zahlungsstatus = "offen" | "bezahlt";

export type BankumsatzStatus = "offen" | "zugeordnet" | "ignoriert";

export type KostenartSchluessel =
  | "grundsteuer"
  | "wasser_abwasser"
  | "heizung_warmwasser"
  | "muell_strassenreinigung"
  | "reinigung_garten"
  | "allgemeinstrom"
  | "schornsteinfeger"
  | "versicherung"
  | "sonstige_betriebskosten"
  | "instandhaltung"
  | "verwaltung"
  | "schuldzinsen";

export interface KostenartInfo {
  schluessel: KostenartSchluessel;
  bezeichnung: string;
  umlagefaehig: boolean;
  betrkv_hinweis: string;
  anlage_v_gruppe:
    | "Betriebskosten"
    | "Erhaltungsaufwand"
    | "Verwaltungskosten"
    | "Schuldzinsen";
}

export type EnergieausweisTyp = "bedarf" | "verbrauch" | "befreit";

export type MedienKategorie =
  | "grundriss_inserat"
  | "grundriss_original"
  | "foto"
  | "energieausweis"
  | "flaechenberechnung"
  | "vertrag"
  | "uebergabe"
  | "sonstiges";

export interface Objekt {
  id: number;
  bezeichnung: string;
  strasse: string;
  plz: string;
  ort: string;
  notizen: string | null;
  baujahr?: number | null;
  heizungsart?: string | null;
  energieausweis_typ?: EnergieausweisTyp | null;
  energiekennwert?: number | null;
  energie_gueltig_bis?: string | null;
}

export interface ObjektInput {
  bezeichnung: string;
  strasse: string;
  plz: string;
  ort: string;
  notizen: string | null;
  baujahr?: number | null;
  heizungsart?: string | null;
  energieausweis_typ?: EnergieausweisTyp | null;
  energiekennwert?: number | null;
  energie_gueltig_bis?: string | null;
}

export interface Einheit {
  id: number;
  objekt_id: number;
  bezeichnung: string;
  nutzungsart: Nutzungsart;
  /** Wohnfläche als Ganzzahl in Hundertstel m² (z. B. 6550 = 65,50 m²) */
  wohnflaeche_hundertstel: number;
  zimmerzahl_zehntel?: number | null;
  etage?: string | null;
  balkon_terrasse?: string | null;
  stellplatz?: string | null;
  ausstattung_kurz?: string | null;
}

export interface EinheitInput {
  objekt_id: number;
  bezeichnung: string;
  nutzungsart: Nutzungsart;
  wohnflaeche_hundertstel: number;
  zimmerzahl_zehntel?: number | null;
  etage?: string | null;
  balkon_terrasse?: string | null;
  stellplatz?: string | null;
  ausstattung_kurz?: string | null;
}

export interface EinheitPerson {
  id: number;
  einheit_id: number;
  gueltig_ab: string; // YYYY-MM-DD
  anzahl: number;
}

export interface EinheitPersonInput {
  einheit_id: number;
  gueltig_ab: string;
  anzahl: number;
}

export interface Vertrag {
  id: number;
  einheit_id: number;
  mietername: string;
  mitmieter: string | null;
  kontaktdaten: string | null;
  mieter_iban: string | null;
  vertragsbeginn: string; // YYYY-MM-DD
  vertragsende: string | null; // YYYY-MM-DD
  kaution_soll_cent: number;
  mietkonto_ab: string; // YYYY-MM-DD
  startsaldo_cent: number;
  kaution_erhalten_cent: number;
}

export interface VertragInput {
  einheit_id: number;
  mietername: string;
  mitmieter: string | null;
  kontaktdaten: string | null;
  mieter_iban: string | null;
  vertragsbeginn: string;
  vertragsende: string | null;
  kaution_soll_cent: number;
  mietkonto_ab: string;
  startsaldo_cent: number;
  kaution_erhalten_cent: number;
  erste_miete?: Omit<MietkonditionInput, "vertrag_id">;
}

export interface Mietkondition {
  id: number;
  vertrag_id: number;
  gueltig_ab: string; // YYYY-MM-DD
  kaltmiete_cent: number;
  nk_vorauszahlung_cent: number;
}

export interface MietkonditionInput {
  vertrag_id: number;
  gueltig_ab: string;
  kaltmiete_cent: number;
  nk_vorauszahlung_cent: number;
}

export interface Beleg {
  id: number;
  original_dateiname: string;
  relativer_pfad: string;
  sha256: string;
  mime_type: string;
}

export interface BelegDateiInhalt {
  beleg_id: number;
  dateiname: string;
  mime_type: string;
  base64_daten: string;
}

export interface Bankumsatz {
  id: number;
  buchungstag: string; // YYYY-MM-DD
  betrag_cent: number;
  gegenpartei: string | null;
  iban: string | null;
  verwendungszweck: string | null;
  duplikat_hash: string;
  status: BankumsatzStatus;
}

export interface Buchung {
  id: number;
  objekt_id: number;
  einheit_id: number | null;
  vertrag_id: number | null;
  beleg_id: number | null;
  bankumsatz_id: number | null;
  buchungsart: Buchungsart;
  zahlungsstatus: Zahlungsstatus;
  kostenart: KostenartSchluessel | null;
  aussteller: string | null;
  empfaenger_iban: string | null;
  verwendungszweck: string | null;
  beschreibung: string | null;
  zahlungsdatum: string | null; // YYYY-MM-DD, null solange offen
  leistungszeitraum_von: string | null;
  leistungszeitraum_bis: string | null;
  betrag_brutto_cent: number; // Einnahmen/Gutschriften > 0, Ausgaben < 0
  lohnanteil_35a_cent: number;
}

export interface BuchungInput {
  objekt_id: number;
  einheit_id: number | null;
  vertrag_id: number | null;
  beleg_id: number | null;
  bankumsatz_id: number | null;
  buchungsart: Buchungsart;
  zahlungsstatus: Zahlungsstatus;
  kostenart: KostenartSchluessel | null;
  aussteller: string | null;
  empfaenger_iban: string | null;
  verwendungszweck: string | null;
  beschreibung: string | null;
  zahlungsdatum: string | null;
  leistungszeitraum_von: string | null;
  leistungszeitraum_bis: string | null;
  betrag_brutto_cent: number;
  lohnanteil_35a_cent: number;
}

export interface BuchungsFilter {
  vertrag_id?: number | null;
  objekt_id?: number | null;
  einheit_id?: number | null;
  jahr?: number | null;
  buchungsart?: Buchungsart | null;
  zahlungsstatus?: Zahlungsstatus | null;
  kostenart?: KostenartSchluessel | null;
  suchtext?: string | null;
}

export interface BelegArchivBuchungInput {
  objekt_id: number;
  einheit_id: number | null;
  vertrag_id: number | null;
  buchungsart: Buchungsart;
  zahlungsstatus: Zahlungsstatus;
  kostenart: KostenartSchluessel | null;
  aussteller: string | null;
  empfaenger_iban: string | null;
  verwendungszweck: string | null;
  beschreibung: string | null;
  zahlungsdatum: string | null;
  leistungszeitraum_von: string | null;
  leistungszeitraum_bis: string | null;
  betrag_brutto_cent: number;
  lohnanteil_35a_cent: number;
}

export interface BelegUndBuchungenSpeichernInput {
  quell_pfad: string | null;
  datei_base64: string | null;
  original_dateiname: string;
  mime_type: string;
  belegdatum: string | null; // YYYY-MM-DD für Archiv-Dateinamen
  aussteller: string;
  gesamtbetrag_cent: number;
  objekt_id: number;
  buchungen: BelegArchivBuchungInput[];
}

export interface BelegUndBuchungenSpeichernErgebnis {
  beleg: Beleg;
  buchungen: Buchung[];
}

export interface AusstellerGedaechtnis {
  aussteller: string;
  letzte_buchung_id: number;
  kostenart: KostenartSchluessel | null;
  objekt_id: number;
  einheit_id: number | null;
  beschreibung: string | null;
  empfaenger_iban: string | null;
  letztes_datum: string | null;
}

export interface MietkontoMonat {
  monat: string; // YYYY-MM
  bezeichnung: string;
  tage_im_monat: number;
  aktive_tage: number;
  ist_teilmonat: boolean;
  soll_kaltmiete_cent: number;
  soll_nk_cent: number;
  soll_gesamt_cent: number;
  ist_bezahlt_cent: number;
  monatsdifferenz_cent: number;
  laufender_saldo_cent: number;
}

export interface MietkontoUebersicht {
  vertrag: Vertrag;
  einheit_bezeichnung: string;
  objekt_bezeichnung: string;
  mietkonto_ab: string;
  bis_datum: string;
  startsaldo_cent: number;
  summe_soll_cent: number;
  summe_ist_cent: number;
  aktueller_saldo_cent: number;
  monate: MietkontoMonat[];
  kaution_soll_cent: number;
  kaution_vor_stichtag_cent: number;
  kaution_buchungen_cent: number;
  kaution_erhalten_gesamt_cent: number;
  kaution_offen_cent: number;
  nk_vorjahr_buchungen: Buchung[];
}

export interface GiroCodeErgebnis {
  payload: string;
  svg: string;
  empfaenger: string;
  iban: string;
  betrag_cent: number;
  verwendungszweck: string;
}

export type KiAnbieter = "aus" | "codex" | "agy" | "claude" | "manuell" | "api";

export interface KiKonfiguration {
  abo_modelle?: Partial<Record<KiAnbieter, string>>;
  anbieter?: KiAnbieter;
  base_url: string;
  modell: string;
}

export interface CsvProfil {
  id: string;
  name: string;
  trennzeichen: string;
  encoding: string;
  ueberspringe_zeilen: number;
  spalte_buchungstag: string;
  spalte_betrag: string;
  spalte_gegenpartei: string | null;
  spalte_iban: string | null;
  spalte_verwendungszweck: string | null;
}

export interface VermieterAbsender {
  name: string;
  vorname?: string;
  nachname?: string;
  strasse: string;
  plz_ort: string;
  iban: string;
  kontakt: string;
  email?: string;
  telefon_festnetz?: string;
  telefon_mobil?: string;
}

export interface BestandProfil {
  name: string;
  pfad: string;
}

export interface BestandPruefErgebnis {
  datenordner: string;
  db_integritaet_ok: boolean;
  db_meldung: string;
  belege_gesamt: number;
  belege_ok: number;
  fehlende_belege: string[];
  geaenderte_belege: string[];
  medien_gesamt?: number;
  medien_ok?: number;
  fehlende_medien?: string[];
  geaenderte_medien?: string[];
  alles_ok: boolean;
}

export interface ZipExportErgebnis {
  dateipfad: string;
  groesse_bytes: number;
  anzahl_belege: number;
  anzahl_medien?: number;
}

export interface Medium {
  id: number;
  objekt_id: number | null;
  einheit_id: number | null;
  vertrag_id: number | null;
  darlehen_id?: number | null;
  kategorie: MedienKategorie;
  titel: string;
  fuer_inserat: boolean;
  ist_titelbild: boolean;
  sortierung: number;
  gueltig_bis: string | null;
  datei_relativ: string;
  original_dateiname: string;
  mime_type: string;
  groesse_bytes: number;
  sha256: string;
  erstellt_am: string;
}

export interface MediumHinzufuegenInput {
  objekt_id?: number | null;
  einheit_id?: number | null;
  vertrag_id?: number | null;
  darlehen_id?: number | null;
  kategorie: MedienKategorie;
  titel?: string | null;
  fuer_inserat?: boolean | null;
  ist_titelbild?: boolean | null;
  gueltig_bis?: string | null;
  quell_pfad?: string | null;
  datei_base64?: string | null;
  original_dateiname: string;
  mime_type?: string | null;
}

export interface MediumAktualisierenInput {
  titel: string;
  kategorie: MedienKategorie;
  fuer_inserat: boolean;
  ist_titelbild: boolean;
  sortierung: number;
  gueltig_bis?: string | null;
}

export interface MediumDateiInhalt {
  medium_id: number;
  dateiname: string;
  mime_type: string;
  base64_daten: string;
}

export interface Einstellungen {
  datenordner: string | null;
  bekannte_bestaende?: BestandProfil[];
  ki_konfiguration: KiKonfiguration;
  hat_api_schluessel: boolean;
  csv_profile: CsvProfil[];
  stichtag_standard: string;
  vermieter_absender?: VermieterAbsender;
  instandhaltung_ruecklage_aktiv: boolean;
  instandhaltung_satz_cent_pro_qm: number;
}

export interface DatenordnerStatus {
  datenordner: string | null;
  verbunden: boolean;
  schema_version: number;
  schreibgeschuetzt: boolean;
  fehler: string | null;
}

export interface SicherungErgebnis {
  dateipfad: string;
  dateiname: string;
  groesse_bytes: number;
  integritaet_ok: boolean;
  erstellt_am: string;
}

export interface KiDateiInput {
  datei_pfad: string | null;
  seiten_bilder_base64: string[] | null;
  pdf_text: string | null;
}

/** Exakt die 10 flachen Felder gemäß Abschnitt 7 */
export interface KiBelegVorschlag {
  aussteller: string;
  rechnungsdatum: string | null;
  leistungszeitraum_von: string | null;
  leistungszeitraum_bis: string | null;
  betrag_brutto_cent: number;
  lohnanteil_35a_cent: number;
  kostenart: KostenartSchluessel | null;
  iban: string | null;
  verwendungszweck: string | null;
  hinweis: string | null;
}

/** KI-Vorausfüllung für Mietverträge (Abschnitt 10) */
export interface KiVertragVorschlag {
  mietername: string | null;
  mitmieter: string | null;
  kontaktdaten: string | null;
  mieter_iban: string | null;
  vertragsbeginn: string | null;
  vertragsende: string | null;
  kaltmiete_cent: number | null;
  nk_vorauszahlung_cent: number | null;
  kaution_soll_cent: number | null;
  hinweis: string | null;
}

export interface CsvVorschau {
  erkanntes_trennzeichen: string;
  erkanntes_encoding: string;
  spalten: string[];
  beispielzeilen: string[][];
  gesamtzeilen: number;
}

export interface CsvZeilenFehler {
  zeile: number;
  grund: string;
  rohdaten?: string | null;
}

export interface CsvImportErgebnis {
  gesamt_zeilen: number;
  neu_importiert: number;
  duplikate_uebersprungen: number;
  fehler_zeilen: CsvZeilenFehler[];
}

export interface ZuordnungsVorschlag {
  typ: "miete_ist" | "offene_buchung";
  grund: string;
  vertrag_id: number | null;
  einheit_id: number | null;
  objekt_id: number | null;
  mietername: string | null;
  buchung_id: number | null;
  aussteller: string | null;
  kostenart: KostenartSchluessel | null;
  verwendungszweck: string | null;
}

export interface BankumsatzMitVorschlag {
  bankumsatz: Bankumsatz;
  vorschlaege: ZuordnungsVorschlag[];
}

export interface BankumsatzZuordnungInput {
  bankumsatz_id: number;
  buchungsart: Buchungsart;
  objekt_id: number;
  einheit_id: number | null;
  vertrag_id: number | null;
  kostenart: KostenartSchluessel | null;
  aussteller: string | null;
  beschreibung: string | null;
  leistungszeitraum_von: string | null;
  leistungszeitraum_bis: string | null;
  lohnanteil_35a_cent: number | null;
}

export type AppSeite =
  | "dashboard"
  | "objekte"
  | "vertraege"
  | "mietkonto"
  | "belege_import"
  | "buchungen"
  | "finanzierungen"
  | "abschluss"
  | "einstellungen";

export type BelegeImportTab = "belege" | "bankimport";

export type AbschlussTab = "steuer" | "nk" | "zaehler";

export interface AnlageVBuchungPosten {
  buchung_id: number;
  objekt_id: number;
  objekt_bezeichnung: string;
  einheit_bezeichnung: string | null;
  zahlungsdatum: string;
  buchungsart: Buchungsart;
  kostenart: KostenartSchluessel | null;
  kostenart_bezeichnung: string | null;
  aussteller: string | null;
  beschreibung: string | null;
  betrag_cent: number;
  original_betrag_cent: number;
  beleg_id: number | null;
}

export interface AnlageVPosition {
  schluessel: string;
  bezeichnung: string;
  untertitel: string;
  betrag_cent: number;
  anzahl_buchungen: number;
  buchungen: AnlageVBuchungPosten[];
}

export interface AnlageVObjektAuswertung {
  objekt_id: number;
  objekt_bezeichnung: string;
  einnahmen: AnlageVPosition[];
  summe_einnahmen_cent: number;
  werbungskosten: AnlageVPosition[];
  summe_werbungskosten_cent: number;
  ergebnis_cent: number;
  summe_lohnanteil_35a_cent: number;
}

export interface AnlageVParagraph35aEintrag {
  buchung_id: number;
  objekt_id: number;
  objekt_bezeichnung: string;
  einheit_bezeichnung: string | null;
  zahlungsdatum: string;
  aussteller: string | null;
  beschreibung: string | null;
  kostenart_bezeichnung: string | null;
  betrag_brutto_cent: number;
  lohnanteil_35a_cent: number;
  beleg_id: number | null;
}

export interface AnlageVPruefHinweis {
  kategorie:
    | "offene_buchung"
    | "fehlende_kostenart"
    | "zehn_tage_regel"
    | "fehlendes_objekt"
    | "zinsabgleich"
    | "vorjahr_fehlend"
    | "vorjahr_unvollstaendig";
  schweregrad: "warnung" | "hinweis";
  titel: string;
  beschreibung: string;
  buchung_id: number;
  objekt_id: number;
  objekt_bezeichnung: string;
  datum: string | null;
  betrag_cent: number;
  beleg_id: number | null;
}

export interface AnlageVKofferErgebnis {
  ziel_pfad: string;
  anzahl_belege: number;
  fehlende_belege: string[];
  groesse_bytes: number;
}

export interface AnlageVAuswertung {
  jahr: number;
  objekt_id: number | null;
  verfuegbare_jahre: number[];
  einnahmen: AnlageVPosition[];
  summe_einnahmen_cent: number;
  werbungskosten: AnlageVPosition[];
  summe_werbungskosten_cent: number;
  ergebnis_cent: number;
  objekte: AnlageVObjektAuswertung[];
  summe_lohnanteil_35a_cent: number;
  paragraph_35a_eintraege: AnlageVParagraph35aEintrag[];
  pruef_hinweise: AnlageVPruefHinweis[];
  afa_hinweis: string;
}

export interface InseratExportInput {
  einheit_id: number;
  ziel_ordner: string;
  inseratstext: string;
  medien_ids: number[];
}

export interface InseratExportErgebnis {
  export_ordner: string;
  text_datei: string;
  exportierte_medien: string[];
  uebersprungene_medien: number;
}

// ---- Finanzierungen & Darlehen ----

export type DarlehenTyp = "annuitaet" | "endfaellig" | "bauspar" | "privat";
export type Zahlungsrhythmus = "monatlich" | "quartalsweise";
export type DarlehenStatus = "aktiv" | "abgeloest";

export interface DarlehenObjektAnteil {
  objekt_id: number;
  objekt_bezeichnung: string;
  anteil_prozent: number;
}

export interface DarlehenObjektAnteilInput {
  objekt_id: number;
  anteil_prozent: number;
}

export interface DarlehenStand {
  id: number;
  darlehen_id: number;
  stichtag: string;
  restschuld_cent: number;
  zinsen_jahr_cent: number;
  tilgung_jahr_cent: number;
  notiz: string | null;
}

export interface DarlehenStandInput {
  darlehen_id: number;
  stichtag: string;
  restschuld_cent: number;
  zinsen_jahr_cent: number;
  tilgung_jahr_cent: number;
  notiz: string | null;
}

export interface Darlehen {
  id: number;
  bezeichnung: string;
  bank: string;
  darlehensnummer: string | null;
  typ: DarlehenTyp;
  ursprungsbetrag_cent: number;
  zinssatz_bp: number;
  rate_cent: number;
  zahlungsrhythmus: Zahlungsrhythmus;
  stichtag: string;
  restschuld_stichtag_cent: number;
  zinsbindung_ende: string | null;
  sondertilgung_jahr_cent: number;
  verwendungszweck: string | null;
  status: DarlehenStatus;
  notizen: string | null;
  objekte: DarlehenObjektAnteil[];
  staende: DarlehenStand[];
}

export interface DarlehenInput {
  bezeichnung: string;
  bank: string;
  darlehensnummer: string | null;
  typ: DarlehenTyp;
  ursprungsbetrag_cent: number;
  zinssatz_bp: number;
  rate_cent: number;
  zahlungsrhythmus: Zahlungsrhythmus;
  stichtag: string;
  restschuld_stichtag_cent: number;
  zinsbindung_ende: string | null;
  sondertilgung_jahr_cent: number;
  verwendungszweck: string | null;
  status: DarlehenStatus;
  notizen: string | null;
  objekte: DarlehenObjektAnteilInput[];
}

export interface TilgungsplanJahr {
  jahr: number;
  anfangsschuld_cent: number;
  zinsen_cent: number;
  tilgung_cent: number;
  sondertilgung_cent: number;
  restschuld_ende_cent: number;
}

export interface DarlehenBerechnung {
  darlehen: Darlehen;
  basis_stichtag: string;
  basis_restschuld_cent: number;
  aktuelle_restschuld_cent: number;
  aktueller_monat_zins_cent: number;
  aktueller_monat_tilgung_cent: number;
  monatliche_rate_cent: number;
  restschuld_zinsbindung_ende_cent: number | null;
  getilgt_prozent_bp: number;
  tilgungsplan: TilgungsplanJahr[];
}

export interface RestschuldVerlaufPunkt {
  jahr: number;
  datum: string;
  gesamt_restschuld_cent: number;
}

export interface FinanzierungenUebersicht {
  stichtag: string;
  gesamt_restschuld_cent: number;
  monatliche_belastung_cent: number;
  monatliche_zinsen_cent: number;
  monatliche_tilgung_cent: number;
  naechste_zinsbindung: string | null;
  naechstes_darlehen_bezeichnung: string | null;
  darlehen: DarlehenBerechnung[];
  verlauf: RestschuldVerlaufPunkt[];
}

// ---- Zähler & Verbräuche (Phase 3) ----

export type ZaehlerArt =
  | "kaltwasser"
  | "warmwasser"
  | "heizung"
  | "strom_allgemein"
  | "gas"
  | "sonstiges";

export type ZaehlerEinheitLabel = "m³" | "kWh" | "Einheiten";

export type ZaehlerAnlass =
  | "jahresablesung"
  | "einzug"
  | "auszug"
  | "zaehlerwechsel"
  | "zwischenstand";

export interface Zaehler {
  id: number;
  objekt_id: number;
  einheit_id: number | null;
  art: ZaehlerArt;
  zaehlernummer: string;
  bezeichnung: string;
  einheit_label: ZaehlerEinheitLabel;
  eichfrist_bis: string | null;
  aktiv: boolean;
  ersetzt_durch_id: number | null;
}

export interface ZaehlerInput {
  objekt_id: number;
  einheit_id: number | null;
  art: ZaehlerArt;
  zaehlernummer: string;
  bezeichnung: string;
  einheit_label: ZaehlerEinheitLabel;
  eichfrist_bis: string | null;
  aktiv: boolean;
}

export interface Zaehlerstand {
  id: number;
  zaehler_id: number;
  datum: string; // YYYY-MM-DD
  stand_tausendstel: number;
  anlass: ZaehlerAnlass;
  notiz: string | null;
}

export interface ZaehlerstandInput {
  zaehler_id: number;
  datum: string;
  stand_tausendstel: number;
  anlass: ZaehlerAnlass;
  notiz: string | null;
}

export interface ZaehlerstandSpeichernErgebnis {
  stand: Zaehlerstand;
  warnung_ruecklaeufig: string | null;
}

export interface ZaehlerWechselnInput {
  alter_zaehler_id: number;
  wechsel_datum: string;
  endstand_alt_tausendstel: number;
  neue_zaehlernummer: string;
  neue_bezeichnung: string;
  neue_eichfrist_bis: string | null;
  anfangsstand_neu_tausendstel: number;
  notiz: string | null;
}

export interface ZaehlerWechselnErgebnis {
  alter_zaehler: Zaehler;
  neuer_zaehler: Zaehler;
}

export interface ZaehlerStapelEintragInput {
  zaehler_id: number;
  stand_tausendstel: number;
  notiz: string | null;
}

export interface ZaehlerStapelInput {
  objekt_id: number;
  datum: string;
  anlass: ZaehlerAnlass;
  eintraege: ZaehlerStapelEintragInput[];
}

export interface ZaehlerStapelErgebnis {
  gespeichert: number;
  warnungen: string[];
}

export interface ZaehlerVerbrauchZeile {
  zaehler_id: number;
  objekt_id: number;
  einheit_id: number | null;
  einheit_bezeichnung: string | null;
  art: ZaehlerArt;
  zaehlernummer: string;
  bezeichnung: string;
  einheit_label: ZaehlerEinheitLabel;
  eichfrist_bis: string | null;
  aktiv: boolean;
  ersetzt_durch_id: number | null;
  verbrauch_aktuell_tausendstel: number | null;
  verbrauch_vorjahr_tausendstel: number | null;
  abweichung_prozent_zehntel: number | null;
  letzter_stand: Zaehlerstand | null;
}

export interface ZaehlerVerbrauchUebersicht {
  objekt_id: number | null;
  jahr: number;
  vorjahr: number;
  zeilen: ZaehlerVerbrauchZeile[];
}

// ---- Nebenkostenabrechnung (Phase 4) ----

export type NkSchluesselTyp =
  | "flaeche"
  | "personen_tage"
  | "einheiten"
  | "verbrauch_zaehler"
  | "direkt"
  | "nicht_umlagefaehig";

export interface NkUmlageschluessel {
  id: number | null;
  objekt_id: number;
  kostenart: KostenartSchluessel;
  kostenart_bezeichnung: string;
  umlagefaehig_standard: boolean;
  betrkv_nr: string | null;
  schluessel: NkSchluesselTyp;
  zaehler_art: ZaehlerArt | null;
}

export interface NkUmlageschluesselInput {
  objekt_id: number;
  kostenart: KostenartSchluessel;
  schluessel: NkSchluesselTyp;
  zaehler_art: ZaehlerArt | null;
}

export interface NkDirektzuordnung {
  id: number | null;
  objekt_id: number;
  zeitraum_von: string;
  zeitraum_bis: string;
  kostenart: KostenartSchluessel;
  einheit_id: number;
  betrag_cent: number;
  notiz: string | null;
}

export interface NkDirektzuordnungInput {
  objekt_id: number;
  zeitraum_von: string;
  zeitraum_bis: string;
  kostenart: KostenartSchluessel;
  einheit_id: number;
  betrag_cent: number;
  notiz: string | null;
}

export interface NkPruefHinweis {
  schweregrad: "warnung" | "hinweis";
  titel: string;
  beschreibung: string;
  buchung_id: number | null;
}

export interface NkKostenartErgebnis {
  kostenart: KostenartSchluessel;
  kostenart_bezeichnung: string;
  schluessel: NkSchluesselTyp;
  zaehler_art: ZaehlerArt | null;
  gesamt_kosten_cent: number;
  umlagefaehig_an_mieter_cent: number;
  vermieter_anteil_cent: number;
  anzahl_buchungen: number;
}

export interface NkMieterKostenPosition {
  kostenart: KostenartSchluessel;
  kostenart_bezeichnung: string;
  schluessel: NkSchluesselTyp;
  gesamtkosten_cent: number;
  verteilungsbasis_label: string;
  einheit_anteil_label: string;
  anteil_einheit_cent: number;
  zeitanteil_tage: number;
  periode_tage: number;
  mieter_betrag_cent: number;
  lohnanteil_35a_cent: number;
}

export interface NkMieterAbrechnung {
  vertrag_id: number;
  einheit_id: number;
  einheit_bezeichnung: string;
  mietername: string;
  mitmieter: string | null;
  zeitraum_von: string;
  zeitraum_bis: string;
  aktive_tage: number;
  periode_tage: number;
  wohnflaeche_hundertstel: number;
  summe_kosten_cent: number;
  vorauszahlungen_cent: number;
  saldo_cent: number;
  lohnanteil_35a_cent: number;
  bereits_abgeschlossen: boolean;
  buchung_id_mietkonto: number | null;
  positionen: NkMieterKostenPosition[];
}

export interface NkAbrechnungStatusInfo {
  id: number | null;
  status: "entwurf" | "abgeschlossen";
  abgeschlossen_am: string | null;
}

export interface NkAbrechnungErgebnis {
  objekt_id: number;
  objekt_bezeichnung: string;
  objekt_adresse: string;
  zeitraum_von: string;
  zeitraum_bis: string;
  periode_tage: number;
  gesamt_flaeche_hundertstel: number;
  gesamt_objektkosten_cent: number;
  summe_umlagefaehig_mieter_cent: number;
  summe_vermieter_anteil_cent: number;
  summe_vorauszahlungen_cent: number;
  summe_saldo_cent: number;
  summe_35a_mieter_cent: number;
  status: NkAbrechnungStatusInfo;
  kostenarten: NkKostenartErgebnis[];
  mieter_abrechnungen: NkMieterAbrechnung[];
  pruef_hinweise: NkPruefHinweis[];
}

export interface NkAbschliessenErgebnis {
  abrechnung_status: NkAbrechnungStatusInfo;
  erzeugte_buchungen: number;
  aktualisierte_buchungen: number;
}

// ---- Dashboard (Workstream 2) ----

export interface DashboardJahresPunkt {
  jahr: number;
  einnahmen_cent: number;
  ausgaben_cent: number;
  netto_cent: number;
  einnahmen_delta_bp: number | null;
}

export interface DashboardMonatsPunkt {
  monat_key: string; // YYYY-MM
  einnahmen_cent: number;
  ausgaben_cent: number;
  netto_cent: number;
}

export interface DashboardNaechsteZinsbindung {
  darlehen_id: number;
  bezeichnung: string;
  datum: string; // YYYY-MM-DD
  monate_verbleibend: number;
  restschuld_bei_ende_cent: number;
}

export interface DashboardFinanzierungSnapshot {
  anzahl_aktiv: number;
  ursprungssumme_cent: number;
  gesamt_restschuld_cent: number;
  getilgt_prozent_bp: number;
  monatliche_rate_cent: number;
  monatlicher_zins_cent: number;
  monatliche_tilgung_cent: number;
  naechste_zinsbindung: DashboardNaechsteZinsbindung | null;
  auslaufende_zinsbindungen: DashboardNaechsteZinsbindung[];
}

export interface DashboardObjektErtrag {
  objekt_id: number;
  bezeichnung: string;
  adresse: string;
  einnahmen_jahr_cent: number;
  ausgaben_jahr_cent: number;
  netto_jahr_cent: number;
  durchschnitt_kaltmiete_pro_qm_cent: number | null;
  flaeche_hundertstel_qm: number;
}

export interface DashboardAbschlussStatus {
  steuer_jahr: number;
  anlage_v_pruefpunkte_offen: number;
  nk_vorjahr: number;
  nk_vorjahr_offen_anzahl: number;
  nk_vorjahr_gesamt_objekte: number;
}

export interface DashboardDaten {
  stichtag: string;
  aktuelles_jahr: number;
  aktuelles_jahr_einnahmen_cent: number;
  aktuelles_jahr_ausgaben_cent: number;
  aktuelles_jahr_netto_cent: number;
  aktuelles_jahr_einnahmen_delta_bp: number | null;
  soll_kaltmiete_monat_cent: number;
  freier_cashflow_monat_cent: number;
  gesamt_flaeche_hundertstel_qm: number;
  instandhaltung_satz_cent_pro_qm: number;
  instandhaltung_puffer_jahr_cent: number;
  jahres_entwicklung: DashboardJahresPunkt[];
  monats_entwicklung_12m: DashboardMonatsPunkt[];
  finanzierungen: DashboardFinanzierungSnapshot;
  objekt_ertraege: DashboardObjektErtrag[];
  abschluss_status: DashboardAbschlussStatus;
}

// ---- Grundriss-Baustein-Engine & KI-Bauplan (Workstream 1) ----

export type RaumKategorie =
  | "wohnen"
  | "schlafen"
  | "kueche"
  | "bad"
  | "flur"
  | "balkon"
  | "abstell"
  | "sonstiges";

export type WandTyp = "aussen" | "innen" | "bruestung";

export type OeffnungTyp =
  | "tuer"
  | "doppeltuer"
  | "schiebetuer"
  | "fenster"
  | "bodentiefes_fenster"
  | "durchgang";

export type SymbolTyp =
  | "wc"
  | "waschbecken"
  | "dusche"
  | "badewanne"
  | "herd"
  | "spuele"
  | "kuehlschrank"
  | "waschmaschine"
  | "treppe"
  | "heizkoerper";

export interface GrundrissRaum {
  name: string;
  kategorie: RaumKategorie;
  polygon_cm: [number, number][];
  flaeche_hundertstel_qm?: number | null;
  label_pos_cm?: [number, number] | null;
}

export interface GrundrissWand {
  x1_cm: number;
  y1_cm: number;
  x2_cm: number;
  y2_cm: number;
  typ: WandTyp;
}

export interface GrundrissOeffnung {
  typ: OeffnungTyp;
  x1_cm: number;
  y1_cm: number;
  x2_cm: number;
  y2_cm: number;
  anschlag?: "links" | "rechts" | null;
  oeffnungsseite?: "positiv" | "negativ" | null;
}

export interface GrundrissSymbol {
  typ: SymbolTyp;
  x_cm: number;
  y_cm: number;
  breite_cm: number;
  tiefe_cm: number;
  rotation_grad: 0 | 90 | 180 | 270;
}

export type GrundrissStil = "klassisch" | "modern" | "moebliert";

export interface GrundrissPlan {
  stil?: GrundrissStil;
  massstab_bekannt?: boolean;
  titel: string;
  untertitel?: string | null;
  gesamtflaeche_hundertstel_qm?: number | null;
  nordpfeil_grad?: number | null;
  raeume: GrundrissRaum[];
  waende: GrundrissWand[];
  oeffnungen: GrundrissOeffnung[];
  symbole: GrundrissSymbol[];
}

export interface GrundrissRenderErgebnis {
  plan: GrundrissPlan;
  svg: string;
}

export interface KiGrundrissPlanInput {
  medium_id: number;
  einheit_name: string;
  flaeche_qm_text?: string | null;
  korrektur_hinweis?: string | null;
  vorheriger_plan_json?: string | null;
  seiten_bilder_base64?: string[] | null;
}

export interface GrundrissInseratSpeichernInput {
  objekt_id: number;
  einheit_id?: number | null;
  titel: string;
  png_base64: string;
}

export interface GrundrissEntwurfInput extends GrundrissInseratSpeichernInput {
  plan: GrundrissPlan;
  fuer_inserat?: boolean;
}
