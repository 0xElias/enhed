use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use tauri::State;

use crate::beleg_archiv::{normalisiere_ascii_slug, opt_text_trim, sha256_bytes};
use crate::db::AppState;
use crate::error::{AppError, AppResult};
use crate::mietkonto::parse_datum;
use crate::models::{
    Medium, MediumAktualisierenInput, MediumDateiInhalt, MediumHinzufuegenInput,
};

/// Maximale Dateigröße für Medien (25 MiB).
pub const MAX_MEDIUM_BYTES: usize = 25 * 1024 * 1024;

pub const ERLAUBTE_KATEGORIEN: &[&str] = &[
    "grundriss_inserat",
    "grundriss_original",
    "foto",
    "energieausweis",
    "flaechenberechnung",
    "vertrag",
    "uebergabe",
    "sonstiges",
];

pub fn ist_gueltige_kategorie(kategorie: &str) -> bool {
    ERLAUBTE_KATEGORIEN.contains(&kategorie)
}

fn normalisiere_datei_typ(original_dateiname: &str, mime_hint: Option<&str>) -> AppResult<(String, String)> {
    let ext = Path::new(original_dateiname)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();

    let mime_raw = mime_hint
        .map(|m| m.split(';').next().unwrap_or("").trim().to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "jpg" | "jpeg" => {
            if !mime_raw.is_empty() && mime_raw != "image/jpeg" && mime_raw != "image/jpg" {
                return Err(AppError::Validierung(format!(
                    "MIME-Typ '{}' passt nicht zur JPEG-Datei.",
                    mime_raw
                )));
            }
            Ok(("jpg".to_string(), "image/jpeg".to_string()))
        }
        "png" => {
            if !mime_raw.is_empty() && mime_raw != "image/png" {
                return Err(AppError::Validierung(format!(
                    "MIME-Typ '{}' passt nicht zur PNG-Datei.",
                    mime_raw
                )));
            }
            Ok(("png".to_string(), "image/png".to_string()))
        }
        "webp" => {
            if !mime_raw.is_empty() && mime_raw != "image/webp" {
                return Err(AppError::Validierung(format!(
                    "MIME-Typ '{}' passt nicht zur WebP-Datei.",
                    mime_raw
                )));
            }
            Ok(("webp".to_string(), "image/webp".to_string()))
        }
        "pdf" => {
            if !mime_raw.is_empty() && mime_raw != "application/pdf" {
                return Err(AppError::Validierung(format!(
                    "MIME-Typ '{}' passt nicht zur PDF-Datei.",
                    mime_raw
                )));
            }
            Ok(("pdf".to_string(), "application/pdf".to_string()))
        }
        _ if ext.is_empty() => match mime_raw.as_str() {
            "image/jpeg" | "image/jpg" => Ok(("jpg".to_string(), "image/jpeg".to_string())),
            "image/png" => Ok(("png".to_string(), "image/png".to_string())),
            "image/webp" => Ok(("webp".to_string(), "image/webp".to_string())),
            "application/pdf" => Ok(("pdf".to_string(), "application/pdf".to_string())),
            _ => Err(AppError::Validierung(
                "Nur JPG, PNG, WebP und PDF-Dateien sind in der Akte erlaubt.".into(),
            )),
        },
        _ => Err(AppError::Validierung(
            "Nur JPG, PNG, WebP und PDF-Dateien sind in der Akte erlaubt.".into(),
        )),
    }
}

fn ist_bild_mime(mime_type: &str) -> bool {
    matches!(mime_type, "image/jpeg" | "image/png" | "image/webp")
}

fn pruefe_datei_signatur(ext: &str, daten: &[u8]) -> AppResult<()> {
    let gueltig = match ext {
        "png" => daten.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => daten.starts_with(b"\xFF\xD8\xFF"),
        "webp" => daten.len() >= 12 && &daten[0..4] == b"RIFF" && &daten[8..12] == b"WEBP",
        "pdf" => daten.starts_with(b"%PDF-"),
        _ => false,
    };
    if !gueltig {
        return Err(AppError::Validierung(format!(
            "Der Dateiinhalt entspricht keiner gültigen {}-Signatur.",
            ext.to_ascii_uppercase()
        )));
    }
    Ok(())
}

