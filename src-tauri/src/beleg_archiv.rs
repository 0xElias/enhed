use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use base64::Engine;
use chrono::Local;
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::kostenarten::ist_gueltige_kostenart;
use crate::mietkonto::parse_datum;
use crate::models::{
    AusstellerGedaechtnis, Beleg, BelegDateiInhalt, BelegUndBuchungenSpeichernErgebnis,
    BelegUndBuchungenSpeichernInput, Buchung, BuchungInput,
};

/// Maximale Dateigröße für Belege (50 MiB).
pub const MAX_BELEG_BYTES: usize = 50 * 1024 * 1024;

/// Escaped SQL-LIKE-Metazeichen (`\`, `%`, `_`) für `ESCAPE '\'`.
pub fn escape_like(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

/// Löst einen relativen Pfad unter `belege/...` sicher auf (schützt vor Path-Traversal & Symlinks).
pub fn aufloesen_sicherer_beleg_pfad(datenordner: &Path, relativer_pfad: &str) -> AppResult<PathBuf> {
    if relativer_pfad.contains('\\') || relativer_pfad.contains('\0') {
        return Err(AppError::Validierung(
            "Ungültiger Belegpfad (Backslash/Nullbyte nicht erlaubt).".into(),
        ));
    }
    let teile: Vec<&str> = relativer_pfad.split('/').collect();
    if teile.len() < 2 || teile[0] != "belege" {
        return Err(AppError::Validierung(
            "Ungültiger Belegpfad (muss unter belege/ liegen).".into(),
        ));
    }

    let mut ziel = datenordner.to_path_buf();
    for teil in teile {
        if teil.is_empty() || teil == "." || teil == ".." {
            return Err(AppError::Validierung(
                "Ungültiges Pfadsegment im Belegpfad.".into(),
            ));
        }
        let mut comps = Path::new(teil).components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(seg)), None) => ziel.push(seg),
            _ => {
                return Err(AppError::Validierung(
                    "Pfad-Traversal im Belegpfad abgelehnt.".into(),
                ));
            }
        }
    }

    let basis_canon = datenordner.join("belege").canonicalize()?;
    let ziel_canon = ziel.canonicalize()?;
    if !ziel_canon.starts_with(&basis_canon) {
        return Err(AppError::Validierung(
            "Belegpfad verlässt das Belegarchiv.".into(),
        ));
    }
    Ok(ziel_canon)
}

/// Normalisiert einen Textteil für Archiv-Dateinamen auf reines ASCII
/// (`a-z`, `0-9`, `-`, `_`; Umlaute `ä->ae`, `ö->oe`, `ü->ue`, `ß->ss`).
pub fn normalisiere_ascii_slug(eingabe: &str) -> String {
    let mut zwischen = String::with_capacity(eingabe.len() + 8);
    for ch in eingabe.chars() {
        match ch {
            'ä' | 'Ä' => zwischen.push_str("ae"),
            'ö' | 'Ö' => zwischen.push_str("oe"),
            'ü' | 'Ü' => zwischen.push_str("ue"),
            'ß' => zwischen.push_str("ss"),
            c if c.is_ascii_alphanumeric() => zwischen.push(c.to_ascii_lowercase()),
            '_' => zwischen.push('_'),
            '-' => zwischen.push('-'),
            _ => zwischen.push('-'),
        }
    }

    let mut sauber = String::with_capacity(zwischen.len());
    let mut vorher_trenner = false;
    for ch in zwischen.chars() {
        if ch == '-' {
            if !vorher_trenner {
                sauber.push('-');
                vorher_trenner = true;
            }
        } else {
            sauber.push(ch);
            vorher_trenner = false;
        }
    }

    let getrimmt = sauber.trim_matches(|c| c == '-' || c == '_');
    let begrenzt: String = getrimmt.chars().take(60).collect();
    let final_slug = begrenzt.trim_matches(|c| c == '-' || c == '_');
    if final_slug.is_empty() {
        "unbekannt".to_string()
    } else if matches!(
        final_slug,
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    ) {
        format!("{}-1", final_slug)
    } else {
        final_slug.to_string()
    }
}

