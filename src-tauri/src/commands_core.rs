use std::collections::BTreeSet;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use chrono::{Datelike, Local};
use rusqlite::{params, Connection, OptionalExtension};
use tauri::State;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::anlage_v::{anlage_v_berechnen_db, AnlageVAuswertung};
use crate::beleg_archiv::{
    aufloesen_sicherer_beleg_pfad, aussteller_gedaechtnis_abfragen,
    beleg_datei_lesen as archiv_datei_lesen, beleg_und_buchungen_speichern as archiv_und_buchen,
    buchung_aus_zeile, buchung_lesen, datei_sicher_entfernen, escape_like,
    normalisiere_ascii_slug, opt_text_trim, sha256_datei, validiere_buchung_input,
};
use crate::db::{sicherung_erstellen as db_sicherung_erstellen, AppState};
use crate::demo_data;
use crate::error::{AppError, AppResult};
use crate::girocode;
use crate::medien::aufloesen_sicherer_medien_pfad;
use crate::mietkonto::{flaechen_aufteilung_berechnen, mietkonto_berechnen as rechne_mietkonto, parse_datum};
use crate::models::{
    AusstellerGedaechtnis, Beleg, BelegDateiInhalt, BelegUndBuchungenSpeichernErgebnis,
    BelegUndBuchungenSpeichernInput, BestandPruefErgebnis, Buchung, BuchungInput, BuchungsFilter,
    DatenordnerStatus, Einheit, EinheitInput, EinheitPerson, EinheitPersonInput,
    FlaechenAufteilung, GiroCodeErgebnis, GiroCodeInput, Mietkondition, MietkonditionInput,
    MietkontoUebersicht, Objekt, ObjektInput, SicherungErgebnis, Vertrag, VertragInput,
    ZipExportErgebnis,
};
use crate::settings::{
    api_schluessel_loeschen, api_schluessel_speichern, bestand_in_liste_registrieren,
    bestaende_basis_ordner, hat_api_schluessel, validiere_instandhaltung_satz, Einstellungen,
};

// ============================================================================
// Einstellungen, Schlüsselbund, Datenordner, Datensicherung & Demo-Bestand
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn einstellungen_laden(state: State<'_, AppState>) -> AppResult<Einstellungen> {
    let mut e = state.einstellungen_kopie()?;
    e.hat_api_schluessel = hat_api_schluessel();
    Ok(e)
}

#[tauri::command(rename_all = "snake_case")]
pub fn einstellungen_speichern(
    state: State<'_, AppState>,
    einstellungen: Einstellungen,
) -> AppResult<Einstellungen> {
    validiere_instandhaltung_satz(einstellungen.instandhaltung_satz_cent_pro_qm)?;
    let mut gespeichert = state.einstellungen_aktualisieren(|akt| {
        akt.datenordner = einstellungen.datenordner.clone();
        akt.bekannte_bestaende = einstellungen.bekannte_bestaende.clone();
        akt.ki_konfiguration = einstellungen.ki_konfiguration.clone();
        akt.csv_profile = einstellungen.csv_profile.clone();
        akt.stichtag_standard = einstellungen.stichtag_standard.clone();
        akt.vermieter_absender = einstellungen.vermieter_absender.clone();
        akt.instandhaltung_ruecklage_aktiv = einstellungen.instandhaltung_ruecklage_aktiv;
        akt.instandhaltung_satz_cent_pro_qm = einstellungen.instandhaltung_satz_cent_pro_qm;
    })?;
    gespeichert.hat_api_schluessel = hat_api_schluessel();
    Ok(gespeichert)
}