/// Löst einen relativen Pfad unter `medien/...` sicher auf (schützt vor Path-Traversal).
pub fn aufloesen_sicherer_medien_pfad(datenordner: &Path, datei_relativ: &str) -> AppResult<PathBuf> {
    if datei_relativ.contains('\\') || datei_relativ.contains('\0') {
        return Err(AppError::Validierung(
            "Ungültiger Medienpfad (Backslash/Nullbyte nicht erlaubt).".into(),
        ));
    }
    let teile: Vec<&str> = datei_relativ.split('/').collect();
    if teile.len() < 2 || teile[0] != "medien" {
        return Err(AppError::Validierung(
            "Ungültiger Medienpfad (muss unter medien/ liegen).".into(),
        ));
    }

    let mut ziel = datenordner.to_path_buf();
    for teil in teile {
        if teil.is_empty() || teil == "." || teil == ".." {
            return Err(AppError::Validierung(
                "Ungültiges Pfadsegment im Medienpfad.".into(),
            ));
        }
        let mut comps = Path::new(teil).components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(seg)), None) => ziel.push(seg),
            _ => {
                return Err(AppError::Validierung(
                    "Pfad-Traversal im Medienpfad abgelehnt.".into(),
                ));
            }
        }
    }
    Ok(ziel)
}

fn medium_aus_zeile(r: &rusqlite::Row<'_>) -> rusqlite::Result<Medium> {
    let fuer_inserat_int: i64 = r.get(7)?;
    let ist_titelbild_int: i64 = r.get(8)?;
    Ok(Medium {
        id: r.get(0)?,
        objekt_id: r.get(1)?,
        einheit_id: r.get(2)?,
        vertrag_id: r.get(3)?,
        darlehen_id: r.get(4)?,
        kategorie: r.get(5)?,
        titel: r.get(6)?,
        fuer_inserat: fuer_inserat_int != 0,
        ist_titelbild: ist_titelbild_int != 0,
        sortierung: r.get(9)?,
        gueltig_bis: r.get(10)?,
        datei_relativ: r.get(11)?,
        original_dateiname: r.get(12)?,
        mime_type: r.get(13)?,
        groesse_bytes: r.get(14)?,
        sha256: r.get(15)?,
        erstellt_am: r.get(16)?,
    })
}

pub fn medium_lesen(conn: &Connection, id: i64) -> AppResult<Medium> {
    conn.query_row(
        "SELECT id, objekt_id, einheit_id, vertrag_id, darlehen_id, kategorie, titel,
                fuer_inserat, ist_titelbild, sortierung, gueltig_bis,
                datei_relativ, original_dateiname, mime_type, groesse_bytes,
                sha256, erstellt_am
         FROM medien WHERE id = ?1",
        params![id],
        medium_aus_zeile,
    )
    .optional()?
    .ok_or_else(|| AppError::NichtGefunden(format!("Medium ID {}", id)))
}

fn titelbild_im_scope_zuruecksetzen(
    tx: &rusqlite::Transaction<'_>,
    objekt_id: Option<i64>,
    einheit_id: Option<i64>,
    vertrag_id: Option<i64>,
    darlehen_id: Option<i64>,
    ausnahme_id: Option<i64>,
) -> AppResult<()> {
    if let Some(eid) = einheit_id {
        if let Some(excl) = ausnahme_id {
            tx.execute(
                "UPDATE medien SET ist_titelbild = 0 WHERE einheit_id = ?1 AND id != ?2",
                params![eid, excl],
            )?;
        } else {
            tx.execute(
                "UPDATE medien SET ist_titelbild = 0 WHERE einheit_id = ?1",
                params![eid],
            )?;
        }
    } else if let Some(vid) = vertrag_id {
        if let Some(excl) = ausnahme_id {
            tx.execute(
                "UPDATE medien SET ist_titelbild = 0 WHERE vertrag_id = ?1 AND id != ?2",
                params![vid, excl],
            )?;
        } else {
            tx.execute(
                "UPDATE medien SET ist_titelbild = 0 WHERE vertrag_id = ?1",
                params![vid],
            )?;
        }
    } else if let Some(did) = darlehen_id {
        if let Some(excl) = ausnahme_id {
            tx.execute(
                "UPDATE medien SET ist_titelbild = 0 WHERE darlehen_id = ?1 AND id != ?2",
                params![did, excl],
            )?;
        } else {
            tx.execute(
                "UPDATE medien SET ist_titelbild = 0 WHERE darlehen_id = ?1",
                params![did],
            )?;
        }
    } else if let Some(oid) = objekt_id {
        if let Some(excl) = ausnahme_id {
            tx.execute(
                "UPDATE medien SET ist_titelbild = 0
                 WHERE objekt_id = ?1 AND einheit_id IS NULL AND vertrag_id IS NULL AND darlehen_id IS NULL AND id != ?2",
                params![oid, excl],
            )?;
        } else {
            tx.execute(
                "UPDATE medien SET ist_titelbild = 0
                 WHERE objekt_id = ?1 AND einheit_id IS NULL AND vertrag_id IS NULL AND darlehen_id IS NULL",
                params![oid],
            )?;
        }
    } else if let Some(excl) = ausnahme_id {
        tx.execute(
            "UPDATE medien SET ist_titelbild = 0
             WHERE objekt_id IS NULL AND einheit_id IS NULL AND vertrag_id IS NULL AND darlehen_id IS NULL AND id != ?1",
            params![excl],
        )?;
    } else {
        tx.execute(
            "UPDATE medien SET ist_titelbild = 0
             WHERE objekt_id IS NULL AND einheit_id IS NULL AND vertrag_id IS NULL AND darlehen_id IS NULL",
            [],
        )?;
    }
    Ok(())
}

