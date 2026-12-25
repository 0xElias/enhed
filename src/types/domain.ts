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

export interface KiKonfiguration {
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
  | "anlage_v"
  | "einstellungen";

export type BelegeImportTab = "belege" | "bankimport";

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
  kategorie: "offene_buchung" | "fehlende_kostenart" | "zehn_tage_regel" | "fehlendes_objekt";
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
