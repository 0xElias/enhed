use std::collections::{HashMap, HashSet};

use chrono::Local;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::beleg_archiv::opt_text_trim;
use crate::db::AppState;
use crate::error::{AppError, AppResult};
use crate::mietkonto::parse_datum;

pub const ERLAUBTE_ZAEHLER_ARTEN: &[&str] = &[
    "kaltwasser",
    "warmwasser",
    "heizung",
    "strom_allgemein",
    "gas",
    "sonstiges",
];

pub const ERLAUBTE_EINHEIT_LABELS: &[&str] = &["m³", "kWh", "Einheiten"];

pub const ERLAUBTE_ANLAESSE: &[&str] = &[
    "jahresablesung",
    "einzug",
    "auszug",
    "zaehlerwechsel",
    "zwischenstand",
];

fn default_true() -> bool {
    true
}

fn format_tausendstel(wert: i64) -> String {
    let vorzeichen = if wert < 0 { "-" } else { "" };
    let abs = wert.unsigned_abs();
    format!("{}{},{:03}", vorzeichen, abs / 1000, abs % 1000)
}

// ============================================================================
// Datenstrukturen (Tausendstel-Einheiten & Zehntel-Prozent in i64, keine Floats)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Zaehler {
    pub id: i64,
    pub objekt_id: i64,
    pub einheit_id: Option<i64>,
    pub art: String,
    pub zaehlernummer: String,
    pub bezeichnung: String,
    pub einheit_label: String,
    pub eichfrist_bis: Option<String>,
    pub aktiv: bool,
    pub ersetzt_durch_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZaehlerInput {
    pub objekt_id: i64,
    #[serde(default)]
    pub einheit_id: Option<i64>,
    pub art: String,
    pub zaehlernummer: String,
    pub bezeichnung: String,
    pub einheit_label: String,
    #[serde(default)]
    pub eichfrist_bis: Option<String>,
    #[serde(default = "default_true")]
    pub aktiv: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Zaehlerstand {
    pub id: i64,
    pub zaehler_id: i64,
    pub datum: String,
    pub stand_tausendstel: i64,
    pub anlass: String,
    pub notiz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZaehlerstandInput {
    pub zaehler_id: i64,
    pub datum: String,
    pub stand_tausendstel: i64,
    pub anlass: String,
    #[serde(default)]
    pub notiz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZaehlerstandSpeichernErgebnis {
    pub stand: Zaehlerstand,
    pub warnung_ruecklaeufig: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZaehlerWechselnInput {
    pub alter_zaehler_id: i64,
    pub wechsel_datum: String,
    pub endstand_alt_tausendstel: i64,
    pub neue_zaehlernummer: String,
    #[serde(default)]
    pub neue_bezeichnung: Option<String>,
    #[serde(default)]
    pub neue_eichfrist_bis: Option<String>,
    pub anfangsstand_neu_tausendstel: i64,
    #[serde(default)]
    pub notiz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZaehlerWechselnErgebnis {
    pub alter_zaehler: Zaehler,
    pub neuer_zaehler: Zaehler,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZaehlerStapelEintragInput {
    pub zaehler_id: i64,
    pub stand_tausendstel: i64,
    #[serde(default)]
    pub notiz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZaehlerStapelInput {
    pub objekt_id: i64,
    pub datum: String,
    pub anlass: String,
    pub eintraege: Vec<ZaehlerStapelEintragInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZaehlerStapelErgebnis {
    pub gespeichert: usize,
    pub warnungen: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZaehlerVerbrauchZeile {
    pub zaehler_id: i64,
    pub objekt_id: i64,
    pub einheit_id: Option<i64>,
    pub einheit_bezeichnung: Option<String>,
    pub art: String,
    pub zaehlernummer: String,
    pub bezeichnung: String,
    pub einheit_label: String,
    pub eichfrist_bis: Option<String>,
    pub aktiv: bool,
    pub ersetzt_durch_id: Option<i64>,
    pub verbrauch_aktuell_tausendstel: Option<i64>,
    pub verbrauch_vorjahr_tausendstel: Option<i64>,
    pub abweichung_prozent_zehntel: Option<i64>,
    pub letzter_stand: Option<Zaehlerstand>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZaehlerVerbrauchUebersicht {
    pub objekt_id: Option<i64>,
    pub jahr: i32,
    pub vorjahr: i32,
    pub zeilen: Vec<ZaehlerVerbrauchZeile>,
}

// ============================================================================
// DB-Helfer & Validierung
// ============================================================================

fn zaehler_aus_zeile(r: &rusqlite::Row<'_>) -> rusqlite::Result<Zaehler> {
    let aktiv_int: i64 = r.get(8)?;
    Ok(Zaehler {
        id: r.get(0)?,
        objekt_id: r.get(1)?,
        einheit_id: r.get(2)?,
        art: r.get(3)?,
        zaehlernummer: r.get(4)?,
        bezeichnung: r.get(5)?,
        einheit_label: r.get(6)?,
        eichfrist_bis: r.get(7)?,
        aktiv: aktiv_int != 0,
        ersetzt_durch_id: r.get(9)?,
    })
}

fn zaehlerstand_aus_zeile(r: &rusqlite::Row<'_>) -> rusqlite::Result<Zaehlerstand> {
    Ok(Zaehlerstand {
        id: r.get(0)?,
        zaehler_id: r.get(1)?,
        datum: r.get(2)?,
        stand_tausendstel: r.get(3)?,
        anlass: r.get(4)?,
        notiz: r.get(5)?,
    })
}

pub fn zaehler_lesen(conn: &Connection, id: i64) -> AppResult<Zaehler> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, objekt_id, einheit_id, art, zaehlernummer, bezeichnung,
                einheit_label, eichfrist_bis, aktiv, ersetzt_durch_id
         FROM zaehler WHERE id = ?1",
    )?;
    stmt.query_row(params![id], zaehler_aus_zeile)
        .optional()?
        .ok_or_else(|| AppError::NichtGefunden(format!("Zähler ID {}", id)))
}

fn zaehlerstand_lesen(conn: &Connection, id: i64) -> AppResult<Zaehlerstand> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, zaehler_id, datum, stand_tausendstel, anlass, notiz
         FROM zaehlerstaende WHERE id = ?1",
    )?;
    stmt.query_row(params![id], zaehlerstand_aus_zeile)
        .optional()?
        .ok_or_else(|| AppError::NichtGefunden(format!("Zählerstand ID {}", id)))
}

pub fn zaehler_liste_db(
    conn: &Connection,
    objekt_id: Option<i64>,
    einheit_id: Option<i64>,
) -> AppResult<Vec<Zaehler>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, objekt_id, einheit_id, art, zaehlernummer, bezeichnung,
                einheit_label, eichfrist_bis, aktiv, ersetzt_durch_id
         FROM zaehler
         WHERE (?1 IS NULL OR objekt_id = ?1)
           AND (?2 IS NULL OR einheit_id = ?2)
         ORDER BY aktiv DESC, objekt_id ASC, COALESCE(einheit_id, 0) ASC, art ASC, id ASC",
    )?;
    let liste = stmt
        .query_map(params![objekt_id, einheit_id], zaehler_aus_zeile)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(liste)
}

fn validiere_zaehler_input(conn: &Connection, input: &ZaehlerInput) -> AppResult<()> {
    if !ERLAUBTE_ZAEHLER_ARTEN.contains(&input.art.as_str()) {
        return Err(AppError::Validierung(format!(
            "Ungültige Zählerart '{}'.",
            input.art
        )));
    }
    if input.zaehlernummer.trim().is_empty() {
        return Err(AppError::Validierung(
            "Die Zählernummer darf nicht leer sein.".into(),
        ));
    }
    if input.bezeichnung.trim().is_empty() {
        return Err(AppError::Validierung(
            "Die Zählerbezeichnung darf nicht leer sein.".into(),
        ));
    }
    if !ERLAUBTE_EINHEIT_LABELS.contains(&input.einheit_label.as_str()) {
        return Err(AppError::Validierung(format!(
            "Ungültige Zählereinheit '{}'.",
            input.einheit_label
        )));
    }
    if let Some(ref eich) = opt_text_trim(&input.eichfrist_bis) {
        parse_datum(eich)?;
    }

    let objekt_ok: Option<i64> = conn
        .query_row(
            "SELECT id FROM objekte WHERE id = ?1",
            params![input.objekt_id],
            |r| r.get(0),
        )
        .optional()?;
    if objekt_ok.is_none() {
        return Err(AppError::NichtGefunden(format!("Objekt ID {}", input.objekt_id)));
    }

    if let Some(eid) = input.einheit_id {
        let einheit_objekt: Option<i64> = conn
            .query_row(
                "SELECT objekt_id FROM einheiten WHERE id = ?1",
                params![eid],
                |r| r.get(0),
            )
            .optional()?;
        match einheit_objekt {
            None => return Err(AppError::NichtGefunden(format!("Einheit ID {}", eid))),
            Some(oid) if oid != input.objekt_id => {
                return Err(AppError::Validierung(
                    "Die gewählte Einheit gehört nicht zum angegebenen Objekt.".into(),
                ));
            }
            _ => {}
        }
    }

    Ok(())
}

pub fn zaehler_speichern_db(
    conn: &Connection,
    id: Option<i64>,
    input: &ZaehlerInput,
) -> AppResult<Zaehler> {
    validiere_zaehler_input(conn, input)?;
    let nummer = input.zaehlernummer.trim();
    let bezeichnung = input.bezeichnung.trim();
    let eichfrist_bis = opt_text_trim(&input.eichfrist_bis);
    let aktiv_int = if input.aktiv { 1 } else { 0 };

    let z_id = if let Some(existing_id) = id {
        let aktuell = zaehler_lesen(conn, existing_id)?;
        let hat_vorgaenger: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM zaehler WHERE ersetzt_durch_id = ?1)",
            params![existing_id],
            |r| r.get(0),
        )?;
        let in_wechselkette = aktuell.ersetzt_durch_id.is_some() || hat_vorgaenger;
        if in_wechselkette
            && (input.objekt_id != aktuell.objekt_id
                || input.einheit_id != aktuell.einheit_id
                || input.art != aktuell.art
                || input.einheit_label != aktuell.einheit_label)
        {
            return Err(AppError::Validierung(
                "Objekt, Einheit, Zählerart und Einheit dürfen bei Zählern einer Wechselkette nicht geändert werden."
                    .into(),
            ));
        }
        if aktuell.ersetzt_durch_id.is_some() && input.aktiv {
            return Err(AppError::Validierung(
                "Ein bereits ersetzter Zähler kann nicht wieder aktiviert werden.".into(),
            ));
        }

        let geaendert = conn.execute(
            "UPDATE zaehler SET
                objekt_id = ?1, einheit_id = ?2, art = ?3, zaehlernummer = ?4,
                bezeichnung = ?5, einheit_label = ?6, eichfrist_bis = ?7, aktiv = ?8
             WHERE id = ?9",
            params![
                input.objekt_id,
                input.einheit_id,
                input.art,
                nummer,
                bezeichnung,
                input.einheit_label,
                eichfrist_bis,
                aktiv_int,
                existing_id,
            ],
        )?;
        if geaendert == 0 {
            return Err(AppError::NichtGefunden(format!("Zähler ID {}", existing_id)));
        }
        existing_id
    } else {
        conn.execute(
            "INSERT INTO zaehler (
                objekt_id, einheit_id, art, zaehlernummer, bezeichnung,
                einheit_label, eichfrist_bis, aktiv
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                input.objekt_id,
                input.einheit_id,
                input.art,
                nummer,
                bezeichnung,
                input.einheit_label,
                eichfrist_bis,
                aktiv_int,
            ],
        )?;
        conn.last_insert_rowid()
    };

    zaehler_lesen(conn, z_id)
}

pub fn zaehler_loeschen_db(conn: &Connection, id: i64) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    let zu_loeschen = zaehler_lesen(&tx, id)?;

    // Wechselkette vor dem Löschen reparieren (bevor ON DELETE SET NULL greift):
    if let Some(nachfolger_id) = zu_loeschen.ersetzt_durch_id {
        tx.execute(
            "UPDATE zaehler SET ersetzt_durch_id = ?1 WHERE ersetzt_durch_id = ?2",
            params![nachfolger_id, id],
        )?;
    } else {
        tx.execute(
            "UPDATE zaehler SET ersetzt_durch_id = NULL, aktiv = 1 WHERE ersetzt_durch_id = ?1",
            params![id],
        )?;
    }

    let geloescht = tx.execute("DELETE FROM zaehler WHERE id = ?1", params![id])?;
    if geloescht == 0 {
        return Err(AppError::NichtGefunden(format!("Zähler ID {}", id)));
    }
    tx.commit()?;
    Ok(())
}