pub fn medien_auflisten_db(
    conn: &Connection,
    objekt_id: Option<i64>,
    einheit_id: Option<i64>,
    vertrag_id: Option<i64>,
    darlehen_id: Option<i64>,
) -> AppResult<Vec<Medium>> {
    let mut stmt = conn.prepare(
        "SELECT id, objekt_id, einheit_id, vertrag_id, darlehen_id, kategorie, titel,
                fuer_inserat, ist_titelbild, sortierung, gueltig_bis,
                datei_relativ, original_dateiname, mime_type, groesse_bytes,
                sha256, erstellt_am
         FROM medien
         WHERE (?1 IS NULL OR objekt_id = ?1)
           AND (?2 IS NULL OR einheit_id = ?2)
           AND (?3 IS NULL OR vertrag_id = ?3)
           AND (?4 IS NULL OR darlehen_id = ?4)
         ORDER BY sortierung ASC, id ASC",
    )?;
    let liste = stmt
        .query_map(
            params![objekt_id, einheit_id, vertrag_id, darlehen_id],
            medium_aus_zeile,
        )?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(liste)
}

pub fn medium_hinzufuegen_db(
    conn: &mut Connection,
    datenordner: &Path,
    input: &MediumHinzufuegenInput,
) -> AppResult<Medium> {
    medium_mit_entwurf_db(conn, datenordner, input, None)
}

// Eindeutige Begleitdateien im Medienordner werden vom Bestands-Backup mitgesichert.
pub(crate) fn entwurfsdateien(png: &Path) -> [PathBuf; 2] {
    [png.with_extension("png.enhed.json"), png.with_extension("png.enhed.svg")]
}

