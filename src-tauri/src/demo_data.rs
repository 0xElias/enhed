use std::io::Cursor;
use std::path::Path;

use base64::Engine;
use chrono::{Datelike, Duration, Local, NaiveDate};
use image::{DynamicImage, ImageBuffer, ImageFormat, Rgb};
use rusqlite::{params, Connection, Transaction};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::medien::medium_hinzufuegen_db;
use crate::grundriss_renderer::{entwurf_speichern_db, GrundrissEntwurfInput};
use crate::mietkonto::{anteilig_cent, tage_im_monat};
use crate::models::MediumHinzufuegenInput;

fn demo_duplikat_hash(
    buchungstag: &str,
    betrag_cent: i64,
    iban: &str,
    verwendungszweck: &str,
    laufnr: u32,
) -> String {
    let schluessel = format!(
        "{}|{}|{}|{}|{}",
        buchungstag.trim(),
        betrag_cent,
        iban.replace(' ', "").to_uppercase(),
        verwendungszweck.trim().to_lowercase(),
        laufnr
    );
    let mut hasher = Sha256::new();
    hasher.update(schluessel.as_bytes());
    hex::encode(hasher.finalize())
}

/// Erkennt anhand des letzten Pfadbestandteils (case-insensitive), ob es sich um einen
/// Enhed-Beispielordner handelt (`beispiel`, `enhed-beispiel` oder `beispiel-<ziffern>`).
pub fn ist_beispiel_datenordner(pfad: &Path) -> bool {
    let Some(name_os) = pfad.file_name() else {
        return false;
    };
    let name = name_os.to_string_lossy().trim().to_ascii_lowercase();
    if name == "beispiel" || name == "enhed-beispiel" {
        return true;
    }
    if let Some(suffix) = name.strip_prefix("beispiel-") {
        return !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit());
    }
    false
}

fn monatsende_nach_monaten(basis: NaiveDate, monate: u32) -> String {
    let gesamt_monate = (basis.year() * 12 + (basis.month() as i32 - 1)) + monate as i32;
    let ziel_jahr = gesamt_monate.div_euclid(12);
    let ziel_monat = (gesamt_monate.rem_euclid(12) + 1) as u32;
    let tag = tage_im_monat(ziel_jahr, ziel_monat);
    format!("{:04}-{:02}-{:02}", ziel_jahr, ziel_monat, tag)
}

#[allow(clippy::too_many_arguments)]
fn mietzahlung_einfuegen(
    tx: &Transaction<'_>,
    objekt_id: i64,
    einheit_id: i64,
    vertrag_id: i64,
    mietername: &str,
    jahr: i32,
    monat: u32,
    zahlungs_tag: u32,
    betrag_cent: i64,
) -> AppResult<()> {
    let bis_tag = tage_im_monat(jahr, monat);
    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus,
            aussteller, beschreibung, zahlungsdatum,
            leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent
         ) VALUES (?1, ?2, ?3, 'miete_ist', 'bezahlt', ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            objekt_id,
            einheit_id,
            vertrag_id,
            mietername,
            format!("Miete {:02}/{:04}", monat, jahr),
            format!("{:04}-{:02}-{:02}", jahr, monat, zahlungs_tag),
            format!("{:04}-{:02}-01", jahr, monat),
            format!("{:04}-{:02}-{:02}", jahr, monat, bis_tag),
            betrag_cent
        ],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn ausgabe_einfuegen(
    tx: &Transaction<'_>,
    objekt_id: i64,
    einheit_id: Option<i64>,
    zahlungsstatus: &str,
    kostenart: &str,
    aussteller: &str,
    empfaenger_iban: &str,
    verwendungszweck: &str,
    beschreibung: &str,
    zahlungsdatum: Option<&str>,
    lz_von: &str,
    lz_bis: &str,
    betrag_brutto_cent: i64,
    lohnanteil_35a_cent: i64,
) -> AppResult<()> {
    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, einheit_id, buchungsart, zahlungsstatus, kostenart,
            aussteller, empfaenger_iban, verwendungszweck, beschreibung,
            zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis,
            betrag_brutto_cent, lohnanteil_35a_cent
         ) VALUES (?1, ?2, 'ausgabe', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            objekt_id,
            einheit_id,
            zahlungsstatus,
            kostenart,
            aussteller,
            empfaenger_iban,
            verwendungszweck,
            beschreibung,
            zahlungsdatum,
            lz_von,
            lz_bis,
            betrag_brutto_cent,
            lohnanteil_35a_cent,
        ],
    )?;
    Ok(())
}

fn quartals_daten(jahr: i32, quartal: u32) -> (&'static str, String, String, String) {
    match quartal {
        1 => (
            "Q1",
            format!("{:04}-02-15", jahr),
            format!("{:04}-01-01", jahr),
            format!("{:04}-03-31", jahr),
        ),
        2 => (
            "Q2",
            format!("{:04}-05-15", jahr),
            format!("{:04}-04-01", jahr),
            format!("{:04}-06-30", jahr),
        ),
        3 => (
            "Q3",
            format!("{:04}-08-15", jahr),
            format!("{:04}-07-01", jahr),
            format!("{:04}-09-30", jahr),
        ),
        _ => (
            "Q4",
            format!("{:04}-11-15", jahr),
            format!("{:04}-10-01", jahr),
            format!("{:04}-12-31", jahr),
        ),
    }
}

#[allow(clippy::too_many_arguments)]
fn grundsteuer_quartale_einfuegen(
    tx: &Transaction<'_>,
    objekt_id: i64,
    jahr: i32,
    quartale: &[u32],
    aussteller: &str,
    iban: &str,
    aktenzeichen: &str,
    betrag_cent: i64,
) -> AppResult<()> {
    for &q in quartale {
        let (label, z_dat, lz_von, lz_bis) = quartals_daten(jahr, q);
        ausgabe_einfuegen(
            tx,
            objekt_id,
            None,
            "bezahlt",
            "grundsteuer",
            aussteller,
            iban,
            &format!("{}-{}-{}", aktenzeichen, jahr, label),
            &format!("Grundsteuer B {} {}", label, jahr),
            Some(&z_dat),
            &lz_von,
            &lz_bis,
            betrag_cent,
            0,
        )?;
    }
    Ok(())
}

fn zahlungstag_fuer_monat(heute: NaiveDate, jahr: i32, monat: u32, wunschtag: u32) -> u32 {
    if jahr == heute.year() && monat == heute.month() {
        heute.day().min(wunschtag).max(1)
    } else {
        wunschtag.min(tage_im_monat(jahr, monat))
    }
}

fn erzeuge_grundriss_png_base64() -> AppResult<String> {
    let breite = 600u32;
    let hoehe = 420u32;
    let hintergrund = Rgb([246u8, 245u8, 241u8]);
    let wand = Rgb([34u8, 40u8, 36u8]);
    let raum_wohn = Rgb([237u8, 234u8, 226u8]);
    let raum_bad = Rgb([225u8, 234u8, 230u8]);
    let fenster = Rgb([152u8, 186u8, 204u8]);
    let linie_dezent = Rgb([184u8, 180u8, 170u8]);

    let img = ImageBuffer::from_fn(breite, hoehe, |x, y| {
        let xi = x as i32;
        let yi = y as i32;

        // Äußere Gebäudekontur (50..550 x 40..380)
        if !(50..=550).contains(&xi) || !(40..=380).contains(&yi) {
            return hintergrund;
        }
        // Außenwände (8 px)
        let auf_aussenwand = !(58..=542).contains(&xi) || !(48..=372).contains(&yi);
        if auf_aussenwand {
            // Fensteröffnungen oben und unten
            if (yi <= 48 && ((120..=210).contains(&xi) || (370..=470).contains(&xi)))
                || (yi >= 372 && (110..=230).contains(&xi))
            {
                return fenster;
            }
            return wand;
        }

        // Innenwände (vertikale Trennung bei x=310, horizontale bei y=210)
        let vert_wand = (307..=313).contains(&xi) && !(240..=285).contains(&yi);
        let horiz_wand_rechts = (207..=213).contains(&yi) && xi >= 310 && !(360..=400).contains(&xi);
        let horiz_wand_links = (237..=243).contains(&yi) && xi <= 310 && !(185..=230).contains(&xi);
        if vert_wand || horiz_wand_rechts || horiz_wand_links {
            return wand;
        }

        // Raumfüllungen und subtiles Fliesen-/Parkettraster
        if xi > 313 && yi > 213 {
            if x % 24 == 0 || y % 24 == 0 {
                return linie_dezent;
            }
            return raum_bad;
        }
        if xi < 307 && yi < 237 && y % 28 == 0 {
            return linie_dezent;
        }
        raum_wohn
    });

    let mut buf = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(img)
        .write_to(&mut buf, ImageFormat::Png)
        .map_err(|e| AppError::Intern(format!("Grundriss-PNG konnte nicht erzeugt werden: {}", e)))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(buf.into_inner()))
}