pub fn zaehlerstaende_liste_db(conn: &Connection, zaehler_id: i64) -> AppResult<Vec<Zaehlerstand>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, zaehler_id, datum, stand_tausendstel, anlass, notiz
         FROM zaehlerstaende
         WHERE zaehler_id = ?1
         ORDER BY datum DESC, id DESC",
    )?;
    let liste = stmt
        .query_map(params![zaehler_id], zaehlerstand_aus_zeile)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(liste)
}

fn pruefe_ruecklaeufigen_stand(
    conn: &Connection,
    zaehler_id: i64,
    datum: &str,
    stand_tausendstel: i64,
) -> AppResult<Option<String>> {
    let vorheriger: Option<(String, i64)> = conn
        .query_row(
            "SELECT datum, stand_tausendstel
             FROM zaehlerstaende
             WHERE zaehler_id = ?1 AND datum <= ?2
             ORDER BY datum DESC, id DESC
             LIMIT 1",
            params![zaehler_id, datum],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;

    let nachfolger: Option<(String, i64)> = conn
        .query_row(
            "SELECT datum, stand_tausendstel
             FROM zaehlerstaende
             WHERE zaehler_id = ?1 AND datum >= ?2
             ORDER BY datum ASC, id ASC
             LIMIT 1",
            params![zaehler_id, datum],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;

    let mut warnungen = Vec::new();
    if let Some((prev_datum, prev_stand)) = vorheriger {
        if stand_tausendstel < prev_stand {
            warnungen.push(format!(
                "Rückläufiger Stand: {} liegt unter dem vorherigen Stand {} vom {}.",
                format_tausendstel(stand_tausendstel),
                format_tausendstel(prev_stand),
                prev_datum,
            ));
        }
    }
    if let Some((next_datum, next_stand)) = nachfolger {
        if stand_tausendstel > next_stand {
            warnungen.push(format!(
                "Rückläufiger Stand: {} liegt über dem nachfolgenden Stand {} vom {}.",
                format_tausendstel(stand_tausendstel),
                format_tausendstel(next_stand),
                next_datum,
            ));
        }
    }

    if warnungen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(warnungen.join(" ")))
    }
}

