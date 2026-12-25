use std::collections::HashSet;
use std::fs;
use std::io::Cursor;
use std::path::Path;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ExtendedColorType, GenericImageView, ImageFormat};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::beleg_archiv::{endung_normalisieren, normalisiere_ascii_slug};
use crate::db::AppState;
use crate::error::{AppError, AppResult};
use crate::medien::{aufloesen_sicherer_medien_pfad, medium_lesen};

/// Maximale Kantenlänge (Breite oder Höhe) exportierter Inserats-Bilder in Pixeln.
pub const MAX_INSERAT_BILD_KANTENLAENGE: u32 = 2000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InseratExportInput {
    pub einheit_id: i64,
    pub ziel_ordner: String,
    pub inseratstext: String,
    pub medien_ids: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InseratExportErgebnis {
    pub export_ordner: String,
    pub text_datei: String,
    pub exportierte_medien: Vec<String>,
    pub uebersprungene_medien: usize,
}

fn verarbeite_und_schreibe_bild(
    quell_bytes: &[u8],
    ext: &str,
    ziel_pfad: &Path,
) -> AppResult<()> {
    let img = image::load_from_memory(quell_bytes).map_err(|e| {
        AppError::Validierung(format!("Bild konnte für den Export nicht dekodiert werden: {}", e))
    })?;

    let (breite, hoehe) = img.dimensions();
    let skaliert = if breite > MAX_INSERAT_BILD_KANTENLAENGE || hoehe > MAX_INSERAT_BILD_KANTENLAENGE
    {
        img.resize(
            MAX_INSERAT_BILD_KANTENLAENGE,
            MAX_INSERAT_BILD_KANTENLAENGE,
            FilterType::Lanczos3,
        )
    } else {
        img
    };

    let mut ausgabe = Cursor::new(Vec::new());
    match ext {
        "jpg" | "jpeg" => {
            let rgb = skaliert.to_rgb8();
            let mut encoder = JpegEncoder::new_with_quality(&mut ausgabe, 90);
            encoder
                .encode(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    ExtendedColorType::Rgb8,
                )
                .map_err(|e| {
                    AppError::Intern(format!("JPEG-Neuencoding beim Export fehlgeschlagen: {}", e))
                })?;
        }
        "png" => {
            skaliert
                .write_to(&mut ausgabe, ImageFormat::Png)
                .map_err(|e| {
                    AppError::Intern(format!("PNG-Neuencoding beim Export fehlgeschlagen: {}", e))
                })?;
        }
        "webp" => {
            skaliert
                .write_to(&mut ausgabe, ImageFormat::WebP)
                .map_err(|e| {
                    AppError::Intern(format!("WebP-Neuencoding beim Export fehlgeschlagen: {}", e))
                })?;
        }
        andere => {
            return Err(AppError::Validierung(format!(
                "Nicht unterstütztes Bildformat '{}' beim Inserats-Export.",
                andere
            )));
        }
    }

    fs::write(ziel_pfad, ausgabe.into_inner())?;
    Ok(())
}

/// Exportiert ein Inserats-Paket (Textdatei + bereinigte/skalierte Medien) in einen Zielordner.
pub fn inserat_paket_exportieren_db(
    conn: &Connection,
    datenordner: &Path,
    input: &InseratExportInput,
) -> AppResult<InseratExportErgebnis> {
    let ziel_basis_str = input.ziel_ordner.trim();
    if ziel_basis_str.is_empty() {
        return Err(AppError::Validierung(
            "Bitte einen gültigen Zielordner für das Inserats-Paket angeben.".into(),
        ));
    }
    let ziel_basis = Path::new(ziel_basis_str);
    if ziel_basis.exists() && !ziel_basis.is_dir() {
        return Err(AppError::Validierung(
            "Der angegebene Zielpfad ist kein Ordner.".into(),
        ));
    }

    let (objekt_id, einheit_bez, objekt_bez): (i64, String, String) = conn
        .query_row(
            "SELECT e.objekt_id, e.bezeichnung, o.bezeichnung
             FROM einheiten e
             JOIN objekte o ON o.id = e.objekt_id
             WHERE e.id = ?1",
            params![input.einheit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::NichtGefunden(format!("Einheit ID {}", input.einheit_id)))?;

    let objekt_slug = normalisiere_ascii_slug(&objekt_bez);
    let einheit_slug = normalisiere_ascii_slug(&einheit_bez);
    let ordner_name = format!("{}_{}_Inserat", objekt_slug, einheit_slug);
    let export_ordner = ziel_basis.join(ordner_name);
    fs::create_dir_all(&export_ordner)?;

    let text_pfad = export_ordner.join("inseratstext.txt");
    fs::write(&text_pfad, input.inseratstext.as_bytes())?;

    let mut exportierte_medien = Vec::new();
    let mut uebersprungene_medien: usize = 0;
    let mut laufende_nummer: usize = 0;
    let mut gesehene_ids = HashSet::new();

    for &medium_id in &input.medien_ids {
        if !gesehene_ids.insert(medium_id) {
            continue;
        }

        let medium = medium_lesen(conn, medium_id)?;
        let gehoert_zu_einheit = medium.einheit_id == Some(input.einheit_id);
        let gehoert_zu_objekt =
            medium.einheit_id.is_none() && medium.objekt_id == Some(objekt_id);
        if !gehoert_zu_einheit && !gehoert_zu_objekt {
            return Err(AppError::Validierung(format!(
                "Medium ID {} gehört nicht zur Einheit ID {} oder deren Objekt.",
                medium.id, input.einheit_id
            )));
        }

        if !medium.fuer_inserat || medium.kategorie == "grundriss_original" {
            uebersprungene_medien += 1;
            continue;
        }

        let quell_pfad = aufloesen_sicherer_medien_pfad(datenordner, &medium.datei_relativ)?;
        if !quell_pfad.is_file() {
            return Err(AppError::NichtGefunden(format!(
                "Mediendatei nicht im Archiv gefunden: {}",
                medium.datei_relativ
            )));
        }

        let ext = endung_normalisieren(&medium.datei_relativ, &medium.mime_type);
        let slug = if medium.ist_titelbild {
            "titelbild".to_string()
        } else {
            normalisiere_ascii_slug(&medium.titel)
        };

        laufende_nummer += 1;
        let ziel_dateiname = format!("{:02}_{}.{}", laufende_nummer, slug, ext);
        let ziel_pfad = export_ordner.join(&ziel_dateiname);

        match ext.as_str() {
            "jpg" | "jpeg" | "png" | "webp" => {
                let bytes = fs::read(&quell_pfad)?;
                verarbeite_und_schreibe_bild(&bytes, &ext, &ziel_pfad)?;
            }
            "pdf" => {
                fs::copy(&quell_pfad, &ziel_pfad)?;
            }
            andere => {
                return Err(AppError::Validierung(format!(
                    "Dateityp '{}' wird beim Inserats-Export nicht unterstützt.",
                    andere
                )));
            }
        }

        exportierte_medien.push(ziel_pfad.to_string_lossy().to_string());
    }

    Ok(InseratExportErgebnis {
        export_ordner: export_ordner.to_string_lossy().to_string(),
        text_datei: text_pfad.to_string_lossy().to_string(),
        exportierte_medien,
        uebersprungene_medien,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn inserat_paket_exportieren(
    state: State<'_, AppState>,
    input: InseratExportInput,
) -> AppResult<InseratExportErgebnis> {
    let datenordner = state.datenordner()?;
    state.with_conn(|conn| inserat_paket_exportieren_db(conn, &datenordner, &input))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use crate::medien::medium_hinzufuegen_db;
    use crate::models::MediumHinzufuegenInput;
    use base64::Engine;
    use image::{ImageBuffer, Rgb};
    use tempfile::tempdir;

    fn lege_test_objekt_und_einheiten_an(conn: &Connection) -> (i64, i64, i64) {
        conn.execute(
            "INSERT INTO objekte (bezeichnung) VALUES ('Lindenstraße 14')",
            [],
        )
        .unwrap();
        let oid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, '1. OG links', 'leerstand', 7250)",
            params![oid],
        )
        .unwrap();
        let e1 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'EG rechts', 'vermietet', 6500)",
            params![oid],
        )
        .unwrap();
        let e2 = conn.last_insert_rowid();
        (oid, e1, e2)
    }

    fn erzeuge_test_jpeg_mit_exif(breite: u32, hoehe: u32, exif_nutzlast: &[u8]) -> Vec<u8> {
        let img = ImageBuffer::from_fn(breite, hoehe, |x, y| {
            Rgb([
                ((x * 7) % 256) as u8,
                ((y * 13) % 256) as u8,
                ((x + y) % 256) as u8,
            ])
        });
        let mut roh = Vec::new();
        JpegEncoder::new_with_quality(&mut roh, 85)
            .encode(img.as_raw(), breite, hoehe, ExtendedColorType::Rgb8)
            .unwrap();

        // Nach SOI (FF D8) ein künstliches APP1/EXIF-Segment einfügen
        assert_eq!(&roh[0..2], &[0xFF, 0xD8]);
        let mut payload = b"Exif\0\0".to_vec();
        payload.extend_from_slice(exif_nutzlast);
        let seg_len = (payload.len() + 2) as u16;

        let mut mit_exif = Vec::with_capacity(roh.len() + payload.len() + 4);
        mit_exif.extend_from_slice(&roh[0..2]);
        mit_exif.push(0xFF);
        mit_exif.push(0xE1); // APP1
        mit_exif.extend_from_slice(&seg_len.to_be_bytes());
        mit_exif.extend_from_slice(&payload);
        mit_exif.extend_from_slice(&roh[2..]);
        mit_exif
    }

    fn erzeuge_test_bild_bytes(breite: u32, hoehe: u32, format: ImageFormat) -> Vec<u8> {
        let img = ImageBuffer::from_fn(breite, hoehe, |x, y| {
            Rgb([((x * 3) % 256) as u8, ((y * 5) % 256) as u8, 120])
        });
        let dyn_img = image::DynamicImage::ImageRgb8(img);
        let mut buf = Cursor::new(Vec::new());
        dyn_img.write_to(&mut buf, format).unwrap();
        buf.into_inner()
    }

    #[test]
    fn export_erstellt_ordnerstruktur_nummerierung_und_pdf_kopie() {
        let dir = tempdir().unwrap();
        let bestand_dir = dir.path().join("bestand");
        let export_ziel = dir.path().join("export");
        fs::create_dir_all(&export_ziel).unwrap();

        let (mut conn, _) = datenbank_oeffnen_und_migrieren(&bestand_dir).unwrap();
        let (oid, e1, _) = lege_test_objekt_und_einheiten_an(&conn);

        let jpg_bytes = erzeuge_test_bild_bytes(800, 600, ImageFormat::Jpeg);
        let png_bytes = erzeuge_test_bild_bytes(640, 480, ImageFormat::Png);
        let webp_bytes = erzeuge_test_bild_bytes(500, 400, ImageFormat::WebP);
        let pdf_bytes = b"%PDF-1.4 Energieausweis Rohdaten".to_vec();

        let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);

        let m_titel = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Wohnzimmer Süd".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(true),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64(&jpg_bytes)),
                original_dateiname: "wohnzimmer.jpg".into(),
                mime_type: Some("image/jpeg".into()),
            },
        )
        .unwrap();

        let m_grundriss = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "grundriss_inserat".into(),
                titel: Some("Grundriss schön".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(false),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64(&png_bytes)),
                original_dateiname: "grundriss.png".into(),
                mime_type: Some("image/png".into()),
            },
        )
        .unwrap();

        let m_balkon = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Balkon".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(false),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64(&webp_bytes)),
                original_dateiname: "balkon.webp".into(),
                mime_type: Some("image/webp".into()),
            },
        )
        .unwrap();

        // Objekt-Medium (einheit_id IS NULL) als PDF für Inserat freigegeben
        let m_energie = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: None,
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "energieausweis".into(),
                titel: Some("Energieausweis 2024".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(false),
                gueltig_bis: Some("2034-05-01".into()),
                quell_pfad: None,
                datei_base64: Some(b64(&pdf_bytes)),
                original_dateiname: "energieausweis.pdf".into(),
                mime_type: Some("application/pdf".into()),
            },
        )
        .unwrap();

        let inserat_text = "Ruhige 3-Zimmer-Wohnung mit Balkon.\nKeine Makleranfragen.";
        let erg = inserat_paket_exportieren_db(
            &conn,
            &bestand_dir,
            &InseratExportInput {
                einheit_id: e1,
                ziel_ordner: export_ziel.to_string_lossy().to_string(),
                inseratstext: inserat_text.into(),
                medien_ids: vec![m_titel.id, m_grundriss.id, m_balkon.id, m_energie.id],
            },
        )
        .unwrap();

        let erwarteter_ordner = export_ziel.join("lindenstrasse-14_1-og-links_Inserat");
        assert_eq!(Path::new(&erg.export_ordner), erwarteter_ordner);
        assert!(erwarteter_ordner.is_dir());

        let text_inhalt = fs::read_to_string(&erg.text_datei).unwrap();
        assert_eq!(text_inhalt, inserat_text);
        assert_eq!(erg.uebersprungene_medien, 0);
        assert_eq!(erg.exportierte_medien.len(), 4);

        assert_eq!(
            Path::new(&erg.exportierte_medien[0])
                .file_name()
                .unwrap()
                .to_str()
                .unwrap(),
            "01_titelbild.jpg"
        );
        assert_eq!(
            Path::new(&erg.exportierte_medien[1])
                .file_name()
                .unwrap()
                .to_str()
                .unwrap(),
            "02_grundriss-schoen.png"
        );
        assert_eq!(
            Path::new(&erg.exportierte_medien[2])
                .file_name()
                .unwrap()
                .to_str()
                .unwrap(),
            "03_balkon.webp"
        );
        assert_eq!(
            Path::new(&erg.exportierte_medien[3])
                .file_name()
                .unwrap()
                .to_str()
                .unwrap(),
            "04_energieausweis-2024.pdf"
        );

        // PDF muss byte-identisch kopiert worden sein
        let kopiertes_pdf = fs::read(&erg.exportierte_medien[3]).unwrap();
        assert_eq!(kopiertes_pdf, pdf_bytes);
    }

    #[test]
    fn export_skaliert_bilder_ueber_2000px_und_entfernt_exif_metadaten() {
        let dir = tempdir().unwrap();
        let bestand_dir = dir.path().join("bestand");
        let export_ziel = dir.path().join("export");
        fs::create_dir_all(&export_ziel).unwrap();

        let (mut conn, _) = datenbank_oeffnen_und_migrieren(&bestand_dir).unwrap();
        let (oid, e1, _) = lege_test_objekt_und_einheiten_an(&conn);

        let exif_marker = b"GEHEIME-GPS-KOORDINATEN-52.5200N-13.4050E";
        let grosses_jpeg_mit_exif = erzeuge_test_jpeg_mit_exif(2600, 1300, exif_marker);
        assert!(grosses_jpeg_mit_exif
            .windows(exif_marker.len())
            .any(|w| w == exif_marker));

        let m = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Kamera Foto".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(false),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(
                    base64::engine::general_purpose::STANDARD.encode(&grosses_jpeg_mit_exif),
                ),
                original_dateiname: "kamera.jpg".into(),
                mime_type: Some("image/jpeg".into()),
            },
        )
        .unwrap();

        let erg = inserat_paket_exportieren_db(
            &conn,
            &bestand_dir,
            &InseratExportInput {
                einheit_id: e1,
                ziel_ordner: export_ziel.to_string_lossy().to_string(),
                inseratstext: "Test".into(),
                medien_ids: vec![m.id],
            },
        )
        .unwrap();

        assert_eq!(erg.exportierte_medien.len(), 1);
        let export_bytes = fs::read(&erg.exportierte_medien[0]).unwrap();

        // EXIF/GPS-Bytes und APP1-Header dürfen in der Ausgabe nicht mehr vorkommen
        assert!(!export_bytes
            .windows(exif_marker.len())
            .any(|w| w == exif_marker));
        assert!(!export_bytes.windows(6).any(|w| w == b"Exif\0\0"));

        // Dimensionen müssen proportional auf max. 2000 px skaliert worden sein (2600x1300 -> 2000x1000)
        let dekodiert = image::load_from_memory(&export_bytes).unwrap();
        let (w, h) = dekodiert.dimensions();
        assert!(w <= 2000 && h <= 2000);
        assert_eq!((w, h), (2000, 1000));
    }

    #[test]
    fn export_schliesst_nicht_freigegebene_und_grundriss_original_aus_und_prueft_zugehoerigkeit() {
        let dir = tempdir().unwrap();
        let bestand_dir = dir.path().join("bestand");
        let export_ziel = dir.path().join("export");
        fs::create_dir_all(&export_ziel).unwrap();

        let (mut conn, _) = datenbank_oeffnen_und_migrieren(&bestand_dir).unwrap();
        let (oid, e1, e2) = lege_test_objekt_und_einheiten_an(&conn);

        let png_bytes = erzeuge_test_bild_bytes(400, 300, ImageFormat::Png);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);

        let m_gesperrt = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Internes Foto".into()),
                fuer_inserat: Some(false),
                ist_titelbild: Some(false),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64.clone()),
                original_dateiname: "intern.png".into(),
                mime_type: Some("image/png".into()),
            },
        )
        .unwrap();

        // Selbst wenn DB-Flag manipulativ auf fuer_inserat = 1 stehen würde, muss grundriss_original blockiert werden
        let m_orig = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "grundriss_original".into(),
                titel: Some("Bauplan Original".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(false),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64.clone()),
                original_dateiname: "bauplan.png".into(),
                mime_type: Some("image/png".into()),
            },
        )
        .unwrap();
        conn.execute(
            "UPDATE medien SET fuer_inserat = 1 WHERE id = ?1",
            params![m_orig.id],
        )
        .unwrap();

        let m_ok = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e1),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Küche".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(false),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64.clone()),
                original_dateiname: "kueche.png".into(),
                mime_type: Some("image/png".into()),
            },
        )
        .unwrap();

        let m_fremde_einheit = medium_hinzufuegen_db(
            &mut conn,
            &bestand_dir,
            &MediumHinzufuegenInput {
                objekt_id: Some(oid),
                einheit_id: Some(e2),
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".into(),
                titel: Some("Fremd".into()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(false),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(b64),
                original_dateiname: "fremd.png".into(),
                mime_type: Some("image/png".into()),
            },
        )
        .unwrap();

        let erg = inserat_paket_exportieren_db(
            &conn,
            &bestand_dir,
            &InseratExportInput {
                einheit_id: e1,
                ziel_ordner: export_ziel.to_string_lossy().to_string(),
                inseratstext: "Nur freigegebene Medien".into(),
                medien_ids: vec![m_gesperrt.id, m_orig.id, m_ok.id],
            },
        )
        .unwrap();

        assert_eq!(erg.uebersprungene_medien, 2);
        assert_eq!(erg.exportierte_medien.len(), 1);
        assert_eq!(
            Path::new(&erg.exportierte_medien[0])
                .file_name()
                .unwrap()
                .to_str()
                .unwrap(),
            "01_kueche.png"
        );

        // Medium einer anderen Einheit wird abgelehnt
        let err_fremd = inserat_paket_exportieren_db(
            &conn,
            &bestand_dir,
            &InseratExportInput {
                einheit_id: e1,
                ziel_ordner: export_ziel.to_string_lossy().to_string(),
                inseratstext: "Test".into(),
                medien_ids: vec![m_fremde_einheit.id],
            },
        );
        assert!(matches!(err_fremd, Err(AppError::Validierung(_))));
    }
}