fn erzeuge_aussenansicht_png_base64() -> AppResult<String> {
    let breite = 640u32;
    let hoehe = 420u32;
    let dach = Rgb([118u8, 68u8, 54u8]);
    let fassade_hell = Rgb([239u8, 236u8, 230u8]);
    let fassade_schatten = Rgb([225u8, 221u8, 212u8]);
    let fenster_glas = Rgb([176u8, 206u8, 222u8]);
    let rahmen = Rgb([252u8, 252u8, 250u8]);
    let tuer_gruen = Rgb([26u8, 77u8, 46u8]);
    let rasen = Rgb([52u8, 112u8, 72u8]);
    let weg = Rgb([205u8, 200u8, 190u8]);

    let img = ImageBuffer::from_fn(breite, hoehe, |x, y| {
        let xi = x as i32;
        let yi = y as i32;

        // Vorgarten / Rasen ab y = 340
        if yi >= 340 {
            if (296..=344).contains(&xi) {
                return weg;
            }
            if xi % 18 == 0 && yi < 354 {
                return tuer_gruen;
            }
            return rasen;
        }

        // Satteldach (y = 70..160, x = 130..510)
        if (70..160).contains(&yi) {
            let abstand_first = 160 - yi;
            let links = 130 + abstand_first * 2;
            let rechts = 510 - abstand_first * 2;
            if xi >= links && xi <= rechts {
                return dach;
            }
        }

        // Fassade (x = 150..490, y = 160..340)
        if (150..=490).contains(&xi) && (160..340).contains(&yi) {
            // Eingangstür EG Mitte
            if (298..=342).contains(&xi) && (262..340).contains(&yi) {
                if xi <= 301 || xi >= 339 || yi <= 265 {
                    return rahmen;
                }
                return tuer_gruen;
            }

            // 4 symmetrische Fensterpaare (OG und EG)
            let fenster_box = ((188..=244).contains(&xi) || (396..=452).contains(&xi))
                && ((184..=232).contains(&yi) || (264..=312).contains(&yi))
                || ((292..=348).contains(&xi) && (184..=232).contains(&yi));

            if fenster_box {
                let ist_rahmen = xi == 188
                    || xi == 244
                    || xi == 396
                    || xi == 452
                    || xi == 292
                    || xi == 348
                    || xi == 216
                    || xi == 424
                    || xi == 320
                    || yi == 184
                    || yi == 232
                    || yi == 264
                    || yi == 312;
                return if ist_rahmen { rahmen } else { fenster_glas };
            }

            return if xi > 445 {
                fassade_schatten
            } else {
                fassade_hell
            };
        }

        // Heller Tageslicht-Himmel (reine Integer-Interpolation)
        let r = (212 + (yi * 28) / 340).min(244) as u8;
        let g = (228 + (yi * 18) / 340).min(248) as u8;
        let b = (242 + (yi * 8) / 340).min(252) as u8;
        Rgb([r, g, b])
    });

    let mut buf = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(img)
        .write_to(&mut buf, ImageFormat::Png)
        .map_err(|e| AppError::Intern(format!("Außenansicht-PNG konnte nicht erzeugt werden: {}", e)))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(buf.into_inner()))
}

fn finde_objekt_id(objekte: &[(i64, String)], bezeichnung: &str) -> AppResult<i64> {
    objekte
        .iter()
        .find(|(_, bez)| bez.trim().eq_ignore_ascii_case(bezeichnung))
        .or_else(|| objekte.first())
        .map(|(id, _)| *id)
        .ok_or_else(|| AppError::Intern("Keine Objekte im Bestand vorhanden.".into()))
}