pub fn zaehlerstand_speichern_db(
    conn: &Connection,
    input: &ZaehlerstandInput,
) -> AppResult<ZaehlerstandSpeichernErgebnis> {
    let zaehler = zaehler_lesen(conn, input.zaehler_id)?;
    if zaehler.ersetzt_durch_id.is_some() {
        return Err(AppError::Validierung(
            "Für einen bereits ersetzten Zähler können keine neuen Zählerstände erfasst werden."
                .into(),
        ));
    }
    let datum = input.datum.trim();
    parse_datum(datum)?;

    if input.stand_tausendstel < 0 {
        return Err(AppError::Validierung(
            "Der Zählerstand darf nicht negativ sein.".into(),
        ));
    }
    if !ERLAUBTE_ANLAESSE.contains(&input.anlass.as_str()) {
        return Err(AppError::Validierung(format!(
            "Ungültiger Ableseanlass '{}'.",
            input.anlass
        )));
    }
    let notiz = opt_text_trim(&input.notiz);

    let warnung_ruecklaeufig =
        pruefe_ruecklaeufigen_stand(conn, input.zaehler_id, datum, input.stand_tausendstel)?;

    conn.execute(
        "INSERT INTO zaehlerstaende (zaehler_id, datum, stand_tausendstel, anlass, notiz)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            input.zaehler_id,
            datum,
            input.stand_tausendstel,
            input.anlass,
            notiz,
        ],
    )?;
    let id = conn.last_insert_rowid();
    let stand = zaehlerstand_lesen(conn, id)?;

    Ok(ZaehlerstandSpeichernErgebnis {
        stand,
        warnung_ruecklaeufig,
    })
}

pub fn zaehlerstand_loeschen_db(conn: &Connection, id: i64) -> AppResult<()> {
    let geloescht = conn.execute("DELETE FROM zaehlerstaende WHERE id = ?1", params![id])?;
    if geloescht == 0 {
        return Err(AppError::NichtGefunden(format!("Zählerstand ID {}", id)));
    }
    Ok(())
}

pub fn zaehlerstaende_stapel_speichern_db(
    conn: &mut Connection,
    input: &ZaehlerStapelInput,
) -> AppResult<ZaehlerStapelErgebnis> {
    if input.eintraege.is_empty() {
        return Err(AppError::Validierung(
            "Mindestens ein Zählerstand muss für die Stapel-Ablesung angegeben sein.".into(),
        ));
    }
    let datum = input.datum.trim();
    parse_datum(datum)?;
    if !ERLAUBTE_ANLAESSE.contains(&input.anlass.as_str()) {
        return Err(AppError::Validierung(format!(
            "Ungültiger Ableseanlass '{}'.",
            input.anlass
        )));
    }

    let objekt_ok: Option<i64> = conn
        .query_row(
            "SELECT id FROM objekte WHERE id = ?1",
            params![input.objekt_id],
            |r| r.get(0),
        )
        .optional()?;
    if objekt_ok.is_none() {
        return Err(AppError::NichtGefunden(format!("Objekt ID {}", input.objekt_id)));
    }

    let tx = conn.transaction()?;
    let mut gespeichert: usize = 0;
    let mut warnungen: Vec<String> = Vec::new();

    for eintrag in &input.eintraege {
        let z = zaehler_lesen(&tx, eintrag.zaehler_id)?;
        if z.objekt_id != input.objekt_id {
            return Err(AppError::Validierung(format!(
                "Zähler '{}' gehört nicht zum ausgewählten Objekt.",
                z.bezeichnung
            )));
        }
        if z.ersetzt_durch_id.is_some() {
            return Err(AppError::Validierung(format!(
                "Zähler '{}' wurde bereits ersetzt und kann nicht mehr abgelesen werden.",
                z.bezeichnung
            )));
        }
        if eintrag.stand_tausendstel < 0 {
            return Err(AppError::Validierung(format!(
                "Der Zählerstand für '{}' darf nicht negativ sein.",
                z.bezeichnung
            )));
        }

        if let Some(w) =
            pruefe_ruecklaeufigen_stand(&tx, z.id, datum, eintrag.stand_tausendstel)?
        {
            warnungen.push(format!("{} ({}): {}", z.bezeichnung, z.zaehlernummer, w));
        }

        let notiz = opt_text_trim(&eintrag.notiz);
        tx.execute(
            "INSERT INTO zaehlerstaende (zaehler_id, datum, stand_tausendstel, anlass, notiz)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![z.id, datum, eintrag.stand_tausendstel, input.anlass, notiz],
        )?;
        gespeichert += 1;
    }

    tx.commit()?;
    Ok(ZaehlerStapelErgebnis {
        gespeichert,
        warnungen,
    })
}

