use serde::{Deserialize, Serialize};

// ============================================================================
// Domänenmodelle (entsprechen exakt den SQLite-Tabellen & src/types/domain.ts)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Objekt {
    pub id: i64,
    pub bezeichnung: String,
    pub strasse: String,
    pub plz: String,
    pub ort: String,
    pub notizen: Option<String>,
    #[serde(default)]
    pub baujahr: Option<i32>,
    #[serde(default)]
    pub heizungsart: Option<String>,
    #[serde(default)]
    pub energieausweis_typ: Option<String>,
    #[serde(default)]
    pub energiekennwert: Option<i32>,
    #[serde(default)]
    pub energie_gueltig_bis: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ObjektInput {
    pub bezeichnung: String,
    #[serde(default)]
    pub strasse: String,
    #[serde(default)]
    pub plz: String,
    #[serde(default)]
    pub ort: String,
    #[serde(default)]
    pub notizen: Option<String>,
    #[serde(default)]
    pub baujahr: Option<i32>,
    #[serde(default)]
    pub heizungsart: Option<String>,
    #[serde(default)]
    pub energieausweis_typ: Option<String>,
    #[serde(default)]
    pub energiekennwert: Option<i32>,
    #[serde(default)]
    pub energie_gueltig_bis: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Einheit {
    pub id: i64,
    pub objekt_id: i64,
    pub bezeichnung: String,
    /// "vermietet" | "eigengenutzt" | "leerstand"
    pub nutzungsart: String,
    /// Wohnfläche in Hundertstel m² (z. B. 6550 = 65,50 m²)
    pub wohnflaeche_hundertstel: i64,
    #[serde(default)]
    pub zimmerzahl_zehntel: Option<i32>,
    #[serde(default)]
    pub etage: Option<String>,
    #[serde(default)]
    pub balkon_terrasse: Option<String>,
    #[serde(default)]
    pub stellplatz: Option<String>,
    #[serde(default)]
    pub ausstattung_kurz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EinheitInput {
    pub objekt_id: i64,
    pub bezeichnung: String,
    pub nutzungsart: String,
    pub wohnflaeche_hundertstel: i64,
    #[serde(default)]
    pub zimmerzahl_zehntel: Option<i32>,
    #[serde(default)]
    pub etage: Option<String>,
    #[serde(default)]
    pub balkon_terrasse: Option<String>,
    #[serde(default)]
    pub stellplatz: Option<String>,
    #[serde(default)]
    pub ausstattung_kurz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EinheitPerson {
    pub id: i64,
    pub einheit_id: i64,
    /// YYYY-MM-DD
    pub gueltig_ab: String,
    pub anzahl: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EinheitPersonInput {
    pub einheit_id: i64,
    pub gueltig_ab: String,
    pub anzahl: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Vertrag {
    pub id: i64,
    pub einheit_id: i64,
    pub mietername: String,
    pub mitmieter: Option<String>,
    pub kontaktdaten: Option<String>,
    pub mieter_iban: Option<String>,
    /// Echtes historisches Einzugsdatum (YYYY-MM-DD)
    pub vertragsbeginn: String,
    /// Optionales Auszugsdatum (YYYY-MM-DD)
    pub vertragsende: Option<String>,
    pub kaution_soll_cent: i64,
    /// Stichtag für Mietkonto-Berechnung (YYYY-MM-DD)
    pub mietkonto_ab: String,
    /// Übertrag zum Stichtag in Cent: negativ = Rückstand, positiv = Guthaben
    pub startsaldo_cent: i64,
    /// Vor dem Stichtag bereits eingegangene Kaution in Cent
    pub kaution_erhalten_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VertragInput {
    pub einheit_id: i64,
    pub mietername: String,
    #[serde(default)]
    pub mitmieter: Option<String>,
    #[serde(default)]
    pub kontaktdaten: Option<String>,
    #[serde(default)]
    pub mieter_iban: Option<String>,
    pub vertragsbeginn: String,
    #[serde(default)]
    pub vertragsende: Option<String>,
    #[serde(default)]
    pub kaution_soll_cent: i64,
    pub mietkonto_ab: String,
    #[serde(default)]
    pub startsaldo_cent: i64,
    #[serde(default)]
    pub kaution_erhalten_cent: i64,
    #[serde(default)]
    pub erste_miete: Option<ErsteMiete>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ErsteMiete {
    pub gueltig_ab: String,
    pub kaltmiete_cent: i64,
    pub nk_vorauszahlung_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Mietkondition {
    pub id: i64,
    pub vertrag_id: i64,
    /// YYYY-MM-DD
    pub gueltig_ab: String,
    pub kaltmiete_cent: i64,
    pub nk_vorauszahlung_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MietkonditionInput {
    pub vertrag_id: i64,
    pub gueltig_ab: String,
    pub kaltmiete_cent: i64,
    pub nk_vorauszahlung_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Beleg {
    pub id: i64,
    pub original_dateiname: String,
    /// Relativer Archivpfad mit '/' (z. B. "belege/2026/lindenstrasse-14/2026-03-15_musterfirma_1250-00eur.pdf")
    pub relativer_pfad: String,
    pub sha256: String,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BelegDateiInhalt {
    pub beleg_id: i64,
    pub dateiname: String,
    pub mime_type: String,
    pub base64_daten: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Bankumsatz {
    pub id: i64,
    /// YYYY-MM-DD
    pub buchungstag: String,
    pub betrag_cent: i64,
    pub gegenpartei: Option<String>,
    pub iban: Option<String>,
    pub verwendungszweck: Option<String>,
    pub duplikat_hash: String,
    /// "offen" | "zugeordnet" | "ignoriert"
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Buchung {
    pub id: i64,
    pub objekt_id: i64,
    pub einheit_id: Option<i64>,
    pub vertrag_id: Option<i64>,
    pub beleg_id: Option<i64>,
    pub bankumsatz_id: Option<i64>,
    /// "miete_ist" | "ausgabe" | "gutschrift" | "kaution" | "nk_abrechnung_vorjahr"
    pub buchungsart: String,
    /// "offen" | "bezahlt"
    pub zahlungsstatus: String,
    /// Schlüssel aus dem 12er-Katalog oder NULL
    pub kostenart: Option<String>,
    pub aussteller: Option<String>,
    pub empfaenger_iban: Option<String>,
    pub verwendungszweck: Option<String>,
    pub beschreibung: Option<String>,
    /// NULL solange zahlungsstatus == "offen"
    pub zahlungsdatum: Option<String>,
    pub leistungszeitraum_von: Option<String>,
    pub leistungszeitraum_bis: Option<String>,
    /// Brutto in Cent: Einnahmen/Gutschriften > 0, Ausgaben < 0
    pub betrag_brutto_cent: i64,
    /// § 35a EStG Lohn-/Fahrt-/Maschinenanteil brutto in Cent (>= 0)
    pub lohnanteil_35a_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BuchungInput {
    pub objekt_id: i64,
    #[serde(default)]
    pub einheit_id: Option<i64>,
    #[serde(default)]
    pub vertrag_id: Option<i64>,
    #[serde(default)]
    pub beleg_id: Option<i64>,
    #[serde(default)]
    pub bankumsatz_id: Option<i64>,
    pub buchungsart: String,
    pub zahlungsstatus: String,
    #[serde(default)]
    pub kostenart: Option<String>,
    #[serde(default)]
    pub aussteller: Option<String>,
    #[serde(default)]
    pub empfaenger_iban: Option<String>,
    #[serde(default)]
    pub verwendungszweck: Option<String>,
    #[serde(default)]
    pub beschreibung: Option<String>,
    #[serde(default)]
    pub zahlungsdatum: Option<String>,
    #[serde(default)]
    pub leistungszeitraum_von: Option<String>,
    #[serde(default)]
    pub leistungszeitraum_bis: Option<String>,
    pub betrag_brutto_cent: i64,
    #[serde(default)]
    pub lohnanteil_35a_cent: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BuchungsFilter {
    #[serde(default)]
    pub objekt_id: Option<i64>,
    #[serde(default)]
    pub einheit_id: Option<i64>,
    #[serde(default)]
    pub vertrag_id: Option<i64>,
    #[serde(default)]
    pub jahr: Option<i32>,
    #[serde(default)]
    pub buchungsart: Option<String>,
    #[serde(default)]
    pub zahlungsstatus: Option<String>,
    #[serde(default)]
    pub kostenart: Option<String>,
    #[serde(default)]
    pub suchtext: Option<String>,
}

// ============================================================================
// Beleg-Archiv, Aufteilung & Aussteller-Gedächtnis
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BelegArchivBuchungInput {
    pub objekt_id: i64,
    #[serde(default)]
    pub einheit_id: Option<i64>,
    #[serde(default)]
    pub vertrag_id: Option<i64>,
    pub buchungsart: String,
    pub zahlungsstatus: String,
    #[serde(default)]
    pub kostenart: Option<String>,
    #[serde(default)]
    pub aussteller: Option<String>,
    #[serde(default)]
    pub empfaenger_iban: Option<String>,
    #[serde(default)]
    pub verwendungszweck: Option<String>,
    #[serde(default)]
    pub beschreibung: Option<String>,
    #[serde(default)]
    pub zahlungsdatum: Option<String>,
    #[serde(default)]
    pub leistungszeitraum_von: Option<String>,
    #[serde(default)]
    pub leistungszeitraum_bis: Option<String>,
    pub betrag_brutto_cent: i64,
    #[serde(default)]
    pub lohnanteil_35a_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BelegUndBuchungenSpeichernInput {
    #[serde(default)]
    pub quell_pfad: Option<String>,
    #[serde(default)]
    pub datei_base64: Option<String>,
    pub original_dateiname: String,
    pub mime_type: String,
    /// YYYY-MM-DD für Archiv-Dateinamen
    #[serde(default)]
    pub belegdatum: Option<String>,
    pub aussteller: String,
    pub gesamtbetrag_cent: i64,
    pub objekt_id: i64,
    /// Eine oder mehrere Buchungszeilen (Beleg-Aufteilung) mit derselben beleg_id
    pub buchungen: Vec<BelegArchivBuchungInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BelegUndBuchungenSpeichernErgebnis {
    pub beleg: Beleg,
    pub buchungen: Vec<Buchung>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AusstellerGedaechtnis {
    pub aussteller: String,
    pub letzte_buchung_id: i64,
    pub kostenart: Option<String>,
    pub objekt_id: i64,
    pub einheit_id: Option<i64>,
    pub beschreibung: Option<String>,
    pub empfaenger_iban: Option<String>,
    pub letztes_datum: Option<String>,
}

// ============================================================================
// Mietkonto & Flächen-Aufteilung
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MietkontoMonat {
    /// "YYYY-MM"
    pub monat: String,
    /// z. B. "März 2026"
    pub bezeichnung: String,
    pub tage_im_monat: u32,
    pub aktive_tage: u32,
    pub ist_teilmonat: bool,
    pub soll_kaltmiete_cent: i64,
    pub soll_nk_cent: i64,
    pub soll_gesamt_cent: i64,
    pub ist_bezahlt_cent: i64,
    /// ist_bezahlt_cent - soll_gesamt_cent
    pub monatsdifferenz_cent: i64,
    /// Kumulierter Saldo inkl. startsaldo_cent (negativ = Rückstand, positiv = Guthaben)
    pub laufender_saldo_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MietkontoUebersicht {
    pub vertrag: Vertrag,
    pub einheit_bezeichnung: String,
    pub objekt_bezeichnung: String,
    pub mietkonto_ab: String,
    pub bis_datum: String,
    pub startsaldo_cent: i64,
    pub summe_soll_cent: i64,
    pub summe_ist_cent: i64,
    /// startsaldo_cent + summe_ist_cent - summe_soll_cent
    pub aktueller_saldo_cent: i64,
    pub monate: Vec<MietkontoMonat>,
    pub kaution_soll_cent: i64,
    pub kaution_vor_stichtag_cent: i64,
    pub kaution_buchungen_cent: i64,
    pub kaution_erhalten_gesamt_cent: i64,
    pub kaution_offen_cent: i64,
    pub nk_vorjahr_buchungen: Vec<Buchung>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EinheitFlaechenAnteil {
    pub einheit_id: i64,
    pub bezeichnung: String,
    pub nutzungsart: String,
    pub wohnflaeche_hundertstel: i64,
    /// Anteil in Hundertstel Prozent (10000 = 100,00 %)
    pub anteil_basispunkte: i64,
    /// Optional aufgeteilter Kostenbetrag in ganzen Cent
    pub betrag_anteil_cent: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FlaechenAufteilung {
    pub objekt_id: i64,
    pub gesamt_flaeche_hundertstel: i64,
    pub vermietet_hundertstel: i64,
    pub eigengenutzt_hundertstel: i64,
    pub leerstand_hundertstel: i64,
    pub vermietet_basispunkte: i64,
    pub eigengenutzt_basispunkte: i64,
    pub leerstand_basispunkte: i64,
    pub einheiten: Vec<EinheitFlaechenAnteil>,
}

// ============================================================================
// GiroCode / EPC-QR, Datenordner-Status & Datensicherung
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GiroCodeInput {
    pub empfaenger: String,
    pub iban: String,
    /// Betrag in Cent (Absolutwert wird für den EPC-QR verwendet)
    pub betrag_cent: i64,
    pub verwendungszweck: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GiroCodeErgebnis {
    pub payload: String,
    pub svg: String,
    pub empfaenger: String,
    pub iban: String,
    pub betrag_cent: i64,
    pub verwendungszweck: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatenordnerStatus {
    pub datenordner: Option<String>,
    pub verbunden: bool,
    pub schema_version: i32,
    pub schreibgeschuetzt: bool,
    pub fehler: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SicherungErgebnis {
    pub dateipfad: String,
    pub dateiname: String,
    pub groesse_bytes: u64,
    pub integritaet_ok: bool,
    pub erstellt_am: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BestandPruefErgebnis {
    pub datenordner: String,
    pub db_integritaet_ok: bool,
    pub db_meldung: String,
    pub belege_gesamt: usize,
    pub belege_ok: usize,
    pub fehlende_belege: Vec<String>,
    pub geaenderte_belege: Vec<String>,
    #[serde(default)]
    pub medien_gesamt: usize,
    #[serde(default)]
    pub medien_ok: usize,
    #[serde(default)]
    pub fehlende_medien: Vec<String>,
    #[serde(default)]
    pub geaenderte_medien: Vec<String>,
    pub alles_ok: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZipExportErgebnis {
    pub dateipfad: String,
    pub groesse_bytes: u64,
    pub anzahl_belege: usize,
    #[serde(default)]
    pub anzahl_medien: usize,
}

// ============================================================================
// Objekt- & Einheits-Akte (Medien, Grundrisse, Pflichtdokumente)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Medium {
    pub id: i64,
    pub objekt_id: Option<i64>,
    pub einheit_id: Option<i64>,
    pub vertrag_id: Option<i64>,
    #[serde(default)]
    pub darlehen_id: Option<i64>,
    pub kategorie: String,
    pub titel: String,
    pub fuer_inserat: bool,
    pub ist_titelbild: bool,
    pub sortierung: i32,
    pub gueltig_bis: Option<String>,
    pub datei_relativ: String,
    pub original_dateiname: String,
    pub mime_type: String,
    pub groesse_bytes: i64,
    pub sha256: String,
    pub erstellt_am: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediumHinzufuegenInput {
    #[serde(default)]
    pub objekt_id: Option<i64>,
    #[serde(default)]
    pub einheit_id: Option<i64>,
    #[serde(default)]
    pub vertrag_id: Option<i64>,
    #[serde(default)]
    pub darlehen_id: Option<i64>,
    pub kategorie: String,
    #[serde(default)]
    pub titel: Option<String>,
    #[serde(default)]
    pub fuer_inserat: Option<bool>,
    #[serde(default)]
    pub ist_titelbild: Option<bool>,
    #[serde(default)]
    pub gueltig_bis: Option<String>,
    #[serde(default)]
    pub quell_pfad: Option<String>,
    #[serde(default)]
    pub datei_base64: Option<String>,
    pub original_dateiname: String,
    #[serde(default)]
    pub mime_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediumAktualisierenInput {
    pub titel: String,
    pub kategorie: String,
    pub fuer_inserat: bool,
    pub ist_titelbild: bool,
    pub sortierung: i32,
    #[serde(default)]
    pub gueltig_bis: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediumDateiInhalt {
    pub medium_id: i64,
    pub dateiname: String,
    pub mime_type: String,
    pub base64_daten: String,
}