#[tauri::command(rename_all = "snake_case")]
pub fn datenordner_waehlen_und_oeffnen(
    state: State<'_, AppState>,
    pfad: String,
) -> AppResult<DatenordnerStatus> {
    let bereinigt = pfad.trim();
    if bereinigt.is_empty() {
        return Err(AppError::Validierung("Der Datenordner-Pfad darf nicht leer sein.".into()));
    }
    let ordner = PathBuf::from(bereinigt);
    match state.oeffne_bestehenden_datenordner(&ordner) {
        Ok(version) => {
            state.einstellungen_aktualisieren(|e| {
                e.datenordner = Some(bereinigt.to_string());
                bestand_in_liste_registrieren(&mut e.bekannte_bestaende, None, bereinigt);
            })?;
            Ok(DatenordnerStatus {
                datenordner: Some(bereinigt.to_string()),
                verbunden: true,
                schema_version: version,
                schreibgeschuetzt: false,
                fehler: None,
            })
        }
        Err(AppError::DbZuNeu {
            db_version,
            app_version,
        }) => Ok(DatenordnerStatus {
            datenordner: Some(bereinigt.to_string()),
            verbunden: false,
            schema_version: db_version,
            schreibgeschuetzt: true,
            fehler: Some(
                AppError::DbZuNeu {
                    db_version,
                    app_version,
                }
                .to_string(),
            ),
        }),
        Err(e) => Err(e),
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn datenordner_status(state: State<'_, AppState>) -> AppResult<DatenordnerStatus> {
    state.datenordner_status()
}

#[tauri::command(rename_all = "snake_case")]
pub fn ki_api_schluessel_speichern(schluessel: String) -> AppResult<bool> {
    api_schluessel_speichern(&schluessel)?;
    Ok(true)
}

#[tauri::command(rename_all = "snake_case")]
pub fn ki_api_schluessel_loeschen() -> AppResult<bool> {
    api_schluessel_loeschen()?;
    Ok(true)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sicherung_erstellen(state: State<'_, AppState>) -> AppResult<SicherungErgebnis> {
    let datenordner = state.datenordner()?;
    state.with_conn(|conn| db_sicherung_erstellen(conn, &datenordner, "manuell"))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn beispielbestand_laden(
    state: State<'_, AppState>,
    pfad: Option<String>,
) -> AppResult<DatenordnerStatus> {
    let ziel_pfad = if let Some(p) = opt_text_trim(&pfad) {
        PathBuf::from(p)
    } else {
        let mut kandidat = bestaende_basis_ordner()?.join("beispiel");
        if kandidat.join("datenbank.sqlite").exists() {
            let mut n = 2u32;
            while bestaende_basis_ordner()?
                .join(format!("beispiel-{}", n))
                .join("datenbank.sqlite")
                .exists()
            {
                n += 1;
            }
            kandidat = bestaende_basis_ordner()?.join(format!("beispiel-{}", n));
        }
        kandidat
    };

    if ziel_pfad.join("datenbank.sqlite").try_exists()? {
        return Err(AppError::Validierung(
            "Dieser Ordner enthält bereits eine Datenbank. Die Beispieldaten benötigen einen neuen Ordner.".into(),
        ));
    }
    let version = state.oeffne_datenordner(&ziel_pfad)?;
    state.with_conn_mut(|conn| demo_data::beispielbestand_laden(conn, &ziel_pfad))?;

    let pfad_str = ziel_pfad.to_string_lossy().to_string();
    state.einstellungen_aktualisieren(|e| {
        e.datenordner = Some(pfad_str.clone());
        bestand_in_liste_registrieren(
            &mut e.bekannte_bestaende,
            Some("Beispielbestand"),
            &pfad_str,
        );
    })?;

    Ok(DatenordnerStatus {
        datenordner: Some(pfad_str),
        verbunden: true,
        schema_version: version,
        schreibgeschuetzt: false,
        fehler: None,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn bestand_neu_anlegen(
    state: State<'_, AppState>,
    name: String,
    pfad: Option<String>,
) -> AppResult<DatenordnerStatus> {
    let bereinigt_name = name.trim();
    if bereinigt_name.is_empty() {
        return Err(AppError::Validierung(
            "Bitte einen Namen für den neuen Bestand angeben.".into(),
        ));
    }

    let ziel_pfad = if let Some(p) = opt_text_trim(&pfad) {
        PathBuf::from(p)
    } else {
        let basis = bestaende_basis_ordner()?;
        let slug = normalisiere_ascii_slug(bereinigt_name);
        let mut ordner = basis.join(&slug);
        if ordner.join("datenbank.sqlite").exists() {
            let mut idx = 2u32;
            while basis.join(format!("{}-{}", slug, idx)).join("datenbank.sqlite").exists() {
                idx += 1;
            }
            ordner = basis.join(format!("{}-{}", slug, idx));
        }
        ordner
    };

    if ziel_pfad.join("datenbank.sqlite").exists() {
        return Err(AppError::Validierung(
            "In diesem Ordner existiert bereits ein Bestand.".into(),
        ));
    }

    let version = state.oeffne_datenordner(&ziel_pfad)?;
    let pfad_str = ziel_pfad.to_string_lossy().to_string();
    state.einstellungen_aktualisieren(|e| {
        e.datenordner = Some(pfad_str.clone());
        bestand_in_liste_registrieren(&mut e.bekannte_bestaende, Some(bereinigt_name), &pfad_str);
    })?;

    Ok(DatenordnerStatus {
        datenordner: Some(pfad_str),
        verbunden: true,
        schema_version: version,
        schreibgeschuetzt: false,
        fehler: None,
    })
}

pub fn bestand_pruefen_intern(
    conn: &Connection,
    datenordner: &Path,
) -> AppResult<BestandPruefErgebnis> {
    let db_meldung: String =
        conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    let db_integritaet_ok = db_meldung.eq_ignore_ascii_case("ok");

    let mut stmt = conn.prepare("SELECT relativer_pfad, sha256 FROM belege ORDER BY id")?;
    let eintraege: Vec<(String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;

    let mut belege_ok = 0usize;
    let mut fehlende_belege = Vec::new();
    let mut geaenderte_belege = Vec::new();

    for (rel_pfad, erwarteter_sha) in &eintraege {
        match aufloesen_sicherer_beleg_pfad(datenordner, rel_pfad) {
            Ok(voll_pfad) if voll_pfad.is_file() => match sha256_datei(&voll_pfad) {
                Ok(ist_sha) if ist_sha.eq_ignore_ascii_case(erwarteter_sha.trim()) => {
                    belege_ok += 1;
                }
                _ => geaenderte_belege.push(rel_pfad.clone()),
            },
            _ => fehlende_belege.push(rel_pfad.clone()),
        }
    }

    let belege_gesamt = eintraege.len();

    let mut stmt_m = conn.prepare("SELECT datei_relativ, sha256 FROM medien ORDER BY id")?;
    let medien_eintraege: Vec<(String, String)> = stmt_m
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;

    let mut medien_ok = 0usize;
    let mut fehlende_medien = Vec::new();
    let mut geaenderte_medien = Vec::new();

    for (rel_pfad, erwarteter_sha) in &medien_eintraege {
        match aufloesen_sicherer_medien_pfad(datenordner, rel_pfad) {
            Ok(voll_pfad) if voll_pfad.is_file() => match sha256_datei(&voll_pfad) {
                Ok(ist_sha) if ist_sha.eq_ignore_ascii_case(erwarteter_sha.trim()) => {
                    medien_ok += 1;
                }
                _ => geaenderte_medien.push(rel_pfad.clone()),
            },
            _ => fehlende_medien.push(rel_pfad.clone()),
        }
    }

    let medien_gesamt = medien_eintraege.len();
    let alles_ok = db_integritaet_ok
        && fehlende_belege.is_empty()
        && geaenderte_belege.is_empty()
        && fehlende_medien.is_empty()
        && geaenderte_medien.is_empty();

    Ok(BestandPruefErgebnis {
        datenordner: datenordner.to_string_lossy().to_string(),
        db_integritaet_ok,
        db_meldung,
        belege_gesamt,
        belege_ok,
        fehlende_belege,
        geaenderte_belege,
        medien_gesamt,
        medien_ok,
        fehlende_medien,
        geaenderte_medien,
        alles_ok,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn bestand_pruefen(state: State<'_, AppState>) -> AppResult<BestandPruefErgebnis> {
    let datenordner = state.datenordner()?;
    state.with_conn(|conn| bestand_pruefen_intern(conn, &datenordner))
}

fn verzeichnis_in_zip_packen(
    zip: &mut ZipWriter<fs::File>,
    basis: &Path,
    aktuell: &Path,
    praefix: &str,
    options: SimpleFileOptions,
) -> AppResult<usize> {
    if !aktuell.try_exists()? {
        return Ok(0);
    }
    let mut anzahl = 0usize;
    let mut eintraege: Vec<PathBuf> = fs::read_dir(aktuell)?
        .map(|e| e.map(|x| x.path()))
        .collect::<Result<_, _>>()?;
    eintraege.sort();

    for pfad in eintraege {
        let typ = fs::symlink_metadata(&pfad)?.file_type();
        if typ.is_symlink() {
            return Err(AppError::Validierung(
                "Verknüpfungen im Archivordner können nicht gesichert werden.".into(),
            ));
        }
        if typ.is_dir() {
            anzahl += verzeichnis_in_zip_packen(zip, basis, &pfad, praefix, options)?;
        } else if typ.is_file() {
            let rel = pfad
                .strip_prefix(basis)
                .map_err(|_| AppError::Intern("Relativer Pfad im Belegarchiv ungültig.".into()))?;
            let rel_posix = rel
                .components()
                .filter_map(|c| match c {
                    Component::Normal(s) => s.to_str(),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("/");
            let zip_name = format!("{}/{}", praefix, rel_posix);
            zip.start_file(&zip_name, options)
                .map_err(|e| AppError::Intern(format!("ZIP-Eintrag fehlgeschlagen: {}", e)))?;
            let mut f = fs::File::open(&pfad)?;
            std::io::copy(&mut f, zip)?;
            anzahl += 1;
        }
    }
    Ok(anzahl)
}

pub fn bestand_zip_exportieren_intern(
    conn: &Connection,
    datenordner: &Path,
    ziel_pfad: &Path,
) -> AppResult<ZipExportErgebnis> {
    if !ziel_pfad
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
    {
        return Err(AppError::Validierung(
            "Bitte eine Datei mit der Endung .zip wählen.".into(),
        ));
    }
    let zielordner = ziel_pfad
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(zielordner)?;
    let zielordner = zielordner.canonicalize()?;
    for name in ["belege", "medien"] {
        let quelle = datenordner.join(name);
        if quelle.try_exists()? && zielordner.starts_with(quelle.canonicalize()?) {
            return Err(AppError::Validierung(
                "Bitte die Sicherung außerhalb der Beleg- und Medienordner speichern.".into(),
            ));
        }
    }
    let temp = tempfile::tempdir()?;
    let snapshot_pfad = temp.path().join("snapshot.sqlite");
    let snapshot_str = snapshot_pfad
        .to_str()
        .ok_or_else(|| AppError::Intern("Ungültiger UTF-8-Pfad für Snapshot".into()))?;
    conn.execute("VACUUM INTO ?1", params![snapshot_str])?;

    {
        let check_conn = Connection::open_with_flags(
            &snapshot_pfad,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        check_conn.execute_batch("PRAGMA busy_timeout = 5000;")?;
        let res: String = check_conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        if !res.eq_ignore_ascii_case("ok") {
            return Err(AppError::SicherungIntegritaet(format!(
                "Snapshot-Integritätsprüfung fehlgeschlagen: {}",
                res
            )));
        }
    }

    // Erst das vollständige Archiv ersetzt eine frühere Sicherung.
    let archiv = tempfile::NamedTempFile::new_in(zielordner)?;
    let zip_file = archiv.reopen()?;
    let mut zip = ZipWriter::new(zip_file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    // 1. Konsistenter SQLite-Snapshot
    zip.start_file("datenbank.sqlite", options)
        .map_err(|e| AppError::Intern(format!("ZIP-Schreibfehler: {}", e)))?;
    std::io::copy(&mut fs::File::open(&snapshot_pfad)?, &mut zip)?;

    // 2. Hinweisdatei falls vorhanden
    let hinweis_pfad = datenordner.join("NICHT_MANUELL_AENDERN.txt");
    if hinweis_pfad.try_exists()? {
        zip.start_file("NICHT_MANUELL_AENDERN.txt", options)
            .map_err(|e| AppError::Intern(format!("ZIP-Schreibfehler: {}", e)))?;
        let hinweis_bytes = fs::read(&hinweis_pfad)?;
        zip.write_all(&hinweis_bytes)?;
    }

    // 3. Rekursiv alle Belege unter belege/ und Medien unter medien/
    let belege_dir = datenordner.join("belege");
    let anzahl_belege =
        verzeichnis_in_zip_packen(&mut zip, &belege_dir, &belege_dir, "belege", options)?;

    let medien_dir = datenordner.join("medien");
    let anzahl_medien =
        verzeichnis_in_zip_packen(&mut zip, &medien_dir, &medien_dir, "medien", options)?;

    zip.finish()
        .map_err(|e| AppError::Intern(format!("ZIP-Abschluss fehlgeschlagen: {}", e)))?
        .sync_all()?;
    let groesse_bytes = archiv.as_file().metadata()?.len();
    archiv.persist(ziel_pfad).map_err(|e| e.error)?;

    Ok(ZipExportErgebnis {
        dateipfad: ziel_pfad.to_string_lossy().to_string(),
        groesse_bytes,
        anzahl_belege,
        anzahl_medien,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn bestand_zip_exportieren(
    state: State<'_, AppState>,
    ziel_pfad: String,
) -> AppResult<ZipExportErgebnis> {
    let bereinigt = ziel_pfad.trim();
    if bereinigt.is_empty() {
        return Err(AppError::Validierung(
            "Bitte einen Zielpfad für das Komplett-Backup angeben.".into(),
        ));
    }
    let datenordner = state.datenordner()?;
    state.with_conn(|conn| bestand_zip_exportieren_intern(conn, &datenordner, Path::new(bereinigt)))
}

// ============================================================================
// Objekte, Einheiten & historische Personenzahl
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn objekte_liste(state: State<'_, AppState>) -> AppResult<Vec<Objekt>> {
    state.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, bezeichnung, strasse, plz, ort, notizen,
                    baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
             FROM objekte ORDER BY bezeichnung, id",
        )?;
        let liste = stmt
            .query_map([], |r| {
                Ok(Objekt {
                    id: r.get(0)?,
                    bezeichnung: r.get(1)?,
                    strasse: r.get(2)?,
                    plz: r.get(3)?,
                    ort: r.get(4)?,
                    notizen: r.get(5)?,
                    baujahr: r.get(6)?,
                    heizungsart: r.get(7)?,
                    energieausweis_typ: r.get(8)?,
                    energiekennwert: r.get(9)?,
                    energie_gueltig_bis: r.get(10)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(liste)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn objekt_speichern(
    state: State<'_, AppState>,
    id: Option<i64>,
    input: ObjektInput,
) -> AppResult<Objekt> {
    let bez = input.bezeichnung.trim();
    if bez.is_empty() {
        return Err(AppError::Validierung(
            "Die Objektbezeichnung darf nicht leer sein.".into(),
        ));
    }
    let notizen = opt_text_trim(&input.notizen);
    let heizungsart = opt_text_trim(&input.heizungsart);
    let energieausweis_typ = opt_text_trim(&input.energieausweis_typ);
    if let Some(ref typ) = energieausweis_typ {
        if !matches!(typ.as_str(), "bedarf" | "verbrauch" | "befreit") {
            return Err(AppError::Validierung(format!(
                "Ungültiger Energieausweis-Typ '{}'",
                typ
            )));
        }
    }
    if let Some(bj) = input.baujahr {
        if !(1500..=2100).contains(&bj) {
            return Err(AppError::Validierung(
                "Das Baujahr muss zwischen 1500 und 2100 liegen.".into(),
            ));
        }
    }
    if let Some(kw) = input.energiekennwert {
        if kw < 0 {
            return Err(AppError::Validierung(
                "Der Energiekennwert darf nicht negativ sein.".into(),
            ));
        }
    }
    let energie_gueltig_bis = opt_text_trim(&input.energie_gueltig_bis);
    if let Some(ref d) = energie_gueltig_bis {
        parse_datum(d)?;
    }

    state.with_conn(|conn| {
        let objekt_id = if let Some(existing_id) = id {
            let geaendert = conn.execute(
                "UPDATE objekte SET
                    bezeichnung = ?1, strasse = ?2, plz = ?3, ort = ?4, notizen = ?5,
                    baujahr = ?6, heizungsart = ?7, energieausweis_typ = ?8,
                    energiekennwert = ?9, energie_gueltig_bis = ?10
                 WHERE id = ?11",
                params![
                    bez,
                    input.strasse.trim(),
                    input.plz.trim(),
                    input.ort.trim(),
                    notizen,
                    input.baujahr,
                    heizungsart,
                    energieausweis_typ,
                    input.energiekennwert,
                    energie_gueltig_bis,
                    existing_id
                ],
            )?;
            if geaendert == 0 {
                return Err(AppError::NichtGefunden(format!("Objekt ID {}", existing_id)));
            }
            existing_id
        } else {
            conn.execute(
                "INSERT INTO objekte (
                    bezeichnung, strasse, plz, ort, notizen,
                    baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    bez,
                    input.strasse.trim(),
                    input.plz.trim(),
                    input.ort.trim(),
                    notizen,
                    input.baujahr,
                    heizungsart,
                    energieausweis_typ,
                    input.energiekennwert,
                    energie_gueltig_bis
                ],
            )?;
            conn.last_insert_rowid()
        };

        Ok(Objekt {
            id: objekt_id,
            bezeichnung: bez.to_string(),
            strasse: input.strasse.trim().to_string(),
            plz: input.plz.trim().to_string(),
            ort: input.ort.trim().to_string(),
            notizen,
            baujahr: input.baujahr,
            heizungsart,
            energieausweis_typ,
            energiekennwert: input.energiekennwert,
            energie_gueltig_bis,
        })
    })
}

fn verwaiste_referenzen_bereinigen(
    tx: &rusqlite::Transaction<'_>,
    bankumsatz_ids: &[i64],
    beleg_ids: &[i64],
) -> AppResult<Vec<String>> {
    let mut bank_set = BTreeSet::new();
    for &bid in bankumsatz_ids {
        bank_set.insert(bid);
    }
    for bid in bank_set {
        let anzahl: i64 = tx.query_row(
            "SELECT COUNT(*) FROM buchungen WHERE bankumsatz_id = ?1",
            params![bid],
            |r| r.get(0),
        )?;
        if anzahl == 0 {
            tx.execute(
                "UPDATE bankumsaetze SET status = 'offen' WHERE id = ?1 AND status = 'zugeordnet'",
                params![bid],
            )?;
        }
    }

    let mut beleg_set = BTreeSet::new();
    for &bid in beleg_ids {
        beleg_set.insert(bid);
    }
    let mut zu_loeschende_pfade = Vec::new();
    for bel_id in beleg_set {
        let anzahl: i64 = tx.query_row(
            "SELECT COUNT(*) FROM buchungen WHERE beleg_id = ?1",
            params![bel_id],
            |r| r.get(0),
        )?;
        if anzahl == 0 {
            if let Some(rel_pfad) = tx
                .query_row(
                    "SELECT relativer_pfad FROM belege WHERE id = ?1",
                    params![bel_id],
                    |r| r.get::<_, String>(0),
                )
                .optional()?
            {
                tx.execute("DELETE FROM belege WHERE id = ?1", params![bel_id])?;
                zu_loeschende_pfade.push(rel_pfad);
            }
        }
    }

    Ok(zu_loeschende_pfade)
}

fn entferne_beleg_dateien(datenordner: &Path, pfade: &[String]) {
    for rel in pfade {
        if let Ok(voll_pfad) = aufloesen_sicherer_beleg_pfad(datenordner, rel) {
            datei_sicher_entfernen(&voll_pfad);
        }
    }
}

pub fn objekt_loeschen_db(conn: &mut Connection, datenordner: &Path, id: i64) -> AppResult<()> {
    let zu_loeschen = {
        let tx = conn.transaction()?;

        let bankumsatz_ids: Vec<i64> = {
            let mut stmt = tx.prepare(
                "SELECT DISTINCT bankumsatz_id FROM buchungen WHERE objekt_id = ?1 AND bankumsatz_id IS NOT NULL",
            )?;
            let rows = stmt
                .query_map(params![id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        let beleg_ids: Vec<i64> = {
            let mut stmt = tx.prepare(
                "SELECT DISTINCT beleg_id FROM buchungen WHERE objekt_id = ?1 AND beleg_id IS NOT NULL",
            )?;
            let rows = stmt
                .query_map(params![id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        tx.execute("DELETE FROM objekte WHERE id = ?1", params![id])?;
        let pfade = verwaiste_referenzen_bereinigen(&tx, &bankumsatz_ids, &beleg_ids)?;
        tx.commit()?;
        pfade
    };
    entferne_beleg_dateien(datenordner, &zu_loeschen);
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn objekt_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let datenordner = state.datenordner()?;
    state.with_conn_mut(|conn| objekt_loeschen_db(conn, &datenordner, id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn einheiten_liste(
    state: State<'_, AppState>,
    objekt_id: Option<i64>,
) -> AppResult<Vec<Einheit>> {
    state.with_conn(|conn| {
        let map_row = |r: &rusqlite::Row<'_>| {
            Ok(Einheit {
                id: r.get(0)?,
                objekt_id: r.get(1)?,
                bezeichnung: r.get(2)?,
                nutzungsart: r.get(3)?,
                wohnflaeche_hundertstel: r.get(4)?,
                zimmerzahl_zehntel: r.get(5)?,
                etage: r.get(6)?,
                balkon_terrasse: r.get(7)?,
                stellplatz: r.get(8)?,
                ausstattung_kurz: r.get(9)?,
            })
        };

        if let Some(oid) = objekt_id {
            let mut stmt = conn.prepare(
                "SELECT id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                        zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
                 FROM einheiten WHERE objekt_id = ?1 ORDER BY bezeichnung, id",
            )?;
            let liste = stmt
                .query_map(params![oid], map_row)?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(liste)
        } else {
            let mut stmt = conn.prepare(
                "SELECT id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                        zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
                 FROM einheiten ORDER BY objekt_id, bezeichnung, id",
            )?;
            let liste = stmt
                .query_map([], map_row)?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(liste)
        }
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn einheit_speichern(
    state: State<'_, AppState>,
    id: Option<i64>,
    input: EinheitInput,
) -> AppResult<Einheit> {
    let bez = input.bezeichnung.trim();
    if bez.is_empty() {
        return Err(AppError::Validierung(
            "Die Einheitsbezeichnung darf nicht leer sein.".into(),
        ));
    }
    if !matches!(
        input.nutzungsart.as_str(),
        "vermietet" | "eigengenutzt" | "leerstand"
    ) {
        return Err(AppError::Validierung(format!(
            "Ungültige Nutzungsart '{}'",
            input.nutzungsart
        )));
    }
    if input.wohnflaeche_hundertstel < 0 {
        return Err(AppError::Validierung(
            "Die Wohnfläche darf nicht negativ sein.".into(),
        ));
    }
    if let Some(z) = input.zimmerzahl_zehntel {
        if z < 0 {
            return Err(AppError::Validierung(
                "Die Zimmerzahl darf nicht negativ sein.".into(),
            ));
        }
    }
    let etage = opt_text_trim(&input.etage);
    let balkon_terrasse = opt_text_trim(&input.balkon_terrasse);
    let stellplatz = opt_text_trim(&input.stellplatz);
    let ausstattung_kurz = opt_text_trim(&input.ausstattung_kurz);

    state.with_conn(|conn| {
        let einheit_id = if let Some(existing_id) = id {
            let geaendert = conn.execute(
                "UPDATE einheiten SET
                    objekt_id = ?1, bezeichnung = ?2, nutzungsart = ?3, wohnflaeche_hundertstel = ?4,
                    zimmerzahl_zehntel = ?5, etage = ?6, balkon_terrasse = ?7,
                    stellplatz = ?8, ausstattung_kurz = ?9
                 WHERE id = ?10",
                params![
                    input.objekt_id,
                    bez,
                    input.nutzungsart,
                    input.wohnflaeche_hundertstel,
                    input.zimmerzahl_zehntel,
                    etage,
                    balkon_terrasse,
                    stellplatz,
                    ausstattung_kurz,
                    existing_id
                ],
            )?;
            if geaendert == 0 {
                return Err(AppError::NichtGefunden(format!("Einheit ID {}", existing_id)));
            }
            existing_id
        } else {
            conn.execute(
                "INSERT INTO einheiten (
                    objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                    zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    input.objekt_id,
                    bez,
                    input.nutzungsart,
                    input.wohnflaeche_hundertstel,
                    input.zimmerzahl_zehntel,
                    etage,
                    balkon_terrasse,
                    stellplatz,
                    ausstattung_kurz
                ],
            )?;
            conn.last_insert_rowid()
        };

        Ok(Einheit {
            id: einheit_id,
            objekt_id: input.objekt_id,
            bezeichnung: bez.to_string(),
            nutzungsart: input.nutzungsart,
            wohnflaeche_hundertstel: input.wohnflaeche_hundertstel,
            zimmerzahl_zehntel: input.zimmerzahl_zehntel,
            etage,
            balkon_terrasse,
            stellplatz,
            ausstattung_kurz,
        })
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn einheit_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.with_conn(|conn| {
        conn.execute("DELETE FROM einheiten WHERE id = ?1", params![id])?;
        Ok(())
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn flaechen_aufteilung(
    state: State<'_, AppState>,
    objekt_id: i64,
    betrag_cent: Option<i64>,
) -> AppResult<FlaechenAufteilung> {
    state.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                    zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             FROM einheiten WHERE objekt_id = ?1 ORDER BY bezeichnung, id",
        )?;
        let einheiten = stmt
            .query_map(params![objekt_id], |r| {
                Ok(Einheit {
                    id: r.get(0)?,
                    objekt_id: r.get(1)?,
                    bezeichnung: r.get(2)?,
                    nutzungsart: r.get(3)?,
                    wohnflaeche_hundertstel: r.get(4)?,
                    zimmerzahl_zehntel: r.get(5)?,
                    etage: r.get(6)?,
                    balkon_terrasse: r.get(7)?,
                    stellplatz: r.get(8)?,
                    ausstattung_kurz: r.get(9)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(flaechen_aufteilung_berechnen(objekt_id, &einheiten, betrag_cent))
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn einheit_personen_liste(
    state: State<'_, AppState>,
    einheit_id: i64,
) -> AppResult<Vec<EinheitPerson>> {
    state.with_conn(|conn| {
        let mut stmt = conn.prepare_cached(
            "SELECT id, einheit_id, gueltig_ab, anzahl
             FROM einheit_personen WHERE einheit_id = ?1 ORDER BY gueltig_ab DESC",
        )?;
        let liste = stmt
            .query_map(params![einheit_id], |r| {
                Ok(EinheitPerson {
                    id: r.get(0)?,
                    einheit_id: r.get(1)?,
                    gueltig_ab: r.get(2)?,
                    anzahl: r.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(liste)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn einheit_personen_alle(state: State<'_, AppState>) -> AppResult<Vec<EinheitPerson>> {
    state.with_conn(|conn| {
        let mut stmt = conn.prepare_cached(
            "SELECT id, einheit_id, gueltig_ab, anzahl
             FROM einheit_personen ORDER BY einheit_id, gueltig_ab DESC",
        )?;
        let liste = stmt
            .query_map([], |r| {
                Ok(EinheitPerson {
                    id: r.get(0)?,
                    einheit_id: r.get(1)?,
                    gueltig_ab: r.get(2)?,
                    anzahl: r.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(liste)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn einheit_person_speichern(
    state: State<'_, AppState>,
    input: EinheitPersonInput,
) -> AppResult<EinheitPerson> {
    parse_datum(&input.gueltig_ab)?;
    if input.anzahl < 0 {
        return Err(AppError::Validierung(
            "Die Personenzahl darf nicht negativ sein.".into(),
        ));
    }
    state.with_conn(|conn| {
        conn.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(einheit_id, gueltig_ab) DO UPDATE SET anzahl = excluded.anzahl",
            params![input.einheit_id, input.gueltig_ab.trim(), input.anzahl],
        )?;
        let eintrag = conn.query_row(
            "SELECT id, einheit_id, gueltig_ab, anzahl FROM einheit_personen
             WHERE einheit_id = ?1 AND gueltig_ab = ?2",
            params![input.einheit_id, input.gueltig_ab.trim()],
            |r| {
                Ok(EinheitPerson {
                    id: r.get(0)?,
                    einheit_id: r.get(1)?,
                    gueltig_ab: r.get(2)?,
                    anzahl: r.get(3)?,
                })
            },
        )?;
        Ok(eintrag)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn einheit_person_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.with_conn(|conn| {
        conn.execute("DELETE FROM einheit_personen WHERE id = ?1", params![id])?;
        Ok(())
    })
}

// ============================================================================
// Verträge & versionierte Mietkonditionen
// ============================================================================

fn vertrag_aus_zeile(r: &rusqlite::Row<'_>) -> rusqlite::Result<Vertrag> {
    Ok(Vertrag {
        id: r.get(0)?,
        einheit_id: r.get(1)?,
        mietername: r.get(2)?,
        mitmieter: r.get(3)?,
        kontaktdaten: r.get(4)?,
        mieter_iban: r.get(5)?,
        vertragsbeginn: r.get(6)?,
        vertragsende: r.get(7)?,
        kaution_soll_cent: r.get(8)?,
        mietkonto_ab: r.get(9)?,
        startsaldo_cent: r.get(10)?,
        kaution_erhalten_cent: r.get(11)?,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn vertraege_liste(state: State<'_, AppState>) -> AppResult<Vec<Vertrag>> {
    state.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                    vertragsbeginn, vertragsende, kaution_soll_cent,
                    mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             FROM vertraege ORDER BY mietername, id",
        )?;
        let liste = stmt
            .query_map([], vertrag_aus_zeile)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(liste)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn vertrag_speichern(
    state: State<'_, AppState>,
    id: Option<i64>,
    input: VertragInput,
) -> AppResult<Vertrag> {
    state.with_conn_mut(|conn| vertrag_speichern_db(conn, id, input))
}

fn vertrag_speichern_db(
    conn: &mut Connection,
    id: Option<i64>,
    input: VertragInput,
) -> AppResult<Vertrag> {
    if id.is_some() && input.erste_miete.is_some() {
        return Err(AppError::Validierung(
            "Die erste Miete kann nur bei einem neuen Vertrag angegeben werden.".into(),
        ));
    }
    let mieter = input.mietername.trim();
    if mieter.is_empty() {
        return Err(AppError::Validierung(
            "Der Mietername darf nicht leer sein.".into(),
        ));
    }
    let beginn = parse_datum(&input.vertragsbeginn)?;
    parse_datum(&input.mietkonto_ab)?;
    let vertragsende = opt_text_trim(&input.vertragsende);
    if let Some(ref ende) = vertragsende {
        let ende_datum = parse_datum(ende)?;
        if ende_datum < beginn {
            return Err(AppError::Validierung(
                "Das Vertragsende darf nicht vor dem Vertragsbeginn liegen.".into(),
            ));
        }
    }
    if input.kaution_soll_cent < 0 || input.kaution_erhalten_cent < 0 {
        return Err(AppError::Validierung(
            "Kautionsbeträge dürfen nicht negativ sein.".into(),
        ));
    }

    let mitmieter = opt_text_trim(&input.mitmieter);
    let kontaktdaten = opt_text_trim(&input.kontaktdaten);
    let mieter_iban = opt_text_trim(&input.mieter_iban).map(|s| {
        s.chars()
            .filter(|c| !c.is_whitespace())
            .map(|c| c.to_ascii_uppercase())
            .collect::<String>()
    });

    let tx = conn.transaction()?;
    let vertrag_id = if let Some(existing_id) = id {
        let geaendert = tx.execute(
            "UPDATE vertraege SET
                einheit_id = ?1, mietername = ?2, mitmieter = ?3, kontaktdaten = ?4,
                mieter_iban = ?5, vertragsbeginn = ?6, vertragsende = ?7,
                kaution_soll_cent = ?8, mietkonto_ab = ?9, startsaldo_cent = ?10,
                kaution_erhalten_cent = ?11
             WHERE id = ?12",
            params![
                input.einheit_id,
                mieter,
                mitmieter,
                kontaktdaten,
                mieter_iban,
                input.vertragsbeginn.trim(),
                vertragsende,
                input.kaution_soll_cent,
                input.mietkonto_ab.trim(),
                input.startsaldo_cent,
                input.kaution_erhalten_cent,
                existing_id
            ],
        )?;
        if geaendert == 0 {
            return Err(AppError::NichtGefunden(format!("Vertrag ID {}", existing_id)));
        }
        existing_id
    } else {
        tx.execute(
            "INSERT INTO vertraege (
                einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                vertragsbeginn, vertragsende, kaution_soll_cent,
                mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                input.einheit_id,
                mieter,
                mitmieter,
                kontaktdaten,
                mieter_iban,
                input.vertragsbeginn.trim(),
                vertragsende,
                input.kaution_soll_cent,
                input.mietkonto_ab.trim(),
                input.startsaldo_cent,
                input.kaution_erhalten_cent,
            ],
        )?;
        tx.last_insert_rowid()
    };

    if let Some(miete) = input.erste_miete {
        mietkondition_speichern_db(
            &tx,
            MietkonditionInput {
                vertrag_id,
                gueltig_ab: miete.gueltig_ab,
                kaltmiete_cent: miete.kaltmiete_cent,
                nk_vorauszahlung_cent: miete.nk_vorauszahlung_cent,
            },
        )?;
    }
    tx.commit()?;

    Ok(Vertrag {
        id: vertrag_id,
        einheit_id: input.einheit_id,
        mietername: mieter.to_string(),
        mitmieter,
        kontaktdaten,
        mieter_iban,
        vertragsbeginn: input.vertragsbeginn.trim().to_string(),
        vertragsende,
        kaution_soll_cent: input.kaution_soll_cent,
        mietkonto_ab: input.mietkonto_ab.trim().to_string(),
        startsaldo_cent: input.startsaldo_cent,
        kaution_erhalten_cent: input.kaution_erhalten_cent,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn vertrag_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.with_conn(|conn| {
        conn.execute("DELETE FROM vertraege WHERE id = ?1", params![id])?;
        Ok(())
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn mietkonditionen_liste(
    state: State<'_, AppState>,
    vertrag_id: Option<i64>,
) -> AppResult<Vec<Mietkondition>> {
    state.with_conn(|conn| konditionen_laden(conn, vertrag_id))
}

fn kondition_aus_zeile(r: &rusqlite::Row<'_>) -> rusqlite::Result<Mietkondition> {
    Ok(Mietkondition {
        id: r.get(0)?,
        vertrag_id: r.get(1)?,
        gueltig_ab: r.get(2)?,
        kaltmiete_cent: r.get(3)?,
        nk_vorauszahlung_cent: r.get(4)?,
    })
}

fn konditionen_laden(conn: &Connection, id: Option<i64>) -> AppResult<Vec<Mietkondition>> {
    let mut stmt = conn.prepare(
        "SELECT id, vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent
         FROM mietkonditionen WHERE ?1 IS NULL OR vertrag_id = ?1 ORDER BY vertrag_id, gueltig_ab",
    )?;
    let rows = stmt.query_map([id], kondition_aus_zeile)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[tauri::command(rename_all = "snake_case")]
pub fn mietkondition_speichern(
    state: State<'_, AppState>,
    input: MietkonditionInput,
) -> AppResult<Mietkondition> {
    state.with_conn(|conn| mietkondition_speichern_db(conn, input))
}

fn mietkondition_speichern_db(
    conn: &Connection,
    input: MietkonditionInput,
) -> AppResult<Mietkondition> {
    parse_datum(&input.gueltig_ab)?;
    if input.kaltmiete_cent < 0 || input.nk_vorauszahlung_cent < 0 {
        return Err(AppError::Validierung(
            "Kaltmiete und NK-Vorauszahlung dürfen nicht negativ sein.".into(),
        ));
    }
    conn.execute(
        "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(vertrag_id, gueltig_ab) DO UPDATE SET
            kaltmiete_cent = excluded.kaltmiete_cent,
            nk_vorauszahlung_cent = excluded.nk_vorauszahlung_cent",
        params![
            input.vertrag_id,
            input.gueltig_ab.trim(),
            input.kaltmiete_cent,
            input.nk_vorauszahlung_cent
        ],
    )?;
    let eintrag = conn.query_row(
        "SELECT id, vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent
         FROM mietkonditionen WHERE vertrag_id = ?1 AND gueltig_ab = ?2",
        params![input.vertrag_id, input.gueltig_ab.trim()],
        kondition_aus_zeile,
    )?;
    Ok(eintrag)
}

#[tauri::command(rename_all = "snake_case")]
pub fn mietkondition_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.with_conn(|conn| {
        conn.execute("DELETE FROM mietkonditionen WHERE id = ?1", params![id])?;
        Ok(())
    })
}

// ============================================================================
// Mietkonto (deterministisch in ganzen Cent)
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn mietkonto_berechnen(
    state: State<'_, AppState>,
    vertrag_id: i64,
    bis_datum: Option<String>,
) -> AppResult<MietkontoUebersicht> {
    state.with_conn(|conn| {
        mietkonten_laden(conn, Some(vertrag_id), bis_datum)?
            .pop()
            .ok_or_else(|| AppError::NichtGefunden(format!("Vertrag ID {}", vertrag_id)))
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn mietkonten_alle_berechnen(
    state: State<'_, AppState>,
    bis_datum: Option<String>,
) -> AppResult<Vec<MietkontoUebersicht>> {
    state.with_conn(|conn| mietkonten_laden(conn, None, bis_datum))
}

// Drei Abfragen pro Bestand, unabhängig von der Anzahl der Verträge.
pub(crate) fn mietkonten_laden(
    conn: &Connection,
    id: Option<i64>,
    bis_datum: Option<String>,
) -> AppResult<Vec<MietkontoUebersicht>> {
    use std::collections::HashMap;
    let bis = match opt_text_trim(&bis_datum) {
        Some(d) => parse_datum(&d)?,
        None => {
            let heute = Local::now().date_naive();
            let t = crate::mietkonto::tage_im_monat(heute.year(), heute.month());
            heute.with_day(t).unwrap_or(heute)
        }
    };
    let mut konditionen = HashMap::<_, Vec<_>>::new();
    for k in konditionen_laden(conn, id)? {
        konditionen.entry(k.vertrag_id).or_default().push(k);
    }
    let mut stmt = conn.prepare(
        "SELECT id, objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
                buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
                verwendungszweck, beschreibung, zahlungsdatum,
                leistungszeitraum_von, leistungszeitraum_bis,
                betrag_brutto_cent, lohnanteil_35a_cent
         FROM buchungen WHERE vertrag_id IS NOT NULL AND (?1 IS NULL OR vertrag_id = ?1)
         ORDER BY COALESCE(zahlungsdatum, erstellt_am), id",
    )?;
    let mut buchungen = HashMap::<_, Vec<_>>::new();
    for row in stmt.query_map([id], buchung_aus_zeile)? {
        let b = row?;
        if let Some(vertrag_id) = b.vertrag_id {
            buchungen.entry(vertrag_id).or_default().push(b);
        }
    }
    let mut stmt = conn.prepare(
        "SELECT v.id, v.einheit_id, v.mietername, v.mitmieter, v.kontaktdaten, v.mieter_iban,
                v.vertragsbeginn, v.vertragsende, v.kaution_soll_cent,
                v.mietkonto_ab, v.startsaldo_cent, v.kaution_erhalten_cent,
                e.bezeichnung, o.bezeichnung
         FROM vertraege v
         JOIN einheiten e ON e.id = v.einheit_id
         JOIN objekte o ON o.id = e.objekt_id
         WHERE ?1 IS NULL OR v.id = ?1 ORDER BY v.mietername, v.id",
    )?;
    let rows = stmt.query_map([id], |r| Ok((vertrag_aus_zeile(r)?, r.get(12)?, r.get(13)?)))?;
    rows.map(|row| {
        let (v, einheit, objekt) = row?;
        rechne_mietkonto(
            &v, einheit, objekt,
            konditionen.get(&v.id).map_or(&[], Vec::as_slice),
            buchungen.get(&v.id).map_or(&[], Vec::as_slice),
            bis,
        )
    })
    .collect()
}

// ============================================================================
// Buchungen (Stufe 1: normal bearbeitbar & löschbar) & GiroCode
// ============================================================================

pub fn buchungen_liste_db(conn: &Connection, f: &BuchungsFilter) -> AppResult<Vec<Buchung>> {
    let buchungsart = f
        .buchungsart
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let zahlungsstatus = f
        .zahlungsstatus
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let kostenart = f
        .kostenart
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let jahr_str = f.jahr.map(|j| format!("{:04}", j));
    let such_muster = f
        .suchtext
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|q| format!("%{}%", escape_like(&q.to_lowercase())));

    let mut stmt = conn.prepare_cached(
        "SELECT id, objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
                buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
                verwendungszweck, beschreibung, zahlungsdatum,
                leistungszeitraum_von, leistungszeitraum_bis,
                betrag_brutto_cent, lohnanteil_35a_cent
         FROM buchungen
         WHERE (?1 IS NULL OR objekt_id = ?1)
           AND (?2 IS NULL OR einheit_id = ?2)
           AND (?3 IS NULL OR vertrag_id = ?3)
           AND (?4 IS NULL OR buchungsart = ?4)
           AND (?5 IS NULL OR zahlungsstatus = ?5)
           AND (?6 IS NULL OR kostenart = ?6)
           AND (?7 IS NULL OR substr(COALESCE(zahlungsdatum, leistungszeitraum_von, substr(erstellt_am, 1, 10)), 1, 4) = ?7)
           AND (?8 IS NULL OR (
                 unicode_lower(COALESCE(aussteller, '')) LIKE ?8 ESCAPE '\\'
              OR unicode_lower(COALESCE(beschreibung, '')) LIKE ?8 ESCAPE '\\'
              OR unicode_lower(COALESCE(verwendungszweck, '')) LIKE ?8 ESCAPE '\\'
              OR unicode_lower(COALESCE(empfaenger_iban, '')) LIKE ?8 ESCAPE '\\'
           ))
         ORDER BY CASE WHEN zahlungsstatus = 'offen' THEN 0 ELSE 1 END,
                  COALESCE(zahlungsdatum, leistungszeitraum_von, substr(erstellt_am, 1, 10)) DESC,
                  id DESC",
    )?;

    let liste = stmt
        .query_map(
            params![
                f.objekt_id,
                f.einheit_id,
                f.vertrag_id,
                buchungsart,
                zahlungsstatus,
                kostenart,
                jahr_str,
                such_muster,
            ],
            buchung_aus_zeile,
        )?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(liste)
}

#[tauri::command(rename_all = "snake_case")]
pub fn buchungen_liste(
    state: State<'_, AppState>,
    filter: Option<BuchungsFilter>,
) -> AppResult<Vec<Buchung>> {
    let f = filter.unwrap_or_default();
    state.with_conn(|conn| buchungen_liste_db(conn, &f))
}

pub fn buchung_speichern_db(
    conn: &mut Connection,
    datenordner: &Path,
    id: Option<i64>,
    mut input: BuchungInput,
) -> AppResult<Buchung> {
    if input.zahlungsstatus == "offen" {
        input.zahlungsdatum = None;
    }
    validiere_buchung_input(&input)?;

    let kostenart = opt_text_trim(&input.kostenart);
    let aussteller = opt_text_trim(&input.aussteller);
    let empfaenger_iban = opt_text_trim(&input.empfaenger_iban);
    let verwendungszweck = opt_text_trim(&input.verwendungszweck);
    let beschreibung = opt_text_trim(&input.beschreibung);
    let zahlungsdatum = opt_text_trim(&input.zahlungsdatum);
    let lz_von = opt_text_trim(&input.leistungszeitraum_von);
    let lz_bis = opt_text_trim(&input.leistungszeitraum_bis);

    let (gespeichert, zu_loeschen) = {
        let tx = conn.transaction()?;
        let mut alte_bank_ids = Vec::new();
        let mut alte_beleg_ids = Vec::new();

        let buchung_id = if let Some(existing_id) = id {
            let alt: Option<(Option<i64>, Option<i64>)> = tx
                .query_row(
                    "SELECT beleg_id, bankumsatz_id FROM buchungen WHERE id = ?1",
                    params![existing_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let (alt_beleg_id, alt_bank_id) =
                alt.ok_or_else(|| AppError::NichtGefunden(format!("Buchung ID {}", existing_id)))?;

            tx.execute(
                "UPDATE buchungen SET
                    objekt_id = ?1, einheit_id = ?2, vertrag_id = ?3, beleg_id = ?4,
                    bankumsatz_id = ?5, buchungsart = ?6, zahlungsstatus = ?7, kostenart = ?8,
                    aussteller = ?9, empfaenger_iban = ?10, verwendungszweck = ?11,
                    beschreibung = ?12, zahlungsdatum = ?13,
                    leistungszeitraum_von = ?14, leistungszeitraum_bis = ?15,
                    betrag_brutto_cent = ?16, lohnanteil_35a_cent = ?17
                 WHERE id = ?18",
                params![
                    input.objekt_id,
                    input.einheit_id,
                    input.vertrag_id,
                    input.beleg_id,
                    input.bankumsatz_id,
                    input.buchungsart,
                    input.zahlungsstatus,
                    kostenart,
                    aussteller,
                    empfaenger_iban,
                    verwendungszweck,
                    beschreibung,
                    zahlungsdatum,
                    lz_von,
                    lz_bis,
                    input.betrag_brutto_cent,
                    input.lohnanteil_35a_cent,
                    existing_id,
                ],
            )?;

            if let Some(old_bel) = alt_beleg_id {
                if Some(old_bel) != input.beleg_id {
                    alte_beleg_ids.push(old_bel);
                }
            }
            if let Some(old_bank) = alt_bank_id {
                if Some(old_bank) != input.bankumsatz_id {
                    alte_bank_ids.push(old_bank);
                }
            }
            existing_id
        } else {
            tx.execute(
                "INSERT INTO buchungen (
                    objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
                    buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
                    verwendungszweck, beschreibung, zahlungsdatum,
                    leistungszeitraum_von, leistungszeitraum_bis,
                    betrag_brutto_cent, lohnanteil_35a_cent
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
                params![
                    input.objekt_id,
                    input.einheit_id,
                    input.vertrag_id,
                    input.beleg_id,
                    input.bankumsatz_id,
                    input.buchungsart,
                    input.zahlungsstatus,
                    kostenart,
                    aussteller,
                    empfaenger_iban,
                    verwendungszweck,
                    beschreibung,
                    zahlungsdatum,
                    lz_von,
                    lz_bis,
                    input.betrag_brutto_cent,
                    input.lohnanteil_35a_cent,
                ],
            )?;
            tx.last_insert_rowid()
        };

        let pfade = verwaiste_referenzen_bereinigen(&tx, &alte_bank_ids, &alte_beleg_ids)?;
        let buchung = buchung_lesen(&tx, buchung_id)?;
        tx.commit()?;
        (buchung, pfade)
    };

    entferne_beleg_dateien(datenordner, &zu_loeschen);
    Ok(gespeichert)
}

#[tauri::command(rename_all = "snake_case")]
pub fn buchung_speichern(
    state: State<'_, AppState>,
    id: Option<i64>,
    input: BuchungInput,
) -> AppResult<Buchung> {
    let datenordner = state.datenordner()?;
    state.with_conn_mut(|conn| buchung_speichern_db(conn, &datenordner, id, input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn buchung_als_bezahlt_markieren(
    state: State<'_, AppState>,
    id: i64,
    zahlungsdatum: String,
) -> AppResult<Buchung> {
    parse_datum(&zahlungsdatum)?;
    state.with_conn(|conn| {
        let geaendert = conn.execute(
            "UPDATE buchungen SET zahlungsstatus = 'bezahlt', zahlungsdatum = ?1 WHERE id = ?2",
            params![zahlungsdatum.trim(), id],
        )?;
        if geaendert == 0 {
            return Err(AppError::NichtGefunden(format!("Buchung ID {}", id)));
        }
        buchung_lesen(conn, id)
    })
}

pub fn buchung_loeschen_db(conn: &mut Connection, datenordner: &Path, id: i64) -> AppResult<()> {
    let zu_loeschen = {
        let tx = conn.transaction()?;
        let alt: Option<(Option<i64>, Option<i64>)> = tx
            .query_row(
                "SELECT beleg_id, bankumsatz_id FROM buchungen WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;

        if let Some((alt_beleg_id, alt_bank_id)) = alt {
            tx.execute("DELETE FROM buchungen WHERE id = ?1", params![id])?;
            let bank_ids: Vec<i64> = alt_bank_id.into_iter().collect();
            let beleg_ids: Vec<i64> = alt_beleg_id.into_iter().collect();
            let pfade = verwaiste_referenzen_bereinigen(&tx, &bank_ids, &beleg_ids)?;
            tx.commit()?;
            pfade
        } else {
            tx.commit()?;
            Vec::new()
        }
    };
    entferne_beleg_dateien(datenordner, &zu_loeschen);
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn buchung_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let datenordner = state.datenordner()?;
    state.with_conn_mut(|conn| buchung_loeschen_db(conn, &datenordner, id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn girocode_erzeugen(
    state: State<'_, AppState>,
    buchung_id: i64,
) -> AppResult<GiroCodeErgebnis> {
    let buchung = state.with_conn(|conn| buchung_lesen(conn, buchung_id))?;
    let empfaenger = buchung
        .aussteller
        .clone()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            AppError::Validierung("Für den GiroCode fehlt der Aussteller/Empfängername.".into())
        })?;
    let iban = buchung
        .empfaenger_iban
        .clone()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            AppError::Validierung("Für den GiroCode ist keine Empfänger-IBAN hinterlegt.".into())
        })?;
    let verwendungszweck = buchung
        .verwendungszweck
        .clone()
        .or(buchung.beschreibung.clone())
        .unwrap_or_default();

    girocode::girocode_erzeugen(&GiroCodeInput {
        empfaenger,
        iban,
        betrag_cent: buchung.betrag_brutto_cent,
        verwendungszweck,
    })
}

// ============================================================================
// Belege, Archiv, Aufteilung & Aussteller-Gedächtnis
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn belege_liste(state: State<'_, AppState>) -> AppResult<Vec<Beleg>> {
    state.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, original_dateiname, relativer_pfad, sha256, mime_type
             FROM belege ORDER BY id DESC",
        )?;
        let liste = stmt
            .query_map([], |r| {
                Ok(Beleg {
                    id: r.get(0)?,
                    original_dateiname: r.get(1)?,
                    relativer_pfad: r.get(2)?,
                    sha256: r.get(3)?,
                    mime_type: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(liste)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn beleg_datei_lesen(
    state: State<'_, AppState>,
    beleg_id: i64,
) -> AppResult<BelegDateiInhalt> {
    let datenordner = state.datenordner()?;
    state.with_conn(|conn| archiv_datei_lesen(conn, &datenordner, beleg_id))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn beleg_und_buchungen_speichern(
    state: State<'_, AppState>,
    input: BelegUndBuchungenSpeichernInput,
) -> AppResult<BelegUndBuchungenSpeichernErgebnis> {
    let datenordner = state.datenordner()?;
    state.with_conn_mut(|conn| archiv_und_buchen(conn, &datenordner, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn aussteller_gedaechtnis(
    state: State<'_, AppState>,
    aussteller: String,
) -> AppResult<Option<AusstellerGedaechtnis>> {
    state.with_conn(|conn| aussteller_gedaechtnis_abfragen(conn, &aussteller))
}

#[tauri::command(rename_all = "snake_case")]
pub fn anlage_v_berechnen(
    state: State<'_, AppState>,
    jahr: i32,
    objekt_id: Option<i64>,
) -> AppResult<AnlageVAuswertung> {
    state.with_conn(|conn| anlage_v_berechnen_db(conn, jahr, objekt_id))
}

fn pfad_mit_vorfahre_kanonisieren(pfad: &Path) -> AppResult<PathBuf> {
    let absolut = if pfad.is_absolute() {
        pfad.to_path_buf()
    } else {
        std::env::current_dir()?.join(pfad)
    };
    let mut aktuell = absolut.as_path();
    let mut rest = Vec::new();
    while !aktuell.exists() {
        let name = aktuell.file_name().ok_or_else(|| {
            AppError::Validierung("Der Zielpfad hat keinen gültigen Basisordner.".into())
        })?;
        rest.push(name.to_os_string());
        aktuell = aktuell.parent().ok_or_else(|| {
            AppError::Validierung("Der Zielpfad hat keinen gültigen Basisordner.".into())
        })?;
    }
    let mut erg = aktuell.canonicalize()?;
    for seg in rest.into_iter().rev() {
        erg.push(seg);
    }
    Ok(erg)
}

pub fn text_datei_speichern_intern(
    datenordner: Option<&Path>,
    ziel_pfad: &Path,
    inhalt: &str,
) -> AppResult<()> {
    if ziel_pfad
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(AppError::Validierung(
            "Relative '..'-Pfadsegmente sind beim Speichern nicht erlaubt.".into(),
        ));
    }

    let ext = ziel_pfad
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(
        ext.as_str(),
        "csv" | "txt" | "md" | "json" | "svg" | "xml" | "html" | "htm"
    ) {
        return Err(AppError::Validierung(
            "Nur Textdateien (.csv, .txt, .md, .json, .svg, .xml, .html) dürfen gespeichert werden."
                .into(),
        ));
    }

    if let Some(ordner) = datenordner {
        if ordner.exists() {
            let basis_canon = ordner.canonicalize()?;
            let ziel_canon = pfad_mit_vorfahre_kanonisieren(ziel_pfad)?;
            if ziel_canon == basis_canon || ziel_canon.starts_with(&basis_canon) {
                return Err(AppError::Validierung(
                    "Textdateien dürfen nicht innerhalb des Enhed-Datenordners gespeichert werden."
                        .into(),
                ));
            }
        }
    }

    if let Some(parent) = ziel_pfad.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    fs::write(ziel_pfad, inhalt.as_bytes())?;
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn text_datei_speichern(
    state: State<'_, AppState>,
    ziel_pfad: String,
    inhalt: String,
) -> AppResult<()> {
    let bereinigt = ziel_pfad.trim();
    if bereinigt.is_empty() {
        return Err(AppError::Validierung(
            "Bitte einen gültigen Zieldateipfad angeben.".into(),
        ));
    }
    let datenordner = state.datenordner().ok();
    text_datei_speichern_intern(datenordner.as_deref(), Path::new(bereinigt), &inhalt)
}

#[cfg(target_os = "windows")]
fn oeffne_externe_url_os(url: &str) -> AppResult<()> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    let op: Vec<u16> = OsStr::new("open")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let file: Vec<u16> = OsStr::new(url)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let rc = unsafe {
        ShellExecuteW(
            0,
            op.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1, // SW_SHOWNORMAL
        )
    };
    if rc <= 32 {
        return Err(AppError::Intern(
            "Das Standard-Programm konnte unter Windows nicht geöffnet werden (z. B. kein E-Mail-Programm eingerichtet).".into(),
        ));
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn oeffne_externe_url_os(url: &str) -> AppResult<()> {
    let cmd = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    std::process::Command::new(cmd).arg(url).spawn()?;
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn extern_oeffnen(url: String) -> AppResult<()> {
    let trimmed = url.trim();
    if trimmed.contains('\r') || trimmed.contains('\n') || trimmed.contains('\0') {
        return Err(AppError::Validierung(
            "Ungültige Zeichen in der externen URL.".into(),
        ));
    }
    if !trimmed.starts_with("mailto:") && !trimmed.starts_with("https://") {
        return Err(AppError::Validierung(
            "Nur 'mailto:'- und 'https://'-Links dürfen extern geöffnet werden.".into(),
        ));
    }
    oeffne_externe_url_os(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::beleg_archiv::{
        beleg_und_buchungen_speichern as archiv_speichern, datei_schreibschutz_setzen,
    };
    use crate::db::datenbank_oeffnen_und_migrieren;
    use crate::models::{BelegArchivBuchungInput, BelegUndBuchungenSpeichernInput};
    use tempfile::tempdir;
    use zip::ZipArchive;

    #[test]
    fn vertrag_und_erste_miete_werden_gemeinsam_gespeichert() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        conn.execute_batch(
            "INSERT INTO objekte (id, bezeichnung) VALUES (1, 'Hof');
             INSERT INTO einheiten (id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (1, 1, 'EG', 'vermietet', 8000);
             CREATE TEMP TRIGGER fehler BEFORE INSERT ON mietkonditionen
             BEGIN SELECT RAISE(ABORT, 'Testfehler'); END;",
        )
        .unwrap();
        let mut input: VertragInput = serde_json::from_value(serde_json::json!({
            "einheit_id": 1, "mietername": "Anna",
            "vertragsbeginn": "2022-10-01", "mietkonto_ab": "2025-01-01",
            "erste_miete": {
                "gueltig_ab": "2022-10-01", "kaltmiete_cent": 82000, "nk_vorauszahlung_cent": 9500
            }
        }))
        .unwrap();
        assert!(vertrag_speichern_db(&mut conn, None, input.clone()).is_err());
        let anzahl: i64 = conn.query_row("SELECT COUNT(*) FROM vertraege", [], |r| r.get(0)).unwrap();
        assert_eq!(anzahl, 0);

        conn.execute_batch("DROP TRIGGER fehler").unwrap();
        let v = vertrag_speichern_db(&mut conn, None, input.clone()).unwrap();
        assert!(vertrag_speichern_db(&mut conn, Some(v.id), input.clone()).is_err());
        input.erste_miete = None;
        input.mietername = "Anna Weber".into();
        vertrag_speichern_db(&mut conn, Some(v.id), input).unwrap();
        let mieten = konditionen_laden(&conn, Some(v.id)).unwrap();
        assert_eq!(mieten.len(), 1);
        assert_eq!(mieten[0].kaltmiete_cent, 82000);
        assert_eq!(mieten[0].nk_vorauszahlung_cent, 9500);
        assert_eq!(mieten[0].gueltig_ab, "2022-10-01");
    }

    #[test]
    fn zip_fehler_erhaelt_vorherige_sicherung() {
        let dir = tempdir().unwrap();
        let basis = dir.path();
        let conn = Connection::open_in_memory().unwrap();
        let zip = basis.join("backup.zip");
        fs::write(&zip, b"vorher").unwrap();
        // Fehler erst nach dem Schreiben des SQLite-Snapshots auslösen.
        fs::write(basis.join("medien"), b"kein Ordner").unwrap();
        assert!(bestand_zip_exportieren_intern(&conn, basis, &zip).is_err());
        assert_eq!(fs::read(&zip).unwrap(), b"vorher");
        fs::remove_file(basis.join("medien")).unwrap();
        assert!(bestand_zip_exportieren_intern(&conn, basis, &basis.join("medien/test.zip")).is_err());
        bestand_zip_exportieren_intern(&conn, basis, &zip).unwrap();
        ZipArchive::new(fs::File::open(zip).unwrap()).unwrap();
    }

    #[test]
    fn bestand_pruefen_und_zip_export_erkennen_integritaet_und_manipulation() {
        let dir = tempdir().unwrap();
        let bestand_dir = dir.path().join("mein_bestand");
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(&bestand_dir).unwrap();

        assert!(bestand_dir.join("NICHT_MANUELL_AENDERN.txt").is_file());

        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Haus Ost')", [])
            .unwrap();
        let obj_id = conn.last_insert_rowid();

        let quell_pdf = dir.path().join("beleg.pdf");
        fs::write(&quell_pdf, b"%PDF-1.4 Testinhalt").unwrap();

        let saved = archiv_speichern(
            &mut conn,
            &bestand_dir,
            &BelegUndBuchungenSpeichernInput {
                quell_pfad: Some(quell_pdf.to_string_lossy().to_string()),
                datei_base64: None,
                original_dateiname: "Testbeleg.pdf".into(),
                mime_type: "application/pdf".into(),
                belegdatum: Some("2026-04-10".into()),
                aussteller: "Testfirma".into(),
                gesamtbetrag_cent: -12000,
                objekt_id: obj_id,
                buchungen: vec![BelegArchivBuchungInput {
                    objekt_id: obj_id,
                    einheit_id: None,
                    vertrag_id: None,
                    buchungsart: "ausgabe".into(),
                    zahlungsstatus: "bezahlt".into(),
                    kostenart: Some("instandhaltung".into()),
                    aussteller: Some("Testfirma".into()),
                    empfaenger_iban: None,
                    verwendungszweck: None,
                    beschreibung: Some("Reparatur".into()),
                    zahlungsdatum: Some("2026-04-10".into()),
                    leistungszeitraum_von: Some("2026-04-10".into()),
                    leistungszeitraum_bis: Some("2026-04-10".into()),
                    betrag_brutto_cent: -12000,
                    lohnanteil_35a_cent: 0,
                }],
            },
        )
        .unwrap();

        // 1. Intakten Bestand prüfen
        let check1 = bestand_pruefen_intern(&conn, &bestand_dir).unwrap();
        assert!(check1.alles_ok);
        assert!(check1.db_integritaet_ok);
        assert_eq!(check1.belege_gesamt, 1);
        assert_eq!(check1.belege_ok, 1);

        // 2. Komplett-ZIP exportieren und Inhalt prüfen
        let zip_pfad = dir.path().join("komplett-backup.zip");
        let zip_erg = bestand_zip_exportieren_intern(&conn, &bestand_dir, &zip_pfad).unwrap();
        assert_eq!(zip_erg.anzahl_belege, 1);
        assert!(zip_erg.groesse_bytes > 0);

        {
            let f = fs::File::open(&zip_pfad).unwrap();
            let mut archive = ZipArchive::new(f).unwrap();
            assert!(archive.by_name("datenbank.sqlite").is_ok());
            assert!(archive.by_name("NICHT_MANUELL_AENDERN.txt").is_ok());
            assert!(archive.by_name(&saved.beleg.relativer_pfad).is_ok());
        }

        // 3. Manipulierte Datei wird von bestand_pruefen erkannt
        let beleg_voll = bestand_dir.join(&saved.beleg.relativer_pfad);
        datei_schreibschutz_setzen(&beleg_voll, false).unwrap();
        fs::write(&beleg_voll, b"MANIPULIERT").unwrap();
        let check2 = bestand_pruefen_intern(&conn, &bestand_dir).unwrap();
        assert!(!check2.alles_ok);
        assert_eq!(check2.geaenderte_belege.len(), 1);
    }

    #[test]
    fn text_datei_speichern_blockiert_datenordner_und_nicht_text_endungen() {
        let dir = tempdir().unwrap();
        let datenordner = dir.path().join("bestand");
        fs::create_dir_all(&datenordner).unwrap();
        let export_dir = dir.path().join("export");
        fs::create_dir_all(&export_dir).unwrap();

        // Nicht erlaubte Endungen und ..-Traversal ablehnen
        assert!(text_datei_speichern_intern(
            Some(&datenordner),
            &export_dir.join("programm.exe"),
            "x"
        )
        .is_err());
        assert!(text_datei_speichern_intern(
            Some(&datenordner),
            &export_dir.join("../ausbruch.csv"),
            "a;b"
        )
        .is_err());

        // Ziel im Datenordner ablehnen (auch wenn Unterordner noch nicht existiert)
        assert!(text_datei_speichern_intern(
            Some(&datenordner),
            &datenordner.join("belege").join("export.csv"),
            "a;b"
        )
        .is_err());

        // Gültige Textdatei außerhalb des Datenordners wird gespeichert
        let ok_pfad = export_dir.join("anlage_v.csv");
        text_datei_speichern_intern(Some(&datenordner), &ok_pfad, "zeile1\n").unwrap();
        assert_eq!(fs::read_to_string(&ok_pfad).unwrap(), "zeile1\n");
    }

    #[test]
    fn vertrag_ende_vor_beginn_wird_abgelehnt() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        conn.execute_batch(
            "INSERT INTO objekte (id, bezeichnung) VALUES (1, 'Hof');
             INSERT INTO einheiten (id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (1, 1, 'EG', 'vermietet', 8000);",
        )
        .unwrap();
        let input: VertragInput = serde_json::from_value(serde_json::json!({
            "einheit_id": 1,
            "mietername": "Max Mustermann",
            "vertragsbeginn": "2026-05-01",
            "vertragsende": "2026-04-30",
            "mietkonto_ab": "2026-05-01"
        }))
        .unwrap();
        assert!(matches!(
            vertrag_speichern_db(&mut conn, None, input),
            Err(AppError::Validierung(_))
        ));
    }

    #[test]
    fn buchungen_liste_sql_filter_inkl_erstellt_am_fallback_und_unicode_suche() {
        let dir = tempdir().unwrap();
        let (conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        conn.execute(
            "INSERT INTO objekte (id, bezeichnung) VALUES (1, 'Haus Eins'), (2, 'Haus Zwei')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, aussteller, zahlungsdatum, betrag_brutto_cent, erstellt_am)
             VALUES (1, 'ausgabe', 'offen', 'instandhaltung', 'MÜLLER GMBH', NULL, -12000, '2026-04-01 10:00:00')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, aussteller, zahlungsdatum, betrag_brutto_cent, erstellt_am)
             VALUES (2, 'ausgabe', 'bezahlt', 'versicherung', 'Allianz', '2025-05-01', -30000, '2025-05-01 10:00:00')",
            [],
        )
        .unwrap();

        // Jahr 2026 greift auf erstellt_am-Fallback für offene Buchung ohne Zahlungsdatum/Leistungszeitraum
        let f_jahr = BuchungsFilter {
            jahr: Some(2026),
            ..Default::default()
        };
        let erg_jahr = buchungen_liste_db(&conn, &f_jahr).unwrap();
        assert_eq!(erg_jahr.len(), 1);
        assert_eq!(erg_jahr[0].aussteller.as_deref(), Some("MÜLLER GMBH"));

        // Unicode-Suchtext + Wildcard-Schutz
        let f_suche = BuchungsFilter {
            suchtext: Some("müller".into()),
            ..Default::default()
        };
        assert_eq!(buchungen_liste_db(&conn, &f_suche).unwrap().len(), 1);

        let f_wildcard = BuchungsFilter {
            suchtext: Some("100%".into()),
            ..Default::default()
        };
        assert!(buchungen_liste_db(&conn, &f_wildcard).unwrap().is_empty());
    }

    #[test]
    fn verwaiste_bankumsaetze_und_belege_werden_bei_loeschen_und_update_aufgeraeumt() {
        let dir = tempdir().unwrap();
        let bestand_dir = dir.path().join("bestand");
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(&bestand_dir).unwrap();
        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Haus Süd')", [])
            .unwrap();
        let obj_id = conn.last_insert_rowid();

        let quell_pdf = dir.path().join("rechnung.pdf");
        fs::write(&quell_pdf, b"%PDF-1.4 Rechnung").unwrap();
        let saved = archiv_speichern(
            &mut conn,
            &bestand_dir,
            &BelegUndBuchungenSpeichernInput {
                quell_pfad: Some(quell_pdf.to_string_lossy().to_string()),
                datei_base64: None,
                original_dateiname: "rechnung.pdf".into(),
                mime_type: "application/pdf".into(),
                belegdatum: Some("2026-04-10".into()),
                aussteller: "Sanitär Test".into(),
                gesamtbetrag_cent: -10000,
                objekt_id: obj_id,
                buchungen: vec![BelegArchivBuchungInput {
                    objekt_id: obj_id,
                    einheit_id: None,
                    vertrag_id: None,
                    buchungsart: "ausgabe".into(),
                    zahlungsstatus: "offen".into(),
                    kostenart: Some("instandhaltung".into()),
                    aussteller: Some("Sanitär Test".into()),
                    empfaenger_iban: None,
                    verwendungszweck: None,
                    beschreibung: None,
                    zahlungsdatum: None,
                    leistungszeitraum_von: None,
                    leistungszeitraum_bis: None,
                    betrag_brutto_cent: -10000,
                    lohnanteil_35a_cent: 0,
                }],
            },
        )
        .unwrap();
        let buchung_id = saved.buchungen[0].id;
        let archiv_pfad = bestand_dir.join(&saved.beleg.relativer_pfad);
        assert!(archiv_pfad.is_file());

        // Bankumsatz als zugeordnet verknüpfen
        conn.execute(
            "INSERT INTO bankumsaetze (buchungstag, betrag_cent, duplikat_hash, status)
             VALUES ('2026-04-12', -10000, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'zugeordnet')",
            [],
        )
        .unwrap();
        let bank_id = conn.last_insert_rowid();
        conn.execute(
            "UPDATE buchungen SET bankumsatz_id = ?1, zahlungsstatus = 'bezahlt', zahlungsdatum = '2026-04-12' WHERE id = ?2",
            params![bank_id, buchung_id],
        )
        .unwrap();

        // 1. Update entfernt Verknüpfung zum Bankumsatz -> Bankumsatz wird wieder 'offen'
        let mut update_input: BuchungInput = serde_json::from_value(serde_json::json!({
            "objekt_id": obj_id,
            "beleg_id": saved.beleg.id,
            "bankumsatz_id": null,
            "buchungsart": "ausgabe",
            "zahlungsstatus": "offen",
            "kostenart": "instandhaltung",
            "aussteller": "Sanitär Test",
            "betrag_brutto_cent": -10000,
            "lohnanteil_35a_cent": 0
        }))
        .unwrap();
        buchung_speichern_db(&mut conn, &bestand_dir, Some(buchung_id), update_input.clone())
            .unwrap();
        let status_nach_update: String = conn
            .query_row(
                "SELECT status FROM bankumsaetze WHERE id = ?1",
                params![bank_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(status_nach_update, "offen");
        assert!(archiv_pfad.is_file());

        // 2. Buchung wieder mit Bankumsatz verknüpfen und Objekt löschen -> Bankumsatz wieder 'offen' & Beleg + Datei gelöscht
        conn.execute(
            "UPDATE bankumsaetze SET status = 'zugeordnet' WHERE id = ?1",
            params![bank_id],
        )
        .unwrap();
        update_input.bankumsatz_id = Some(bank_id);
        update_input.zahlungsstatus = "bezahlt".into();
        update_input.zahlungsdatum = Some("2026-04-12".into());
        buchung_speichern_db(&mut conn, &bestand_dir, Some(buchung_id), update_input).unwrap();

        objekt_loeschen_db(&mut conn, &bestand_dir, obj_id).unwrap();
        let status_nach_obj_del: String = conn
            .query_row(
                "SELECT status FROM bankumsaetze WHERE id = ?1",
                params![bank_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(status_nach_obj_del, "offen");
        let beleg_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM belege", [], |r| r.get(0))
            .unwrap();
        assert_eq!(beleg_cnt, 0);
        assert!(!archiv_pfad.exists());
    }
}