pub fn zaehler_wechseln_db(
    conn: &mut Connection,
    input: &ZaehlerWechselnInput,
) -> AppResult<ZaehlerWechselnErgebnis> {
    let alter = zaehler_lesen(conn, input.alter_zaehler_id)?;
    if alter.ersetzt_durch_id.is_some() {
        return Err(AppError::Validierung(
            "Dieser Zähler wurde bereits durch einen Nachfolger ersetzt.".into(),
        ));
    }

    let wechsel_datum = input.wechsel_datum.trim();
    parse_datum(wechsel_datum)?;

    if input.endstand_alt_tausendstel < 0 || input.anfangsstand_neu_tausendstel < 0 {
        return Err(AppError::Validierung(
            "Endstand und Anfangsstand dürfen nicht negativ sein.".into(),
        ));
    }
    let neue_nummer = input.neue_zaehlernummer.trim();
    if neue_nummer.is_empty() {
        return Err(AppError::Validierung(
            "Die neue Zählernummer darf nicht leer sein.".into(),
        ));
    }
    let neue_bezeichnung = opt_text_trim(&input.neue_bezeichnung)
        .unwrap_or_else(|| alter.bezeichnung.clone());
    let neue_eichfrist = opt_text_trim(&input.neue_eichfrist_bis);
    if let Some(ref e) = neue_eichfrist {
        parse_datum(e)?;
    }
    let notiz = opt_text_trim(&input.notiz);

    let tx = conn.transaction()?;

    let letztes_datum: Option<String> = tx.query_row(
        "SELECT MAX(datum) FROM zaehlerstaende WHERE zaehler_id = ?1",
        params![alter.id],
        |r| r.get(0),
    )?;
    if let Some(ref max_d) = letztes_datum {
        if wechsel_datum < max_d.as_str() {
            return Err(AppError::Validierung(format!(
                "Das Wechseldatum ({}) darf nicht vor einer bereits erfassten Ablesung ({}) des Altzählers liegen.",
                wechsel_datum, max_d
            )));
        }
    }
    if let Some(warnung) =
        pruefe_ruecklaeufigen_stand(&tx, alter.id, wechsel_datum, input.endstand_alt_tausendstel)?
    {
        return Err(AppError::Validierung(warnung));
    }

    tx.execute(
        "INSERT INTO zaehlerstaende (zaehler_id, datum, stand_tausendstel, anlass, notiz)
         VALUES (?1, ?2, ?3, 'zaehlerwechsel', ?4)",
        params![alter.id, wechsel_datum, input.endstand_alt_tausendstel, notiz],
    )?;

    tx.execute(
        "INSERT INTO zaehler (
            objekt_id, einheit_id, art, zaehlernummer, bezeichnung,
            einheit_label, eichfrist_bis, aktiv
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)",
        params![
            alter.objekt_id,
            alter.einheit_id,
            alter.art,
            neue_nummer,
            neue_bezeichnung,
            alter.einheit_label,
            neue_eichfrist,
        ],
    )?;
    let neuer_id = tx.last_insert_rowid();

    tx.execute(
        "UPDATE zaehler SET aktiv = 0, ersetzt_durch_id = ?1 WHERE id = ?2",
        params![neuer_id, alter.id],
    )?;

    tx.execute(
        "INSERT INTO zaehlerstaende (zaehler_id, datum, stand_tausendstel, anlass, notiz)
         VALUES (?1, ?2, ?3, 'zaehlerwechsel', ?4)",
        params![
            neuer_id,
            wechsel_datum,
            input.anfangsstand_neu_tausendstel,
            notiz
        ],
    )?;

    tx.commit()?;

    Ok(ZaehlerWechselnErgebnis {
        alter_zaehler: zaehler_lesen(conn, alter.id)?,
        neuer_zaehler: zaehler_lesen(conn, neuer_id)?,
    })
}

// ============================================================================
// Periodenverbrauch (Tausendstel, inkl. Zählerwechsel-Kette) & Vergleich
// ============================================================================

/// Maximale Toleranz in Tagen vor `von`, innerhalb derer eine Ablesung vor Periodenbeginn
/// (z. B. Jahresendablesung im späten November/Dezember vor dem 01.01.) direkt als Startwert gilt.
const MAX_GRENZABLESUNG_TAGE_VOR_PERIODE: i64 = 45;

/// Berechnet den Verbrauch eines einzelnen Zählers (ohne Kettenverfolgung) im Zeitraum `[von, bis]`:
/// - Startstand: letzter Stand mit `datum <= von`, sofern dieser maximal 45 Tage vor `von` liegt
///   (und kein näher an `von` liegender Stand innerhalb `[von, bis]` mit nachfolgendem Endstand existiert);
///   andernfalls frühester Stand im Zeitraum `[von, bis]`.
/// - Endstand: letzter Stand in `staende[start_idx + 1..]` im Zeitraum `[von, bis]` mit `datum > start.datum`.
/// - Liegt kein gültiges Paar vor, liefert die Funktion `None`.
pub fn berechne_einzelzaehler_verbrauch_tausendstel(
    conn: &Connection,
    zaehler_id: i64,
    von: &str,
    bis: &str,
) -> AppResult<Option<i64>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, zaehler_id, datum, stand_tausendstel, anlass, notiz
         FROM zaehlerstaende
         WHERE zaehler_id = ?1 AND datum <= ?2
         ORDER BY datum ASC, id ASC",
    )?;
    let staende = stmt
        .query_map(params![zaehler_id, bis], zaehlerstand_aus_zeile)?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(verbrauch_aus_staenden(&staende, von, bis))
}

fn verbrauch_aus_staenden(staende: &[Zaehlerstand], von: &str, bis: &str) -> Option<i64> {
    if staende.len() < 2 || bis < von {
        return None;
    }

    let von_date = parse_datum(von).ok();
    let before_idx = staende
        .iter()
        .rposition(|s| s.datum.as_str() <= von)
        .filter(|&idx| {
            let s = &staende[idx];
            if s.datum.as_str() == von {
                return true;
            }
            match (von_date, parse_datum(&s.datum).ok()) {
                (Some(vd), Some(sd)) => (vd - sd).num_days() <= MAX_GRENZABLESUNG_TAGE_VOR_PERIODE,
                _ => false,
            }
        });

    let first_in_idx = staende
        .iter()
        .position(|s| s.datum.as_str() >= von && s.datum.as_str() <= bis);

    let hat_spaeteren_endstand = |idx: usize| -> bool {
        let s_datum = staende[idx].datum.as_str();
        staende[idx + 1..]
            .iter()
            .any(|e| e.datum.as_str() <= bis && e.datum.as_str() > s_datum)
    };

    let start_idx = match (before_idx, first_in_idx) {
        (Some(b_idx), Some(in_idx)) if staende[b_idx].datum.as_str() < von => {
            // Liegt kurz nach Periodenbeginn eine nähere Ablesung (mit weiterem Endstand im Zeitraum),
            // bevorzugen wir diese gegenüber einer älteren Vorperioden-Ablesung.
            let bevorzuge_in = match (
                von_date,
                parse_datum(&staende[b_idx].datum).ok(),
                parse_datum(&staende[in_idx].datum).ok(),
            ) {
                (Some(vd), Some(bd), Some(id_d)) => {
                    hat_spaeteren_endstand(in_idx) && (id_d - vd).num_days() < (vd - bd).num_days()
                }
                _ => false,
            };
            if bevorzuge_in {
                in_idx
            } else {
                b_idx
            }
        }
        (Some(b_idx), _) => b_idx,
        (None, Some(in_idx)) => in_idx,
        (None, None) => return None,
    };

    let start = &staende[start_idx];
    let end = staende[start_idx + 1..]
        .iter()
        .rfind(|s| {
            s.datum.as_str() >= von
                && s.datum.as_str() <= bis
                && s.datum.as_str() > start.datum.as_str()
        })?;

    Some(end.stand_tausendstel.saturating_sub(start.stand_tausendstel))
}