fn finde_einheit_id_fuer_objekt(
    conn: &Connection,
    objekt_id: i64,
    bevorzugte_teilzeichenkette: &str,
) -> AppResult<Option<i64>> {
    let mut stmt = conn.prepare(
        "SELECT id, bezeichnung FROM einheiten WHERE objekt_id = ?1 ORDER BY id ASC",
    )?;
    let einheiten: Vec<(i64, String)> = stmt
        .query_map(params![objekt_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    if einheiten.is_empty() {
        return Ok(None);
    }
    let such = bevorzugte_teilzeichenkette.to_ascii_lowercase();
    let treffer = einheiten
        .iter()
        .find(|(_, bez)| bez.to_ascii_lowercase().contains(&such))
        .or_else(|| einheiten.first())
        .map(|(id, _)| *id);
    Ok(treffer)
}

#[allow(clippy::too_many_arguments)]
fn zaehler_mit_staenden_einfuegen(
    tx: &Transaction<'_>,
    objekt_id: i64,
    einheit_id: Option<i64>,
    art: &str,
    zaehlernummer: &str,
    bezeichnung: &str,
    einheit_label: &str,
    eichfrist_bis: Option<&str>,
    staende: &[(&str, i64, &str)],
) -> AppResult<()> {
    tx.execute(
        "INSERT INTO zaehler (
            objekt_id, einheit_id, art, zaehlernummer, bezeichnung,
            einheit_label, eichfrist_bis, aktiv
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)",
        params![
            objekt_id,
            einheit_id,
            art,
            zaehlernummer,
            bezeichnung,
            einheit_label,
            eichfrist_bis,
        ],
    )?;
    let zaehler_id = tx.last_insert_rowid();
    for (datum, stand_tausendstel, anlass) in staende {
        tx.execute(
            "INSERT INTO zaehlerstaende (zaehler_id, datum, stand_tausendstel, anlass)
             VALUES (?1, ?2, ?3, ?4)",
            params![zaehler_id, datum, stand_tausendstel, anlass],
        )?;
    }
    Ok(())
}

/// Ergänzt idempotent fehlende Stufe-2-Beispieldaten (Finanzierungen, Zähler,
/// NK-Abrechnungen, Medien/Grundrisse sowie Vorjahres-Ausgaben für den
/// Vollständigkeitsvergleich) in einem frischen oder älteren Beispielordner.
pub fn beispielbestand_ergaenzen_wenn_noetig(
    conn: &mut Connection,
    datenordner: &Path,
) -> AppResult<()> {
    let mut objekte_stmt = conn.prepare("SELECT id, bezeichnung FROM objekte ORDER BY id ASC")?;
    let objekte: Vec<(i64, String)> = objekte_stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(objekte_stmt);

    if objekte.is_empty() {
        return Ok(());
    }

    let heute = Local::now().date_naive();
    let jahr = heute.year();
    let vorjahr = jahr - 1;

    let linden_id = finde_objekt_id(&objekte, "Lindenstraße 14")?;
    let sonnen_id = finde_objekt_id(&objekte, "Sonnenhang 5")?;
    // Ältere Beispiele haben eine andere Anschrift. Das Studio identifiziert
    // das Haus auch dort, ohne gespeicherte Adressen zu ändern.
    let muster_id = match conn.query_row(
        "SELECT objekt_id FROM einheiten WHERE bezeichnung = 'DG – Studio'
         AND wohnflaeche_hundertstel = 4200 ORDER BY id LIMIT 1",
        [],
        |row| row.get::<_, i64>(0),
    ) {
        Ok(id) => id,
        Err(rusqlite::Error::QueryReturnedNoRows) => finde_objekt_id(&objekte, "Musterweg 12")?,
        Err(err) => return Err(err.into()),
    };
    let garten_id = finde_objekt_id(&objekte, "Gartenweg 8")?;

    let linden_eg = finde_einheit_id_fuer_objekt(conn, linden_id, "EG")?;
    let linden_og = finde_einheit_id_fuer_objekt(conn, linden_id, "OG")?;
    let linden_dg = finde_einheit_id_fuer_objekt(conn, linden_id, "DG")?;
    let sonnen_eg = finde_einheit_id_fuer_objekt(conn, sonnen_id, "EG")?;
    let sonnen_og = finde_einheit_id_fuer_objekt(conn, sonnen_id, "OG")?;

    let stichtag_vorjahr = format!("{:04}-12-31", vorjahr);
    let zb_auslaufend = if jahr == 2026 {
        "2027-07-31".to_string()
    } else {
        monatsende_nach_monaten(heute, 7)
    };

    {
        let tx = conn.transaction()?;

        // 1. Finanzierungen (4 realistische Darlehen in Cent & Basispunkten)
        let anzahl_darlehen: i64 =
            tx.query_row("SELECT COUNT(*) FROM darlehen", [], |r| r.get(0))?;
        if anzahl_darlehen == 0 {
            tx.execute(
                "INSERT INTO darlehen (
                    bezeichnung, bank, darlehensnummer, typ,
                    ursprungsbetrag_cent, zinssatz_bp, rate_cent, zahlungsrhythmus,
                    stichtag, restschuld_stichtag_cent, zinsbindung_ende,
                    sondertilgung_jahr_cent, verwendungszweck, status, notizen
                 ) VALUES (?1, ?2, ?3, 'annuitaet', 32000000, 245, 132000, 'monatlich',
                           ?4, 25400000, ?5, 0, 'Kaufpreis-Finanzierung Dreifamilienhaus', 'aktiv', 'Abschlussjahr 2019')",
                params![
                    "Hauptdarlehen Lindenstraße 14",
                    "Sparkasse Allgäu",
                    "SPA-2019-88412",
                    &stichtag_vorjahr,
                    format!("{:04}-05-31", jahr + 3),
                ],
            )?;
            let d1 = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO darlehen_objekte (darlehen_id, objekt_id, anteil_prozent) VALUES (?1, ?2, 100)",
                params![d1, linden_id],
            )?;
            tx.execute(
                "INSERT INTO darlehen_staende (darlehen_id, stichtag, restschuld_cent, zinsen_jahr_cent, tilgung_jahr_cent, notiz)
                 VALUES (?1, ?2, 25400000, 640000, 944000, 'Jahreskontoauszug bestätigt')",
                params![d1, &stichtag_vorjahr],
            )?;

            tx.execute(
                "INSERT INTO darlehen (
                    bezeichnung, bank, darlehensnummer, typ,
                    ursprungsbetrag_cent, zinssatz_bp, rate_cent, zahlungsrhythmus,
                    stichtag, restschuld_stichtag_cent, zinsbindung_ende,
                    sondertilgung_jahr_cent, verwendungszweck, status, notizen
                 ) VALUES (?1, ?2, ?3, 'annuitaet', 24000000, 185, 97000, 'monatlich',
                           ?4, 18600000, ?5, 0, 'Erwerb Zweifamilienhaus Kempten', 'aktiv', 'Anschlussfinanzierung prüfen')",
                params![
                    "Darlehen Sonnenhang 5",
                    "VR Bank Augsburg-Ostallgäu",
                    "VRB-2017-33104",
                    &stichtag_vorjahr,
                    &zb_auslaufend,
                ],
            )?;
            let d2 = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO darlehen_objekte (darlehen_id, objekt_id, anteil_prozent) VALUES (?1, ?2, 100)",
                params![d2, sonnen_id],
            )?;

            tx.execute(
                "INSERT INTO darlehen (
                    bezeichnung, bank, darlehensnummer, typ,
                    ursprungsbetrag_cent, zinssatz_bp, rate_cent, zahlungsrhythmus,
                    stichtag, restschuld_stichtag_cent, zinsbindung_ende,
                    sondertilgung_jahr_cent, verwendungszweck, status, notizen
                 ) VALUES (?1, ?2, ?3, 'annuitaet', 6500000, 125, 28438, 'monatlich',
                           ?4, 5100000, ?5, 0, 'Effizienzhaus-Förderung Wärmepumpe', 'aktiv', 'KfW-Programm 261')",
                params![
                    "KfW 261 Energetische Sanierung",
                    "KfW Bankengruppe",
                    "KFW-261-77901",
                    &stichtag_vorjahr,
                    format!("{:04}-12-31", jahr + 5),
                ],
            )?;
            let d3 = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO darlehen_objekte (darlehen_id, objekt_id, anteil_prozent) VALUES (?1, ?2, 100)",
                params![d3, muster_id],
            )?;

            tx.execute(
                "INSERT INTO darlehen (
                    bezeichnung, bank, darlehensnummer, typ,
                    ursprungsbetrag_cent, zinssatz_bp, rate_cent, zahlungsrhythmus,
                    stichtag, restschuld_stichtag_cent, zinsbindung_ende,
                    sondertilgung_jahr_cent, verwendungszweck, status, notizen
                 ) VALUES (?1, ?2, ?3, 'annuitaet', 3500000, 360, 65000, 'monatlich',
                           ?4, 0, NULL, 0, 'Dachdämmung und Pelletheizung', 'abgeloest', 'Vollständig getilgt')",
                params![
                    "ING Modernisierung",
                    "ING",
                    "ING-MOD-44219",
                    &stichtag_vorjahr,
                ],
            )?;
            let d4 = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO darlehen_objekte (darlehen_id, objekt_id, anteil_prozent) VALUES (?1, ?2, 100)",
                params![d4, garten_id],
            )?;
        }

        // 2. Zähler & 3 aufsteigende Zählerstände je Zähler
        let anzahl_zaehler: i64 =
            tx.query_row("SELECT COUNT(*) FROM zaehler", [], |r| r.get(0))?;
        if anzahl_zaehler == 0 {
            let d_start = format!("{:04}-01-01", vorjahr);
            let d_vj_ende = format!("{:04}-12-31", vorjahr);
            let d_aktuell = format!("{:04}-12-01", jahr);
            let eichfrist_lang = format!("{:04}-12-31", jahr + 4);
            let eichfrist_kurz = format!("{:04}-12-31", jahr + 2);

            zaehler_mit_staenden_einfuegen(
                &tx,
                linden_id,
                None,
                "strom_allgemein",
                "1ISK004829104",
                "Allgemeinstrom Treppenhaus",
                "kWh",
                Some(&eichfrist_lang),
                &[
                    (&d_start, 4_120_000, "jahresablesung"),
                    (&d_vj_ende, 4_685_000, "jahresablesung"),
                    (&d_aktuell, 5_210_000, "zwischenstand"),
                ],
            )?;

            zaehler_mit_staenden_einfuegen(
                &tx,
                linden_id,
                None,
                "gas",
                "GAS-772104",
                "Gas-Hauptzähler Heizung",
                "m³",
                Some(&eichfrist_lang),
                &[
                    (&d_start, 18_400_000, "jahresablesung"),
                    (&d_vj_ende, 20_950_000, "jahresablesung"),
                    (&d_aktuell, 23_180_000, "zwischenstand"),
                ],
            )?;

            if let Some(eg_id) = linden_eg {
                zaehler_mit_staenden_einfuegen(
                    &tx,
                    linden_id,
                    Some(eg_id),
                    "kaltwasser",
                    "KW-88410-EG",
                    "Kaltwasser EG",
                    "m³",
                    Some(&eichfrist_kurz),
                    &[
                        (&d_start, 142_000, "jahresablesung"),
                        (&d_vj_ende, 196_000, "jahresablesung"),
                        (&d_aktuell, 248_000, "zwischenstand"),
                    ],
                )?;
            }

            if let Some(og_id) = linden_og {
                zaehler_mit_staenden_einfuegen(
                    &tx,
                    linden_id,
                    Some(og_id),
                    "kaltwasser",
                    "KW-88412-OG",
                    "Kaltwasser OG links",
                    "m³",
                    Some(&eichfrist_kurz),
                    &[
                        (&d_start, 218_500, "jahresablesung"),
                        (&d_vj_ende, 274_200, "jahresablesung"),
                        (&d_aktuell, 326_900, "zwischenstand"),
                    ],
                )?;
                zaehler_mit_staenden_einfuegen(
                    &tx,
                    linden_id,
                    Some(og_id),
                    "warmwasser",
                    "WW-88412-OG",
                    "Warmwasser OG links",
                    "m³",
                    Some(&eichfrist_kurz),
                    &[
                        (&d_start, 84_000, "jahresablesung"),
                        (&d_vj_ende, 109_500, "jahresablesung"),
                        (&d_aktuell, 133_200, "zwischenstand"),
                    ],
                )?;
            }

            if let Some(dg_id) = linden_dg {
                zaehler_mit_staenden_einfuegen(
                    &tx,
                    linden_id,
                    Some(dg_id),
                    "kaltwasser",
                    "KW-88415-DG",
                    "Kaltwasser DG rechts",
                    "m³",
                    Some(&eichfrist_kurz),
                    &[
                        (&d_start, 96_000, "jahresablesung"),
                        (&d_vj_ende, 127_400, "jahresablesung"),
                        (&d_aktuell, 156_800, "zwischenstand"),
                    ],
                )?;
            }

            if sonnen_id != linden_id {
                if let Some(eg_id) = sonnen_eg {
                    zaehler_mit_staenden_einfuegen(
                        &tx,
                        sonnen_id,
                        Some(eg_id),
                        "heizung",
                        "WMZ-5012-EG",
                        "Wärmemengenzähler EG",
                        "kWh",
                        Some(&eichfrist_lang),
                        &[
                            (&d_start, 12_300_000, "jahresablesung"),
                            (&d_vj_ende, 18_450_000, "jahresablesung"),
                            (&d_aktuell, 24_120_000, "zwischenstand"),
                        ],
                    )?;
                }
                if let Some(og_id) = sonnen_og {
                    zaehler_mit_staenden_einfuegen(
                        &tx,
                        sonnen_id,
                        Some(og_id),
                        "heizung",
                        "WMZ-5014-OG",
                        "Wärmemengenzähler OG",
                        "kWh",
                        Some(&eichfrist_lang),
                        &[
                            (&d_start, 9_800_000, "jahresablesung"),
                            (&d_vj_ende, 14_100_000, "jahresablesung"),
                            (&d_aktuell, 17_950_000, "zwischenstand"),
                        ],
                    )?;
                }
            }

            if muster_id != linden_id {
                zaehler_mit_staenden_einfuegen(
                    &tx,
                    muster_id,
                    None,
                    "strom_allgemein",
                    "WP-309112",
                    "Wärmepumpe & Allgemeinstrom",
                    "kWh",
                    Some(&eichfrist_lang),
                    &[
                        (&d_start, 6_500_000, "jahresablesung"),
                        (&d_vj_ende, 10_240_000, "jahresablesung"),
                        (&d_aktuell, 13_680_000, "zwischenstand"),
                    ],
                )?;
            }
        }

        // 3. NK-Umlageschlüssel & NK-Abrechnungen (1 abgeschlossen, 1 Entwurf)
        let anzahl_schluessel: i64 =
            tx.query_row("SELECT COUNT(*) FROM nk_umlageschluessel", [], |r| r.get(0))?;
        if anzahl_schluessel == 0 {
            tx.execute(
                "INSERT INTO nk_umlageschluessel (objekt_id, kostenart, schluessel, zaehler_art)
                 VALUES (?1, 'wasser_abwasser', 'verbrauch_zaehler', 'kaltwasser')",
                params![linden_id],
            )?;
            tx.execute(
                "INSERT INTO nk_umlageschluessel (objekt_id, kostenart, schluessel, zaehler_art)
                 VALUES (?1, 'muell_strassenreinigung', 'personen_tage', NULL)",
                params![linden_id],
            )?;
        }

        let anzahl_nk: i64 =
            tx.query_row("SELECT COUNT(*) FROM nk_abrechnungen", [], |r| r.get(0))?;
        if anzahl_nk == 0 {
            let vj_von = format!("{:04}-01-01", vorjahr);
            let vj_bis = format!("{:04}-12-31", vorjahr);
            tx.execute(
                "INSERT INTO nk_abrechnungen (objekt_id, jahr, zeitraum_von, zeitraum_bis, status, abgeschlossen_am)
                 VALUES (?1, ?2, ?3, ?4, 'abgeschlossen', ?5)",
                params![
                    linden_id,
                    vorjahr,
                    &vj_von,
                    &vj_bis,
                    format!("{:04}-02-18T10:30:00", jahr),
                ],
            )?;

            if sonnen_id != linden_id {
                tx.execute(
                    "INSERT INTO nk_abrechnungen (objekt_id, jahr, zeitraum_von, zeitraum_bis, status)
                     VALUES (?1, ?2, ?3, ?4, 'entwurf')",
                    params![sonnen_id, vorjahr, &vj_von, &vj_bis],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO nk_abrechnungen (objekt_id, jahr, zeitraum_von, zeitraum_bis, status)
                     VALUES (?1, ?2, ?3, ?4, 'entwurf')",
                    params![
                        linden_id,
                        jahr,
                        format!("{:04}-01-01", jahr),
                        format!("{:04}-12-31", jahr),
                    ],
                )?;
            }
        }

        // 4. Vorjahres-Ausgaben (Fallback für ältere Enhed-Beispiel-Ordner ohne Vorjahr)
        let vj_start = format!("{:04}-01-01", vorjahr);
        let vj_ende = format!("{:04}-12-31", vorjahr);
        let anzahl_vj_ausgaben: i64 = tx.query_row(
            "SELECT COUNT(*) FROM buchungen
             WHERE buchungsart = 'ausgabe'
               AND zahlungsstatus = 'bezahlt'
               AND zahlungsdatum >= ?1
               AND zahlungsdatum <= ?2",
            params![&vj_start, &vj_ende],
            |r| r.get(0),
        )?;
        if anzahl_vj_ausgaben == 0 {
            ausgabe_einfuegen(
                &tx,
                muster_id,
                None,
                "bezahlt",
                "versicherung",
                "VGH Wohngebäudeversicherung",
                "DE02500105170137075030",
                &format!("POL-AW9-{}", vorjahr),
                &format!("Wohngebäudeversicherung {}", vorjahr),
                Some(&format!("{:04}-01-15", vorjahr)),
                &vj_start,
                &vj_ende,
                -78_000,
                0,
            )?;
            grundsteuer_quartale_einfuegen(
                &tx,
                muster_id,
                vorjahr,
                &[1, 2, 3, 4],
                "Gemeindekasse Musterstadt",
                "DE02500105170137075030",
                "GST-AW9",
                -19_500,
            )?;

            let j_start = format!("{:04}-01-01", jahr);
            let j_ende = format!("{:04}-12-31", jahr);
            let anzahl_j_grundsteuer: i64 = tx.query_row(
                "SELECT COUNT(*) FROM buchungen
                 WHERE objekt_id = ?1
                   AND buchungsart = 'ausgabe'
                   AND zahlungsstatus = 'bezahlt'
                   AND kostenart = 'grundsteuer'
                   AND zahlungsdatum >= ?2
                   AND zahlungsdatum <= ?3",
                params![muster_id, &j_start, &j_ende],
                |r| r.get(0),
            )?;
            if anzahl_j_grundsteuer == 0 {
                grundsteuer_quartale_einfuegen(
                    &tx,
                    muster_id,
                    jahr,
                    &[1, 2],
                    "Gemeindekasse Musterstadt",
                    "DE02500105170137075030",
                    "GST-AW9",
                    -19_500,
                )?;
            }
        }

        tx.commit()?;
    }

    // 5. Medien & Grundrisse (außerhalb der Transaktion via medium_hinzufuegen_db -> SHA-256 + Datei)
    let anzahl_medien: i64 = conn.query_row("SELECT COUNT(*) FROM medien", [], |r| r.get(0))?;
    if anzahl_medien == 0 {
        let grundriss_b64 = erzeuge_grundriss_png_base64()?;
        medium_hinzufuegen_db(
            conn,
            datenordner,
            &MediumHinzufuegenInput {
                objekt_id: Some(linden_id),
                einheit_id: linden_og,
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "grundriss_original".to_string(),
                titel: Some("Grundriss Bestand OG links".to_string()),
                fuer_inserat: Some(false),
                ist_titelbild: Some(false),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(grundriss_b64),
                original_dateiname: "grundriss_lindenstrasse_og.png".to_string(),
                mime_type: Some("image/png".to_string()),
            },
        )?;

        let foto_b64 = erzeuge_aussenansicht_png_base64()?;
        medium_hinzufuegen_db(
            conn,
            datenordner,
            &MediumHinzufuegenInput {
                objekt_id: Some(linden_id),
                einheit_id: None,
                vertrag_id: None,
                darlehen_id: None,
                kategorie: "foto".to_string(),
                titel: Some("Außenansicht Lindenstraße 14".to_string()),
                fuer_inserat: Some(true),
                ist_titelbild: Some(true),
                gueltig_bis: None,
                quell_pfad: None,
                datei_base64: Some(foto_b64),
                original_dateiname: "aussenansicht_lindenstrasse_14.png".to_string(),
                mime_type: Some("image/png".to_string()),
            },
        )?;
    }

    // Auch frühe Demo-Bestände mit dem bekannten Musterplan dürfen die neue Ansicht ausprobieren.
    let beispiel_ohne_entwurf: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM medien WHERE objekt_id=?1 AND einheit_id IS ?2
          AND kategorie='grundriss_original' AND original_dateiname='grundriss_lindenstrasse_og.png')
          AND NOT EXISTS(SELECT 1 FROM medien WHERE objekt_id=?1 AND einheit_id IS ?2
          AND kategorie='grundriss_inserat')",
        params![linden_id, linden_og], |r| r.get(0),
    )?;
    if beispiel_ohne_entwurf {
        // Bearbeitbare, noch nicht zur Veröffentlichung freigegebene Skizze.
        entwurf_speichern_db(conn, datenordner, GrundrissEntwurfInput {
            objekt_id: linden_id,
            einheit_id: linden_og,
            titel: "OG links · Entwurf".into(),
            png_base64: base64::engine::general_purpose::STANDARD.encode(
                include_bytes!("../../src/lib/grundrissBeispiel.png")
            ),
            plan: serde_json::from_str(include_str!("../../src/lib/grundrissBeispiel.json"))?,
            fuer_inserat: false,
        })?;
    }

    Ok(())
}