pub(crate) fn medium_mit_entwurf_db(
    conn: &mut Connection,
    datenordner: &Path,
    input: &MediumHinzufuegenInput,
    entwurf: Option<(&[u8], &str)>,
) -> AppResult<Medium> {
    let kategorie = input.kategorie.trim();
    if !ist_gueltige_kategorie(kategorie) {
        return Err(AppError::Validierung(format!(
            "Ungültige Medien-Kategorie '{}'.",
            kategorie
        )));
    }

    let orig_name = input.original_dateiname.trim();
    if orig_name.is_empty() {
        return Err(AppError::Validierung(
            "Der Dateiname des Mediums darf nicht leer sein.".into(),
        ));
    }
    if orig_name.contains('/') || orig_name.contains('\\') || orig_name.contains("..") {
        return Err(AppError::Validierung(
            "Ungültige Pfadzeichen im Dateinamen.".into(),
        ));
    }

    let (ext, mime_type) = normalisiere_datei_typ(orig_name, input.mime_type.as_deref())?;

    let gueltig_bis = opt_text_trim(&input.gueltig_bis);
    if let Some(ref g) = gueltig_bis {
        parse_datum(g)?;
    }

    let daten: Vec<u8> = if let Some(ref b64) = input.datei_base64 {
        let bereinigt = b64
            .split_once(',')
            .map(|(_, rest)| rest)
            .unwrap_or(b64.as_str())
            .trim();
        base64::engine::general_purpose::STANDARD
            .decode(bereinigt)
            .map_err(|e| AppError::Validierung(format!("Ungültige Base64-Daten: {}", e)))?
    } else if let Some(ref quell) = input.quell_pfad {
        let quell_pfad = Path::new(quell.trim());
        if !quell_pfad.is_file() {
            return Err(AppError::NichtGefunden(format!(
                "Quelldatei nicht gefunden: {}",
                quell
            )));
        }
        let meta = fs::metadata(quell_pfad)?;
        if meta.len() > MAX_MEDIUM_BYTES as u64 {
            return Err(AppError::Validierung(
                "Die Datei überschreitet die maximale Größe von 25 MB.".into(),
            ));
        }
        fs::read(quell_pfad)?
    } else {
        return Err(AppError::Validierung(
            "Entweder quell_pfad oder datei_base64 muss angegeben sein.".into(),
        ));
    };

    if daten.is_empty() {
        return Err(AppError::Validierung("Die Datei ist leer.".into()));
    }
    if daten.len() > MAX_MEDIUM_BYTES {
        return Err(AppError::Validierung(
            "Die Datei überschreitet die maximale Größe von 25 MB.".into(),
        ));
    }
    pruefe_datei_signatur(&ext, &daten)?;

    // objekt_id, einheit_id & vertrag_id kreuzweise validieren und ggf. objekt_id ableiten
    let mut effektive_objekt_id = input.objekt_id;
    if let Some(eid) = input.einheit_id {
        let einheit_objekt_id: i64 = conn
            .query_row(
                "SELECT objekt_id FROM einheiten WHERE id = ?1",
                params![eid],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| AppError::NichtGefunden(format!("Einheit ID {}", eid)))?;
        if let Some(oid) = effektive_objekt_id {
            if oid != einheit_objekt_id {
                return Err(AppError::Validierung(format!(
                    "Einheit ID {} gehört nicht zu Objekt ID {}.",
                    eid, oid
                )));
            }
        } else {
            effektive_objekt_id = Some(einheit_objekt_id);
        }
    }

    if let Some(vid) = input.vertrag_id {
        let (vertrag_einheit_id, vertrag_objekt_id): (i64, i64) = conn
            .query_row(
                "SELECT v.einheit_id, e.objekt_id
                 FROM vertraege v
                 JOIN einheiten e ON e.id = v.einheit_id
                 WHERE v.id = ?1",
                params![vid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| AppError::NichtGefunden(format!("Vertrag ID {}", vid)))?;
        if let Some(eid) = input.einheit_id {
            if eid != vertrag_einheit_id {
                return Err(AppError::Validierung(format!(
                    "Vertrag ID {} gehört nicht zu Einheit ID {}.",
                    vid, eid
                )));
            }
        }
        if let Some(oid) = effektive_objekt_id {
            if oid != vertrag_objekt_id {
                return Err(AppError::Validierung(format!(
                    "Vertrag ID {} gehört nicht zu Objekt ID {}.",
                    vid, oid
                )));
            }
        } else {
            effektive_objekt_id = Some(vertrag_objekt_id);
        }
    }

    if let Some(did) = input.darlehen_id {
        let existiert: Option<i64> = conn
            .query_row(
                "SELECT id FROM darlehen WHERE id = ?1",
                params![did],
                |r| r.get(0),
            )
            .optional()?;
        if existiert.is_none() {
            return Err(AppError::NichtGefunden(format!("Darlehen ID {}", did)));
        }
    }

    let objekt_slug = if let Some(oid) = effektive_objekt_id {
        let bez: Option<String> = conn
            .query_row(
                "SELECT bezeichnung FROM objekte WHERE id = ?1",
                params![oid],
                |r| r.get(0),
            )
            .optional()?;
        match bez {
            Some(b) => normalisiere_ascii_slug(&b),
            None => return Err(AppError::NichtGefunden(format!("Objekt ID {}", oid))),
        }
    } else if let Some(did) = input.darlehen_id {
        format!("darlehen-{}", did)
    } else {
        "allgemein".to_string()
    };

    let mut titel = opt_text_trim(&input.titel).unwrap_or_else(|| {
        Path::new(orig_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(orig_name)
            .to_string()
    });
    if titel.trim().is_empty() {
        titel = orig_name.to_string();
    }

    // Fachliche Regeln: grundriss_original ist niemals für Inserate und niemals Titelbild
    let fuer_inserat = if kategorie == "grundriss_original" {
        false
    } else {
        input
            .fuer_inserat
            .unwrap_or(matches!(kategorie, "grundriss_inserat" | "foto"))
    };
    let ist_titelbild = if kategorie == "grundriss_original" || !ist_bild_mime(&mime_type) {
        false
    } else {
        input.ist_titelbild.unwrap_or(false)
    };

    let stem_raw = Path::new(orig_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("datei");
    let stem_slug = normalisiere_ascii_slug(stem_raw);
    let kat_slug = normalisiere_ascii_slug(kategorie);
    let ordner_rel = format!("medien/{}", objekt_slug);
    let ordner_voll = datenordner.join("medien").join(&objekt_slug);
    fs::create_dir_all(&ordner_voll)?;

    let basis_name = format!("{}_{}", kat_slug, stem_slug);
    let mut dateiname = format!("{}.{}", basis_name, ext);
    let mut ziel_pfad = ordner_voll.join(&dateiname);
    let mut zaehler = 2u32;
    while ziel_pfad.try_exists()?
        || (ext == "png" && entwurfsdateien(&ziel_pfad).iter().any(|p| p.exists()))
    {
        dateiname = format!("{}_{}.{}", basis_name, zaehler, ext);
        ziel_pfad = ordner_voll.join(&dateiname);
        zaehler += 1;
    }

    let datei_relativ = format!("{}/{}", ordner_rel, dateiname);
    let sha256 = sha256_bytes(&daten);
    let groesse_bytes = daten.len() as i64;

    let mut angelegt = Vec::new();
    let db_res: AppResult<Medium> = (|| {
        let tx = conn.transaction()?;
        let mut schreiben = |pfad: PathBuf, inhalt: &[u8]| -> AppResult<()> {
            let mut datei = fs::OpenOptions::new().write(true).create_new(true).open(&pfad)?;
            angelegt.push(pfad);
            datei.write_all(inhalt)?;
            Ok(())
        };
        schreiben(ziel_pfad.clone(), &daten)?;
        if let Some((json, svg)) = entwurf {
            let [plan, vektor] = entwurfsdateien(&ziel_pfad);
            schreiben(plan, json)?;
            schreiben(vektor, svg.as_bytes())?;
        }

        if ist_titelbild {
            titelbild_im_scope_zuruecksetzen(
                &tx,
                effektive_objekt_id,
                input.einheit_id,
                input.vertrag_id,
                input.darlehen_id,
                None,
            )?;
        }

        let naechste_sortierung: i32 = tx.query_row(
            "SELECT COALESCE(MAX(sortierung), 0) + 1 FROM medien
             WHERE objekt_id IS ?1
               AND einheit_id IS ?2
               AND darlehen_id IS ?3
               AND vertrag_id IS ?4",
            params![
                effektive_objekt_id,
                input.einheit_id,
                input.darlehen_id,
                input.vertrag_id
            ],
            |r| r.get(0),
        )?;

        tx.execute(
            "INSERT INTO medien (
                objekt_id, einheit_id, vertrag_id, darlehen_id, kategorie, titel,
                fuer_inserat, ist_titelbild, sortierung, gueltig_bis,
                datei_relativ, original_dateiname, mime_type, groesse_bytes, sha256
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                effektive_objekt_id,
                input.einheit_id,
                input.vertrag_id,
                input.darlehen_id,
                kategorie,
                titel,
                if fuer_inserat { 1 } else { 0 },
                if ist_titelbild { 1 } else { 0 },
                naechste_sortierung,
                gueltig_bis,
                &datei_relativ,
                orig_name,
                &mime_type,
                groesse_bytes,
                &sha256,
            ],
        )?;
        let id = tx.last_insert_rowid();
        let medium = medium_lesen(&tx, id)?;
        tx.commit()?;
        Ok(medium)
    })();

    if let Err(e) = db_res {
        for datei in angelegt {
            let _ = fs::remove_file(datei);
        }
        return Err(e);
    }
    db_res
}

pub fn medium_aktualisieren_db(
    conn: &mut Connection,
    id: i64,
    input: &MediumAktualisierenInput,
) -> AppResult<Medium> {
    let titel = input.titel.trim();
    if titel.is_empty() {
        return Err(AppError::Validierung(
            "Der Titel des Mediums darf nicht leer sein.".into(),
        ));
    }
    let kategorie = input.kategorie.trim();
    if !ist_gueltige_kategorie(kategorie) {
        return Err(AppError::Validierung(format!(
            "Ungültige Medien-Kategorie '{}'.",
            kategorie
        )));
    }
    let gueltig_bis = opt_text_trim(&input.gueltig_bis);
    if let Some(ref g) = gueltig_bis {
        parse_datum(g)?;
    }

    let aktuell = medium_lesen(conn, id)?;
    let fuer_inserat = if kategorie == "grundriss_original" {
        false
    } else {
        input.fuer_inserat
    };
    let ist_titelbild = if kategorie == "grundriss_original" || !ist_bild_mime(&aktuell.mime_type) {
        false
    } else {
        input.ist_titelbild
    };

    let tx = conn.transaction()?;
    if ist_titelbild {
        titelbild_im_scope_zuruecksetzen(
            &tx,
            aktuell.objekt_id,
            aktuell.einheit_id,
            aktuell.vertrag_id,
            aktuell.darlehen_id,
            Some(id),
        )?;
    }
    tx.execute(
        "UPDATE medien SET
            titel = ?1,
            kategorie = ?2,
            fuer_inserat = ?3,
            ist_titelbild = ?4,
            sortierung = ?5,
            gueltig_bis = ?6
         WHERE id = ?7",
        params![
            titel,
            kategorie,
            if fuer_inserat { 1 } else { 0 },
            if ist_titelbild { 1 } else { 0 },
            input.sortierung,
            gueltig_bis,
            id,
        ],
    )?;
    let aktualisiert = medium_lesen(&tx, id)?;
    tx.commit()?;
    Ok(aktualisiert)
}

pub fn medium_loeschen_db(conn: &Connection, datenordner: &Path, id: i64) -> AppResult<()> {
    let medium = medium_lesen(conn, id)?;
    let voll_pfad = aufloesen_sicherer_medien_pfad(datenordner, &medium.datei_relativ)?;
    conn.execute("DELETE FROM medien WHERE id = ?1", params![id])?;
    if voll_pfad.is_file() {
        fs::remove_file(&voll_pfad)?;
    }
    if medium.mime_type == "image/png" &&
        voll_pfad.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("grundriss_inserat_")) {
        for datei in entwurfsdateien(&voll_pfad) {
            if datei.is_file() {
                fs::remove_file(datei)?;
            }
        }
    }
    Ok(())
}

pub fn medium_datei_lesen_db(
    conn: &Connection,
    datenordner: &Path,
    id: i64,
) -> AppResult<MediumDateiInhalt> {
    let medium = medium_lesen(conn, id)?;
    let voll_pfad = aufloesen_sicherer_medien_pfad(datenordner, &medium.datei_relativ)?;
    if !voll_pfad.is_file() {
        return Err(AppError::NichtGefunden(format!(
            "Mediendatei nicht im Archiv gefunden: {}",
            medium.datei_relativ
        )));
    }
    let bytes = fs::read(&voll_pfad)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(MediumDateiInhalt {
        medium_id: medium.id,
        dateiname: medium.original_dateiname,
        mime_type: medium.mime_type,
        base64_daten: b64,
    })
}

// ============================================================================
// Tauri-Commands
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn medien_auflisten(
    state: State<'_, AppState>,
    objekt_id: Option<i64>,
    einheit_id: Option<i64>,
    vertrag_id: Option<i64>,
    darlehen_id: Option<i64>,
) -> AppResult<Vec<Medium>> {
    state.with_conn(|conn| {
        medien_auflisten_db(conn, objekt_id, einheit_id, vertrag_id, darlehen_id)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn medium_hinzufuegen(
    state: State<'_, AppState>,
    input: MediumHinzufuegenInput,
) -> AppResult<Medium> {
    let datenordner = state.datenordner()?;
    state.with_conn_mut(|conn| medium_hinzufuegen_db(conn, &datenordner, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn medium_aktualisieren(
    state: State<'_, AppState>,
    id: i64,
    input: MediumAktualisierenInput,
) -> AppResult<Medium> {
    state.with_conn_mut(|conn| medium_aktualisieren_db(conn, id, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn medium_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let datenordner = state.datenordner()?;
    state.with_conn(|conn| medium_loeschen_db(conn, &datenordner, id))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn medium_datei_lesen(
    state: State<'_, AppState>,
    id: i64,
) -> AppResult<MediumDateiInhalt> {
    let datenordner = state.datenordner()?;
    let medium = state.with_conn(|conn| medium_lesen(conn, id))?;
    tauri::async_runtime::spawn_blocking(move || {
        let voll_pfad = aufloesen_sicherer_medien_pfad(&datenordner, &medium.datei_relativ)?;
        if !voll_pfad.is_file() {
            return Err(AppError::NichtGefunden(format!(
                "Mediendatei nicht im Archiv gefunden: {}",
                medium.datei_relativ
            )));
        }
        let bytes = fs::read(&voll_pfad)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(MediumDateiInhalt {
            medium_id: medium.id,
            dateiname: medium.original_dateiname,
            mime_type: medium.mime_type,
            base64_daten: b64,
        })
    })
    .await
    .map_err(|e| AppError::Intern(format!("Hintergrund-Leseaufgabe fehlgeschlagen: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands_core::{bestand_pruefen_intern, bestand_zip_exportieren_intern};
    use crate::db::datenbank_oeffnen_und_migrieren;
    use tempfile::tempdir;
    use zip::ZipArchive;

    fn lege_test_objekt_und_einheiten_an(conn: &Connection) -> (i64, i64, i64) {
        conn.execute(
            "INSERT INTO objekte (bezeichnung) VALUES ('Lindenstraße 14')",
            [],
        )
        .unwrap();
        let oid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'EG links', 'vermietet', 7000)",
            params![oid],
        )
        .unwrap();
        let e1 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'OG rechts', 'leerstand', 6500)",
            params![oid],
        )
        .unwrap();
        let e2 = conn.last_insert_rowid();
        (oid, e1, e2)
    }

    #[test]
    fn import_sha256_grundriss_regeln_und_nicht_schreibgeschuetzt() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, e1, _) = lege_test_objekt_und_einheiten_an(&conn);

        let bild_bytes = b"\x89PNG\r\n\x1a\nTEST-BILD-INHALT";
        let quell_png = dir.path().join("alter_bauplan.png");
        fs::write(&quell_png, bild_bytes).unwrap();

        // grundriss_original muss fuer_inserat = false und ist_titelbild = false erzwingen
        let orig = medium_hinzufuegen_db(
            &mut conn,
            dir.path(),
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "grundriss_original".into(),
                titel: Some("Bauplan 1974".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(true),
                gueltig_bis: None,
                quell_pfad: Some(quell_png.to_string_lossy().to_string()),
                datei_base64: None,
                original_dateiname: "Alter Bauplan.png".into(),
                mime_type: Some("image/png".into()),
            },
        )
        .unwrap();

        assert!(!orig.fuer_inserat);
        assert!(!orig.ist_titelbild);
        assert_eq!(orig.sha256, sha256_bytes(bild_bytes));
        assert!(orig.datei_relativ.starts_with("medien/lindenstrasse-14/"));

        let pfad = aufloesen_sicherer_medien_pfad(dir.path(), &orig.datei_relativ).unwrap();
        assert!(pfad.is_file());
        assert!(!fs::metadata(&pfad).unwrap().permissions().readonly());

        let gelesen = medium_datei_lesen_db(&conn, dir.path(), orig.id).unwrap();
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(gelesen.base64_daten)
            .unwrap();
        assert_eq!(decoded, bild_bytes);
    }

    #[test]
    fn titelbild_exklusivitaet_im_scope_und_loeschen_entfernt_datei() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, e1, e2) = lege_test_objekt_und_einheiten_an(&conn);

        let b64 = base64::engine::general_purpose::STANDARD.encode(b"\xff\xd8\xff\xe0JPEG");

        let f1 = medium_hinzufuegen_db(
            &mut conn,
            dir.path(),
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Wohnzimmer".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(true),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64.clone()),
                original_dateiname: "wohnzimmer.jpg".into(),
                mime_type: Some("image/jpeg".into()),
            },
        )
        .unwrap();
        assert!(f1.ist_titelbild);

        // Zweites Foto für andere Einheit darf Titelbild von e1 nicht überschreiben
        let f_e2 = medium_hinzufuegen_db(
            &mut conn,
            dir.path(),
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e2),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("OG Küche".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(true),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64.clone()),
                original_dateiname: "kueche.jpg".into(),
                mime_type: Some("image/jpeg".into()),
            },
        )
        .unwrap();
        assert!(f_e2.ist_titelbild);
        assert!(medium_lesen(&conn, f1.id).unwrap().ist_titelbild);

        // Zweites Foto für dieselbe Einheit e1 als Titelbild -> f1 verliert Titelbild
        let f2 = medium_hinzufuegen_db(
            &mut conn,
            dir.path(),
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Balkon".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(true),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64),
                original_dateiname: "balkon.jpg".into(),
                mime_type: Some("image/jpeg".into()),
            },
        )
        .unwrap();
        assert!(f2.ist_titelbild);
        assert!(!medium_lesen(&conn, f1.id).unwrap().ist_titelbild);

        // Löschen entfernt DB-Zeile und physische Datei
        let f1_pfad = aufloesen_sicherer_medien_pfad(dir.path(), &f1.datei_relativ).unwrap();
        assert!(f1_pfad.is_file());
        medium_loeschen_db(&conn, dir.path(), f1.id).unwrap();
        assert!(!f1_pfad.exists());
        assert!(medium_lesen(&conn, f1.id).is_err());
    }

    #[test]
    fn lehnt_ungueltige_formate_uebergroesse_und_traversal_ab() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, _, _) = lege_test_objekt_und_einheiten_an(&conn);

        // Verbotenes Format (.exe / .svg), auch bei getarntem MIME-Type
        let err_exe = medium_hinzufuegen_db(
            &mut conn,
            dir.path(),
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: None,
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "sonstiges".into(),
                titel: Some("Programm".into()),
                fuer_inserat: None,
                ist_titelbild: None,
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(base64::engine::general_purpose::STANDARD.encode(b"MZ")),
                original_dateiname: "evil.exe".into(),
                mime_type: Some("image/png".into()),
            },
        );
        assert!(err_exe.is_err());

        // Path Traversal im Dateinamen
        let err_trav = medium_hinzufuegen_db(
            &mut conn,
            dir.path(),
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: None,
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: None,
                fuer_inserat: None,
                ist_titelbild: None,
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(base64::engine::general_purpose::STANDARD.encode(b"PNG")),
                original_dateiname: "../secret.png".into(),
                mime_type: Some("image/png".into()),
            },
        );
        assert!(err_trav.is_err());
        assert!(aufloesen_sicherer_medien_pfad(dir.path(), "medien/../geheim.png").is_err());
        assert!(aufloesen_sicherer_medien_pfad(dir.path(), "belege/test.png").is_err());

        // Übergröße > 25 MB
        let zu_gross = vec![0u8; MAX_MEDIUM_BYTES + 1];
        let b64_gross = base64::engine::general_purpose::STANDARD.encode(&zu_gross);
        let err_size = medium_hinzufuegen_db(
            &mut conn,
            dir.path(),
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: None,
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "energieausweis".into(),
                titel: Some("Zu groß".into()),
                fuer_inserat: None,
                ist_titelbild: None,
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64_gross),
                original_dateiname: "riesig.pdf".into(),
                mime_type: Some("application/pdf".into()),
            },
        );
        assert!(err_size.is_err());
    }

    #[test]
    fn zip_backup_und_integritaetspruefung_enthalten_medien() {
        let dir = tempdir().unwrap();
        let bestand_dir = dir.path().join("bestand");
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(&bestand_dir).unwrap();
        let (oid, _, _) = lege_test_objekt_und_einheiten_an(&conn);

        let pdf_b64 = base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.4 Energieausweis");
        let medium = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: None,
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "energieausweis".into(),
                titel: Some("Energieausweis 2024".into()),
                fuer_inserat: Some(false),
                ist_titelbild: Some(false),
                gueltig_bis: Some("2034-05-01".into()),
                quell_pfad: None,
                datei_base64: Some(pdf_b64),
                original_dateiname: "Energieausweis.pdf".into(),
                mime_type: Some("application/pdf".into()),
            },
        )
        .unwrap();

        // 1. Integritätsprüfung inkl. medien/ muss grün sein
        let pruef1 = bestand_pruefen_intern(&conn, &bestand_dir).unwrap();
        assert!(pruef1.alles_ok);
        assert_eq!(pruef1.medien_gesamt, 1);
        assert_eq!(pruef1.medien_ok, 1);

        // 2. ZIP-Backup muss Datei unter medien/... enthalten
        let zip_pfad = dir.path().join("backup-mit-medien.zip");
        let zip_erg = bestand_zip_exportieren_intern(&conn, &bestand_dir, &zip_pfad).unwrap();
        assert_eq!(zip_erg.anzahl_medien, 1);
        {
            let f = fs::File::open(&zip_pfad).unwrap();
            let mut archive = ZipArchive::new(f).unwrap();
            assert!(archive.by_name(&medium.datei_relativ).is_ok());
        }

        // 3. Manipulierte Mediendatei wird erkannt
        let voll = aufloesen_sicherer_medien_pfad(&bestand_dir, &medium.datei_relativ).unwrap();
        fs::write(&voll, b"MANIPULIERT").unwrap();
        let pruef2 = bestand_pruefen_intern(&conn, &bestand_dir).unwrap();
        assert!(!pruef2.alles_ok);
        assert_eq!(pruef2.geaenderte_medien, vec![medium.datei_relativ.clone()]);

        // 4. Fehlende Mediendatei wird erkannt
        fs::remove_file(&voll).unwrap();
        let pruef3 = bestand_pruefen_intern(&conn, &bestand_dir).unwrap();
        assert!(!pruef3.alles_ok);
        assert_eq!(pruef3.fehlende_medien, vec![medium.datei_relativ]);

        // 5. Fremde Objekt-/Einheit-Kombination und falsche Magic-Bytes ablehnen
        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Fremdhaus')", [])
            .unwrap();
        let fremd_oid = conn.last_insert_rowid();
        let (_, e1, _) = lege_test_objekt_und_einheiten_an(&conn);

        assert!(medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(fremd_oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Falscher FK".into()),
                fuer_inserat: None,
                ist_titelbild: None,
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(
                    base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nOK")
                ),
                original_dateiname: "ok.png".into(),
                mime_type: Some("image/png".into()),
            }
        )
        .is_err());

        assert!(medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: None,
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("HTML als PNG getarnt".into()),
                fuer_inserat: None,
                ist_titelbild: None,
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(
                    base64::engine::general_purpose::STANDARD.encode(b"<html><script>alert(1)</script></html>")
                ),
                original_dateiname: "fake.png".into(),
                mime_type: Some("image/png".into()),
            }
        )
        .is_err());
    }
}