/// Ermittelt die vollständige Zählerwechsel-Kette (`Vorgänger -> ... -> Nachfolger`) zu `zaehler_id`.
fn ermittle_zaehler_kette(conn: &Connection, zaehler_id: i64) -> AppResult<Vec<i64>> {
    let mut besucht = HashSet::new();
    let mut aktuell = zaehler_id;

    // 1. Rückwärts bis zum ältesten Vorgänger gehen
    let mut stmt_prev = conn.prepare_cached(
        "SELECT id FROM zaehler WHERE ersetzt_durch_id = ?1 ORDER BY id ASC LIMIT 1",
    )?;
    while besucht.insert(aktuell) {
        let vorgaenger: Option<i64> = stmt_prev
            .query_row(params![aktuell], |r| r.get(0))
            .optional()?;
        match vorgaenger {
            Some(prev) => aktuell = prev,
            None => break,
        }
    }

    // 2. Vorwärts die gesamte Kette einsammeln
    let mut stmt_next =
        conn.prepare_cached("SELECT ersetzt_durch_id FROM zaehler WHERE id = ?1")?;
    let mut kette = Vec::new();
    let mut gesehen_vorwaerts = HashSet::new();
    let mut cursor = Some(aktuell);
    while let Some(id) = cursor {
        if !gesehen_vorwaerts.insert(id) {
            break;
        }
        kette.push(id);
        cursor = stmt_next
            .query_row(params![id], |r| r.get::<_, Option<i64>>(0))
            .optional()?
            .flatten();
    }

    Ok(kette)
}

/// Berechnet den Periodenverbrauch in Tausendsteln (`i64`) für `[von, bis]` über die gesamte
/// Zählerwechsel-Kette (`ersetzt_durch_id`), indem die gemessenen Einzelverbräuche aller
/// beteiligten Zähler der Kette im Zeitraum `[von, bis]` summiert werden.
/// Liefert ein beteiligter Zähler einen negativen Verbrauch, wird dieser sofort zurückgegeben,
/// damit er nicht durch einen positiven Nachfolger verdeckt wird.
pub fn berechne_periodenverbrauch_tausendstel(
    conn: &Connection,
    zaehler_id: i64,
    von: &str,
    bis: &str,
) -> AppResult<Option<i64>> {
    parse_datum(von)?;
    parse_datum(bis)?;

    let kette = ermittle_zaehler_kette(conn, zaehler_id)?;
    let mut summe: i64 = 0;
    let mut hat_wert = false;

    for zid in kette {
        if let Some(v) = berechne_einzelzaehler_verbrauch_tausendstel(conn, zid, von, bis)? {
            if v < 0 {
                return Ok(Some(v));
            }
            summe = summe.saturating_add(v);
            hat_wert = true;
        }
    }

    if hat_wert {
        Ok(Some(summe))
    } else {
        Ok(None)
    }
}

/// Rein ganzzahlige Abweichung in Zehntel-Prozent (z. B. `125` = `+12,5 %`).
pub fn berechne_abweichung_zehntel(aktuell: i64, vorjahr: i64) -> Option<i64> {
    if vorjahr <= 0 {
        return None;
    }
    let zaehler = (aktuell - vorjahr) as i128 * 1000;
    let vj = vorjahr as i128;
    let zehntel = if zaehler >= 0 {
        (zaehler + vj / 2) / vj
    } else {
        (zaehler - vj / 2) / vj
    };
    Some(zehntel as i64)
}

fn ermittle_kette_in_memory(
    zaehler_id: i64,
    vorgaenger_map: &HashMap<i64, i64>,
    nachfolger_map: &HashMap<i64, Option<i64>>,
) -> Vec<i64> {
    let mut besucht = HashSet::new();
    let mut aktuell = zaehler_id;
    while besucht.insert(aktuell) {
        match vorgaenger_map.get(&aktuell) {
            Some(&prev) => aktuell = prev,
            None => break,
        }
    }

    let mut kette = Vec::new();
    let mut gesehen = HashSet::new();
    let mut cursor = Some(aktuell);
    while let Some(id) = cursor {
        if !gesehen.insert(id) {
            break;
        }
        kette.push(id);
        cursor = nachfolger_map.get(&id).copied().flatten();
    }
    kette
}

fn berechne_kettenverbrauch_in_memory(
    kette: &[i64],
    staende_map: &HashMap<i64, Vec<Zaehlerstand>>,
    von: &str,
    bis: &str,
) -> Option<i64> {
    let mut summe: i64 = 0;
    let mut hat_wert = false;
    for &zid in kette {
        if let Some(staende) = staende_map.get(&zid) {
            if let Some(v) = verbrauch_aus_staenden(staende, von, bis) {
                if v < 0 {
                    return Some(v);
                }
                summe = summe.saturating_add(v);
                hat_wert = true;
            }
        }
    }
    if hat_wert {
        Some(summe)
    } else {
        None
    }
}