pub fn betrag_fuer_dateiname(betrag_cent: i64) -> String {
    let abs = betrag_cent.unsigned_abs();
    format!("{}-{:02}eur", abs / 100, abs % 100)
}

pub fn endung_normalisieren(dateiname: &str, mime_type: &str) -> String {
    if let Some(ext) = Path::new(dateiname).extension().and_then(|e| e.to_str()) {
        let sauber: String = ext
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .map(|c| c.to_ascii_lowercase())
            .take(8)
            .collect();
        if !sauber.is_empty() {
            return sauber;
        }
    }
    match mime_type {
        "application/pdf" => "pdf".to_string(),
        "image/jpeg" => "jpg".to_string(),
        "image/png" => "png".to_string(),
        "image/webp" => "webp".to_string(),
        _ => "bin".to_string(),
    }
}

pub fn sha256_bytes(daten: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(daten);
    hex::encode(hasher.finalize())
}

pub fn sha256_datei(pfad: &Path) -> AppResult<String> {
    let mut file = fs::File::open(pfad)?;
    let mut hasher = Sha256::new();
    let mut puffer = [0u8; 16 * 1024];
    loop {
        let gelesen = file.read(&mut puffer)?;
        if gelesen == 0 {
            break;
        }
        hasher.update(&puffer[..gelesen]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn datei_schreibschutz_setzen(pfad: &Path, readonly: bool) -> AppResult<()> {
    let mut perms = fs::metadata(pfad)?.permissions();
    perms.set_readonly(readonly);
    fs::set_permissions(pfad, perms)?;
    Ok(())
}

pub fn datei_sicher_entfernen(pfad: &Path) {
    if pfad.exists() {
        let _ = datei_schreibschutz_setzen(pfad, false);
        let _ = fs::remove_file(pfad);
    }
}

pub fn opt_text_trim(v: &Option<String>) -> Option<String> {
    v.as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Validiert eine Buchung strikt nach den Stufe-1-Fachregeln (Abschnitt 5 & 6).
#[allow(clippy::too_many_arguments)]
pub fn validiere_buchung_felder(
    buchungsart: &str,
    zahlungsstatus: &str,
    kostenart: &Option<String>,
    zahlungsdatum: &Option<String>,
    leistungszeitraum_von: &Option<String>,
    leistungszeitraum_bis: &Option<String>,
    betrag_brutto_cent: i64,
    lohnanteil_35a_cent: i64,
) -> AppResult<()> {
    match buchungsart {
        "miete_ist" | "ausgabe" | "gutschrift" | "kaution" | "nk_abrechnung_vorjahr" => {}
        andere => {
            return Err(AppError::Validierung(format!(
                "Ungültige Buchungsart '{}'",
                andere
            )))
        }
    }

    match zahlungsstatus {
        "offen" => {
            if opt_text_trim(zahlungsdatum).is_some() {
                return Err(AppError::Validierung(
                    "Solange der Zahlungsstatus 'offen' ist, muss das Zahlungsdatum leer sein."
                        .into(),
                ));
            }
        }
        "bezahlt" => {
            let z = opt_text_trim(zahlungsdatum).ok_or_else(|| {
                AppError::Validierung(
                    "Bei Zahlungsstatus 'bezahlt' ist ein Zahlungsdatum erforderlich.".into(),
                )
            })?;
            parse_datum(&z)?;
        }
        andere => {
            return Err(AppError::Validierung(format!(
                "Ungültiger Zahlungsstatus '{}'",
                andere
            )))
        }
    }

    match buchungsart {
        "ausgabe" if betrag_brutto_cent >= 0 => {
            return Err(AppError::Validierung(
                "Ausgaben müssen als negativer Cent-Betrag (< 0) erfasst werden.".into(),
            ));
        }
        "gutschrift" if betrag_brutto_cent <= 0 => {
            return Err(AppError::Validierung(
                "Gutschriften müssen als positiver Cent-Betrag (> 0) erfasst werden.".into(),
            ));
        }
        "miete_ist" if betrag_brutto_cent <= 0 => {
            return Err(AppError::Validierung(
                "Mieteinnahmen (miete_ist) müssen positiv (> 0) sein.".into(),
            ));
        }
        _ => {}
    }

    if lohnanteil_35a_cent < 0 {
        return Err(AppError::Validierung(
            "Der §-35a-Lohnanteil darf nicht negativ sein.".into(),
        ));
    }

    if let Some(k) = opt_text_trim(kostenart) {
        if !ist_gueltige_kostenart(&k) {
            return Err(AppError::Validierung(format!(
                "Unbekannte Kostenart '{}' (nicht im Stufe-1-Katalog).",
                k
            )));
        }
    }

    if let Some(von) = opt_text_trim(leistungszeitraum_von) {
        parse_datum(&von)?;
    }
    if let Some(bis) = opt_text_trim(leistungszeitraum_bis) {
        parse_datum(&bis)?;
    }

    Ok(())
}

pub fn validiere_buchung_input(b: &BuchungInput) -> AppResult<()> {
    validiere_buchung_felder(
        &b.buchungsart,
        &b.zahlungsstatus,
        &b.kostenart,
        &b.zahlungsdatum,
        &b.leistungszeitraum_von,
        &b.leistungszeitraum_bis,
        b.betrag_brutto_cent,
        b.lohnanteil_35a_cent,
    )
}

/// Archiviert eine Belegdatei (SHA-256 vor und nach Kopie geprüft) und legt eine oder
/// mehrere Buchungen (Beleg-Aufteilung) atomar mit derselben `beleg_id` an.
pub fn beleg_und_buchungen_speichern(
    conn: &mut Connection,
    datenordner: &Path,
    input: &BelegUndBuchungenSpeichernInput,
) -> AppResult<BelegUndBuchungenSpeichernErgebnis> {
    if input.buchungen.is_empty() {
        return Err(AppError::Validierung(
            "Mindestens eine Buchungszeile ist zum Archivieren erforderlich.".into(),
        ));
    }
    for b in &input.buchungen {
        validiere_buchung_felder(
            &b.buchungsart,
            &b.zahlungsstatus,
            &b.kostenart,
            &b.zahlungsdatum,
            &b.leistungszeitraum_von,
            &b.leistungszeitraum_bis,
            b.betrag_brutto_cent,
            b.lohnanteil_35a_cent,
        )?;
    }

    let datum = match opt_text_trim(&input.belegdatum) {
        Some(d) => parse_datum(&d)?,
        None => Local::now().date_naive(),
    };
    let jahr = datum.format("%Y").to_string();
    let datum_prefix = datum.format("%Y-%m-%d").to_string();

    let daten: Vec<u8> = if let Some(quell_pfad) = opt_text_trim(&input.quell_pfad) {
        let pfad = PathBuf::from(quell_pfad);
        let meta = fs::metadata(&pfad)?;
        if meta.len() > MAX_BELEG_BYTES as u64 {
            return Err(AppError::Validierung(format!(
                "Die Belegdatei überschreitet das Limit von {} MB.",
                MAX_BELEG_BYTES / (1024 * 1024)
            )));
        }
        fs::read(pfad)?
    } else if let Some(b64) = opt_text_trim(&input.datei_base64) {
        let sauber = b64
            .split_once(",")
            .map(|(_, rest)| rest)
            .unwrap_or(&b64)
            .trim();
        if sauber.len() > (MAX_BELEG_BYTES / 3 + 2) * 4 {
            return Err(AppError::Validierung(format!(
                "Die Belegdatei überschreitet das Limit von {} MB.",
                MAX_BELEG_BYTES / (1024 * 1024)
            )));
        }
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(sauber)
            .map_err(|e| AppError::Validierung(format!("Ungültige Base64-Belegdaten: {}", e)))?;
        if decoded.len() > MAX_BELEG_BYTES {
            return Err(AppError::Validierung(format!(
                "Die Belegdatei überschreitet das Limit von {} MB.",
                MAX_BELEG_BYTES / (1024 * 1024)
            )));
        }
        decoded
    } else {
        return Err(AppError::Validierung(
            "Entweder quell_pfad oder datei_base64 muss angegeben werden.".into(),
        ));
    };

    if daten.is_empty() {
        return Err(AppError::Validierung("Die Belegdatei ist leer.".into()));
    }

    // 1. SHA-256 VOR Kopie berechnen
    let sha256_quelle = sha256_bytes(&daten);

    // Duplikatprüfung in DB
    let existiert: Option<String> = conn
        .query_row(
            "SELECT relativer_pfad FROM belege WHERE sha256 = ?1",
            params![&sha256_quelle],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(pfad) = existiert {
        return Err(AppError::Duplikat(format!(
            "Dieser Beleg wurde bereits unter '{}' archiviert (identische SHA-256-Prüfsumme).",
            pfad
        )));
    }

    let objekt_bezeichnung: String = conn
        .query_row(
            "SELECT bezeichnung FROM objekte WHERE id = ?1",
            params![input.objekt_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NichtGefunden(format!("Objekt ID {}", input.objekt_id)))?;

    let objekt_slug = normalisiere_ascii_slug(&objekt_bezeichnung);
    let aussteller_slug = normalisiere_ascii_slug(&input.aussteller);
    let betrag_slug = betrag_fuer_dateiname(input.gesamtbetrag_cent);
    let ext = endung_normalisieren(&input.original_dateiname, &input.mime_type);

    let ziel_ordner = datenordner.join("belege").join(&jahr).join(&objekt_slug);
    fs::create_dir_all(&ziel_ordner)?;

    let basis_name = format!("{}_{}_{}", datum_prefix, aussteller_slug, betrag_slug);
    let mut dateiname = format!("{}.{}", basis_name, ext);
    let mut ziel_pfad = ziel_ordner.join(&dateiname);
    let mut zaehler = 2u32;
    while ziel_pfad.exists() {
        dateiname = format!("{}_{}.{}", basis_name, zaehler, ext);
        ziel_pfad = ziel_ordner.join(&dateiname);
        zaehler += 1;
    }

    // Relativer Pfad für SQLite strikt mit '/'
    let relativer_pfad = format!("belege/{}/{}/{}", jahr, objekt_slug, dateiname);

    // 2. Datei unverändert kopieren / schreiben
    fs::write(&ziel_pfad, &daten)?;

    // 3. SHA-256 am Zielort erneut prüfen!
    let sha256_ziel = match sha256_datei(&ziel_pfad) {
        Ok(h) => h,
        Err(e) => {
            datei_sicher_entfernen(&ziel_pfad);
            return Err(e);
        }
    };
    if sha256_ziel != sha256_quelle {
        datei_sicher_entfernen(&ziel_pfad);
        return Err(AppError::Intern(
            "SHA-256-Prüfung am Zielort fehlgeschlagen — Datei wurde verworfen.".into(),
        ));
    }

    // 4. Beleg und alle Buchungszeilen (Aufteilung) atomar in SQLite speichern
    let db_ergebnis = (|| -> AppResult<BelegUndBuchungenSpeichernErgebnis> {
        let tx = conn.transaction()?;

        tx.execute(
            "INSERT INTO belege (original_dateiname, relativer_pfad, sha256, mime_type)
             VALUES (?1, ?2, ?3, ?4)",
            params![
                input.original_dateiname.trim(),
                &relativer_pfad,
                &sha256_quelle,
                input.mime_type.trim()
            ],
        )?;
        let beleg_id = tx.last_insert_rowid();

        let beleg = Beleg {
            id: beleg_id,
            original_dateiname: input.original_dateiname.trim().to_string(),
            relativer_pfad: relativer_pfad.clone(),
            sha256: sha256_quelle.clone(),
            mime_type: input.mime_type.trim().to_string(),
        };

        let mut gespeicherte_buchungen = Vec::with_capacity(input.buchungen.len());
        for b in &input.buchungen {
            let kostenart = opt_text_trim(&b.kostenart);
            let zahlungsdatum = if b.zahlungsstatus == "offen" {
                None
            } else {
                opt_text_trim(&b.zahlungsdatum)
            };
            let lz_von = opt_text_trim(&b.leistungszeitraum_von);
            let lz_bis = opt_text_trim(&b.leistungszeitraum_bis);

            tx.execute(
                "INSERT INTO buchungen (
                    objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
                    buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
                    verwendungszweck, beschreibung, zahlungsdatum,
                    leistungszeitraum_von, leistungszeitraum_bis,
                    betrag_brutto_cent, lohnanteil_35a_cent
                 ) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
                params![
                    b.objekt_id,
                    b.einheit_id,
                    b.vertrag_id,
                    Some(beleg_id),
                    b.buchungsart,
                    b.zahlungsstatus,
                    kostenart,
                    opt_text_trim(&b.aussteller),
                    opt_text_trim(&b.empfaenger_iban),
                    opt_text_trim(&b.verwendungszweck),
                    opt_text_trim(&b.beschreibung),
                    zahlungsdatum,
                    lz_von,
                    lz_bis,
                    b.betrag_brutto_cent,
                    b.lohnanteil_35a_cent,
                ],
            )?;
            let buchung_id = tx.last_insert_rowid();
            gespeicherte_buchungen.push(buchung_lesen(&tx, buchung_id)?);
        }

        tx.commit()?;
        Ok(BelegUndBuchungenSpeichernErgebnis {
            beleg,
            buchungen: gespeicherte_buchungen,
        })
    })();

    match db_ergebnis {
        Ok(res) => {
            if let Err(err) = datei_schreibschutz_setzen(&ziel_pfad, true) {
                crate::error_log::log_fehler("beleg_archiv::schreibschutz", &err.to_string());
            }
            Ok(res)
        }
        Err(e) => {
            datei_sicher_entfernen(&ziel_pfad);
            Err(e)
        }
    }
}

pub fn buchung_lesen(conn: &Connection, id: i64) -> AppResult<Buchung> {
    conn.query_row(
        "SELECT id, objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
                buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
                verwendungszweck, beschreibung, zahlungsdatum,
                leistungszeitraum_von, leistungszeitraum_bis,
                betrag_brutto_cent, lohnanteil_35a_cent
         FROM buchungen WHERE id = ?1",
        params![id],
        buchung_aus_zeile,
    )
    .optional()?
    .ok_or_else(|| AppError::NichtGefunden(format!("Buchung ID {}", id)))
}

pub fn buchung_aus_zeile(r: &rusqlite::Row<'_>) -> rusqlite::Result<Buchung> {
    Ok(Buchung {
        id: r.get(0)?,
        objekt_id: r.get(1)?,
        einheit_id: r.get(2)?,
        vertrag_id: r.get(3)?,
        beleg_id: r.get(4)?,
        bankumsatz_id: r.get(5)?,
        buchungsart: r.get(6)?,
        zahlungsstatus: r.get(7)?,
        kostenart: r.get(8)?,
        aussteller: r.get(9)?,
        empfaenger_iban: r.get(10)?,
        verwendungszweck: r.get(11)?,
        beschreibung: r.get(12)?,
        zahlungsdatum: r.get(13)?,
        leistungszeitraum_von: r.get(14)?,
        leistungszeitraum_bis: r.get(15)?,
        betrag_brutto_cent: r.get(16)?,
        lohnanteil_35a_cent: r.get(17)?,
    })
}

/// Liest einen archivierten Beleg sicher relativ zum Datenordner aus.
pub fn beleg_datei_lesen(
    conn: &Connection,
    datenordner: &Path,
    beleg_id: i64,
) -> AppResult<BelegDateiInhalt> {
    let beleg = conn
        .query_row(
            "SELECT id, original_dateiname, relativer_pfad, sha256, mime_type
             FROM belege WHERE id = ?1",
            params![beleg_id],
            |r| {
                Ok(Beleg {
                    id: r.get(0)?,
                    original_dateiname: r.get(1)?,
                    relativer_pfad: r.get(2)?,
                    sha256: r.get(3)?,
                    mime_type: r.get(4)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NichtGefunden(format!("Beleg ID {}", beleg_id)))?;

    let voll_pfad = aufloesen_sicherer_beleg_pfad(datenordner, &beleg.relativer_pfad)?;
    let meta = fs::metadata(&voll_pfad)?;
    if meta.len() > MAX_BELEG_BYTES as u64 {
        return Err(AppError::Validierung(format!(
            "Die Belegdatei überschreitet das Limit von {} MB.",
            MAX_BELEG_BYTES / (1024 * 1024)
        )));
    }

    let bytes = fs::read(&voll_pfad)?;
    let base64_daten = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(BelegDateiInhalt {
        beleg_id: beleg.id,
        dateiname: beleg.original_dateiname,
        mime_type: beleg.mime_type,
        base64_daten,
    })
}

/// Aussteller-Gedächtnis: sucht die letzte Verbuchung desselben Ausstellers.
pub fn aussteller_gedaechtnis_abfragen(
    conn: &Connection,
    aussteller: &str,
) -> AppResult<Option<AusstellerGedaechtnis>> {
    let gesucht = aussteller.trim();
    if gesucht.is_empty() {
        return Ok(None);
    }

    let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<AusstellerGedaechtnis> {
        Ok(AusstellerGedaechtnis {
            aussteller: r.get(0)?,
            letzte_buchung_id: r.get(1)?,
            kostenart: r.get(2)?,
            objekt_id: r.get(3)?,
            einheit_id: r.get(4)?,
            beschreibung: r.get(5)?,
            empfaenger_iban: r.get(6)?,
            letztes_datum: r.get(7)?,
        })
    };

    let sql = "SELECT aussteller, id, kostenart, objekt_id, einheit_id,
                      beschreibung, empfaenger_iban,
                      COALESCE(zahlungsdatum, leistungszeitraum_von, substr(erstellt_am, 1, 10))
               FROM buchungen
               WHERE aussteller IS NOT NULL AND unicode_lower(TRIM(aussteller)) = unicode_lower(TRIM(?1))
               ORDER BY COALESCE(zahlungsdatum, erstellt_am) DESC, id DESC
               LIMIT 1";

    if let Some(treffer) = conn.query_row(sql, params![gesucht], map_row).optional()? {
        return Ok(Some(treffer));
    }

    if gesucht.chars().count() >= 4 {
        let like_muster = format!("%{}%", escape_like(&gesucht.to_lowercase()));
        let sql_like = "SELECT aussteller, id, kostenart, objekt_id, einheit_id,
                               beschreibung, empfaenger_iban,
                               COALESCE(zahlungsdatum, leistungszeitraum_von, substr(erstellt_am, 1, 10))
                        FROM buchungen
                        WHERE aussteller IS NOT NULL AND unicode_lower(aussteller) LIKE ?1 ESCAPE '\\'
                        ORDER BY COALESCE(zahlungsdatum, erstellt_am) DESC, id DESC
                        LIMIT 1";
        return Ok(conn
            .query_row(sql_like, params![like_muster], map_row)
            .optional()?);
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use crate::models::BelegArchivBuchungInput;
    use tempfile::tempdir;

    #[test]
    fn ascii_slug_normalisiert_umlaute_und_sonderzeichen() {
        assert_eq!(
            normalisiere_ascii_slug("Müller & Söhne Straßenbau GmbH!"),
            "mueller-soehne-strassenbau-gmbh"
        );
        assert_eq!(
            normalisiere_ascii_slug("Überprüfung_ÄÖÜß"),
            "ueberpruefung_aeoeuess"
        );
        assert_eq!(normalisiere_ascii_slug("   "), "unbekannt");
        assert_eq!(normalisiere_ascii_slug("CON"), "con-1");
        assert_eq!(normalisiere_ascii_slug("nul"), "nul-1");
        assert_eq!(normalisiere_ascii_slug("COM1"), "com1-1");
        assert_eq!(normalisiere_ascii_slug("LPT9"), "lpt9-1");
        assert_eq!(betrag_fuer_dateiname(-125_050), "1250-50eur");
    }

    #[test]
    fn beleg_archivieren_mit_aufteilung_sha256_und_aussteller_gedaechtnis() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        conn.execute(
            "INSERT INTO objekte (bezeichnung) VALUES ('Lindenstraße 14')",
            [],
        )
        .unwrap();
        let objekt_id = conn.last_insert_rowid();

        let quell_datei = dir.path().join("rechnung_test.pdf");
        fs::write(&quell_datei, b"%PDF-1.4 Testrechnung Inhalt 12345").unwrap();

        let input = BelegUndBuchungenSpeichernInput {
            quell_pfad: Some(quell_datei.to_string_lossy().to_string()),
            datei_base64: None,
            original_dateiname: "Rechnung Müller.pdf".into(),
            mime_type: "application/pdf".into(),
            belegdatum: Some("2026-03-15".into()),
            objekt_id,
            aussteller: "Müller Sanitär GmbH".into(),
            gesamtbetrag_cent: -125_000,
            buchungen: vec![
                BelegArchivBuchungInput {
                    objekt_id,
                    einheit_id: None,
                    vertrag_id: None,
                    buchungsart: "ausgabe".into(),
                    zahlungsstatus: "offen".into(),
                    kostenart: Some("instandhaltung".into()),
                    aussteller: Some("Müller Sanitär GmbH".into()),
                    empfaenger_iban: Some("DE89370400440532013000".into()),
                    verwendungszweck: Some("RE-2026-01".into()),
                    beschreibung: Some("Rohrbruch Reparatur".into()),
                    zahlungsdatum: None,
                    leistungszeitraum_von: Some("2026-03-10".into()),
                    leistungszeitraum_bis: Some("2026-03-10".into()),
                    betrag_brutto_cent: -100_000,
                    lohnanteil_35a_cent: 60_000,
                },
                BelegArchivBuchungInput {
                    objekt_id,
                    einheit_id: None,
                    vertrag_id: None,
                    buchungsart: "ausgabe".into(),
                    zahlungsstatus: "offen".into(),
                    kostenart: Some("wasser_abwasser".into()),
                    aussteller: Some("Müller Sanitär GmbH".into()),
                    empfaenger_iban: Some("DE89370400440532013000".into()),
                    verwendungszweck: Some("RE-2026-01".into()),
                    beschreibung: Some("Wartung Wasserfilter".into()),
                    zahlungsdatum: None,
                    leistungszeitraum_von: Some("2026-03-10".into()),
                    leistungszeitraum_bis: Some("2026-03-10".into()),
                    betrag_brutto_cent: -25_000,
                    lohnanteil_35a_cent: 15_000,
                },
            ],
        };

        let erg = beleg_und_buchungen_speichern(&mut conn, dir.path(), &input).unwrap();
        assert_eq!(
            erg.beleg.relativer_pfad,
            "belege/2026/lindenstrasse-14/2026-03-15_mueller-sanitaer-gmbh_1250-00eur.pdf"
        );
        assert!(!erg.beleg.relativer_pfad.contains('\\'));
        assert_eq!(erg.buchungen.len(), 2);
        assert_eq!(erg.buchungen[0].beleg_id, Some(erg.beleg.id));
        assert_eq!(erg.buchungen[1].beleg_id, Some(erg.beleg.id));

        // Zweiter Versuch mit derselben Datei -> Duplikatfehler (SHA-256)
        assert!(matches!(
            beleg_und_buchungen_speichern(&mut conn, dir.path(), &input),
            Err(AppError::Duplikat(_))
        ));

        // Aussteller-Gedächtnis liefert letzte Verbuchung
        let ged = aussteller_gedaechtnis_abfragen(&conn, "müller sanitär gmbh")
            .unwrap()
            .unwrap();
        assert_eq!(ged.kostenart.as_deref(), Some("wasser_abwasser"));
        assert_eq!(
            ged.empfaenger_iban.as_deref(),
            Some("DE89370400440532013000")
        );

        // Archivierter Originalbeleg ist schreibgeschützt und lässt sich sauber entfernen
        let archiv_datei = dir.path().join(&erg.beleg.relativer_pfad);
        assert!(fs::metadata(&archiv_datei).unwrap().permissions().readonly());
        datei_sicher_entfernen(&archiv_datei);
        assert!(!archiv_datei.exists());
    }

    #[test]
    fn aussteller_gedaechtnis_unicode_umlaute_und_like_escape() {
        let dir = tempdir().unwrap();
        let (conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Haus Nord')", [])
            .unwrap();
        let oid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, aussteller, zahlungsdatum, betrag_brutto_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'instandhaltung', 'MÜLLER SANITÄR GMBH', '2026-01-10', -5000)",
            params![oid],
        )
        .unwrap();

        // Exakter Treffer trotz Groß-/Kleinschreibung bei Umlauten
        let exakt = aussteller_gedaechtnis_abfragen(&conn, "müller sanitär gmbh")
            .unwrap()
            .unwrap();
        assert_eq!(exakt.aussteller, "MÜLLER SANITÄR GMBH");

        // Teilsuche mit Umlauten über unicode_lower
        let teil = aussteller_gedaechtnis_abfragen(&conn, "sanitär")
            .unwrap()
            .unwrap();
        assert_eq!(teil.aussteller, "MÜLLER SANITÄR GMBH");

        // Wildcard-Zeichen % und _ dürfen nicht unescaped als Platzhalter matchen
        assert!(aussteller_gedaechtnis_abfragen(&conn, "100%")
            .unwrap()
            .is_none());
        assert!(aussteller_gedaechtnis_abfragen(&conn, "____")
            .unwrap()
            .is_none());
    }

    #[test]
    fn sicherer_beleg_pfad_und_50mb_limit() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        fs::write(dir.path().join("geheim.txt"), b"secret").unwrap();
        fs::write(dir.path().join("belege").join("test.pdf"), b"%PDF-1.4").unwrap();

        // Gültiger Pfad unter belege/
        assert!(aufloesen_sicherer_beleg_pfad(dir.path(), "belege/test.pdf").is_ok());

        // Traversal und Nicht-belege-Pfade werden abgelehnt
        assert!(aufloesen_sicherer_beleg_pfad(dir.path(), "medien/test.pdf").is_err());
        assert!(aufloesen_sicherer_beleg_pfad(dir.path(), "belege/../geheim.txt").is_err());
        assert!(aufloesen_sicherer_beleg_pfad(dir.path(), "belege\\test.pdf").is_err());
        assert!(aufloesen_sicherer_beleg_pfad(dir.path(), "geheim.txt").is_err());

        // 50-MB-Limit bei quell_pfad und datei_base64
        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Objekt 1')", [])
            .unwrap();
        let oid = conn.last_insert_rowid();
        let grosse_datei = dir.path().join("riesig.pdf");
        let f = fs::File::create(&grosse_datei).unwrap();
        f.set_len((MAX_BELEG_BYTES as u64) + 1).unwrap();

        let err = beleg_und_buchungen_speichern(
            &mut conn,
            dir.path(),
            &BelegUndBuchungenSpeichernInput {
                quell_pfad: Some(grosse_datei.to_string_lossy().to_string()),
                datei_base64: None,
                original_dateiname: "riesig.pdf".into(),
                mime_type: "application/pdf".into(),
                belegdatum: Some("2026-04-01".into()),
                objekt_id: oid,
                aussteller: "Test".into(),
                gesamtbetrag_cent: -1000,
                buchungen: vec![BelegArchivBuchungInput {
                    objekt_id: oid,
                    einheit_id: None,
                    vertrag_id: None,
                    buchungsart: "ausgabe".into(),
                    zahlungsstatus: "offen".into(),
                    kostenart: Some("instandhaltung".into()),
                    aussteller: Some("Test".into()),
                    empfaenger_iban: None,
                    verwendungszweck: None,
                    beschreibung: None,
                    zahlungsdatum: None,
                    leistungszeitraum_von: None,
                    leistungszeitraum_bis: None,
                    betrag_brutto_cent: -1000,
                    lohnanteil_35a_cent: 0,
                }],
            },
        );
        assert!(matches!(err, Err(AppError::Validierung(_))));

        // Auch beim direkten Lesen wird >50 MB blockiert
        let beleg_pfad = dir.path().join("belege").join("gross.pdf");
        let bf = fs::File::create(&beleg_pfad).unwrap();
        bf.set_len((MAX_BELEG_BYTES as u64) + 1).unwrap();
        conn.execute(
            "INSERT INTO belege (original_dateiname, relativer_pfad, sha256, mime_type)
             VALUES ('gross.pdf', 'belege/gross.pdf', '1111111111111111111111111111111111111111111111111111111111111111', 'application/pdf')",
            [],
        )
        .unwrap();
        let bid = conn.last_insert_rowid();
        assert!(matches!(
            beleg_datei_lesen(&conn, dir.path(), bid),
            Err(AppError::Validierung(_))
        ));
    }
}