/// Lädt einen vollständigen, praxisnahen Beispielbestand über 2 Jahre (`jahr - 1` und `jahr`)
/// in eine leere Datenbank und ergänzt anschließend Finanzierungen, Zähler, NK-Abrechnungen
/// sowie Medien/Grundrisse über `beispielbestand_ergaenzen_wenn_noetig`.
pub fn beispielbestand_laden(conn: &mut Connection, datenordner: &Path) -> AppResult<()> {
    let anzahl_objekte: i64 =
        conn.query_row("SELECT COUNT(*) FROM objekte", [], |r| r.get(0))?;
    if anzahl_objekte > 0 {
        return Err(AppError::Validierung(
            "Die Datenbank enthält bereits Objekte. Bitte für den Beispielbestand einen leeren Datenordner wählen."
                .into(),
        ));
    }

    let heute = Local::now().date_naive();
    let jahr = heute.year();
    let vorjahr = jahr - 1;
    let stichtag_vj = format!("{:04}-01-01", vorjahr);
    let vertragsende_45_tage = (heute + Duration::days(45)).format("%Y-%m-%d").to_string();

    {
        let tx = conn.transaction()?;

        // ====================================================================
        // Objekt 1: Lindenstraße 14 (München, Dreifamilienhaus, Baujahr 1998)
        // ====================================================================
        tx.execute(
            "INSERT INTO objekte (
                bezeichnung, strasse, plz, ort, notizen,
                baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
             ) VALUES (?1, ?2, ?3, ?4, ?5, 1998, 'Gas', 'bedarf', 112, ?6)",
            params![
                "Lindenstraße 14",
                "Lindenstraße 14",
                "80331",
                "München",
                "Dreifamilienhaus — EG eigengenutzt, OG und DG vermietet (Beispielbestand). Übung für die KI-Erfassung der Mietwohnungen in der Lindenstraße 14, 80331 München, Baujahr 1998, Gasheizung. OG links mit 65,50 m², drei Zimmern und Südbalkon. DG rechts mit zwei Zimmern, Fläche im Auszug nicht angegeben.",
                format!("{:04}-05-31", jahr + 4),
            ],
        )?;
        let linden_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheiten (
                objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             ) VALUES (?1, 'EG – Eigennutzung', 'eigengenutzt', 8500,
                       40, 'EG', 'Terrasse mit Gartenanteil', 'Garage', 'Einbauküche, Fußbodenheizung, Gäste-WC')",
            params![linden_id],
        )?;
        let eg_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheiten (
                objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             ) VALUES (?1, 'OG links – 3-Zi.-Wohnung', 'vermietet', 6550,
                       30, '1. OG links', 'Südbalkon', 'Außenstellplatz Nr. 1', 'Parkett, Einbauküche, Tageslichtbad')",
            params![linden_id],
        )?;
        let og_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheiten (
                objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             ) VALUES (?1, 'DG rechts – 2-Zi.-Wohnung', 'vermietet', 4950,
                       20, 'DG rechts', 'Loggia', NULL, 'Dachflächenfenster, Laminat, Kellerabteil')",
            params![linden_id],
        )?;
        let dg_id = tx.last_insert_rowid();

        // Historische Personenzahlen
        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 2)",
            params![eg_id, format!("{:04}-01-01", jahr - 2)],
        )?;
        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 3)",
            params![eg_id, format!("{:04}-03-01", jahr)],
        )?;
        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 2)",
            params![og_id, format!("{:04}-05-01", jahr - 3)],
        )?;
        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 1)",
            params![dg_id, format!("{:04}-11-15", vorjahr)],
        )?;

        // Verträge & Konditionen Lindenstraße 14
        tx.execute(
            "INSERT INTO vertraege (
                einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                vertragsbeginn, vertragsende, kaution_soll_cent,
                mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             ) VALUES (?1, 'Anna Weber', 'Tobias Weber',
                       'anna.weber@beispiel.de · 0170 1234567', 'DE89370400440532013000',
                       ?2, NULL, 240000, ?3, 0, 240000)",
            params![og_id, format!("{:04}-05-01", jahr - 3), &stichtag_vj],
        )?;
        let vertrag_og_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (?1, ?2, 80000, 18000)",
            params![vertrag_og_id, format!("{:04}-05-01", jahr - 3)],
        )?;
        tx.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (?1, ?2, 85000, 20000)",
            params![vertrag_og_id, format!("{:04}-03-01", jahr)],
        )?;

        let dg_beginn = format!("{:04}-11-15", vorjahr);
        tx.execute(
            "INSERT INTO vertraege (
                einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                vertragsbeginn, vertragsende, kaution_soll_cent,
                mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             ) VALUES (?1, 'Lukas Hartmann', '',
                       'lukas.hartmann@beispiel.de · 0171 9876543', 'DE12500105170648489890',
                       ?2, NULL, 150000, ?2, -15000, 100000)",
            params![dg_id, &dg_beginn],
        )?;
        let vertrag_dg_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (?1, ?2, 62000, 14000)",
            params![vertrag_dg_id, &dg_beginn],
        )?;

        // Mieteinnahmen Lindenstraße 14 (vorjahr & jahr)
        for m in 1..=12 {
            mietzahlung_einfuegen(
                &tx,
                linden_id,
                og_id,
                vertrag_og_id,
                "Anna Weber",
                vorjahr,
                m,
                3,
                98_000,
            )?;
        }
        // Aktuelles Jahr: letzter Monat (heute.month()) bleibt als offener Bankumsatz zum Abgleich
        for m in 1..heute.month() {
            let betrag = if m < 3 { 98_000 } else { 105_000 };
            mietzahlung_einfuegen(
                &tx,
                linden_id,
                og_id,
                vertrag_og_id,
                "Anna Weber",
                jahr,
                m,
                3,
                betrag,
            )?;
        }

        // Lukas Hartmann: Einzug am 15.11. des Vorjahres (Nov taggenau, Dez voll)
        // Wie im Mietkonto Kaltmiete und Vorauszahlung getrennt runden.
        let november = tage_im_monat(vorjahr, 11);
        let nov_teilbetrag = anteilig_cent(62_000, 16, november) + anteilig_cent(14_000, 16, november);
        tx.execute(
            "INSERT INTO buchungen (
                objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus,
                aussteller, beschreibung, zahlungsdatum,
                leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent
             ) VALUES (?1, ?2, ?3, 'miete_ist', 'bezahlt', 'Lukas Hartmann', ?4, ?5, ?6, ?7, ?8)",
            params![
                linden_id,
                dg_id,
                vertrag_dg_id,
                format!("Miete 11/{:04} (Einzug 15.11.)", vorjahr),
                format!("{:04}-11-16", vorjahr),
                &dg_beginn,
                format!("{:04}-11-30", vorjahr),
                nov_teilbetrag,
            ],
        )?;
        mietzahlung_einfuegen(
            &tx,
            linden_id,
            dg_id,
            vertrag_dg_id,
            "Lukas Hartmann",
            vorjahr,
            12,
            2,
            76_000,
        )?;
        for m in 1..=heute.month() {
            let tag = zahlungstag_fuer_monat(heute, jahr, m, 2);
            mietzahlung_einfuegen(
                &tx,
                linden_id,
                dg_id,
                vertrag_dg_id,
                "Lukas Hartmann",
                jahr,
                m,
                tag,
                // Im laufenden Monat ist erst eine Teilzahlung eingegangen.
                if m == heute.month() { 56_000 } else { 76_000 },
            )?;
        }

        // Kaution Rate 2 (fließt nicht ins Mietkonto) + Vorjahres-NK-Nachzahlung
        tx.execute(
            "INSERT INTO buchungen (
                objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus,
                aussteller, beschreibung, zahlungsdatum, betrag_brutto_cent
             ) VALUES (?1, ?2, ?3, 'kaution', 'bezahlt', 'Lukas Hartmann', 'Kaution Rate 2', ?4, 25000)",
            params![linden_id, dg_id, vertrag_dg_id, format!("{:04}-01-20", jahr)],
        )?;
        tx.execute(
            "INSERT INTO buchungen (
                objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus,
                aussteller, beschreibung, zahlungsdatum,
                leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent
             ) VALUES (?1, ?2, ?3, 'nk_abrechnung_vorjahr', 'bezahlt', 'Anna Weber', ?4, ?5, ?6, ?7, 18550)",
            params![
                linden_id,
                og_id,
                vertrag_og_id,
                format!("NK-Abrechnung {} Nachzahlung", vorjahr - 1),
                format!("{:04}-02-18", jahr),
                format!("{:04}-01-01", vorjahr - 1),
                format!("{:04}-12-31", vorjahr - 1),
            ],
        )?;

        // Ausgaben Lindenstraße 14 (Vorjahr & aktuelles Jahr)
        let vj_von = format!("{:04}-01-01", vorjahr);
        let vj_bis = format!("{:04}-12-31", vorjahr);
        let j_von = format!("{:04}-01-01", jahr);
        let j_bis = format!("{:04}-12-31", jahr);

        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "versicherung",
            "Allianz Wohngebäudeversicherung",
            "DE02500105170137075030",
            &format!("POL-9941203-{}", vorjahr),
            "Wohngebäude- und Haftpflichtversicherung",
            Some(&format!("{:04}-01-12", vorjahr)),
            &vj_von,
            &vj_bis,
            -94_200,
            0,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "schornsteinfeger",
            "Kaminkehrermeister Huber",
            "DE02120300000000202051",
            &format!("Kehr-{}-102", vorjahr),
            "Feuerstättenschau und Abgasmessung",
            Some(&format!("{:04}-02-11", vorjahr)),
            &format!("{:04}-02-11", vorjahr),
            &format!("{:04}-02-11", vorjahr),
            -13_800,
            13_800,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "wasser_abwasser",
            "Stadtwerke München",
            "DE02701500000001002030",
            &format!("SWM-WASSER-{}", vorjahr),
            "Wasser und Entwässerung Jahresabrechnung",
            Some(&format!("{:04}-11-22", vorjahr)),
            &vj_von,
            &vj_bis,
            -81_600,
            0,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "heizung_warmwasser",
            "Stadtwerke München Gas",
            "DE02701500000001002030",
            &format!("SWM-GAS-{}", vorjahr),
            "Gaslieferung Zentralheizung",
            Some(&format!("{:04}-12-05", vorjahr)),
            &vj_von,
            &vj_bis,
            -278_000,
            0,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "allgemeinstrom",
            "M-Strom GmbH",
            "DE02701500000001002030",
            &format!("MSTROM-{}", vorjahr),
            "Allgemeinstrom Treppenhaus & Heizung",
            Some(&format!("{:04}-11-10", vorjahr)),
            &vj_von,
            &vj_bis,
            -29_400,
            0,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "muell_strassenreinigung",
            "AWM München",
            "DE02500105170137075030",
            &format!("AWM-{}", vorjahr),
            "Abfallgebühren Jahresbescheid",
            Some(&format!("{:04}-03-18", vorjahr)),
            &vj_von,
            &vj_bis,
            -46_800,
            0,
        )?;
        grundsteuer_quartale_einfuegen(
            &tx,
            linden_id,
            vorjahr,
            &[1, 2, 3, 4],
            "Landeshauptstadt München Kassenamt",
            "DE02500105170137075030",
            "GST-88412",
            -24_500,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "schuldzinsen",
            "Sparkasse Allgäu",
            "DE02733500000000123456",
            &format!("ZINS-SPA-{}", vorjahr),
            &format!("Darlehenszinsen {}", vorjahr),
            Some(&format!("{:04}-12-30", vorjahr)),
            &vj_von,
            &vj_bis,
            -640_000,
            0,
        )?;

        // Aktuelles Jahr Lindenstraße 14
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "versicherung",
            "Allianz Wohngebäudeversicherung",
            "DE02500105170137075030",
            "POL-9941203",
            "Wohngebäude- und Haftpflichtversicherung",
            Some(&format!("{:04}-01-12", jahr)),
            &j_von,
            &j_bis,
            -96_400,
            0,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "schornsteinfeger",
            "Kaminkehrermeister Huber",
            "DE02120300000000202051",
            &format!("Kehr-{}-114", jahr),
            "Feuerstättenschau und Abgasmessung",
            Some(&format!("{:04}-02-09", jahr)),
            &format!("{:04}-02-09", jahr),
            &format!("{:04}-02-09", jahr),
            -14_280,
            14_280,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "wasser_abwasser",
            "Stadtwerke München",
            "DE02701500000001002030",
            &format!("SWM-WASSER-{}", jahr),
            "Wasser und Entwässerung",
            Some(&format!("{:04}-04-15", jahr)),
            &j_von,
            &j_bis,
            -84_000,
            0,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "heizung_warmwasser",
            "Stadtwerke München Gas",
            "DE02701500000001002030",
            &format!("SWM-GAS-{}", jahr),
            "Gaslieferung Zentralheizung",
            Some(&format!("{:04}-05-20", jahr)),
            &j_von,
            &j_bis,
            -265_000,
            0,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "allgemeinstrom",
            "M-Strom GmbH",
            "DE02701500000001002030",
            &format!("MSTROM-{}", jahr),
            "Allgemeinstrom Treppenhaus & Heizung",
            Some(&format!("{:04}-06-10", jahr)),
            &j_von,
            &j_bis,
            -31_200,
            0,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "muell_strassenreinigung",
            "AWM München",
            "DE02500105170137075030",
            &format!("AWM-{}", jahr),
            "Abfallgebühren Jahresbescheid",
            Some(&format!("{:04}-03-18", jahr)),
            &j_von,
            &j_bis,
            -48_600,
            0,
        )?;
        grundsteuer_quartale_einfuegen(
            &tx,
            linden_id,
            jahr,
            &[1, 2, 3],
            "Landeshauptstadt München Kassenamt",
            "DE02500105170137075030",
            "GST-88412",
            -24_500,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "bezahlt",
            "schuldzinsen",
            "Sparkasse Allgäu",
            "DE02733500000000123456",
            &format!("ZINS-SPA-{}", jahr),
            &format!("Darlehenszinsen {}", jahr),
            Some(&format!("{:04}-12-15", jahr)),
            &j_von,
            &j_bis,
            -618_000,
            0,
        )?;

        // Offene Rechnungen mit GiroCode-fähiger IBAN
        ausgabe_einfuegen(
            &tx,
            linden_id,
            Some(og_id),
            "offen",
            "instandhaltung",
            "Sanitär Meyer GmbH",
            "DE02120300000000202051",
            &format!("RE-{}-0412", jahr),
            "Austausch Eckventil und Siphon Bad",
            None,
            &format!("{:04}-03-04", jahr),
            &format!("{:04}-03-04", jahr),
            -48_500,
            29_000,
        )?;
        ausgabe_einfuegen(
            &tx,
            linden_id,
            None,
            "offen",
            "grundsteuer",
            "Landeshauptstadt München Kassenamt",
            "DE02500105170137075030",
            &format!("GST-88412-{}-Q4", jahr),
            &format!("Grundsteuer B Q4 {}", jahr),
            None,
            &format!("{:04}-10-01", jahr),
            &format!("{:04}-12-31", jahr),
            -24_500,
            0,
        )?;

        // ====================================================================
        // Objekt 2: Sonnenhang 5 (Kempten, Baujahr 2012, Fernwärme)
        // ====================================================================
        tx.execute(
            "INSERT INTO objekte (
                bezeichnung, strasse, plz, ort, notizen,
                baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
             ) VALUES (?1, ?2, ?3, ?4, ?5, 2012, 'Fernwärme', 'verbrauch', 78, ?6)",
            params![
                "Sonnenhang 5",
                "Sonnenhang 5",
                "87435",
                "Kempten",
                "Zweifamilienhaus in Kempten — Fernwärme-Anschluss",
                format!("{:04}-09-30", jahr + 5),
            ],
        )?;
        let sonnen_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheiten (
                objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             ) VALUES (?1, 'EG – 3-Zi.-Wohnung', 'vermietet', 7800,
                       30, 'EG', 'Südterrasse', 'Carport', 'Einbauküche, Fußbodenheizung, Abstellraum')",
            params![sonnen_id],
        )?;
        let sonnen_eg = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheiten (
                objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             ) VALUES (?1, 'OG – 2-Zi.-Wohnung', 'vermietet', 5400,
                       20, '1. OG', 'Westbalkon', 'Stellplatz Nr. 2', 'Einbauküche, Parkett, Kellerabteil')",
            params![sonnen_id],
        )?;
        let sonnen_og = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 2)",
            params![sonnen_eg, format!("{:04}-04-01", jahr - 2)],
        )?;
        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 1)",
            params![sonnen_og, format!("{:04}-07-01", jahr - 2)],
        )?;

        tx.execute(
            "INSERT INTO vertraege (
                einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                vertragsbeginn, vertragsende, kaution_soll_cent,
                mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             ) VALUES (?1, 'Sabine Keller', '',
                       'sabine.keller@beispiel.de · 0172 4455667', 'DE44500105175407324931',
                       ?2, NULL, 270000, ?3, 0, 270000)",
            params![sonnen_eg, format!("{:04}-04-01", jahr - 2), &stichtag_vj],
        )?;
        let v_sonnen_eg = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (?1, ?2, 92000, 21000)",
            params![v_sonnen_eg, format!("{:04}-04-01", jahr - 2)],
        )?;

        // Auslaufender Vertrag (~45 Tage ab heute -> löst "Nachmieter gesucht" aus)
        tx.execute(
            "INSERT INTO vertraege (
                einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                vertragsbeginn, vertragsende, kaution_soll_cent,
                mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             ) VALUES (?1, 'Jonas Becker', '',
                       'jonas.becker@beispiel.de · 0176 8833221', 'DE75512108001245126199',
                       ?2, ?3, 195000, ?4, 0, 195000)",
            params![
                sonnen_og,
                format!("{:04}-07-01", jahr - 2),
                &vertragsende_45_tage,
                &stichtag_vj,
            ],
        )?;
        let v_sonnen_og = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (?1, ?2, 68000, 16000)",
            params![v_sonnen_og, format!("{:04}-07-01", jahr - 2)],
        )?;

        for m in 1..=12 {
            mietzahlung_einfuegen(
                &tx,
                sonnen_id,
                sonnen_eg,
                v_sonnen_eg,
                "Sabine Keller",
                vorjahr,
                m,
                3,
                113_000,
            )?;
            mietzahlung_einfuegen(
                &tx,
                sonnen_id,
                sonnen_og,
                v_sonnen_og,
                "Jonas Becker",
                vorjahr,
                m,
                4,
                84_000,
            )?;
        }
        for m in 1..=heute.month() {
            let tag_eg = zahlungstag_fuer_monat(heute, jahr, m, 3);
            let tag_og = zahlungstag_fuer_monat(heute, jahr, m, 4);
            mietzahlung_einfuegen(
                &tx,
                sonnen_id,
                sonnen_eg,
                v_sonnen_eg,
                "Sabine Keller",
                jahr,
                m,
                tag_eg,
                // Einmalige Überzahlung von 50 € im laufenden Monat.
                if m == heute.month() { 118_000 } else { 113_000 },
            )?;
            mietzahlung_einfuegen(
                &tx,
                sonnen_id,
                sonnen_og,
                v_sonnen_og,
                "Jonas Becker",
                jahr,
                m,
                tag_og,
                84_000,
            )?;
        }

        // Ausgaben Sonnenhang 5 (Vorjahr & aktuelles Jahr vollständig)
        for (ausg_jahr, z_tag_vers, z_tag_fw, z_tag_wa) in [
            (vorjahr, "01-18", "11-28", "10-20"),
            (jahr, "01-18", "11-20", "10-18"),
        ] {
            let von = format!("{:04}-01-01", ausg_jahr);
            let bis = format!("{:04}-12-31", ausg_jahr);
            ausgabe_einfuegen(
                &tx,
                sonnen_id,
                None,
                "bezahlt",
                "versicherung",
                "Bayerische Hausbesitzer-Versicherung",
                "DE02500105170137075030",
                &format!("SH5-VERS-{}", ausg_jahr),
                "Gebäudeversicherung Sonnenhang 5",
                Some(&format!("{:04}-{}", ausg_jahr, z_tag_vers)),
                &von,
                &bis,
                -82_000,
                0,
            )?;
            ausgabe_einfuegen(
                &tx,
                sonnen_id,
                None,
                "bezahlt",
                "heizung_warmwasser",
                "Allgäuer Fernwärme GmbH",
                "DE02701500000001002030",
                &format!("FW-SH5-{}", ausg_jahr),
                "Fernwärme Abrechnung",
                Some(&format!("{:04}-{}", ausg_jahr, z_tag_fw)),
                &von,
                &bis,
                -248_000,
                0,
            )?;
            ausgabe_einfuegen(
                &tx,
                sonnen_id,
                None,
                "bezahlt",
                "wasser_abwasser",
                "Zweckverband Kempten Wasser",
                "DE02701500000001002030",
                &format!("ZW-SH5-{}", ausg_jahr),
                "Wasser & Abwasser",
                Some(&format!("{:04}-{}", ausg_jahr, z_tag_wa)),
                &von,
                &bis,
                -69_000,
                0,
            )?;
            grundsteuer_quartale_einfuegen(
                &tx,
                sonnen_id,
                ausg_jahr,
                &[1, 2, 3, 4],
                "Stadt Kempten Stadtkasse",
                "DE02500105170137075030",
                "GST-SH5",
                -18_200,
            )?;
        }

        // ====================================================================
        // Objekt 3: Musterweg 12 (Musterstadt, Baujahr 2019, Wärmepumpe, 1 Leerstand)
        // ====================================================================
        tx.execute(
            "INSERT INTO objekte (
                bezeichnung, strasse, plz, ort, notizen,
                baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
             ) VALUES (?1, ?2, ?3, ?4, ?5, 2019, 'Wärmepumpe', 'bedarf', 34, ?6)",
            params![
                "Musterweg 12",
                "Musterweg 12",
                "12345",
                "Musterstadt",
                "Neubau-Zweifamilienhaus mit Luft-Wasser-Wärmepumpe (DG-Studio im Leerstand)",
                format!("{:04}-04-30", jahr + 6),
            ],
        )?;
        let muster_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheiten (
                objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             ) VALUES (?1, 'EG – 4-Zi.-Wohnung', 'vermietet', 9800,
                       40, 'EG', 'Gartenterrasse', 'Doppelcarport', 'Wärmepumpe, Fußbodenheizung, EBK')",
            params![muster_id],
        )?;
        let muster_eg = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheiten (
                objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             ) VALUES (?1, 'DG – Studio', 'leerstand', 4200,
                       15, 'DG', 'Dachterrasse', 'Außenstellplatz', 'Neubau-Standard, EBK, Vinylboden')",
            params![muster_id],
        )?;
        let muster_dg = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 3)",
            params![muster_eg, format!("{:04}-01-01", jahr - 2)],
        )?;
        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 1)",
            params![muster_dg, format!("{:04}-01-01", jahr - 2)],
        )?;
        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 0)",
            params![muster_dg, format!("{:04}-10-01", vorjahr)],
        )?;

        tx.execute(
            "INSERT INTO vertraege (
                einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                vertragsbeginn, vertragsende, kaution_soll_cent,
                mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             ) VALUES (?1, 'Stefan Richter', 'Katrin Richter',
                       'familie.richter@beispiel.de · 0151 2233445', 'DE21370501980019022199',
                       ?2, NULL, 330000, ?3, 0, 330000)",
            params![muster_eg, format!("{:04}-01-01", jahr - 2), &stichtag_vj],
        )?;
        let v_muster_eg = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (?1, ?2, 115000, 22000)",
            params![v_muster_eg, format!("{:04}-01-01", jahr - 2)],
        )?;

        for m in 1..=12 {
            mietzahlung_einfuegen(
                &tx,
                muster_id,
                muster_eg,
                v_muster_eg,
                "Stefan Richter",
                vorjahr,
                m,
                2,
                137_000,
            )?;
        }
        for m in 1..=heute.month() {
            let tag = zahlungstag_fuer_monat(heute, jahr, m, 2);
            mietzahlung_einfuegen(
                &tx,
                muster_id,
                muster_eg,
                v_muster_eg,
                "Stefan Richter",
                jahr,
                m,
                tag,
                137_000,
            )?;
        }

        // Vorjahres-Vollständigkeit (B2.5) für Musterweg 12:
        // Vorjahr (jahr - 1): versicherung (1x) + grundsteuer (4x Quartale)
        ausgabe_einfuegen(
            &tx,
            muster_id,
            None,
            "bezahlt",
            "versicherung",
            "VGH Wohngebäudeversicherung",
            "DE02500105170137075030",
            &format!("POL-AW9-{}", vorjahr),
            &format!("Wohngebäudeversicherung {}", vorjahr),
            Some(&format!("{:04}-01-15", vorjahr)),
            &vj_von,
            &vj_bis,
            -78_000,
            0,
        )?;
        grundsteuer_quartale_einfuegen(
            &tx,
            muster_id,
            vorjahr,
            &[1, 2, 3, 4],
            "Gemeindekasse Musterstadt",
            "DE02500105170137075030",
            "GST-AW9",
            -19_500,
        )?;
        // Aktuelles jahr: versicherung bewusst weglassen, grundsteuer nur 2 von 4 Quartalen!
        grundsteuer_quartale_einfuegen(
            &tx,
            muster_id,
            jahr,
            &[1, 2],
            "Gemeindekasse Musterstadt",
            "DE02500105170137075030",
            "GST-AW9",
            -19_500,
        )?;

        // ====================================================================
        // Objekt 4: Gartenweg 8 (Augsburg, Baujahr 1986, Pellets)
        // ====================================================================
        tx.execute(
            "INSERT INTO objekte (
                bezeichnung, strasse, plz, ort, notizen,
                baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
             ) VALUES (?1, ?2, ?3, ?4, ?5, 1986, 'Pellets', 'verbrauch', 95, ?6)",
            params![
                "Gartenweg 8",
                "Gartenweg 8",
                "86150",
                "Augsburg",
                "Reihenendhaus mit Pelletheizung in Augsburg",
                format!("{:04}-11-15", jahr + 3),
            ],
        )?;
        let garten_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheiten (
                objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             ) VALUES (?1, 'Reihenhaus – Gesamtfläche', 'vermietet', 11200,
                       45, 'EG–DG', 'Garten & Terrasse', 'Einzelgarage', 'Pelletheizung, Kaminofen, Gartenhaus')",
            params![garten_id],
        )?;
        let garten_einh = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, ?2, 4)",
            params![garten_einh, format!("{:04}-02-01", jahr - 3)],
        )?;

        tx.execute(
            "INSERT INTO vertraege (
                einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                vertragsbeginn, vertragsende, kaution_soll_cent,
                mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             ) VALUES (?1, 'Markus Hoffmann', '',
                       'markus.hoffmann@beispiel.de · 0179 5511223', 'DE68210501700012345678',
                       ?2, NULL, 360000, ?3, 0, 360000)",
            params![garten_einh, format!("{:04}-02-01", jahr - 3), &stichtag_vj],
        )?;
        let v_garten = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (?1, ?2, 128000, 19000)",
            params![v_garten, format!("{:04}-02-01", jahr - 3)],
        )?;

        for m in 1..=12 {
            mietzahlung_einfuegen(
                &tx,
                garten_id,
                garten_einh,
                v_garten,
                "Markus Hoffmann",
                vorjahr,
                m,
                3,
                147_000,
            )?;
        }
        for m in 1..=heute.month() {
            let tag = zahlungstag_fuer_monat(heute, jahr, m, 3);
            mietzahlung_einfuegen(
                &tx,
                garten_id,
                garten_einh,
                v_garten,
                "Markus Hoffmann",
                jahr,
                m,
                tag,
                147_000,
            )?;
        }

        for (ausg_jahr, z_tag_vers, z_tag_pellet) in [(vorjahr, "01-22", "10-08"), (jahr, "01-22", "10-12")] {
            let von = format!("{:04}-01-01", ausg_jahr);
            let bis = format!("{:04}-12-31", ausg_jahr);
            ausgabe_einfuegen(
                &tx,
                garten_id,
                None,
                "bezahlt",
                "versicherung",
                "HUK Wohngebäudeversicherung",
                "DE02500105170137075030",
                &format!("GW8-VERS-{}", ausg_jahr),
                "Wohngebäudeversicherung Gartenweg 8",
                Some(&format!("{:04}-{}", ausg_jahr, z_tag_vers)),
                &von,
                &bis,
                -74_500,
                0,
            )?;
            ausgabe_einfuegen(
                &tx,
                garten_id,
                None,
                "bezahlt",
                "heizung_warmwasser",
                "Schwaben Pellets GmbH",
                "DE02701500000001002030",
                &format!("PEL-GW8-{}", ausg_jahr),
                "Holzpellets Lieferung 4,5 t",
                Some(&format!("{:04}-{}", ausg_jahr, z_tag_pellet)),
                &von,
                &bis,
                -156_000,
                0,
            )?;
            grundsteuer_quartale_einfuegen(
                &tx,
                garten_id,
                ausg_jahr,
                &[1, 2, 3, 4],
                "Stadt Augsburg Stadtkasse",
                "DE02500105170137075030",
                "GST-GW8",
                -21_800,
            )?;
        }

        // ====================================================================
        // Offene Bankumsätze (sofort bereit für automatischen Bank-Abgleich!)
        // ====================================================================
        let b1_betrag = if heute.month() < 3 { 98_000 } else { 105_000 };
        let b1_datum = format!(
            "{:04}-{:02}-{:02}",
            jahr,
            heute.month(),
            zahlungstag_fuer_monat(heute, jahr, heute.month(), 3)
        );
        let b1_vz = format!("Miete {:02}/{} Lindenstrasse 14 OG", heute.month(), jahr);
        let b1_hash =
            demo_duplikat_hash(&b1_datum, b1_betrag, "DE89370400440532013000", &b1_vz, 1);
        tx.execute(
            "INSERT INTO bankumsaetze (buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status)
             VALUES (?1, ?2, 'Anna Weber', 'DE89370400440532013000', ?3, ?4, 'offen')",
            params![b1_datum, b1_betrag, b1_vz, b1_hash],
        )?;

        let b2_datum = format!("{:04}-03-08", jahr);
        let b2_vz = format!("RE-{}-0412 Sanitaer Meyer", jahr);
        let b2_hash = demo_duplikat_hash(&b2_datum, -48_500, "DE02120300000000202051", &b2_vz, 1);
        tx.execute(
            "INSERT INTO bankumsaetze (buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status)
             VALUES (?1, -48500, 'Sanitaer Meyer GmbH', 'DE02120300000000202051', ?2, ?3, 'offen')",
            params![b2_datum, b2_vz, b2_hash],
        )?;

        let b3_datum = format!("{:04}-03-10", jahr);
        let b3_hash = demo_duplikat_hash(
            &b3_datum,
            -18_000,
            "DE02300209000106531065",
            "Gartenpflege Fruehjahrsschnitt",
            1,
        );
        tx.execute(
            "INSERT INTO bankumsaetze (buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status)
             VALUES (?1, -18000, 'Hausmeisterservice Gruen', 'DE02300209000106531065', 'Gartenpflege Fruehjahrsschnitt', ?2, 'offen')",
            params![b3_datum, b3_hash],
        )?;

        tx.commit()?;
    }

    beispielbestand_ergaenzen_wenn_noetig(conn, datenordner)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::anlage_v::anlage_v_berechnen_db;
    use crate::commands_core::bestand_pruefen_intern;
    use crate::dashboard::{dashboard_daten_db, dashboard_daten_db_mit_satz};
    use crate::db::{datenbank_oeffnen_und_migrieren, AppState};
    use crate::finanzierungen::finanzierungen_uebersicht_db;
    use crate::nk_abrechnung::nk_abrechnung_berechnen_db;
    use crate::settings::Einstellungen;
    use crate::zaehler::zaehler_verbrauch_uebersicht_db;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn beispiel_datenordner_namen_werden_zuverlaessig_erkannt() {
        assert!(ist_beispiel_datenordner(Path::new("/tmp/beispiel")));
        // Path wertet Trennzeichen gemäß dem jeweiligen Betriebssystem aus.
        assert!(ist_beispiel_datenordner(&Path::new("Test").join("Enhed-Beispiel")));
        #[cfg(windows)]
        assert!(ist_beispiel_datenordner(Path::new("C:\\Users\\Test\\Enhed-Beispiel")));
        assert!(ist_beispiel_datenordner(Path::new("/data/ENHED-BEISPIEL/")));
        assert!(ist_beispiel_datenordner(Path::new("/data/beispiel-2")));
        assert!(ist_beispiel_datenordner(Path::new("/data/Beispiel-14")));

        assert!(!ist_beispiel_datenordner(Path::new("/data/mein-bestand")));
        assert!(!ist_beispiel_datenordner(Path::new("/data/beispiel-neu")));
        assert!(!ist_beispiel_datenordner(Path::new("/data/beispiel-")));
        assert!(!ist_beispiel_datenordner(Path::new("")));
    }

    #[test]
    fn grundriss_entwurf_bleibt_intern_und_im_zip_bearbeitbar() {
        use crate::grundriss_renderer::entwurf_laden_db;
        use crate::medien::{entwurfsdateien, medium_lesen, medium_loeschen_db};
        let dir = tempdir().unwrap();
        let ordner = dir.path();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(ordner).unwrap();
        beispielbestand_laden(&mut conn, ordner).unwrap();
        let id = |kategorie: &str| conn.query_row(
            "SELECT id FROM medien WHERE kategorie = ?", [kategorie], |r| r.get::<_, i64>(0),
        ).unwrap();
        let original = id("grundriss_original");
        let entwurf = id("grundriss_inserat");
        let medium = medium_lesen(&conn, entwurf).unwrap();
        assert!(!medium.fuer_inserat);
        assert_eq!(medium.einheit_id, medium_lesen(&conn, original).unwrap().einheit_id);
        assert_eq!(entwurf_laden_db(&conn, ordner, original).unwrap(), None);
        let vorschau = entwurf_laden_db(&conn, ordner, entwurf).unwrap().unwrap();
        let png = ordner.join(&medium.datei_relativ);
        let [plan, svg] = entwurfsdateien(&png);
        assert_eq!(std::fs::read_to_string(&svg).unwrap(), vorschau.svg);
        assert!(!vorschau.plan.massstab_bekannt);
        let zip_pfad = ordner.join("backup.zip");
        crate::commands_core::bestand_zip_exportieren_intern(&conn, ordner, &zip_pfad).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(zip_pfad).unwrap()).unwrap();
        for suffix in ["", ".enhed.json", ".enhed.svg"] {
            assert!(zip.by_name(&format!("{}{suffix}", medium.datei_relativ)).unwrap().size() > 0);
        }
        let ziel = tempdir().unwrap();
        zip.extract(ziel.path()).unwrap();
        let (kopie, _) = datenbank_oeffnen_und_migrieren(ziel.path()).unwrap();
        let pruefung = crate::commands_core::bestand_pruefen_intern(&kopie, ziel.path()).unwrap();
        assert!(pruefung.alles_ok);
        assert_eq!(entwurf_laden_db(&kopie, ziel.path(), entwurf).unwrap(), Some(vorschau));
        assert_eq!(std::fs::read(ziel.path().join(&medium.datei_relativ)).unwrap(), std::fs::read(&png).unwrap());

        std::fs::write(&plan, b"{}").unwrap();
        assert!(entwurf_laden_db(&conn, ordner, entwurf).is_err());
        medium_loeschen_db(&conn, ordner, entwurf).unwrap();
        assert!(!png.exists() && !plan.exists() && !svg.exists());
        assert!(ordner.join(medium_lesen(&conn, original).unwrap().datei_relativ).is_file());
    }

    #[test]
    fn beispielbestand_laedt_vollstaendig_und_blockiert_doppelt() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        beispielbestand_laden(&mut conn, dir.path()).unwrap();

        let obj: i64 = conn
            .query_row("SELECT COUNT(*) FROM objekte", [], |r| r.get(0))
            .unwrap();
        let einh: i64 = conn
            .query_row("SELECT COUNT(*) FROM einheiten", [], |r| r.get(0))
            .unwrap();
        let vertr: i64 = conn
            .query_row("SELECT COUNT(*) FROM vertraege", [], |r| r.get(0))
            .unwrap();
        let bank: i64 = conn
            .query_row("SELECT COUNT(*) FROM bankumsaetze", [], |r| r.get(0))
            .unwrap();
        let darl: i64 = conn
            .query_row("SELECT COUNT(*) FROM darlehen", [], |r| r.get(0))
            .unwrap();
        let zaehl: i64 = conn
            .query_row("SELECT COUNT(*) FROM zaehler", [], |r| r.get(0))
            .unwrap();
        let nk: i64 = conn
            .query_row("SELECT COUNT(*) FROM nk_abrechnungen", [], |r| r.get(0))
            .unwrap();
        let med: i64 = conn
            .query_row("SELECT COUNT(*) FROM medien", [], |r| r.get(0))
            .unwrap();

        assert_eq!(obj, 4);
        assert_eq!(einh, 8);
        assert_eq!(vertr, 6);
        let konten = crate::commands_core::mietkonten_laden(&conn, None, None).unwrap();
        assert_eq!(konten.len(), vertr as usize);
        let salden: Vec<_> = konten.iter().map(|k| k.aktueller_saldo_cent).collect();
        assert!(salden.contains(&0));
        assert!(salden.contains(&5_000));
        assert!(salden.contains(&-35_000)); // 150 € Startsaldo + 200 € Restmiete
        assert_eq!(salden.iter().filter(|&&s| s < 0).count(), 2);
        for konto in konten {
            let id = konto.vertrag.id;
            let einzel = crate::commands_core::mietkonten_laden(&conn, Some(id), None).unwrap();
            assert_eq!(einzel.len(), 1);
            assert_eq!(einzel[0].aktueller_saldo_cent, konto.aktueller_saldo_cent);
            assert_eq!(einzel[0].summe_soll_cent, konto.summe_soll_cent);
        }
        assert_eq!(bank, 3);
        assert_eq!(darl, 4);
        assert!(zaehl >= 8);
        assert_eq!(nk, 2);
        assert_eq!(med, 3);

        // Integritätsprüfung inkl. Medien-SHA-256 muss zu 100 % grün sein
        let pruefung = bestand_pruefen_intern(&conn, dir.path()).unwrap();
        assert!(pruefung.alles_ok);
        assert_eq!(pruefung.medien_gesamt, 3);
        assert_eq!(pruefung.medien_ok, 3);

        // Finanzierungs- und Dashboard-Auswertung inkl. auslaufender Zinsbindung <= 12 Monate
        let heute = Local::now().date_naive();
        let jahr = heute.year();
        let fin = finanzierungen_uebersicht_db(&conn, None, None).unwrap();
        assert_eq!(fin.darlehen.len(), 4);
        assert!(fin.darlehen.iter().any(|d| d.darlehen.status == "abgeloest"));

        let dash = dashboard_daten_db(&conn, None).unwrap();
        assert!(dash.jahres_entwicklung.len() >= 2);
        assert!(!dash.finanzierungen.auslaufende_zinsbindungen.is_empty());
        assert_eq!(dash.instandhaltung_satz_cent_pro_qm, 1000);
        assert!(dash.instandhaltung_puffer_jahr_cent > 0);

        let dash_custom = dashboard_daten_db_mit_satz(&conn, None, 1500).unwrap();
        assert_eq!(dash_custom.instandhaltung_satz_cent_pro_qm, 1500);
        assert_eq!(
            dash_custom.instandhaltung_puffer_jahr_cent,
            ((dash_custom.gesamt_flaeche_hundertstel_qm * 1500) + 50) / 100
        );

        // Zählerverbräuche & Vorjahresvergleich
        let verbrauch = zaehler_verbrauch_uebersicht_db(&conn, None, Some(jahr)).unwrap();
        assert!(verbrauch
            .zeilen
            .iter()
            .any(|z| z.verbrauch_aktuell_tausendstel.is_some()
                && z.verbrauch_vorjahr_tausendstel.is_some()));

        // Vorjahres-Vollständigkeit für Musterweg 12 in Anlage V & NK-Abrechnung
        let muster_id: i64 = conn
            .query_row(
                "SELECT id FROM objekte WHERE bezeichnung = 'Musterweg 12'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let av = anlage_v_berechnen_db(&conn, jahr, Some(muster_id)).unwrap();
        assert!(av
            .pruef_hinweise
            .iter()
            .any(|h| h.kategorie == "vorjahr_fehlend"));
        assert!(av
            .pruef_hinweise
            .iter()
            .any(|h| h.kategorie == "vorjahr_unvollstaendig"));

        let nk_muster = nk_abrechnung_berechnen_db(
            &conn,
            muster_id,
            &format!("{:04}-01-01", jahr),
            &format!("{:04}-12-31", jahr),
        )
        .unwrap();
        assert!(nk_muster
            .pruef_hinweise
            .iter()
            .any(|h| h.titel.contains("fehlt bisher")));
        assert!(nk_muster
            .pruef_hinweise
            .iter()
            .any(|h| h.titel.contains("unvollständig")));

        // Zweiter Aufruf auf nicht-leerer DB muss abbrechen
        assert!(beispielbestand_laden(&mut conn, dir.path()).is_err());
    }

    #[test]
    fn aelterer_beispielordner_wird_idempotent_ergaenzt_und_pruefung_gruen() {
        let basis = tempdir().unwrap();
        let beispiel_dir = basis.path().join("Enhed-Beispiel");
        fs::create_dir_all(&beispiel_dir).unwrap();

        let jahr = Local::now().date_naive().year();

        // Ältere Beispiel-DB mit nur einem Objekt (ohne Darlehen, Zähler, NK, Medien, Vorjahr)
        {
            let (conn, _) = datenbank_oeffnen_und_migrieren(&beispiel_dir).unwrap();
            conn.execute(
                "INSERT INTO objekte (bezeichnung, strasse, plz, ort)
                 VALUES ('Lindenstraße 14', 'Lindenstraße 14', '80331', 'München')",
                [],
            )
            .unwrap();
            let oid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
                 VALUES (?1, 'OG links', 'vermietet', 6550)",
                params![oid],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO buchungen (
                    objekt_id, buchungsart, zahlungsstatus, kostenart, aussteller,
                    zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent
                 ) VALUES (?1, 'ausgabe', 'bezahlt', 'versicherung', 'Allianz', ?2, ?3, ?4, -96400)",
                params![
                    oid,
                    format!("{:04}-01-12", jahr),
                    format!("{:04}-01-01", jahr),
                    format!("{:04}-12-31", jahr),
                ],
            )
            .unwrap();
        }

        // Öffnen über AppState::oeffne_datenordner muss automatisch ergänzen
        let state = AppState::neu(Einstellungen::default());
        assert_eq!(state.oeffne_datenordner(&beispiel_dir).unwrap(), 4);

        let (darl_1, zaehl_1, nk_1, med_1, vj_1) = state
            .with_conn(|conn| {
                let pruefung = bestand_pruefen_intern(conn, &beispiel_dir)?;
                assert!(pruefung.alles_ok);
                assert_eq!(pruefung.medien_gesamt, 3);
                assert_eq!(pruefung.medien_ok, 3);

                let av = anlage_v_berechnen_db(conn, jahr, None)?;
                assert!(av
                    .pruef_hinweise
                    .iter()
                    .any(|h| h.kategorie == "vorjahr_unvollstaendig"));

                Ok((
                    conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM darlehen", [], |r| r.get(0))?,
                    conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM zaehler", [], |r| r.get(0))?,
                    conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM nk_abrechnungen", [], |r| {
                        r.get(0)
                    })?,
                    conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM medien", [], |r| r.get(0))?,
                    conn.query_row::<i64, _, _>(
                        "SELECT COUNT(*) FROM buchungen WHERE zahlungsdatum LIKE ?1",
                        params![format!("{:04}-%", jahr - 1)],
                        |r| r.get(0),
                    )?,
                ))
            })
            .unwrap();

        assert_eq!(darl_1, 4);
        assert!(zaehl_1 >= 4);
        assert_eq!(nk_1, 2);
        assert_eq!(med_1, 3);
        assert_eq!(vj_1, 5); // 1x Versicherung + 4x Grundsteuer im Vorjahr

        // Zweites Öffnen muss vollständig idempotent bleiben
        let state2 = AppState::neu(Einstellungen::default());
        assert_eq!(state2.oeffne_datenordner(&beispiel_dir).unwrap(), 4);

        let (darl_2, zaehl_2, nk_2, med_2, vj_2) = state2
            .with_conn(|conn| {
                Ok((
                    conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM darlehen", [], |r| r.get(0))?,
                    conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM zaehler", [], |r| r.get(0))?,
                    conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM nk_abrechnungen", [], |r| {
                        r.get(0)
                    })?,
                    conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM medien", [], |r| r.get(0))?,
                    conn.query_row::<i64, _, _>(
                        "SELECT COUNT(*) FROM buchungen WHERE zahlungsdatum LIKE ?1",
                        params![format!("{:04}-%", jahr - 1)],
                        |r| r.get(0),
                    )?,
                ))
            })
            .unwrap();

        assert_eq!((darl_1, zaehl_1, nk_1, med_1, vj_1), (darl_2, zaehl_2, nk_2, med_2, vj_2));
    }
}
