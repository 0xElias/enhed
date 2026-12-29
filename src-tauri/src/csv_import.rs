use std::collections::HashMap;
use std::fs;
use std::path::Path;

use chrono::NaiveDate;
use csv::ReaderBuilder;
use encoding_rs::{UTF_16BE, UTF_16LE, WINDOWS_1252};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::beleg_archiv::{buchung_lesen, opt_text_trim, validiere_buchung_felder};
use crate::db::AppState;
use crate::error::{AppError, AppResult};
use crate::models::{Bankumsatz, Buchung};
use crate::settings::CsvProfil;

// ============================================================================
// Datenstrukturen für IPC (abgestimmt mit src/types/domain.ts)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CsvVorschau {
    pub erkanntes_trennzeichen: String,
    pub erkanntes_encoding: String,
    pub spalten: Vec<String>,
    pub beispielzeilen: Vec<Vec<String>>,
    pub gesamtzeilen: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CsvZeilenFehler {
    pub zeile: usize,
    pub grund: String,
    pub rohdaten: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CsvImportErgebnis {
    pub gesamt_zeilen: usize,
    pub neu_importiert: usize,
    pub duplikate_uebersprungen: usize,
    pub fehler_zeilen: Vec<CsvZeilenFehler>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZuordnungsVorschlag {
    /// "miete_ist" | "offene_buchung"
    pub typ: String,
    pub grund: String,
    pub vertrag_id: Option<i64>,
    pub einheit_id: Option<i64>,
    pub objekt_id: Option<i64>,
    pub mietername: Option<String>,
    pub buchung_id: Option<i64>,
    pub aussteller: Option<String>,
    pub kostenart: Option<String>,
    pub verwendungszweck: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BankumsatzMitVorschlag {
    pub bankumsatz: Bankumsatz,
    pub vorschlaege: Vec<ZuordnungsVorschlag>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BankumsatzZuordnungInput {
    pub bankumsatz_id: i64,
    pub buchungsart: String,
    pub objekt_id: i64,
    #[serde(default)]
    pub einheit_id: Option<i64>,
    #[serde(default)]
    pub vertrag_id: Option<i64>,
    #[serde(default)]
    pub kostenart: Option<String>,
    #[serde(default)]
    pub aussteller: Option<String>,
    #[serde(default)]
    pub beschreibung: Option<String>,
    #[serde(default)]
    pub leistungszeitraum_von: Option<String>,
    #[serde(default)]
    pub leistungszeitraum_bis: Option<String>,
    #[serde(default)]
    pub lohnanteil_35a_cent: Option<i64>,
}

// ============================================================================
// Encoding, Trennzeichen & Normalisierung
// ============================================================================

/// Dekodiert CSV-Rohbytes tolerant:
/// - UTF-16LE / UTF-16BE mit BOM
/// - UTF-8 (mit oder ohne BOM) hat Vorrang
/// - Fallback auf Windows-1252, sofern explizit gewählt oder UTF-8 ungültig ist.
pub fn dekodiere_csv_bytes(bytes: &[u8], encoding_hint: Option<&str>) -> (String, String) {
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let (cow, _) = UTF_16LE.decode_without_bom_handling(rest);
        return (cow.into_owned(), "utf-16le".to_string());
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let (cow, _) = UTF_16BE.decode_without_bom_handling(rest);
        return (cow.into_owned(), "utf-16be".to_string());
    }

    let ohne_bom = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);

    let hint_norm = encoding_hint
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"))
        .map(str::to_ascii_lowercase);

    if matches!(
        hint_norm.as_deref(),
        Some("windows-1252") | Some("cp1252") | Some("latin1") | Some("iso-8859-1")
    ) {
        let (cow, _, _) = WINDOWS_1252.decode(ohne_bom);
        return (cow.into_owned(), "windows-1252".to_string());
    }

    if let Ok(utf8) = std::str::from_utf8(ohne_bom) {
        return (utf8.to_string(), "utf-8".to_string());
    }

    let (cow, _, _) = WINDOWS_1252.decode(ohne_bom);
    (cow.into_owned(), "windows-1252".to_string())
}

/// Normalisiert CRLF/LF und überspringt optionale Kopfzeilen vor dem CSV-Header.
fn bereite_csv_text_vor(text: &str, ueberspringe_zeilen: usize) -> String {
    let normalisiert = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut zeilen = normalisiert.split('\n').skip(ueberspringe_zeilen).peekable();

    while let Some(z) = zeilen.peek() {
        if z.trim().is_empty() {
            zeilen.next();
        } else {
            break;
        }
    }

    zeilen.collect::<Vec<_>>().join("\n")
}

fn trennzeichen_zu_byte(trennzeichen: &str) -> AppResult<u8> {
    match trennzeichen {
        ";" => Ok(b';'),
        "," => Ok(b','),
        "\t" | "\\t" | "tab" => Ok(b'\t'),
        andere if andere.len() == 1 && andere.is_ascii() => Ok(andere.as_bytes()[0]),
        andere => Err(AppError::Validierung(format!(
            "Nicht unterstütztes CSV-Trennzeichen '{}'",
            andere
        ))),
    }
}

fn byte_zu_trennzeichen(b: u8) -> String {
    match b {
        b'\t' => "\t".to_string(),
        andere => (andere as char).to_string(),
    }
}

/// Erkennt das wahrscheinlichste Trennzeichen (`;`, `,`, `\t`) mittels quote-bewusstem CSV-Parsing.
pub fn erkenne_trennzeichen(csv_text: &str) -> u8 {
    let kandidaten = *b";,\t";
    let mut bestes = b';';
    let mut bester_score: i64 = -1;

    for (prio_idx, &sep) in kandidaten.iter().enumerate() {
        let mut rdr = ReaderBuilder::new()
            .delimiter(sep)
            .has_headers(false)
            .flexible(true)
            .from_reader(csv_text.as_bytes());

        let mut zeilen_spalten: Vec<usize> = Vec::new();
        for rec in rdr.records().take(10).flatten() {
            if rec.iter().all(|f| f.trim().is_empty()) {
                continue;
            }
            zeilen_spalten.push(rec.len());
        }

        if zeilen_spalten.is_empty() {
            continue;
        }
        let header_cols = zeilen_spalten[0];
        if header_cols < 2 {
            continue;
        }

        let konsistent = zeilen_spalten
            .iter()
            .skip(1)
            .filter(|&&c| c == header_cols)
            .count() as i64;
        let prio_bonus = (kandidaten.len() - prio_idx) as i64;
        let score = konsistent * 1000 + (header_cols as i64) * 10 + prio_bonus;

        if score > bester_score {
            bester_score = score;
            bestes = sep;
        }
    }

    bestes
}

// ============================================================================
// Deterministische Parser (Cent-Ganzzahlen ohne Floats & Datumsformate)
// ============================================================================

fn validiere_tausender_gruppen(s: &str, sep: char) -> bool {
    let mut teile = s.split(sep);
    let Some(erste) = teile.next() else {
        return false;
    };
    if erste.is_empty() || erste.len() > 3 || !erste.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    teile.all(|gruppe| gruppe.len() == 3 && gruppe.chars().all(|c| c.is_ascii_digit()))
}

/// Parst Geldbeträge streng als ganze Cent (`i64`) ohne jegliche Fließkommazahlen.
/// Unterstützt u. a.: `-1.250,50`, `850,00`, `1.200,00-`, `-1250.50`, `1,250.50`, `850`, `+45,5`.
pub fn parse_betrag_cent(eingabe: &str) -> AppResult<i64> {
    let mut s = eingabe
        .replace('\u{00A0}', " ")
        .trim()
        .replace("EUR", "")
        .replace("eur", "")
        .replace('€', "")
        .trim()
        .to_string();

    if s.is_empty() {
        return Err(AppError::Validierung("Betrag ist leer.".into()));
    }

    let mut negativ = false;
    let mut hat_vorzeichen = false;

    if let Some(rest) = s.strip_prefix('-') {
        negativ = true;
        hat_vorzeichen = true;
        s = rest.trim().to_string();
    } else if let Some(rest) = s.strip_prefix('+') {
        hat_vorzeichen = true;
        s = rest.trim().to_string();
    }

    if let Some(rest) = s.strip_suffix('-') {
        if hat_vorzeichen {
            return Err(AppError::Validierung(format!(
                "Ungültiges doppeltes Vorzeichen im Betrag '{}'.",
                eingabe
            )));
        }
        negativ = true;
        s = rest.trim().to_string();
    } else if let Some(rest) = s.strip_suffix('+') {
        if hat_vorzeichen {
            return Err(AppError::Validierung(format!(
                "Ungültiges doppeltes Vorzeichen im Betrag '{}'.",
                eingabe
            )));
        }
        s = rest.trim().to_string();
    }

    // Interne Leerzeichen (z. B. "1 250,50") entfernen
    let kompakt: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    if kompakt.is_empty()
        || !kompakt.chars().any(|c| c.is_ascii_digit())
        || !kompakt
            .chars()
            .all(|c| c.is_ascii_digit() || c == '.' || c == ',')
    {
        return Err(AppError::Validierung(format!(
            "Ungültiger Betrag '{}'.",
            eingabe
        )));
    }

    let last_comma = kompakt.rfind(',');
    let last_dot = kompakt.rfind('.');

    let (ganze_str, cent_str_opt) = match (last_comma, last_dot) {
        (Some(c_idx), Some(d_idx)) => {
            if c_idx > d_idx {
                // Deutsch: 1.250,50
                let (vorn, hinten) = kompakt.split_at(c_idx);
                let dez = &hinten[1..];
                if vorn.contains(',')
                    || (vorn.contains('.') && !validiere_tausender_gruppen(vorn, '.'))
                {
                    return Err(AppError::Validierung(format!(
                        "Ungültiger Betrag '{}'.",
                        eingabe
                    )));
                }
                (vorn.replace('.', ""), Some(dez.to_string()))
            } else {
                // Englisch: 1,250.50
                let (vorn, hinten) = kompakt.split_at(d_idx);
                let dez = &hinten[1..];
                if vorn.contains('.')
                    || (vorn.contains(',') && !validiere_tausender_gruppen(vorn, ','))
                {
                    return Err(AppError::Validierung(format!(
                        "Ungültiger Betrag '{}'.",
                        eingabe
                    )));
                }
                (vorn.replace(',', ""), Some(dez.to_string()))
            }
        }
        (Some(c_idx), None) => {
            let anzahl = kompakt.matches(',').count();
            if anzahl > 1 {
                if !validiere_tausender_gruppen(&kompakt, ',') {
                    return Err(AppError::Validierung(format!(
                        "Ungültiger Betrag '{}'.",
                        eingabe
                    )));
                }
                (kompakt.replace(',', ""), None)
            } else {
                let (vorn, hinten) = kompakt.split_at(c_idx);
                let dez = &hinten[1..];
                if dez.len() == 3 && !vorn.is_empty() && vorn != "0" && vorn.len() <= 3 {
                    // Englisches Tausender-Komma ohne Dezimalteil, z. B. "1,250"
                    (format!("{}{}", vorn, dez), None)
                } else {
                    (vorn.to_string(), Some(dez.to_string()))
                }
            }
        }
        (None, Some(d_idx)) => {
            let anzahl = kompakt.matches('.').count();
            if anzahl > 1 {
                if !validiere_tausender_gruppen(&kompakt, '.') {
                    return Err(AppError::Validierung(format!(
                        "Ungültiger Betrag '{}'.",
                        eingabe
                    )));
                }
                (kompakt.replace('.', ""), None)
            } else {
                let (vorn, hinten) = kompakt.split_at(d_idx);
                let dez = &hinten[1..];
                if dez.len() == 3 && !vorn.is_empty() && vorn != "0" && vorn.len() <= 3 {
                    // Deutsches Tausender-Zeichen ohne Dezimalteil, z. B. "1.250"
                    (format!("{}{}", vorn, dez), None)
                } else {
                    (vorn.to_string(), Some(dez.to_string()))
                }
            }
        }
        (None, None) => (kompakt, None),
    };

    if ganze_str.is_empty() || !ganze_str.chars().all(|c| c.is_ascii_digit()) {
        return Err(AppError::Validierung(format!(
            "Ungültiger Betrag '{}'.",
            eingabe
        )));
    }

    let ganze_eur: i64 = ganze_str
        .parse()
        .map_err(|_| AppError::Validierung(format!("Betrag außerhalb des Wertebereichs '{}'.", eingabe)))?;

    let cent_teil: i64 = match cent_str_opt {
        None => 0,
        Some(dez) => {
            if dez.is_empty() || dez.len() > 2 || !dez.chars().all(|c| c.is_ascii_digit()) {
                return Err(AppError::Validierung(format!(
                    "Ungültige Nachkommastellen im Betrag '{}'.",
                    eingabe
                )));
            }
            let wert: i64 = dez
                .parse()
                .map_err(|_| AppError::Validierung(format!("Ungültiger Betrag '{}'.", eingabe)))?;
            if dez.len() == 1 {
                wert * 10
            } else {
                wert
            }
        }
    };

    let betrag_abs = ganze_eur
        .checked_mul(100)
        .and_then(|v| v.checked_add(cent_teil))
        .ok_or_else(|| AppError::Validierung(format!("Betragsüberlauf bei '{}'.", eingabe)))?;

    if negativ {
        betrag_abs
            .checked_neg()
            .ok_or_else(|| AppError::Validierung(format!("Betragsüberlauf bei '{}'.", eingabe)))
    } else {
        Ok(betrag_abs)
    }
}

/// Parst deutsche (`DD.MM.YYYY`, `DD.MM.YY`) und ISO-Datumsformate (`YYYY-MM-DD`).
pub fn parse_datum_csv(eingabe: &str) -> AppResult<String> {
    let s = eingabe.trim();
    if s.is_empty() {
        return Err(AppError::Validierung("Buchungstag ist leer.".into()));
    }

    if s.len() == 10 {
        if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
            return Ok(d.format("%Y-%m-%d").to_string());
        }
    }

    let teile: Vec<&str> = s.split('.').collect();
    if teile.len() == 3 {
        if let (Ok(tag), Ok(monat), Ok(jahr_val)) = (
            teile[0].parse::<u32>(),
            teile[1].parse::<u32>(),
            teile[2].parse::<i32>(),
        ) {
            let voll_jahr = match teile[2].len() {
                4 => Some(jahr_val),
                // DD.MM.YY mit klarem 2-stelligen Jahrhundert-Mapping (00..79 -> 2000+, 80..99 -> 1900+)
                2 => Some(if jahr_val >= 80 {
                    1900 + jahr_val
                } else {
                    2000 + jahr_val
                }),
                _ => None,
            };
            if let Some(j) = voll_jahr {
                if let Some(d) = NaiveDate::from_ymd_opt(j, monat, tag) {
                    return Ok(d.format("%Y-%m-%d").to_string());
                }
            }
        }
    }

    Err(AppError::Validierung(format!(
        "Ungültiges Datumsformat '{}' (erwartet DD.MM.YYYY, DD.MM.YY oder YYYY-MM-DD).",
        eingabe
    )))
}

pub fn normalisiere_iban(iban: &str) -> String {
    iban.chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

pub fn normalisiere_zweck(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Berechnet den exakten SHA-256-Duplikat-Hash aus:
/// `buchungstag + betrag_cent + iban_oder_gegenpartei + verwendungszweck + tages_laufnummer` (normalisiert).
/// Zwei identische Zahlungen am selben Tag erhalten `tages_laufnummer` 1 und 2,
/// während ein Re-Import derselben Datei dieselben Hashes liefert und dedupliziert wird.
pub fn berechne_duplikat_hash(
    buchungstag: &str,
    betrag_cent: i64,
    iban: &str,
    gegenpartei: Option<&str>,
    verwendungszweck: &str,
    tages_laufnummer: u32,
) -> String {
    let iban_norm = normalisiere_iban(iban);
    let partei_oder_iban = if !iban_norm.is_empty() {
        iban_norm
    } else {
        let g = normalisiere_zweck(gegenpartei.unwrap_or("")).to_lowercase();
        if g.is_empty() {
            String::new()
        } else {
            format!("partei:{}", g)
        }
    };
    let kanonisch = format!(
        "{}|{}|{}|{}|{}",
        buchungstag.trim(),
        betrag_cent,
        partei_oder_iban,
        normalisiere_zweck(verwendungszweck),
        tages_laufnummer
    );
    let mut hasher = Sha256::new();
    hasher.update(kanonisch.as_bytes());
    hex::encode(hasher.finalize())
}

// ============================================================================
// CSV-Vorschau & CSV-Import
// ============================================================================

pub fn csv_vorschau_aus_pfad(
    pfad: &Path,
    trennzeichen: Option<&str>,
    encoding: Option<&str>,
    ueberspringe_zeilen: usize,
) -> AppResult<CsvVorschau> {
    let bytes = fs::read(pfad)?;
    let (dekodiert, erkanntes_encoding) = dekodiere_csv_bytes(&bytes, encoding);
    let vorbereitet = bereite_csv_text_vor(&dekodiert, ueberspringe_zeilen);

    if vorbereitet.trim().is_empty() {
        return Ok(CsvVorschau {
            erkanntes_trennzeichen: ";".to_string(),
            erkanntes_encoding,
            spalten: Vec::new(),
            beispielzeilen: Vec::new(),
            gesamtzeilen: 0,
        });
    }

    let sep_byte = match trennzeichen.map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => trennzeichen_zu_byte(t)?,
        None => erkenne_trennzeichen(&vorbereitet),
    };

    let mut rdr = ReaderBuilder::new()
        .delimiter(sep_byte)
        .has_headers(true)
        .flexible(true)
        .from_reader(vorbereitet.as_bytes());

    let spalten: Vec<String> = rdr
        .headers()?
        .iter()
        .map(|s| s.trim().to_string())
        .collect();

    let mut beispielzeilen: Vec<Vec<String>> = Vec::new();
    let mut gesamtzeilen: usize = 0;

    for rec in rdr.records() {
        let rec = rec?;
        if rec.iter().all(|f| f.trim().is_empty()) {
            continue;
        }
        gesamtzeilen += 1;
        if beispielzeilen.len() < 10 {
            beispielzeilen.push(rec.iter().map(|f| f.trim().to_string()).collect());
        }
    }

    Ok(CsvVorschau {
        erkanntes_trennzeichen: byte_zu_trennzeichen(sep_byte),
        erkanntes_encoding,
        spalten,
        beispielzeilen,
        gesamtzeilen,
    })
}

fn finde_spalten_index(headers: &[String], name: &str) -> AppResult<usize> {
    let gesucht = name.trim();
    if let Some(pos) = headers.iter().position(|h| h == gesucht) {
        return Ok(pos);
    }
    if let Some(pos) = headers.iter().position(|h| h.eq_ignore_ascii_case(gesucht)) {
        return Ok(pos);
    }
    Err(AppError::Validierung(format!(
        "Spalte '{}' wurde in der CSV-Kopfzeile nicht gefunden.",
        gesucht
    )))
}

fn opt_spalten_index(headers: &[String], name: &Option<String>) -> AppResult<Option<usize>> {
    match opt_text_trim(name) {
        Some(n) => Ok(Some(finde_spalten_index(headers, &n)?)),
        None => Ok(None),
    }
}

pub fn csv_importieren_in_db(
    conn: &mut Connection,
    pfad: &Path,
    profil: &CsvProfil,
) -> AppResult<CsvImportErgebnis> {
    let bytes = fs::read(pfad)?;
    let (dekodiert, _) = dekodiere_csv_bytes(&bytes, Some(&profil.encoding));
    let vorbereitet = bereite_csv_text_vor(&dekodiert, profil.ueberspringe_zeilen);

    if vorbereitet.trim().is_empty() {
        return Ok(CsvImportErgebnis {
            gesamt_zeilen: 0,
            neu_importiert: 0,
            duplikate_uebersprungen: 0,
            fehler_zeilen: Vec::new(),
        });
    }

    let sep_byte = if profil.trennzeichen.trim().is_empty() {
        erkenne_trennzeichen(&vorbereitet)
    } else {
        trennzeichen_zu_byte(&profil.trennzeichen)?
    };

    let mut rdr = ReaderBuilder::new()
        .delimiter(sep_byte)
        .has_headers(true)
        .flexible(true)
        .from_reader(vorbereitet.as_bytes());

    let headers: Vec<String> = rdr
        .headers()?
        .iter()
        .map(|s| s.trim().to_string())
        .collect();

    let idx_datum = finde_spalten_index(&headers, &profil.spalte_buchungstag)?;
    let idx_betrag = finde_spalten_index(&headers, &profil.spalte_betrag)?;
    let idx_partei = opt_spalten_index(&headers, &profil.spalte_gegenpartei)?;
    let idx_iban = opt_spalten_index(&headers, &profil.spalte_iban)?;
    let idx_zweck = opt_spalten_index(&headers, &profil.spalte_verwendungszweck)?;

    let mut tages_zaehler: HashMap<(String, i64, String, String), u32> = HashMap::new();
    let mut gesamt_zeilen: usize = 0;
    let mut neu_importiert: usize = 0;
    let mut duplikate_uebersprungen: usize = 0;
    let mut fehler_zeilen: Vec<CsvZeilenFehler> = Vec::new();

    let tx = conn.transaction()?;
    {
        let mut insert_stmt = tx.prepare_cached(
            "INSERT OR IGNORE INTO bankumsaetze
                (buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'offen')",
        )?;

        for (rel_idx, rec_res) in rdr.records().enumerate() {
            let zeilen_nr = rel_idx + 2 + profil.ueberspringe_zeilen;
            let rec = match rec_res {
                Ok(r) => r,
                Err(e) => {
                    gesamt_zeilen += 1;
                    fehler_zeilen.push(CsvZeilenFehler {
                        zeile: zeilen_nr,
                        grund: format!("CSV-Lesefehler: {}", e),
                        rohdaten: None,
                    });
                    continue;
                }
            };

            if rec.iter().all(|f| f.trim().is_empty()) {
                continue;
            }
            gesamt_zeilen += 1;

            let roh_datum = rec.get(idx_datum).unwrap_or("").trim();
            let roh_betrag = rec.get(idx_betrag).unwrap_or("").trim();

            let buchungstag = match parse_datum_csv(roh_datum) {
                Ok(d) => d,
                Err(e) => {
                    fehler_zeilen.push(CsvZeilenFehler {
                        zeile: zeilen_nr,
                        grund: e.to_string(),
                        rohdaten: Some(rec.iter().collect::<Vec<_>>().join(";")),
                    });
                    continue;
                }
            };

            let betrag_cent = match parse_betrag_cent(roh_betrag) {
                Ok(b) => b,
                Err(e) => {
                    fehler_zeilen.push(CsvZeilenFehler {
                        zeile: zeilen_nr,
                        grund: e.to_string(),
                        rohdaten: Some(rec.iter().collect::<Vec<_>>().join(";")),
                    });
                    continue;
                }
            };

            let gegenpartei_str = idx_partei
                .and_then(|i| rec.get(i))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let iban_norm = idx_iban
                .and_then(|i| rec.get(i))
                .map(normalisiere_iban)
                .filter(|s| !s.is_empty());
            let zweck_str = idx_zweck
                .and_then(|i| rec.get(i))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);

            let partei_key = if iban_norm.as_deref().is_some_and(|s| !s.is_empty()) {
                iban_norm.clone().unwrap_or_default()
            } else {
                let g = normalisiere_zweck(gegenpartei_str.as_deref().unwrap_or("")).to_lowercase();
                if g.is_empty() {
                    String::new()
                } else {
                    format!("partei:{}", g)
                }
            };
            let key = (
                buchungstag.clone(),
                betrag_cent,
                partei_key,
                normalisiere_zweck(zweck_str.as_deref().unwrap_or("")),
            );
            let laufnummer = {
                let entry = tages_zaehler.entry(key).or_insert(0);
                *entry += 1;
                *entry
            };

            let hash = berechne_duplikat_hash(
                &buchungstag,
                betrag_cent,
                iban_norm.as_deref().unwrap_or(""),
                gegenpartei_str.as_deref(),
                zweck_str.as_deref().unwrap_or(""),
                laufnummer,
            );

            let eingefuegt = insert_stmt.execute(params![
                buchungstag,
                betrag_cent,
                gegenpartei_str,
                iban_norm,
                zweck_str,
                hash,
            ])?;

            if eingefuegt == 0 {
                duplikate_uebersprungen += 1;
            } else {
                neu_importiert += 1;
            }
        }
    }

    tx.commit()?;

    Ok(CsvImportErgebnis {
        gesamt_zeilen,
        neu_importiert,
        duplikate_uebersprungen,
        fehler_zeilen,
    })
}

// ============================================================================
// Automatische Zuordnungsvorschläge & Abgleich
// ============================================================================

struct VertragKandidat {
    id: i64,
    einheit_id: i64,
    objekt_id: i64,
    mietername: String,
    iban_norm: String,
    vertragsbeginn: String,
    vertragsende: Option<String>,
}

struct OffeneBuchungKandidat {
    id: i64,
    objekt_id: i64,
    einheit_id: Option<i64>,
    vertrag_id: Option<i64>,
    kostenart: Option<String>,
    aussteller: Option<String>,
    iban_norm: String,
    verwendungszweck: Option<String>,
    betrag_brutto_cent: i64,
}

fn zweck_passt(buchung_zweck: Option<&str>, bank_zweck: Option<&str>, aussteller: Option<&str>) -> bool {
    let bank_lc = bank_zweck.unwrap_or("").trim().to_lowercase();
    if bank_lc.is_empty() {
        return false;
    }

    if let Some(bz) = buchung_zweck {
        let bz_lc = bz.trim().to_lowercase();
        if bz_lc.len() >= 3 && (bank_lc.contains(&bz_lc) || bz_lc.contains(&bank_lc)) {
            return true;
        }
    }

    // Falls der Verwendungszweck in der Buchung fehlt oder abweicht,
    // prüfe auf Aussteller-Übereinstimmung im Bank-Verwendungszweck (>= 4 Zeichen).
    if let Some(aus) = aussteller {
        let aus_lc = aus.trim().to_lowercase();
        if aus_lc.len() >= 4 && bank_lc.contains(&aus_lc) {
            return true;
        }
    }

    false
}

pub fn bankumsaetze_mit_vorschlaegen_laden(
    conn: &Connection,
    status_filter: Option<&str>,
) -> AppResult<Vec<BankumsatzMitVorschlag>> {
    let umsaetze: Vec<Bankumsatz> = match opt_text_trim(&status_filter.map(str::to_string)) {
        Some(st) => {
            let mut stmt = conn.prepare(
                "SELECT id, buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status
                 FROM bankumsaetze
                 WHERE status = ?1
                 ORDER BY buchungstag DESC, id DESC",
            )?;
            let rows = stmt.query_map(params![st], |r| {
                Ok(Bankumsatz {
                    id: r.get(0)?,
                    buchungstag: r.get(1)?,
                    betrag_cent: r.get(2)?,
                    gegenpartei: r.get(3)?,
                    iban: r.get(4)?,
                    verwendungszweck: r.get(5)?,
                    duplikat_hash: r.get(6)?,
                    status: r.get(7)?,
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        }
        None => {
            let mut stmt = conn.prepare(
                "SELECT id, buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status
                 FROM bankumsaetze
                 ORDER BY buchungstag DESC, id DESC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok(Bankumsatz {
                    id: r.get(0)?,
                    buchungstag: r.get(1)?,
                    betrag_cent: r.get(2)?,
                    gegenpartei: r.get(3)?,
                    iban: r.get(4)?,
                    verwendungszweck: r.get(5)?,
                    duplikat_hash: r.get(6)?,
                    status: r.get(7)?,
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        }
    };

    let mut vertraege_stmt = conn.prepare(
        "SELECT v.id, v.einheit_id, e.objekt_id, v.mietername, v.mieter_iban, v.vertragsbeginn, v.vertragsende
         FROM vertraege v
         JOIN einheiten e ON e.id = v.einheit_id
         WHERE v.mieter_iban IS NOT NULL AND length(trim(v.mieter_iban)) > 0",
    )?;
    let vertraege: Vec<VertragKandidat> = vertraege_stmt
        .query_map([], |r| {
            let roh_iban: String = r.get(4)?;
            Ok(VertragKandidat {
                id: r.get(0)?,
                einheit_id: r.get(1)?,
                objekt_id: r.get(2)?,
                mietername: r.get(3)?,
                iban_norm: normalisiere_iban(&roh_iban),
                vertragsbeginn: r.get(5)?,
                vertragsende: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut offene_stmt = conn.prepare(
        "SELECT id, objekt_id, einheit_id, vertrag_id, kostenart, aussteller, empfaenger_iban, verwendungszweck, betrag_brutto_cent
         FROM buchungen
         WHERE zahlungsstatus = 'offen'",
    )?;
    let offene_buchungen: Vec<OffeneBuchungKandidat> = offene_stmt
        .query_map([], |r| {
            let roh_iban: Option<String> = r.get(6)?;
            Ok(OffeneBuchungKandidat {
                id: r.get(0)?,
                objekt_id: r.get(1)?,
                einheit_id: r.get(2)?,
                vertrag_id: r.get(3)?,
                kostenart: r.get(4)?,
                aussteller: r.get(5)?,
                iban_norm: normalisiere_iban(roh_iban.as_deref().unwrap_or("")),
                verwendungszweck: r.get(7)?,
                betrag_brutto_cent: r.get(8)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut vertraege_nach_iban: HashMap<String, Vec<VertragKandidat>> = HashMap::new();
    for v in vertraege {
        vertraege_nach_iban
            .entry(v.iban_norm.clone())
            .or_default()
            .push(v);
    }

    let mut buchungen_nach_betrag: HashMap<i64, Vec<OffeneBuchungKandidat>> = HashMap::new();
    for b in offene_buchungen {
        buchungen_nach_betrag
            .entry(b.betrag_brutto_cent)
            .or_default()
            .push(b);
    }

    let mut ergebnis = Vec::with_capacity(umsaetze.len());
    for u in umsaetze {
        let mut vorschlaege: Vec<ZuordnungsVorschlag> = Vec::new();
        let u_iban = normalisiere_iban(u.iban.as_deref().unwrap_or(""));

        if u.betrag_cent > 0 && !u_iban.is_empty() {
            if let Some(kandidaten) = vertraege_nach_iban.get(&u_iban) {
                // 1. Aktive Verträge zum Buchungstag zuerst bevorzugen
                let mut treffer: Vec<&VertragKandidat> = kandidaten.iter().collect();
            treffer.sort_by_key(|v| {
                let aktiv = v.vertragsbeginn <= u.buchungstag
                    && v.vertragsende
                        .as_deref()
                        .map(|e| e >= u.buchungstag.as_str())
                        .unwrap_or(true);
                if aktiv {
                    0
                } else {
                    1
                }
            });

            for v in treffer {
                vorschlaege.push(ZuordnungsVorschlag {
                    typ: "miete_ist".to_string(),
                    grund: "Übereinstimmung mit Mieter-IBAN".to_string(),
                    vertrag_id: Some(v.id),
                    einheit_id: Some(v.einheit_id),
                    objekt_id: Some(v.objekt_id),
                    mietername: Some(v.mietername.clone()),
                    buchung_id: None,
                    aussteller: None,
                    kostenart: None,
                    verwendungszweck: None,
                });
            }
            }
        }

        if u.betrag_cent < 0 {
            if let Some(kandidaten) = buchungen_nach_betrag.get(&u.betrag_cent) {
                for b in kandidaten {
                let iban_match = !u_iban.is_empty() && !b.iban_norm.is_empty() && u_iban == b.iban_norm;
                let zweck_match = zweck_passt(
                    b.verwendungszweck.as_deref(),
                    u.verwendungszweck.as_deref(),
                    b.aussteller.as_deref(),
                );

                if iban_match || zweck_match {
                    let grund = match (iban_match, zweck_match) {
                        (true, true) => "Betrag, IBAN und Verwendungszweck stimmen überein",
                        (true, false) => "Betrag und Empfänger-IBAN stimmen überein",
                        (false, true) => "Betrag und Verwendungszweck stimmen überein",
                        (false, false) => unreachable!(),
                    };
                    vorschlaege.push(ZuordnungsVorschlag {
                        typ: "offene_buchung".to_string(),
                        grund: grund.to_string(),
                        vertrag_id: b.vertrag_id,
                        einheit_id: b.einheit_id,
                        objekt_id: Some(b.objekt_id),
                        mietername: None,
                        buchung_id: Some(b.id),
                        aussteller: b.aussteller.clone(),
                        kostenart: b.kostenart.clone(),
                    verwendungszweck: b.verwendungszweck.clone(),
                });
                }
            }
            }
        }

        ergebnis.push(BankumsatzMitVorschlag {
            bankumsatz: u,
            vorschlaege,
        });
    }

    Ok(ergebnis)
}

fn bankumsatz_lesen(conn: &Connection, id: i64) -> AppResult<Bankumsatz> {
    conn.query_row(
        "SELECT id, buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status
         FROM bankumsaetze WHERE id = ?1",
        params![id],
        |r| {
            Ok(Bankumsatz {
                id: r.get(0)?,
                buchungstag: r.get(1)?,
                betrag_cent: r.get(2)?,
                gegenpartei: r.get(3)?,
                iban: r.get(4)?,
                verwendungszweck: r.get(5)?,
                duplikat_hash: r.get(6)?,
                status: r.get(7)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| AppError::NichtGefunden(format!("Bankumsatz ID {}", id)))
}

/// Gleicht einen Bankumsatz atomar mit einer offenen Buchung ab:
/// setzt `zahlungsstatus = 'bezahlt'`, `zahlungsdatum = bankumsatz.buchungstag`,
/// `bankumsatz_id = bankumsatz.id` und `bankumsaetze.status = 'zugeordnet'`.
pub fn bankumsatz_mit_offener_buchung_abgleichen_db(
    conn: &mut Connection,
    bankumsatz_id: i64,
    buchung_id: i64,
) -> AppResult<Buchung> {
    let tx = conn.transaction()?;

    let umsatz = bankumsatz_lesen(&tx, bankumsatz_id)?;
    if umsatz.status == "zugeordnet" {
        return Err(AppError::Validierung(
            "Dieser Bankumsatz ist bereits zugeordnet.".into(),
        ));
    }

    let buchung = buchung_lesen(&tx, buchung_id)?;
    if buchung.zahlungsstatus != "offen" {
        return Err(AppError::Validierung(
            "Die ausgewählte Buchung hat nicht den Status 'offen'.".into(),
        ));
    }
    if umsatz.betrag_cent != buchung.betrag_brutto_cent {
        return Err(AppError::Validierung(
            "Der Betrag des Bankumsatzes stimmt nicht mit dem Buchungsbetrag überein.".into(),
        ));
    }

    tx.execute(
        "UPDATE buchungen
         SET zahlungsstatus = 'bezahlt',
             zahlungsdatum = ?1,
             bankumsatz_id = ?2
         WHERE id = ?3",
        params![umsatz.buchungstag, umsatz.id, buchung.id],
    )?;

    tx.execute(
        "UPDATE bankumsaetze SET status = 'zugeordnet' WHERE id = ?1",
        params![umsatz.id],
    )?;

    let aktualisiert = buchung_lesen(&tx, buchung.id)?;
    tx.commit()?;
    Ok(aktualisiert)
}

/// Legt aus einem Bankumsatz eine neue bezahlte Buchung (`miete_ist`, `kaution`,
/// `nk_abrechnung_vorjahr`, `ausgabe`, `gutschrift`) an und markiert den Umsatz als `zugeordnet`.
pub fn bankumsatz_als_buchung_zuordnen_db(
    conn: &mut Connection,
    input: &BankumsatzZuordnungInput,
) -> AppResult<Buchung> {
    let tx = conn.transaction()?;

    let umsatz = bankumsatz_lesen(&tx, input.bankumsatz_id)?;
    if umsatz.status == "zugeordnet" {
        return Err(AppError::Validierung(
            "Dieser Bankumsatz ist bereits zugeordnet.".into(),
        ));
    }

    let lohnanteil = input.lohnanteil_35a_cent.unwrap_or(0);
    let zahlungsdatum = Some(umsatz.buchungstag.clone());
    validiere_buchung_felder(
        &input.buchungsart,
        "bezahlt",
        &input.kostenart,
        &zahlungsdatum,
        &input.leistungszeitraum_von,
        &input.leistungszeitraum_bis,
        umsatz.betrag_cent,
        lohnanteil,
    )?;

    let aussteller = opt_text_trim(&input.aussteller).or_else(|| umsatz.gegenpartei.clone());
    let beschreibung =
        opt_text_trim(&input.beschreibung).or_else(|| umsatz.verwendungszweck.clone());
    let kostenart = opt_text_trim(&input.kostenart);
    let lz_von = opt_text_trim(&input.leistungszeitraum_von);
    let lz_bis = opt_text_trim(&input.leistungszeitraum_bis);

    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
            buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
            verwendungszweck, beschreibung, zahlungsdatum,
            leistungszeitraum_von, leistungszeitraum_bis,
            betrag_brutto_cent, lohnanteil_35a_cent
         ) VALUES (?1, ?2, ?3, NULL, ?4, ?5, 'bezahlt', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![
            input.objekt_id,
            input.einheit_id,
            input.vertrag_id,
            umsatz.id,
            input.buchungsart,
            kostenart,
            aussteller,
            umsatz.iban,
            umsatz.verwendungszweck,
            beschreibung,
            umsatz.buchungstag,
            lz_von,
            lz_bis,
            umsatz.betrag_cent,
            lohnanteil,
        ],
    )?;
    let neue_id = tx.last_insert_rowid();

    tx.execute(
        "UPDATE bankumsaetze SET status = 'zugeordnet' WHERE id = ?1",
        params![umsatz.id],
    )?;

    // Bei manueller Zuordnung einer Mietzahlung lernt der Vertrag eine noch fehlende IBAN
    // automatisch mit, damit Folgemonate als 1-Klick-Vorschlag erscheinen.
    if input.buchungsart == "miete_ist" {
        if let (Some(vertrag_id), Some(ref roh_iban)) = (input.vertrag_id, &umsatz.iban) {
            let norm_iban = normalisiere_iban(roh_iban);
            if !norm_iban.is_empty() {
                tx.execute(
                    "UPDATE vertraege
                     SET mieter_iban = ?1
                     WHERE id = ?2 AND (mieter_iban IS NULL OR trim(mieter_iban) = '')",
                    params![norm_iban, vertrag_id],
                )?;
            }
        }
    }

    let buchung = buchung_lesen(&tx, neue_id)?;
    tx.commit()?;
    Ok(buchung)
}

pub fn bankumsatz_ignorieren_db(conn: &Connection, bankumsatz_id: i64) -> AppResult<Bankumsatz> {
    let umsatz = bankumsatz_lesen(conn, bankumsatz_id)?;
    if umsatz.status == "zugeordnet" {
        return Err(AppError::Validierung(
            "Ein bereits zugeordneter Bankumsatz muss zuerst zurückgesetzt werden.".into(),
        ));
    }
    conn.execute(
        "UPDATE bankumsaetze SET status = 'ignoriert' WHERE id = ?1",
        params![bankumsatz_id],
    )?;
    bankumsatz_lesen(conn, bankumsatz_id)
}

pub fn bankumsatz_status_zuruecksetzen_db(
    conn: &mut Connection,
    bankumsatz_id: i64,
) -> AppResult<Bankumsatz> {
    let tx = conn.transaction()?;
    let _ = bankumsatz_lesen(&tx, bankumsatz_id)?;

    let verknuepft: Vec<(i64, Option<i64>)> = {
        let mut stmt =
            tx.prepare("SELECT id, beleg_id FROM buchungen WHERE bankumsatz_id = ?1")?;
        let rows = stmt
            .query_map(params![bankumsatz_id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };

    for (buchung_id, beleg_id) in verknuepft {
        if beleg_id.is_some() {
            tx.execute(
                "UPDATE buchungen
                 SET zahlungsstatus = 'offen',
                     zahlungsdatum = NULL,
                     bankumsatz_id = NULL
                 WHERE id = ?1",
                params![buchung_id],
            )?;
        } else {
            tx.execute("DELETE FROM buchungen WHERE id = ?1", params![buchung_id])?;
        }
    }

    tx.execute(
        "UPDATE bankumsaetze SET status = 'offen' WHERE id = ?1",
        params![bankumsatz_id],
    )?;
    let aktualisiert = bankumsatz_lesen(&tx, bankumsatz_id)?;
    tx.commit()?;
    Ok(aktualisiert)
}

// ============================================================================
// Tauri-Commands
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub async fn csv_vorschau(
    datei_pfad: String,
    trennzeichen: Option<String>,
    encoding: Option<String>,
    ueberspringe_zeilen: Option<usize>,
) -> AppResult<CsvVorschau> {
    let pfad = Path::new(datei_pfad.trim());
    csv_vorschau_aus_pfad(
        pfad,
        trennzeichen.as_deref(),
        encoding.as_deref(),
        ueberspringe_zeilen.unwrap_or(0),
    )
}

#[tauri::command(rename_all = "snake_case")]
pub async fn csv_importieren(
    state: State<'_, AppState>,
    datei_pfad: String,
    profil: CsvProfil,
) -> AppResult<CsvImportErgebnis> {
    let pfad = Path::new(datei_pfad.trim());
    state.with_conn_mut(|conn| csv_importieren_in_db(conn, pfad, &profil))
}

#[tauri::command(rename_all = "snake_case")]
pub fn bankumsaetze_mit_vorschlaegen(
    state: State<'_, AppState>,
    status_filter: Option<String>,
) -> AppResult<Vec<BankumsatzMitVorschlag>> {
    state.with_conn(|conn| bankumsaetze_mit_vorschlaegen_laden(conn, status_filter.as_deref()))
}

#[tauri::command(rename_all = "snake_case")]
pub fn bankumsatz_mit_offener_buchung_abgleichen(
    state: State<'_, AppState>,
    bankumsatz_id: i64,
    buchung_id: i64,
) -> AppResult<Buchung> {
    state.with_conn_mut(|conn| {
        bankumsatz_mit_offener_buchung_abgleichen_db(conn, bankumsatz_id, buchung_id)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn bankumsatz_als_buchung_zuordnen(
    state: State<'_, AppState>,
    input: BankumsatzZuordnungInput,
) -> AppResult<Buchung> {
    state.with_conn_mut(|conn| bankumsatz_als_buchung_zuordnen_db(conn, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn bankumsatz_ignorieren(
    state: State<'_, AppState>,
    bankumsatz_id: i64,
) -> AppResult<Bankumsatz> {
    state.with_conn(|conn| bankumsatz_ignorieren_db(conn, bankumsatz_id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn bankumsatz_status_zuruecksetzen(
    state: State<'_, AppState>,
    bankumsatz_id: i64,
) -> AppResult<Bankumsatz> {
    state.with_conn_mut(|conn| bankumsatz_status_zuruecksetzen_db(conn, bankumsatz_id))
}

// ============================================================================
// Unit-Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use tempfile::tempdir;

    fn test_profil(trennzeichen: &str, encoding: &str) -> CsvProfil {
        CsvProfil {
            id: "test".to_string(),
            name: "Test-Bank".to_string(),
            trennzeichen: trennzeichen.to_string(),
            encoding: encoding.to_string(),
            ueberspringe_zeilen: 0,
            spalte_buchungstag: "Buchungstag".to_string(),
            spalte_betrag: "Betrag".to_string(),
            spalte_gegenpartei: Some("Empfänger/Auftraggeber".to_string()),
            spalte_iban: Some("IBAN".to_string()),
            spalte_verwendungszweck: Some("Verwendungszweck".to_string()),
        }
    }

    #[test]
    fn betrag_parser_ohne_floats_deutsch_und_englisch() {
        assert_eq!(parse_betrag_cent("-1.250,50").unwrap(), -125_050);
        assert_eq!(parse_betrag_cent("850,00").unwrap(), 85_000);
        assert_eq!(parse_betrag_cent("1.200,00-").unwrap(), -120_000);
        assert_eq!(parse_betrag_cent("-1250.50").unwrap(), -125_050);
        assert_eq!(parse_betrag_cent("1,250.50").unwrap(), 125_050);
        assert_eq!(parse_betrag_cent(" +45,5 € ").unwrap(), 4_550);
        assert_eq!(parse_betrag_cent("850").unwrap(), 85_000);
        assert_eq!(parse_betrag_cent("1.250").unwrap(), 125_000);
        assert_eq!(parse_betrag_cent("0,01").unwrap(), 1);
        assert!(parse_betrag_cent("").is_err());
        assert!(parse_betrag_cent("abc").is_err());
        assert!(parse_betrag_cent("12,3456").is_err());
    }

    #[test]
    fn datum_parser_alle_formate() {
        assert_eq!(parse_datum_csv("01.03.2026").unwrap(), "2026-03-01");
        assert_eq!(parse_datum_csv("15.04.26").unwrap(), "2026-04-15");
        assert_eq!(parse_datum_csv("2026-03-31").unwrap(), "2026-03-31");
        assert!(parse_datum_csv("31.02.2026").is_err());
    }

    #[test]
    fn windows_1252_umlaute_und_crlf_lf_vorschau() {
        let dir = tempdir().unwrap();
        let pfad = dir.path().join("bank_win1252.csv");

        // Windows-1252 CSV mit Umlauten (ä=0xE4, ö=0xF6, ü=0xFC, ß=0xDF) und CRLF
        let text_utf8 = "Buchungstag;Empfänger/Auftraggeber;IBAN;Verwendungszweck;Betrag\r\n\
                         02.03.2026;Müller Sanitär GmbH;DE89 3704 0044 0532 0130 00;Straße Überprüfung;-1.250,50\r\n";
        let (encoded, _, _) = WINDOWS_1252.encode(text_utf8);
        fs::write(&pfad, encoded.as_ref()).unwrap();

        let vorschau = csv_vorschau_aus_pfad(&pfad, None, None, 0).unwrap();
        assert_eq!(vorschau.erkanntes_trennzeichen, ";");
        assert_eq!(vorschau.erkanntes_encoding, "windows-1252");
        assert_eq!(vorschau.spalten[1], "Empfänger/Auftraggeber");
        assert_eq!(vorschau.beispielzeilen[0][1], "Müller Sanitär GmbH");
        assert_eq!(vorschau.beispielzeilen[0][3], "Straße Überprüfung");

        // UTF-8 mit BOM und LF sowie Komma-Trennzeichen
        let pfad_utf8 = dir.path().join("bank_utf8_bom.csv");
        let mut bytes_bom = vec![0xEF, 0xBB, 0xBF];
        bytes_bom.extend_from_slice(
            b"Buchungstag,Betrag,Verwendungszweck\n2026-03-05,-420.50,Heizung\n",
        );
        fs::write(&pfad_utf8, bytes_bom).unwrap();

        let vorschau_bom = csv_vorschau_aus_pfad(&pfad_utf8, None, None, 0).unwrap();
        assert_eq!(vorschau_bom.erkanntes_trennzeichen, ",");
        assert_eq!(vorschau_bom.erkanntes_encoding, "utf-8");
        assert_eq!(vorschau_bom.spalten[0], "Buchungstag");
        assert_eq!(vorschau_bom.beispielzeilen[0][1], "-420.50");
    }

    #[test]
    fn duplikat_erkennung_zwei_identische_zahlungen_am_selben_tag_und_reimport() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        let pfad = dir.path().join("doppelt.csv");
        let csv_inhalt = "Buchungstag;Empfänger/Auftraggeber;IBAN;Verwendungszweck;Betrag\r\n\
                          05.03.2026;Max Mustermann;DE44500105175407324931;Miete Stellplatz;50,00\r\n\
                          05.03.2026;Max Mustermann;DE44500105175407324931;Miete Stellplatz;50,00\r\n";
        fs::write(&pfad, csv_inhalt).unwrap();

        let profil = test_profil(";", "auto");

        // Erster Import: beide identischen Zahlungen am selben Tag erhalten laufnummer 1 & 2
        let erg1 = csv_importieren_in_db(&mut conn, &pfad, &profil).unwrap();
        assert_eq!(erg1.gesamt_zeilen, 2);
        assert_eq!(erg1.neu_importiert, 2);
        assert_eq!(erg1.duplikate_uebersprungen, 0);
        assert!(erg1.fehler_zeilen.is_empty());

        // Re-Import derselben Datei: beide Hashes werden exakt als Duplikate erkannt
        let erg2 = csv_importieren_in_db(&mut conn, &pfad, &profil).unwrap();
        assert_eq!(erg2.gesamt_zeilen, 2);
        assert_eq!(erg2.neu_importiert, 0);
        assert_eq!(erg2.duplikate_uebersprungen, 2);
    }

    #[test]
    fn vorschlaege_mieter_iban_und_offene_rechnung_abgleich() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Haus Nord')", [])
            .unwrap();
        let obj_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'WE 1', 'vermietet', 7000)",
            params![obj_id],
        )
        .unwrap();
        let einheit_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, mieter_iban, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'Anna Beispiel', 'DE44 5001 0517 5407 3249 31', '2025-01-01', '2026-01-01')",
            params![einheit_id],
        )
        .unwrap();
        let vertrag_id = conn.last_insert_rowid();

        // Offene Ausgabe in DB
        conn.execute(
            "INSERT INTO buchungen (
                objekt_id, einheit_id, buchungsart, zahlungsstatus, kostenart,
                aussteller, empfaenger_iban, verwendungszweck, beschreibung,
                zahlungsdatum, betrag_brutto_cent
             ) VALUES (?1, ?2, 'ausgabe', 'offen', 'instandhaltung', 'Becker GmbH', 'DE89370400440532013000', 'RE-2026-0412', 'Reparatur', NULL, -24900)",
            params![obj_id, einheit_id],
        )
        .unwrap();
        let offene_buchung_id = conn.last_insert_rowid();

        // CSV mit positiver Miete + negativer Rechnungszahlung importieren
        let pfad = dir.path().join("umsaetze.csv");
        let csv_inhalt = "Buchungstag;Empfänger/Auftraggeber;IBAN;Verwendungszweck;Betrag\n\
                          02.04.2026;Anna Beispiel;DE44500105175407324931;Miete April;950,00\n\
                          03.04.2026;Becker GmbH;DE89 3704 0044 0532 0130 00;Bezahlung RE-2026-0412;-249,00\n";
        fs::write(&pfad, csv_inhalt).unwrap();

        let erg = csv_importieren_in_db(&mut conn, &pfad, &test_profil(";", "utf-8")).unwrap();
        assert_eq!(erg.neu_importiert, 2);

        let liste = bankumsaetze_mit_vorschlaegen_laden(&conn, Some("offen")).unwrap();
        assert_eq!(liste.len(), 2);

        // Sortiert DESC nach buchungstag -> 03.04. zuerst (offene Buchung), dann 02.04. (Miete)
        let ausgabe_item = &liste[0];
        assert_eq!(ausgabe_item.bankumsatz.betrag_cent, -24_900);
        assert_eq!(ausgabe_item.vorschlaege.len(), 1);
        assert_eq!(ausgabe_item.vorschlaege[0].typ, "offene_buchung");
        assert_eq!(ausgabe_item.vorschlaege[0].buchung_id, Some(offene_buchung_id));

        let miete_item = &liste[1];
        assert_eq!(miete_item.bankumsatz.betrag_cent, 95_000);
        assert_eq!(miete_item.vorschlaege.len(), 1);
        assert_eq!(miete_item.vorschlaege[0].typ, "miete_ist");
        assert_eq!(miete_item.vorschlaege[0].vertrag_id, Some(vertrag_id));

        // Atomarer Abgleich der offenen Rechnung
        let bezahlt = bankumsatz_mit_offener_buchung_abgleichen_db(
            &mut conn,
            ausgabe_item.bankumsatz.id,
            offene_buchung_id,
        )
        .unwrap();
        assert_eq!(bezahlt.zahlungsstatus, "bezahlt");
        assert_eq!(bezahlt.zahlungsdatum.as_deref(), Some("2026-04-03"));
        assert_eq!(bezahlt.bankumsatz_id, Some(ausgabe_item.bankumsatz.id));

        // Miete als Buchung anlegen
        let miete_buchung = bankumsatz_als_buchung_zuordnen_db(
            &mut conn,
            &BankumsatzZuordnungInput {
                bankumsatz_id: miete_item.bankumsatz.id,
                buchungsart: "miete_ist".into(),
                objekt_id: obj_id,
                einheit_id: Some(einheit_id),
                vertrag_id: Some(vertrag_id),
                kostenart: None,
                aussteller: None,
                beschreibung: Some("Miete April".into()),
                leistungszeitraum_von: Some("2026-04-01".into()),
                leistungszeitraum_bis: Some("2026-04-30".into()),
                lohnanteil_35a_cent: None,
            },
        )
        .unwrap();
        assert_eq!(miete_buchung.buchungsart, "miete_ist");
        assert_eq!(miete_buchung.betrag_brutto_cent, 95_000);

        // Keine offenen Umsätze mehr vorhanden
        let offen_danach = bankumsaetze_mit_vorschlaegen_laden(&conn, Some("offen")).unwrap();
        assert!(offen_danach.is_empty());
    }

    #[test]
    fn iban_wird_bei_manueller_mietzahlung_nachgelernt_ohne_bestehende_zu_ueberschreiben() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Haus Nord')", [])
            .unwrap();
        let obj_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'EG', 'vermietet', 6500)",
            params![obj_id],
        )
        .unwrap();
        let einheit_id = conn.last_insert_rowid();

        // Vertrag 1 ohne IBAN
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, mieter_iban, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'Paul Ohne', NULL, '2026-01-01', '2026-01-01')",
            params![einheit_id],
        )
        .unwrap();
        let vertrag_ohne_id = conn.last_insert_rowid();

        // Vertrag 2 mit bestehender IBAN
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, mieter_iban, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'Klara Fest', 'DE12500105170648489890', '2026-01-01', '2026-01-01')",
            params![einheit_id],
        )
        .unwrap();
        let vertrag_mit_id = conn.last_insert_rowid();

        let pfad = dir.path().join("umsaetze.csv");
        let csv_inhalt = "Buchungstag;Empfänger/Auftraggeber;IBAN;Verwendungszweck;Betrag\n\
                          02.05.2026;Paul Ohne;DE89 3704 0044 0532 0130 00;Miete Mai;750,00\n\
                          03.05.2026;Klara Fest;DE02120300000000202051;Miete Mai Dritte;750,00\n";
        fs::write(&pfad, csv_inhalt).unwrap();
        csv_importieren_in_db(&mut conn, &pfad, &test_profil(";", "utf-8")).unwrap();

        let umsaetze = bankumsaetze_mit_vorschlaegen_laden(&conn, Some("offen")).unwrap();
        let u_klara = &umsaetze[0].bankumsatz;
        let u_paul = &umsaetze[1].bankumsatz;

        bankumsatz_als_buchung_zuordnen_db(
            &mut conn,
            &BankumsatzZuordnungInput {
                bankumsatz_id: u_paul.id,
                buchungsart: "miete_ist".into(),
                objekt_id: obj_id,
                einheit_id: Some(einheit_id),
                vertrag_id: Some(vertrag_ohne_id),
                kostenart: None,
                aussteller: None,
                beschreibung: None,
                leistungszeitraum_von: None,
                leistungszeitraum_bis: None,
                lohnanteil_35a_cent: None,
            },
        )
        .unwrap();

        bankumsatz_als_buchung_zuordnen_db(
            &mut conn,
            &BankumsatzZuordnungInput {
                bankumsatz_id: u_klara.id,
                buchungsart: "miete_ist".into(),
                objekt_id: obj_id,
                einheit_id: Some(einheit_id),
                vertrag_id: Some(vertrag_mit_id),
                kostenart: None,
                aussteller: None,
                beschreibung: None,
                leistungszeitraum_von: None,
                leistungszeitraum_bis: None,
                lohnanteil_35a_cent: None,
            },
        )
        .unwrap();

        let paul_iban: Option<String> = conn
            .query_row(
                "SELECT mieter_iban FROM vertraege WHERE id = ?1",
                params![vertrag_ohne_id],
                |r| r.get(0),
            )
            .unwrap();
        let klara_iban: Option<String> = conn
            .query_row(
                "SELECT mieter_iban FROM vertraege WHERE id = ?1",
                params![vertrag_mit_id],
                |r| r.get(0),
            )
            .unwrap();

        assert_eq!(paul_iban.as_deref(), Some("DE89370400440532013000"));
        assert_eq!(klara_iban.as_deref(), Some("DE12500105170648489890"));
    }

    #[test]
    fn zuruecksetzen_entfernt_direkte_buchung_und_verhindert_duplikat() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Haus Ost')", [])
            .unwrap();
        let obj_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'OG', 'vermietet', 6000)",
            params![obj_id],
        )
        .unwrap();
        let einheit_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'Lisa Test', '2026-01-01', '2026-01-01')",
            params![einheit_id],
        )
        .unwrap();
        let vertrag_id = conn.last_insert_rowid();

        let pfad = dir.path().join("umsaetze.csv");
        let csv_inhalt = "Buchungstag;Empfänger/Auftraggeber;IBAN;Verwendungszweck;Betrag\n\
                          02.06.2026;Lisa Test;DE44500105175407324931;Miete Juni;850,00\n";
        fs::write(&pfad, csv_inhalt).unwrap();
        csv_importieren_in_db(&mut conn, &pfad, &test_profil(";", "utf-8")).unwrap();

        let umsatz_id = bankumsaetze_mit_vorschlaegen_laden(&conn, Some("offen")).unwrap()[0]
            .bankumsatz
            .id;

        let input = BankumsatzZuordnungInput {
            bankumsatz_id: umsatz_id,
            buchungsart: "miete_ist".into(),
            objekt_id: obj_id,
            einheit_id: Some(einheit_id),
            vertrag_id: Some(vertrag_id),
            kostenart: None,
            aussteller: None,
            beschreibung: Some("Miete Juni".into()),
            leistungszeitraum_von: None,
            leistungszeitraum_bis: None,
            lohnanteil_35a_cent: None,
        };

        // 1. Zuordnen -> 1 Buchung
        bankumsatz_als_buchung_zuordnen_db(&mut conn, &input).unwrap();
        let count_nach_zuordnung: i64 = conn
            .query_row("SELECT COUNT(*) FROM buchungen", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count_nach_zuordnung, 1);

        // 2. Zurücksetzen -> direkte Buchung wird entfernt, Umsatz wieder offen
        let reset = bankumsatz_status_zuruecksetzen_db(&mut conn, umsatz_id).unwrap();
        assert_eq!(reset.status, "offen");
        let count_nach_reset: i64 = conn
            .query_row("SELECT COUNT(*) FROM buchungen", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count_nach_reset, 0);

        // 3. Erneut zuordnen -> exakt 1 Buchung, kein Duplikat
        bankumsatz_als_buchung_zuordnen_db(&mut conn, &input).unwrap();
        let count_nach_re_zuordnung: i64 = conn
            .query_row("SELECT COUNT(*) FROM buchungen", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count_nach_re_zuordnung, 1);
    }

    #[test]
    fn zuruecksetzen_setzt_beleg_buchung_zurueck_auf_offen() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Haus West')", [])
            .unwrap();
        let obj_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO belege (original_dateiname, relativer_pfad, sha256, mime_type)
             VALUES ('re.pdf', 'belege/2026/haus-west/re.pdf', '0000000000000000000000000000000000000000000000000000000000000000', 'application/pdf')",
            [],
        )
        .unwrap();
        let beleg_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO buchungen (
                objekt_id, beleg_id, buchungsart, zahlungsstatus, kostenart,
                aussteller, zahlungsdatum, betrag_brutto_cent
             ) VALUES (?1, ?2, 'ausgabe', 'offen', 'instandhaltung', 'Maler', NULL, -12000)",
            params![obj_id, beleg_id],
        )
        .unwrap();
        let buchung_id = conn.last_insert_rowid();

        let pfad = dir.path().join("ausgabe.csv");
        let csv_inhalt = "Buchungstag;Empfänger/Auftraggeber;IBAN;Verwendungszweck;Betrag\n\
                          04.06.2026;Maler;DE89370400440532013000;Rechnung;-120,00\n";
        fs::write(&pfad, csv_inhalt).unwrap();
        csv_importieren_in_db(&mut conn, &pfad, &test_profil(";", "utf-8")).unwrap();
        let umsatz_id = bankumsaetze_mit_vorschlaegen_laden(&conn, Some("offen")).unwrap()[0]
            .bankumsatz
            .id;

        bankumsatz_mit_offener_buchung_abgleichen_db(&mut conn, umsatz_id, buchung_id).unwrap();
        bankumsatz_status_zuruecksetzen_db(&mut conn, umsatz_id).unwrap();

        let b = buchung_lesen(&conn, buchung_id).unwrap();
        assert_eq!(b.zahlungsstatus, "offen");
        assert_eq!(b.zahlungsdatum, None);
        assert_eq!(b.bankumsatz_id, None);
    }

    #[test]
    fn utf16_bom_tausendergruppen_gegenpartei_hash_und_betragsmismatch() {
        // 1. UTF-16LE und UTF-16BE BOM
        let text = "Buchungstag;Betrag\n01.03.2026;1.250,00\n";
        let mut le_bytes = vec![0xFF, 0xFE];
        for unit in text.encode_utf16() {
            le_bytes.extend_from_slice(&unit.to_le_bytes());
        }
        let (dec_le, enc_le) = dekodiere_csv_bytes(&le_bytes, None);
        assert_eq!(enc_le, "utf-16le");
        assert_eq!(dec_le, text);

        let mut be_bytes = vec![0xFE, 0xFF];
        for unit in text.encode_utf16() {
            be_bytes.extend_from_slice(&unit.to_be_bytes());
        }
        let (dec_be, enc_be) = dekodiere_csv_bytes(&be_bytes, None);
        assert_eq!(enc_be, "utf-16be");
        assert_eq!(dec_be, text);

        // 2. 3er-Tausendergruppen
        assert_eq!(parse_betrag_cent("1.234.567,89").unwrap(), 123_456_789);
        assert_eq!(parse_betrag_cent("1,234,567.89").unwrap(), 123_456_789);
        assert!(parse_betrag_cent("12.34,50").is_err());
        assert!(parse_betrag_cent("1.2345,50").is_err());
        assert!(parse_betrag_cent("1,23,456").is_err());
        assert!(parse_betrag_cent("1.23.456").is_err());

        // 3. Gegenpartei im Duplikat-Hash bei leerer IBAN
        let h1 = berechne_duplikat_hash("2026-04-01", -5000, "", Some("Bäcker Müller"), "", 1);
        let h2 = berechne_duplikat_hash("2026-04-01", -5000, "", Some("Metzger Weber"), "", 1);
        assert_ne!(h1, h2);

        // 4. Betrags-Mismatch beim Abgleich wird abgelehnt
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Haus')", [])
            .unwrap();
        let obj_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, aussteller, betrag_brutto_cent)
             VALUES (?1, 'ausgabe', 'offen', 'instandhaltung', 'Maler', -12000)",
            params![obj_id],
        )
        .unwrap();
        let buchung_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO bankumsaetze (buchungstag, betrag_cent, duplikat_hash, status)
             VALUES ('2026-04-05', -12500, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'offen')",
            [],
        )
        .unwrap();
        let umsatz_id = conn.last_insert_rowid();
        assert!(matches!(
            bankumsatz_mit_offener_buchung_abgleichen_db(&mut conn, umsatz_id, buchung_id),
            Err(AppError::Validierung(_))
        ));
    }
}