pub fn zaehler_verbrauch_uebersicht_db(
    conn: &Connection,
    objekt_id: Option<i64>,
    jahr: Option<i32>,
) -> AppResult<ZaehlerVerbrauchUebersicht> {
    let ziel_jahr = jahr.unwrap_or_else(|| {
        use chrono::Datelike;
        Local::now().year()
    });
    if !(1900..=2100).contains(&ziel_jahr) {
        return Err(AppError::Validierung(format!(
            "Ungültiges Jahr '{}' (erwartet 1900–2100).",
            ziel_jahr
        )));
    }
    let vorjahr = ziel_jahr - 1;

    let akt_von = format!("{:04}-01-01", ziel_jahr);
    let akt_bis = format!("{:04}-12-31", ziel_jahr);
    let vj_von = format!("{:04}-01-01", vorjahr);
    let vj_bis = format!("{:04}-12-31", vorjahr);

    let mut stmt_e = conn.prepare_cached("SELECT id, bezeichnung FROM einheiten")?;
    let einheiten_map: HashMap<i64, String> = stmt_e
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
        .collect::<Result<HashMap<_, _>, _>>()?;

    let zaehler = zaehler_liste_db(conn, objekt_id, None)?;

    // Wechselketten-Maps & alle Stände in einem einzigen Batch laden (kein N+1!)
    let mut vorgaenger_map: HashMap<i64, i64> = HashMap::new();
    let mut nachfolger_map: HashMap<i64, Option<i64>> = HashMap::with_capacity(zaehler.len());
    for z in &zaehler {
        nachfolger_map.insert(z.id, z.ersetzt_durch_id);
        if let Some(next_id) = z.ersetzt_durch_id {
            vorgaenger_map.entry(next_id).or_insert(z.id);
        }
    }

    let mut staende_map: HashMap<i64, Vec<Zaehlerstand>> = HashMap::with_capacity(zaehler.len());
    if let Some(oid) = objekt_id {
        let mut stmt_s = conn.prepare_cached(
            "SELECT zs.id, zs.zaehler_id, zs.datum, zs.stand_tausendstel, zs.anlass, zs.notiz
             FROM zaehlerstaende zs
             JOIN zaehler z ON z.id = zs.zaehler_id
             WHERE z.objekt_id = ?1
             ORDER BY zs.zaehler_id ASC, zs.datum ASC, zs.id ASC",
        )?;
        let rows = stmt_s.query_map(params![oid], zaehlerstand_aus_zeile)?;
        for r in rows {
            let s = r?;
            staende_map.entry(s.zaehler_id).or_default().push(s);
        }
    } else {
        let mut stmt_s = conn.prepare_cached(
            "SELECT id, zaehler_id, datum, stand_tausendstel, anlass, notiz
             FROM zaehlerstaende
             ORDER BY zaehler_id ASC, datum ASC, id ASC",
        )?;
        let rows = stmt_s.query_map([], zaehlerstand_aus_zeile)?;
        for r in rows {
            let s = r?;
            staende_map.entry(s.zaehler_id).or_default().push(s);
        }
    }

    let mut zeilen = Vec::with_capacity(zaehler.len());

    for z in zaehler {
        let einheit_bezeichnung = z
            .einheit_id
            .and_then(|eid| einheiten_map.get(&eid).cloned());

        let (verbrauch_aktuell, verbrauch_vorjahr) = if z.ersetzt_durch_id.is_some() {
            // Ersetzter Altzähler zeigt nur seine eigenen Werte; der Nachfolger trägt die Kette.
            let eigene = staende_map
                .get(&z.id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            (
                verbrauch_aus_staenden(eigene, &akt_von, &akt_bis),
                verbrauch_aus_staenden(eigene, &vj_von, &vj_bis),
            )
        } else {
            let kette = ermittle_kette_in_memory(z.id, &vorgaenger_map, &nachfolger_map);
            (
                berechne_kettenverbrauch_in_memory(&kette, &staende_map, &akt_von, &akt_bis),
                berechne_kettenverbrauch_in_memory(&kette, &staende_map, &vj_von, &vj_bis),
            )
        };

        let abweichung_prozent_zehntel = match (verbrauch_aktuell, verbrauch_vorjahr) {
            (Some(a), Some(v)) => berechne_abweichung_zehntel(a, v),
            _ => None,
        };

        let letzter_stand = staende_map.get(&z.id).and_then(|v| v.last()).cloned();

        zeilen.push(ZaehlerVerbrauchZeile {
            zaehler_id: z.id,
            objekt_id: z.objekt_id,
            einheit_id: z.einheit_id,
            einheit_bezeichnung,
            art: z.art,
            zaehlernummer: z.zaehlernummer,
            bezeichnung: z.bezeichnung,
            einheit_label: z.einheit_label,
            eichfrist_bis: z.eichfrist_bis,
            aktiv: z.aktiv,
            ersetzt_durch_id: z.ersetzt_durch_id,
            verbrauch_aktuell_tausendstel: verbrauch_aktuell,
            verbrauch_vorjahr_tausendstel: verbrauch_vorjahr,
            abweichung_prozent_zehntel,
            letzter_stand,
        });
    }

    Ok(ZaehlerVerbrauchUebersicht {
        objekt_id,
        jahr: ziel_jahr,
        vorjahr,
        zeilen,
    })
}

// ============================================================================
// Tauri-Commands
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn zaehler_liste(
    state: State<'_, AppState>,
    objekt_id: Option<i64>,
    einheit_id: Option<i64>,
) -> AppResult<Vec<Zaehler>> {
    state.with_conn(|conn| zaehler_liste_db(conn, objekt_id, einheit_id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn zaehler_speichern(
    state: State<'_, AppState>,
    id: Option<i64>,
    input: ZaehlerInput,
) -> AppResult<Zaehler> {
    state.with_conn(|conn| zaehler_speichern_db(conn, id, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn zaehler_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.with_conn(|conn| zaehler_loeschen_db(conn, id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn zaehler_wechseln(
    state: State<'_, AppState>,
    input: ZaehlerWechselnInput,
) -> AppResult<ZaehlerWechselnErgebnis> {
    state.with_conn_mut(|conn| zaehler_wechseln_db(conn, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn zaehlerstaende_liste(
    state: State<'_, AppState>,
    zaehler_id: i64,
) -> AppResult<Vec<Zaehlerstand>> {
    state.with_conn(|conn| zaehlerstaende_liste_db(conn, zaehler_id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn zaehlerstand_speichern(
    state: State<'_, AppState>,
    input: ZaehlerstandInput,
) -> AppResult<ZaehlerstandSpeichernErgebnis> {
    state.with_conn(|conn| zaehlerstand_speichern_db(conn, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn zaehlerstaende_stapel_speichern(
    state: State<'_, AppState>,
    input: ZaehlerStapelInput,
) -> AppResult<ZaehlerStapelErgebnis> {
    state.with_conn_mut(|conn| zaehlerstaende_stapel_speichern_db(conn, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn zaehlerstand_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.with_conn(|conn| zaehlerstand_loeschen_db(conn, id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn zaehler_verbrauch_uebersicht(
    state: State<'_, AppState>,
    objekt_id: Option<i64>,
    jahr: Option<i32>,
) -> AppResult<ZaehlerVerbrauchUebersicht> {
    state.with_conn(|conn| zaehler_verbrauch_uebersicht_db(conn, objekt_id, jahr))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use tempfile::tempdir;

    fn lege_test_objekt_und_einheit_an(conn: &Connection) -> (i64, i64) {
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
        let eid = conn.last_insert_rowid();
        (oid, eid)
    }

    #[test]
    fn periodenverbrauch_tausendstel_und_zehntel_prozent_genauigkeit() {
        let dir = tempdir().unwrap();
        let (conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, eid) = lege_test_objekt_und_einheit_an(&conn);

        let z = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: Some(eid),
                art: "kaltwasser".into(),
                zaehlernummer: "KW-001".into(),
                bezeichnung: "Kaltwasser Bad".into(),
                einheit_label: "m³".into(),
                eichfrist_bis: Some("2030-12-31".into()),
                aktiv: true,
            },
        )
        .unwrap();

        // Vorjahr 2025: 100,000 m³ -> 140,000 m³ = 40,000 m³
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z.id,
                datum: "2024-12-31".into(),
                stand_tausendstel: 100_000,
                anlass: "jahresablesung".into(),
                notiz: None,
            },
        )
        .unwrap();
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z.id,
                datum: "2025-12-31".into(),
                stand_tausendstel: 140_000,
                anlass: "jahresablesung".into(),
                notiz: None,
            },
        )
        .unwrap();
        // Aktuelles Jahr 2026: 140,000 m³ -> 185,000 m³ = 45,000 m³ (+12,5 % -> +125 Zehntel-%)
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z.id,
                datum: "2026-12-31".into(),
                stand_tausendstel: 185_000,
                anlass: "jahresablesung".into(),
                notiz: None,
            },
        )
        .unwrap();

        let ueb = zaehler_verbrauch_uebersicht_db(&conn, Some(oid), Some(2026)).unwrap();
        assert_eq!(ueb.jahr, 2026);
        assert_eq!(ueb.vorjahr, 2025);
        assert_eq!(ueb.zeilen.len(), 1);
        assert_eq!(ueb.zeilen[0].verbrauch_vorjahr_tausendstel, Some(40_000));
        assert_eq!(ueb.zeilen[0].verbrauch_aktuell_tausendstel, Some(45_000));
        assert_eq!(ueb.zeilen[0].abweichung_prozent_zehntel, Some(125));
        assert_eq!(
            berechne_abweichung_zehntel(90_000, 100_000),
            Some(-100)
        );
    }

    #[test]
    fn zaehlerwechsel_kontinuitaet_ueber_vorgaenger_nachfolger_kette() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, eid) = lege_test_objekt_und_einheit_an(&conn);

        let z_alt = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: Some(eid),
                art: "heizung".into(),
                zaehlernummer: "HZ-ALT".into(),
                bezeichnung: "Wärmezähler EG".into(),
                einheit_label: "kWh".into(),
                eichfrist_bis: Some("2026-06-30".into()),
                aktiv: true,
            },
        )
        .unwrap();

        // Vorjahr 2025: 1.000,000 -> 3.000,000 = 2.000,000 kWh
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z_alt.id,
                datum: "2024-12-31".into(),
                stand_tausendstel: 1_000_000,
                anlass: "jahresablesung".into(),
                notiz: None,
            },
        )
        .unwrap();
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z_alt.id,
                datum: "2025-12-31".into(),
                stand_tausendstel: 3_000_000,
                anlass: "jahresablesung".into(),
                notiz: None,
            },
        )
        .unwrap();

        // Wechsel am 2026-07-01 bei Endstand 4.250,000 (1.250,000 kWh im 1. Halbjahr), neuer Zähler startet bei 10,000
        let wechsel = zaehler_wechseln_db(
            &mut conn,
            &ZaehlerWechselnInput {
                alter_zaehler_id: z_alt.id,
                wechsel_datum: "2026-07-01".into(),
                endstand_alt_tausendstel: 4_250_000,
                neue_zaehlernummer: "HZ-NEU".into(),
                neue_bezeichnung: None,
                neue_eichfrist_bis: Some("2032-12-31".into()),
                anfangsstand_neu_tausendstel: 10_000,
                notiz: Some("Turnuswechsel".into()),
            },
        )
        .unwrap();

        assert!(!wechsel.alter_zaehler.aktiv);
        assert_eq!(
            wechsel.alter_zaehler.ersetzt_durch_id,
            Some(wechsel.neuer_zaehler.id)
        );
        assert!(wechsel.neuer_zaehler.aktiv);
        assert_eq!(wechsel.neuer_zaehler.ersetzt_durch_id, None);

        // Jahresende 2026 auf neuem Zähler: 960,000 (950,000 kWh im 2. Halbjahr)
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: wechsel.neuer_zaehler.id,
                datum: "2026-12-31".into(),
                stand_tausendstel: 960_000,
                anlass: "jahresablesung".into(),
                notiz: None,
            },
        )
        .unwrap();

        // Kettenverbrauch 2026 = 1.250,000 + 950,000 = 2.200,000 kWh (sowohl von alt als auch neu aus)
        assert_eq!(
            berechne_periodenverbrauch_tausendstel(&conn, z_alt.id, "2026-01-01", "2026-12-31")
                .unwrap(),
            Some(2_200_000)
        );
        assert_eq!(
            berechne_periodenverbrauch_tausendstel(
                &conn,
                wechsel.neuer_zaehler.id,
                "2026-01-01",
                "2026-12-31"
            )
            .unwrap(),
            Some(2_200_000)
        );

        // In der Übersicht erbt der Nachfolger Vorjahr (2.000,000) und Gesamtjahr (2.200,000) -> +10,0 % (+100)
        let ueb = zaehler_verbrauch_uebersicht_db(&conn, Some(oid), Some(2026)).unwrap();
        let zeile_neu = ueb
            .zeilen
            .iter()
            .find(|r| r.zaehler_id == wechsel.neuer_zaehler.id)
            .unwrap();
        assert_eq!(zeile_neu.verbrauch_aktuell_tausendstel, Some(2_200_000));
        assert_eq!(zeile_neu.verbrauch_vorjahr_tausendstel, Some(2_000_000));
        assert_eq!(zeile_neu.abweichung_prozent_zehntel, Some(100));
    }

    #[test]
    fn ruecklaeufiger_stand_warnt_aber_speichert_und_stapel_ablesung_funktioniert() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, eid) = lege_test_objekt_und_einheit_an(&conn);

        let z1 = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: Some(eid),
                art: "warmwasser".into(),
                zaehlernummer: "WW-1".into(),
                bezeichnung: "Warmwasser".into(),
                einheit_label: "m³".into(),
                eichfrist_bis: None,
                aktiv: true,
            },
        )
        .unwrap();
        let z2 = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: None,
                art: "strom_allgemein".into(),
                zaehlernummer: "ST-ALLG".into(),
                bezeichnung: "Allgemeinstrom".into(),
                einheit_label: "kWh".into(),
                eichfrist_bis: None,
                aktiv: true,
            },
        )
        .unwrap();

        let erg1 = zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z1.id,
                datum: "2026-01-01".into(),
                stand_tausendstel: 50_000,
                anlass: "zwischenstand".into(),
                notiz: None,
            },
        )
        .unwrap();
        assert_eq!(erg1.warnung_ruecklaeufig, None);

        // Rückläufiger Stand auf z1 via Stapel-Ablesung -> wird trotzdem gespeichert + Warnung geliefert
        let stapel = zaehlerstaende_stapel_speichern_db(
            &mut conn,
            &ZaehlerStapelInput {
                objekt_id: oid,
                datum: "2026-12-31".into(),
                anlass: "jahresablesung".into(),
                eintraege: vec![
                    ZaehlerStapelEintragInput {
                        zaehler_id: z1.id,
                        stand_tausendstel: 48_500,
                        notiz: Some("Zahlendreher korrigiert".into()),
                    },
                    ZaehlerStapelEintragInput {
                        zaehler_id: z2.id,
                        stand_tausendstel: 312_450,
                        notiz: None,
                    },
                ],
            },
        )
        .unwrap();

        assert_eq!(stapel.gespeichert, 2);
        assert_eq!(stapel.warnungen.len(), 1);
        assert!(stapel.warnungen[0].contains("WW-1"));
        assert_eq!(zaehlerstaende_liste_db(&conn, z1.id).unwrap().len(), 2);
        assert_eq!(zaehlerstaende_liste_db(&conn, z2.id).unwrap().len(), 1);
    }

    #[test]
    fn tagesgleiche_ablesungen_und_verspaetete_neujahrsablesung_ohne_mehrjahresfehler() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, eid) = lege_test_objekt_und_einheit_an(&conn);

        // 1. Zwei Ablesungen am selben Tag (2026-01-01) dürfen sich nicht rückwärts subtrahieren!
        let z_same = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: Some(eid),
                art: "kaltwasser".into(),
                zaehlernummer: "KW-SAME".into(),
                bezeichnung: "Kaltwasser Same-Day".into(),
                einheit_label: "m³".into(),
                eichfrist_bis: None,
                aktiv: true,
            },
        )
        .unwrap();
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z_same.id,
                datum: "2026-01-01".into(),
                stand_tausendstel: 100_000,
                anlass: "einzug".into(),
                notiz: None,
            },
        )
        .unwrap();
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z_same.id,
                datum: "2026-01-01".into(),
                stand_tausendstel: 105_000,
                anlass: "zwischenstand".into(),
                notiz: Some("Nachmittags-Korrektur".into()),
            },
        )
        .unwrap();

        assert_eq!(
            berechne_einzelzaehler_verbrauch_tausendstel(&conn, z_same.id, "2026-01-01", "2026-12-31")
                .unwrap(),
            None
        );

        // Mit Jahresendstand 2026-12-31 (200,000) wird ab dem letzten Stand am 2026-01-01 (105,000) gerechnet -> 95,000
        zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z_same.id,
                datum: "2026-12-31".into(),
                stand_tausendstel: 200_000,
                anlass: "jahresablesung".into(),
                notiz: None,
            },
        )
        .unwrap();
        assert_eq!(
            berechne_einzelzaehler_verbrauch_tausendstel(&conn, z_same.id, "2026-01-01", "2026-12-31")
                .unwrap(),
            Some(95_000)
        );

        // 2. Verspätete Jahreswechsel-Ablesung am 03.01.2026 darf NICHT auf 01.01.2025 zurückgreifen!
        let z_jan3 = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: Some(eid),
                art: "warmwasser".into(),
                zaehlernummer: "WW-JAN3".into(),
                bezeichnung: "Warmwasser Jan-3".into(),
                einheit_label: "m³".into(),
                eichfrist_bis: None,
                aktiv: true,
            },
        )
        .unwrap();
        for (dat, st) in [
            ("2025-01-01", 100_000),
            ("2026-01-03", 150_000),
            ("2026-12-30", 210_000),
        ] {
            zaehlerstand_speichern_db(
                &conn,
                &ZaehlerstandInput {
                    zaehler_id: z_jan3.id,
                    datum: dat.into(),
                    stand_tausendstel: st,
                    anlass: "jahresablesung".into(),
                    notiz: None,
                },
            )
            .unwrap();
        }
        assert_eq!(
            berechne_periodenverbrauch_tausendstel(&conn, z_jan3.id, "2026-01-01", "2026-12-31")
                .unwrap(),
            Some(60_000)
        );

        // 3. Nachfolger-Prüfung (rückläufiger Zwischenstand), Ketten-Schutz & Ketten-Reparatur beim Löschen
        let nachtrag = zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z_jan3.id,
                datum: "2026-06-15".into(),
                stand_tausendstel: 250_000, // liegt über dem nachfolgenden Stand 210_000 vom 2026-12-30!
                anlass: "zwischenstand".into(),
                notiz: None,
            },
        )
        .unwrap();
        assert!(nachtrag.warnung_ruecklaeufig.is_some());
        zaehlerstand_loeschen_db(&conn, nachtrag.stand.id).unwrap();

        // Zählerwechsel vor letzter Ablesung muss abgelehnt werden
        assert!(zaehler_wechseln_db(
            &mut conn,
            &ZaehlerWechselnInput {
                alter_zaehler_id: z_jan3.id,
                wechsel_datum: "2026-06-01".into(),
                endstand_alt_tausendstel: 220_000,
                neue_zaehlernummer: "WW-NEU-1".into(),
                neue_bezeichnung: None,
                neue_eichfrist_bis: None,
                anfangsstand_neu_tausendstel: 0,
                notiz: None,
            }
        )
        .is_err());

        let w1 = zaehler_wechseln_db(
            &mut conn,
            &ZaehlerWechselnInput {
                alter_zaehler_id: z_jan3.id,
                wechsel_datum: "2026-12-31".into(),
                endstand_alt_tausendstel: 212_000,
                neue_zaehlernummer: "WW-NEU-1".into(),
                neue_bezeichnung: None,
                neue_eichfrist_bis: None,
                anfangsstand_neu_tausendstel: 0,
                notiz: None,
            },
        )
        .unwrap();

        // Ablesung auf bereits ersetztem Zähler muss abgelehnt werden
        assert!(zaehlerstand_speichern_db(
            &conn,
            &ZaehlerstandInput {
                zaehler_id: z_jan3.id,
                datum: "2027-01-15".into(),
                stand_tausendstel: 213_000,
                anlass: "zwischenstand".into(),
                notiz: None,
            }
        )
        .is_err());

        // Löschen des Nachfolgers stellt aktiv = 1 am Vorgänger wieder her
        zaehler_loeschen_db(&conn, w1.neuer_zaehler.id).unwrap();
        let wiederhergestellt = zaehler_lesen(&conn, z_jan3.id).unwrap();
        assert!(wiederhergestellt.aktiv);
        assert_eq!(wiederhergestellt.ersetzt_durch_id, None);
    }
}
