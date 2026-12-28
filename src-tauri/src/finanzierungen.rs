use std::collections::{BTreeSet, HashSet};

use chrono::{Datelike, Local, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::beleg_archiv::opt_text_trim;
use crate::db::AppState;
use crate::error::{AppError, AppResult};
use crate::mietkonto::{parse_datum, tage_im_monat};

const ERLAUBTE_TYPEN: &[&str] = &["annuitaet", "endfaellig", "bauspar", "privat"];
const ERLAUBTE_RHYTHMEN: &[&str] = &["monatlich", "quartalsweise"];
const ERLAUBTE_STATUS: &[&str] = &["aktiv", "abgeloest"];
const MAX_TILGUNGSPLAN_JAHRE: i32 = 40;
const MAX_ZINSSATZ_BP: i64 = 100_000;
const MAX_DARLEHEN_BETRAG_CENT: i64 = 100_000_000_000;

fn default_monatlich() -> String {
    "monatlich".to_string()
}

fn default_aktiv() -> String {
    "aktiv".to_string()
}

// ============================================================================
// Datenstrukturen (strikte Cent-/Basispunkt-Ganzzahlen, keine Floats)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DarlehenObjektAnteil {
    pub objekt_id: i64,
    pub objekt_bezeichnung: String,
    pub anteil_prozent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DarlehenObjektAnteilInput {
    pub objekt_id: i64,
    pub anteil_prozent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DarlehenStand {
    pub id: i64,
    pub darlehen_id: i64,
    pub stichtag: String,
    pub restschuld_cent: i64,
    pub zinsen_jahr_cent: i64,
    pub tilgung_jahr_cent: i64,
    pub notiz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DarlehenStandInput {
    pub darlehen_id: i64,
    pub stichtag: String,
    pub restschuld_cent: i64,
    #[serde(default)]
    pub zinsen_jahr_cent: i64,
    #[serde(default)]
    pub tilgung_jahr_cent: i64,
    #[serde(default)]
    pub notiz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Darlehen {
    pub id: i64,
    pub bezeichnung: String,
    pub bank: String,
    pub darlehensnummer: Option<String>,
    pub typ: String,
    pub ursprungsbetrag_cent: i64,
    pub zinssatz_bp: i64,
    pub rate_cent: i64,
    pub zahlungsrhythmus: String,
    pub stichtag: String,
    pub restschuld_stichtag_cent: i64,
    pub zinsbindung_ende: Option<String>,
    pub sondertilgung_jahr_cent: i64,
    pub verwendungszweck: Option<String>,
    pub status: String,
    pub notizen: Option<String>,
    pub objekte: Vec<DarlehenObjektAnteil>,
    pub staende: Vec<DarlehenStand>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DarlehenInput {
    pub bezeichnung: String,
    pub bank: String,
    #[serde(default)]
    pub darlehensnummer: Option<String>,
    pub typ: String,
    pub ursprungsbetrag_cent: i64,
    pub zinssatz_bp: i64,
    pub rate_cent: i64,
    #[serde(default = "default_monatlich")]
    pub zahlungsrhythmus: String,
    pub stichtag: String,
    pub restschuld_stichtag_cent: i64,
    #[serde(default)]
    pub zinsbindung_ende: Option<String>,
    #[serde(default)]
    pub sondertilgung_jahr_cent: i64,
    #[serde(default)]
    pub verwendungszweck: Option<String>,
    #[serde(default = "default_aktiv")]
    pub status: String,
    #[serde(default)]
    pub notizen: Option<String>,
    #[serde(default)]
    pub objekte: Vec<DarlehenObjektAnteilInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TilgungsplanJahr {
    pub jahr: i32,
    pub anfangsschuld_cent: i64,
    pub zinsen_cent: i64,
    pub tilgung_cent: i64,
    pub sondertilgung_cent: i64,
    pub restschuld_ende_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DarlehenBerechnung {
    pub darlehen: Darlehen,
    pub basis_stichtag: String,
    pub basis_restschuld_cent: i64,
    pub aktuelle_restschuld_cent: i64,
    pub aktueller_monat_zins_cent: i64,
    pub aktueller_monat_tilgung_cent: i64,
    pub monatliche_rate_cent: i64,
    pub restschuld_zinsbindung_ende_cent: Option<i64>,
    pub getilgt_prozent_bp: i64,
    pub tilgungsplan: Vec<TilgungsplanJahr>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RestschuldVerlaufPunkt {
    pub jahr: i32,
    pub datum: String,
    pub gesamt_restschuld_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FinanzierungenUebersicht {
    pub stichtag: String,
    pub gesamt_restschuld_cent: i64,
    pub monatliche_belastung_cent: i64,
    pub monatliche_zinsen_cent: i64,
    pub monatliche_tilgung_cent: i64,
    pub naechste_zinsbindung: Option<String>,
    pub naechstes_darlehen_bezeichnung: Option<String>,
    pub darlehen: Vec<DarlehenBerechnung>,
    pub verlauf: Vec<RestschuldVerlaufPunkt>,
}

// ============================================================================
// DB-Zugriffe & Validierung
// ============================================================================

fn darlehen_objekte_lesen(conn: &Connection, darlehen_id: i64) -> AppResult<Vec<DarlehenObjektAnteil>> {
    let mut stmt = conn.prepare(
        "SELECT do.objekt_id, o.bezeichnung, do.anteil_prozent
         FROM darlehen_objekte do
         JOIN objekte o ON o.id = do.objekt_id
         WHERE do.darlehen_id = ?1
         ORDER BY do.anteil_prozent DESC, o.bezeichnung ASC",
    )?;
    let liste = stmt
        .query_map(params![darlehen_id], |r| {
            Ok(DarlehenObjektAnteil {
                objekt_id: r.get(0)?,
                objekt_bezeichnung: r.get(1)?,
                anteil_prozent: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(liste)
}

fn darlehen_staende_lesen(conn: &Connection, darlehen_id: i64) -> AppResult<Vec<DarlehenStand>> {
    let mut stmt = conn.prepare(
        "SELECT id, darlehen_id, stichtag, restschuld_cent, zinsen_jahr_cent, tilgung_jahr_cent, notiz
         FROM darlehen_staende
         WHERE darlehen_id = ?1
         ORDER BY stichtag ASC, id ASC",
    )?;
    let liste = stmt
        .query_map(params![darlehen_id], |r| {
            Ok(DarlehenStand {
                id: r.get(0)?,
                darlehen_id: r.get(1)?,
                stichtag: r.get(2)?,
                restschuld_cent: r.get(3)?,
                zinsen_jahr_cent: r.get(4)?,
                tilgung_jahr_cent: r.get(5)?,
                notiz: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(liste)
}

fn darlehen_aus_zeile(conn: &Connection, r: &rusqlite::Row<'_>) -> AppResult<Darlehen> {
    let id: i64 = r.get(0)?;
    Ok(Darlehen {
        id,
        bezeichnung: r.get(1)?,
        bank: r.get(2)?,
        darlehensnummer: r.get(3)?,
        typ: r.get(4)?,
        ursprungsbetrag_cent: r.get(5)?,
        zinssatz_bp: r.get(6)?,
        rate_cent: r.get(7)?,
        zahlungsrhythmus: r.get(8)?,
        stichtag: r.get(9)?,
        restschuld_stichtag_cent: r.get(10)?,
        zinsbindung_ende: r.get(11)?,
        sondertilgung_jahr_cent: r.get(12)?,
        verwendungszweck: r.get(13)?,
        status: r.get(14)?,
        notizen: r.get(15)?,
        objekte: darlehen_objekte_lesen(conn, id)?,
        staende: darlehen_staende_lesen(conn, id)?,
    })
}

pub fn darlehen_lesen(conn: &Connection, id: i64) -> AppResult<Darlehen> {
    let basis = conn
        .query_row(
            "SELECT id, bezeichnung, bank, darlehensnummer, typ,
                    ursprungsbetrag_cent, zinssatz_bp, rate_cent, zahlungsrhythmus,
                    stichtag, restschuld_stichtag_cent, zinsbindung_ende,
                    sondertilgung_jahr_cent, verwendungszweck, status, notizen
             FROM darlehen WHERE id = ?1",
            params![id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, i64>(10)?,
                    r.get::<_, Option<String>>(11)?,
                    r.get::<_, i64>(12)?,
                    r.get::<_, Option<String>>(13)?,
                    r.get::<_, String>(14)?,
                    r.get::<_, Option<String>>(15)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NichtGefunden(format!("Darlehen ID {}", id)))?;

    Ok(Darlehen {
        id: basis.0,
        bezeichnung: basis.1,
        bank: basis.2,
        darlehensnummer: basis.3,
        typ: basis.4,
        ursprungsbetrag_cent: basis.5,
        zinssatz_bp: basis.6,
        rate_cent: basis.7,
        zahlungsrhythmus: basis.8,
        stichtag: basis.9,
        restschuld_stichtag_cent: basis.10,
        zinsbindung_ende: basis.11,
        sondertilgung_jahr_cent: basis.12,
        verwendungszweck: basis.13,
        status: basis.14,
        notizen: basis.15,
        objekte: darlehen_objekte_lesen(conn, id)?,
        staende: darlehen_staende_lesen(conn, id)?,
    })
}

pub fn darlehen_liste_db(conn: &Connection, objekt_id: Option<i64>) -> AppResult<Vec<Darlehen>> {
    let mut stmt = conn.prepare(
        "SELECT d.id, d.bezeichnung, d.bank, d.darlehensnummer, d.typ,
                d.ursprungsbetrag_cent, d.zinssatz_bp, d.rate_cent, d.zahlungsrhythmus,
                d.stichtag, d.restschuld_stichtag_cent, d.zinsbindung_ende,
                d.sondertilgung_jahr_cent, d.verwendungszweck, d.status, d.notizen
         FROM darlehen d
         WHERE (?1 IS NULL OR EXISTS (
             SELECT 1 FROM darlehen_objekte do WHERE do.darlehen_id = d.id AND do.objekt_id = ?1
         ))
         ORDER BY CASE WHEN d.status = 'aktiv' THEN 0 ELSE 1 END,
                  COALESCE(d.zinsbindung_ende, '9999-12-31') ASC,
                  d.bezeichnung ASC, d.id ASC",
    )?;

    let mut rows = stmt.query(params![objekt_id])?;
    let mut ergebnis = Vec::new();
    while let Some(r) = rows.next()? {
        ergebnis.push(darlehen_aus_zeile(conn, r)?);
    }
    Ok(ergebnis)
}

fn validiere_darlehen_input(conn: &Connection, input: &DarlehenInput) -> AppResult<()> {
    if input.bezeichnung.trim().is_empty() {
        return Err(AppError::Validierung(
            "Die Darlehensbezeichnung darf nicht leer sein.".into(),
        ));
    }
    if input.bank.trim().is_empty() {
        return Err(AppError::Validierung(
            "Der Bank- bzw. Darlehensgebername darf nicht leer sein.".into(),
        ));
    }
    if !ERLAUBTE_TYPEN.contains(&input.typ.as_str()) {
        return Err(AppError::Validierung(format!(
            "Ungültiger Darlehenstyp '{}'.",
            input.typ
        )));
    }
    if !ERLAUBTE_RHYTHMEN.contains(&input.zahlungsrhythmus.as_str()) {
        return Err(AppError::Validierung(format!(
            "Ungültiger Zahlungsrhythmus '{}'.",
            input.zahlungsrhythmus
        )));
    }
    if !ERLAUBTE_STATUS.contains(&input.status.as_str()) {
        return Err(AppError::Validierung(format!(
            "Ungültiger Darlehensstatus '{}'.",
            input.status
        )));
    }
    if input.ursprungsbetrag_cent <= 0 || input.ursprungsbetrag_cent > MAX_DARLEHEN_BETRAG_CENT {
        return Err(AppError::Validierung(
            "Der Ursprungsbetrag muss zwischen 0,01 € und 1.000.000.000,00 € liegen.".into(),
        ));
    }
    if input.zinssatz_bp < 0 || input.zinssatz_bp > MAX_ZINSSATZ_BP {
        return Err(AppError::Validierung(
            "Der Zinssatz muss zwischen 0,00 % und 1.000,00 % (0–100.000 bp) liegen.".into(),
        ));
    }
    if input.rate_cent < 0 || input.rate_cent > MAX_DARLEHEN_BETRAG_CENT {
        return Err(AppError::Validierung(
            "Die Rate darf nicht negativ sein und 1.000.000.000,00 € nicht überschreiten.".into(),
        ));
    }
    if input.restschuld_stichtag_cent < 0
        || input.restschuld_stichtag_cent > MAX_DARLEHEN_BETRAG_CENT
    {
        return Err(AppError::Validierung(
            "Die Restschuld zum Stichtag muss zwischen 0,00 € und 1.000.000.000,00 € liegen."
                .into(),
        ));
    }
    if input.sondertilgung_jahr_cent < 0
        || input.sondertilgung_jahr_cent > MAX_DARLEHEN_BETRAG_CENT
    {
        return Err(AppError::Validierung(
            "Die jährliche Sondertilgung muss zwischen 0,00 € und 1.000.000.000,00 € liegen."
                .into(),
        ));
    }

    parse_datum(input.stichtag.trim())?;
    if let Some(ref zb) = opt_text_trim(&input.zinsbindung_ende) {
        parse_datum(zb)?;
    }

    let mut gesehene_objekte = HashSet::new();
    let mut summe_prozent: i64 = 0;
    for oa in &input.objekte {
        if !gesehene_objekte.insert(oa.objekt_id) {
            return Err(AppError::Validierung(
                "Ein Objekt darf pro Darlehen nur einmal zugeordnet werden.".into(),
            ));
        }
        if !(1..=100).contains(&oa.anteil_prozent) {
            return Err(AppError::Validierung(
                "Jeder Objektanteil muss zwischen 1 % und 100 % liegen.".into(),
            ));
        }
        summe_prozent += oa.anteil_prozent;

        let existiert: Option<i64> = conn
            .query_row(
                "SELECT id FROM objekte WHERE id = ?1",
                params![oa.objekt_id],
                |r| r.get(0),
            )
            .optional()?;
        if existiert.is_none() {
            return Err(AppError::NichtGefunden(format!("Objekt ID {}", oa.objekt_id)));
        }
    }
    if summe_prozent > 100 {
        return Err(AppError::Validierung(format!(
            "Die Summe der Objektanteile ({} %) darf 100 % nicht überschreiten.",
            summe_prozent
        )));
    }

    Ok(())
}

pub fn darlehen_speichern_db(
    conn: &mut Connection,
    id: Option<i64>,
    input: &DarlehenInput,
) -> AppResult<Darlehen> {
    validiere_darlehen_input(conn, input)?;

    let bezeichnung = input.bezeichnung.trim();
    let bank = input.bank.trim();
    let darlehensnummer = opt_text_trim(&input.darlehensnummer);
    let stichtag = input.stichtag.trim();
    let zinsbindung_ende = opt_text_trim(&input.zinsbindung_ende);
    let verwendungszweck = opt_text_trim(&input.verwendungszweck);
    let notizen = opt_text_trim(&input.notizen);

    let tx = conn.transaction()?;
    let darlehen_id = if let Some(existing_id) = id {
        let geaendert = tx.execute(
            "UPDATE darlehen SET
                bezeichnung = ?1, bank = ?2, darlehensnummer = ?3, typ = ?4,
                ursprungsbetrag_cent = ?5, zinssatz_bp = ?6, rate_cent = ?7,
                zahlungsrhythmus = ?8, stichtag = ?9, restschuld_stichtag_cent = ?10,
                zinsbindung_ende = ?11, sondertilgung_jahr_cent = ?12,
                verwendungszweck = ?13, status = ?14, notizen = ?15
             WHERE id = ?16",
            params![
                bezeichnung,
                bank,
                darlehensnummer,
                input.typ,
                input.ursprungsbetrag_cent,
                input.zinssatz_bp,
                input.rate_cent,
                input.zahlungsrhythmus,
                stichtag,
                input.restschuld_stichtag_cent,
                zinsbindung_ende,
                input.sondertilgung_jahr_cent,
                verwendungszweck,
                input.status,
                notizen,
                existing_id,
            ],
        )?;
        if geaendert == 0 {
            return Err(AppError::NichtGefunden(format!("Darlehen ID {}", existing_id)));
        }
        tx.execute(
            "DELETE FROM darlehen_objekte WHERE darlehen_id = ?1",
            params![existing_id],
        )?;
        existing_id
    } else {
        tx.execute(
            "INSERT INTO darlehen (
                bezeichnung, bank, darlehensnummer, typ,
                ursprungsbetrag_cent, zinssatz_bp, rate_cent, zahlungsrhythmus,
                stichtag, restschuld_stichtag_cent, zinsbindung_ende,
                sondertilgung_jahr_cent, verwendungszweck, status, notizen
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                bezeichnung,
                bank,
                darlehensnummer,
                input.typ,
                input.ursprungsbetrag_cent,
                input.zinssatz_bp,
                input.rate_cent,
                input.zahlungsrhythmus,
                stichtag,
                input.restschuld_stichtag_cent,
                zinsbindung_ende,
                input.sondertilgung_jahr_cent,
                verwendungszweck,
                input.status,
                notizen,
            ],
        )?;
        tx.last_insert_rowid()
    };

    for oa in &input.objekte {
        tx.execute(
            "INSERT INTO darlehen_objekte (darlehen_id, objekt_id, anteil_prozent)
             VALUES (?1, ?2, ?3)",
            params![darlehen_id, oa.objekt_id, oa.anteil_prozent],
        )?;
    }

    tx.commit()?;
    darlehen_lesen(conn, darlehen_id)
}

pub fn darlehen_loeschen_db(conn: &Connection, id: i64) -> AppResult<()> {
    let geloescht = conn.execute("DELETE FROM darlehen WHERE id = ?1", params![id])?;
    if geloescht == 0 {
        return Err(AppError::NichtGefunden(format!("Darlehen ID {}", id)));
    }
    Ok(())
}

pub fn darlehen_stand_speichern_db(
    conn: &Connection,
    input: &DarlehenStandInput,
) -> AppResult<DarlehenStand> {
    let existiert: Option<i64> = conn
        .query_row(
            "SELECT id FROM darlehen WHERE id = ?1",
            params![input.darlehen_id],
            |r| r.get(0),
        )
        .optional()?;
    if existiert.is_none() {
        return Err(AppError::NichtGefunden(format!(
            "Darlehen ID {}",
            input.darlehen_id
        )));
    }

    let stichtag = input.stichtag.trim();
    parse_datum(stichtag)?;
    if input.restschuld_cent < 0
        || input.zinsen_jahr_cent < 0
        || input.tilgung_jahr_cent < 0
        || input.restschuld_cent > MAX_DARLEHEN_BETRAG_CENT
        || input.zinsen_jahr_cent > MAX_DARLEHEN_BETRAG_CENT
        || input.tilgung_jahr_cent > MAX_DARLEHEN_BETRAG_CENT
    {
        return Err(AppError::Validierung(
            "Restschuld, Jahreszinsen und Jahrestilgung müssen zwischen 0,00 € und 1.000.000.000,00 € liegen."
                .into(),
        ));
    }
    let notiz = opt_text_trim(&input.notiz);

    conn.execute(
        "INSERT INTO darlehen_staende (
            darlehen_id, stichtag, restschuld_cent, zinsen_jahr_cent, tilgung_jahr_cent, notiz
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(darlehen_id, stichtag) DO UPDATE SET
            restschuld_cent = excluded.restschuld_cent,
            zinsen_jahr_cent = excluded.zinsen_jahr_cent,
            tilgung_jahr_cent = excluded.tilgung_jahr_cent,
            notiz = excluded.notiz",
        params![
            input.darlehen_id,
            stichtag,
            input.restschuld_cent,
            input.zinsen_jahr_cent,
            input.tilgung_jahr_cent,
            notiz,
        ],
    )?;

    conn.query_row(
        "SELECT id, darlehen_id, stichtag, restschuld_cent, zinsen_jahr_cent, tilgung_jahr_cent, notiz
         FROM darlehen_staende WHERE darlehen_id = ?1 AND stichtag = ?2",
        params![input.darlehen_id, stichtag],
        |r| {
            Ok(DarlehenStand {
                id: r.get(0)?,
                darlehen_id: r.get(1)?,
                stichtag: r.get(2)?,
                restschuld_cent: r.get(3)?,
                zinsen_jahr_cent: r.get(4)?,
                tilgung_jahr_cent: r.get(5)?,
                notiz: r.get(6)?,
            })
        },
    )
    .map_err(AppError::from)
}

pub fn darlehen_stand_loeschen_db(conn: &Connection, id: i64) -> AppResult<()> {
    let geloescht = conn.execute("DELETE FROM darlehen_staende WHERE id = ?1", params![id])?;
    if geloescht == 0 {
        return Err(AppError::NichtGefunden(format!("DarlehenStand ID {}", id)));
    }
    Ok(())
}

// ============================================================================
// Pure i64/i128 Simulation & Tilgungsplan
// ============================================================================

/// Monatlicher Zins in Cent (kaufmännisch gerundet):
/// `((restschuld * zinssatz_bp + 60_000) / 120_000)`.
#[inline]
pub fn berechne_monatszins_cent(restschuld_cent: i64, zinssatz_bp: i64) -> i64 {
    if restschuld_cent <= 0 || zinssatz_bp <= 0 {
        return 0;
    }
    ((restschuld_cent as i128 * zinssatz_bp as i128 + 60_000) / 120_000) as i64
}

fn naechster_monat(jahr: i32, monat: u32) -> (i32, u32) {
    if monat >= 12 {
        (jahr + 1, 1)
    } else {
        (jahr, monat + 1)
    }
}

fn erster_simulations_monat(basis_datum: NaiveDate) -> (i32, u32) {
    // Liegt der Stichtag in der zweiten Monatshälfte (z. B. 31.12.),
    // repräsentiert er das Monatsende -> Simulation beginnt im Folgemonat.
    if basis_datum.day() >= 15 {
        naechster_monat(basis_datum.year(), basis_datum.month())
    } else {
        (basis_datum.year(), basis_datum.month())
    }
}

fn monatsende_datum(jahr: i32, monat: u32) -> Option<NaiveDate> {
    let tag = tage_im_monat(jahr, monat);
    NaiveDate::from_ymd_opt(jahr, monat, tag)
}

/// Ermittelt die effektive Basis `max(darlehen.stichtag, letzter Jahresstand <= ziel_stichtag)`.
fn effektive_basis(darlehen: &Darlehen, ziel_stichtag: NaiveDate) -> AppResult<(NaiveDate, i64)> {
    let mut basis_datum = parse_datum(&darlehen.stichtag)?;
    let mut basis_restschuld = darlehen.restschuld_stichtag_cent;

    for stand in &darlehen.staende {
        let s_datum = parse_datum(&stand.stichtag)?;
        if s_datum <= ziel_stichtag && s_datum >= basis_datum {
            basis_datum = s_datum;
            basis_restschuld = stand.restschuld_cent;
        }
    }

    Ok((basis_datum, basis_restschuld))
}

/// Monatliches Äquivalent der Rate:
/// - `monatlich`: `rate_cent`
/// - `quartalsweise`: `(rate_cent + 1) / 3` (auf Cent gerundet; im Tilgungsplan wird quartalsweise
///   in Monat 3/6/9/12 die volle `rate_cent` gegen die aufgelaufenen Quartalszinsen verrechnet)
fn monatliche_aequivalent_rate(darlehen: &Darlehen, aktueller_zins: i64) -> i64 {
    if darlehen.status == "abgeloest" {
        return 0;
    }
    if darlehen.typ == "endfaellig" {
        return if darlehen.rate_cent > 0 {
            if darlehen.zahlungsrhythmus == "quartalsweise" {
                (darlehen.rate_cent + 1) / 3
            } else {
                darlehen.rate_cent
            }
        } else {
            aktueller_zins
        };
    }
    if darlehen.zahlungsrhythmus == "quartalsweise" {
        (darlehen.rate_cent + 1) / 3
    } else {
        darlehen.rate_cent
    }
}

/// Simuliert ein Darlehen monatlich ab `basis_datum` mit `basis_restschuld` bis `ziel_stichtag`.
/// Bei `zahlungsrhythmus == "quartalsweise"` laufen Zinsen monatlich auf und werden jeweils nach
/// 3 simulierten Monaten (`monate_seit_rate == 3`) mit der vollen Quartalsrate `rate_cent` verrechnet;
/// bei `endfaellig` erfolgt keine reguläre Tilgung (Restschuld sinkt nur durch jährliche Sondertilgung im Dezember).
fn simuliere_bis_datum(
    darlehen: &Darlehen,
    basis_datum: NaiveDate,
    basis_restschuld: i64,
    ziel_stichtag: NaiveDate,
) -> i64 {
    if darlehen.status == "abgeloest" || basis_restschuld <= 0 {
        return 0;
    }
    if ziel_stichtag <= basis_datum {
        return basis_restschuld;
    }

    let mut restschuld = basis_restschuld;
    let (mut jahr, mut monat) = erster_simulations_monat(basis_datum);
    let mut quartal_zins_akku: i64 = 0;
    let mut monate_seit_rate: u32 = 0;

    while monatsende_datum(jahr, monat).map_or(false, |d| d <= ziel_stichtag) && restschuld > 0 {
        let zins = berechne_monatszins_cent(restschuld, darlehen.zinssatz_bp);

        if darlehen.typ != "endfaellig" && darlehen.rate_cent > 0 {
            if darlehen.zahlungsrhythmus == "quartalsweise" {
                quartal_zins_akku += zins;
                monate_seit_rate += 1;
                if monate_seit_rate == 3 {
                    let tilgung = (darlehen.rate_cent - quartal_zins_akku)
                        .max(0)
                        .min(restschuld);
                    restschuld -= tilgung;
                    quartal_zins_akku = 0;
                    monate_seit_rate = 0;
                }
            } else {
                let tilgung = (darlehen.rate_cent - zins).max(0).min(restschuld);
                restschuld -= tilgung;
            }
        }

        if monat == 12 && darlehen.sondertilgung_jahr_cent > 0 && restschuld > 0 {
            let sonder = darlehen.sondertilgung_jahr_cent.min(restschuld);
            restschuld -= sonder;
        }

        (jahr, monat) = naechster_monat(jahr, monat);
    }

    restschuld
}

/// Erzeugt einen jahresweisen Tilgungsplan ab `basis_datum` bis zur vollständigen Tilgung (max. 40 Jahre;
/// bei `endfaellig` bis zum Jahr von `zinsbindung_ende`, sofern hinterlegt).
fn erzeuge_tilgungsplan(
    darlehen: &Darlehen,
    basis_datum: NaiveDate,
    basis_restschuld: i64,
) -> Vec<TilgungsplanJahr> {
    if darlehen.status == "abgeloest" || basis_restschuld <= 0 {
        return Vec::new();
    }

    let (start_jahr, start_monat) = erster_simulations_monat(basis_datum);
    let mut end_jahr_limit = start_jahr + MAX_TILGUNGSPLAN_JAHRE - 1;
    if darlehen.typ == "endfaellig" {
        if let Some(ref zb_str) = darlehen.zinsbindung_ende {
            if let Ok(zb_d) = parse_datum(zb_str) {
                end_jahr_limit = end_jahr_limit.min(zb_d.year().max(start_jahr));
            }
        }
    }

    let mut plan = Vec::new();
    let mut restschuld = basis_restschuld;
    let mut jahr = start_jahr;
    let mut monat = start_monat;
    let mut quartal_zins_akku: i64 = 0;
    let mut monate_seit_rate: u32 = 0;

    while jahr <= end_jahr_limit && restschuld > 0 {
        let anfangsschuld = restschuld;
        let mut zinsen_jahr: i64 = 0;
        let mut tilgung_jahr: i64 = 0;
        let mut sondertilgung_jahr: i64 = 0;

        for m in monat..=12 {
            if restschuld <= 0 {
                break;
            }
            let zins = berechne_monatszins_cent(restschuld, darlehen.zinssatz_bp);
            zinsen_jahr += zins;

            if darlehen.typ != "endfaellig" && darlehen.rate_cent > 0 {
                if darlehen.zahlungsrhythmus == "quartalsweise" {
                    quartal_zins_akku += zins;
                    monate_seit_rate += 1;
                    if monate_seit_rate == 3 {
                        let tilgung = (darlehen.rate_cent - quartal_zins_akku)
                            .max(0)
                            .min(restschuld);
                        restschuld -= tilgung;
                        tilgung_jahr += tilgung;
                        quartal_zins_akku = 0;
                        monate_seit_rate = 0;
                    }
                } else {
                    let tilgung = (darlehen.rate_cent - zins).max(0).min(restschuld);
                    restschuld -= tilgung;
                    tilgung_jahr += tilgung;
                }
            }

            if m == 12 && darlehen.sondertilgung_jahr_cent > 0 && restschuld > 0 {
                let sonder = darlehen.sondertilgung_jahr_cent.min(restschuld);
                restschuld -= sonder;
                sondertilgung_jahr += sonder;
            }
        }

        plan.push(TilgungsplanJahr {
            jahr,
            anfangsschuld_cent: anfangsschuld,
            zinsen_cent: zinsen_jahr,
            tilgung_cent: tilgung_jahr,
            sondertilgung_cent: sondertilgung_jahr,
            restschuld_ende_cent: restschuld,
        });

        jahr += 1;
        monat = 1;
    }

    plan
}

pub fn berechne_darlehen_daten(
    darlehen: Darlehen,
    stichtag: NaiveDate,
) -> AppResult<DarlehenBerechnung> {
    let (basis_datum, basis_restschuld_cent) = effektive_basis(&darlehen, stichtag)?;
    let basis_stichtag = basis_datum.format("%Y-%m-%d").to_string();

    if darlehen.status == "abgeloest" {
        return Ok(DarlehenBerechnung {
            darlehen,
            basis_stichtag,
            basis_restschuld_cent: 0,
            aktuelle_restschuld_cent: 0,
            aktueller_monat_zins_cent: 0,
            aktueller_monat_tilgung_cent: 0,
            monatliche_rate_cent: 0,
            restschuld_zinsbindung_ende_cent: Some(0),
            getilgt_prozent_bp: 10_000,
            tilgungsplan: Vec::new(),
        });
    }

    let aktuelle_restschuld_cent =
        simuliere_bis_datum(&darlehen, basis_datum, basis_restschuld_cent, stichtag);

    let aktueller_monat_zins_cent =
        berechne_monatszins_cent(aktuelle_restschuld_cent, darlehen.zinssatz_bp);
    let roh_monatliche_rate_cent = if aktuelle_restschuld_cent > 0 {
        monatliche_aequivalent_rate(&darlehen, aktueller_monat_zins_cent)
    } else {
        0
    };
    let aktueller_monat_tilgung_cent = if aktuelle_restschuld_cent <= 0
        || darlehen.typ == "endfaellig"
        || roh_monatliche_rate_cent <= 0
    {
        0
    } else {
        (roh_monatliche_rate_cent - aktueller_monat_zins_cent)
            .max(0)
            .min(aktuelle_restschuld_cent)
    };
    let monatliche_rate_cent = if darlehen.typ != "endfaellig" {
        roh_monatliche_rate_cent.min(aktueller_monat_zins_cent + aktueller_monat_tilgung_cent)
    } else {
        roh_monatliche_rate_cent
    };

    let restschuld_zinsbindung_ende_cent = match darlehen.zinsbindung_ende {
        Some(ref zb_str) => {
            let zb_datum = parse_datum(zb_str)?;
            Some(simuliere_bis_datum(
                &darlehen,
                basis_datum,
                basis_restschuld_cent,
                zb_datum,
            ))
        }
        None => None,
    };

    let getilgt_prozent_bp = if darlehen.ursprungsbetrag_cent <= 0 {
        0
    } else if aktuelle_restschuld_cent <= 0 {
        10_000
    } else if aktuelle_restschuld_cent >= darlehen.ursprungsbetrag_cent {
        0
    } else {
        let getilgt = darlehen.ursprungsbetrag_cent - aktuelle_restschuld_cent;
        (((getilgt as i128) * 10_000 + (darlehen.ursprungsbetrag_cent as i128) / 2)
            / (darlehen.ursprungsbetrag_cent as i128)) as i64
    };

    let tilgungsplan = erzeuge_tilgungsplan(&darlehen, basis_datum, basis_restschuld_cent);

    Ok(DarlehenBerechnung {
        darlehen,
        basis_stichtag,
        basis_restschuld_cent,
        aktuelle_restschuld_cent,
        aktueller_monat_zins_cent,
        aktueller_monat_tilgung_cent,
        monatliche_rate_cent,
        restschuld_zinsbindung_ende_cent,
        getilgt_prozent_bp,
        tilgungsplan,
    })
}

fn anteilig_cent(betrag_cent: i64, anteil_prozent: i64) -> i64 {
    if anteil_prozent == 100 {
        return betrag_cent;
    }
    ((betrag_cent as i128 * anteil_prozent as i128 + 50) / 100) as i64
}

fn objekt_anteil_fuer_darlehen(darlehen: &Darlehen, objekt_id: Option<i64>) -> i64 {
    match objekt_id {
        None => 100,
        Some(oid) => darlehen
            .objekte
            .iter()
            .find(|o| o.objekt_id == oid)
            .map(|o| o.anteil_prozent)
            .unwrap_or(0),
    }
}

pub fn darlehen_berechnen_db(
    conn: &Connection,
    id: i64,
    stichtag: Option<&str>,
) -> AppResult<DarlehenBerechnung> {
    let ziel_datum = match opt_text_trim(&stichtag.map(str::to_string)) {
        Some(s) => parse_datum(&s)?,
        None => Local::now().date_naive(),
    };
    let darlehen = darlehen_lesen(conn, id)?;
    berechne_darlehen_daten(darlehen, ziel_datum)
}

pub fn finanzierungen_uebersicht_db(
    conn: &Connection,
    stichtag: Option<&str>,
    objekt_id: Option<i64>,
) -> AppResult<FinanzierungenUebersicht> {
    let ziel_datum = match opt_text_trim(&stichtag.map(str::to_string)) {
        Some(s) => parse_datum(&s)?,
        None => Local::now().date_naive(),
    };
    let stichtag_str = ziel_datum.format("%Y-%m-%d").to_string();

    let liste = darlehen_liste_db(conn, objekt_id)?;
    let mut berechnungen = Vec::with_capacity(liste.len());
    let mut gesamt_restschuld_cent: i64 = 0;
    let mut monatliche_belastung_cent: i64 = 0;
    let mut monatliche_zinsen_cent: i64 = 0;
    let mut monatliche_tilgung_cent: i64 = 0;

    let mut naechste_zinsbindung: Option<String> = None;
    let mut naechstes_darlehen_bezeichnung: Option<String> = None;

    let mut max_verlauf_jahr = ziel_datum.year() + 10;
    let mut aktive_daten: Vec<(Darlehen, NaiveDate, i64, i64)> = Vec::new();

    for d in liste {
        let anteil = objekt_anteil_fuer_darlehen(&d, objekt_id);
        let ber = berechne_darlehen_daten(d, ziel_datum)?;

        if ber.darlehen.status == "aktiv" {
            gesamt_restschuld_cent += anteilig_cent(ber.aktuelle_restschuld_cent, anteil);
            monatliche_belastung_cent += anteilig_cent(ber.monatliche_rate_cent, anteil);
            monatliche_zinsen_cent += anteilig_cent(ber.aktueller_monat_zins_cent, anteil);
            monatliche_tilgung_cent += anteilig_cent(ber.aktueller_monat_tilgung_cent, anteil);

            if let Some(ref zb) = ber.darlehen.zinsbindung_ende {
                if let Ok(zb_d) = parse_datum(zb) {
                    if zb_d.year() + 1 > max_verlauf_jahr {
                        max_verlauf_jahr = (zb_d.year() + 1).min(ziel_datum.year() + 25);
                    }
                    if zb.as_str() >= stichtag_str.as_str() {
                        let ersetzen = match naechste_zinsbindung {
                            None => true,
                            Some(ref bisher) => zb.as_str() < bisher.as_str(),
                        };
                        if ersetzen {
                            naechste_zinsbindung = Some(zb.clone());
                            naechstes_darlehen_bezeichnung = Some(ber.darlehen.bezeichnung.clone());
                        }
                    }
                }
            }

            if let Ok((b_datum, b_rest)) = effektive_basis(&ber.darlehen, ziel_datum) {
                aktive_daten.push((ber.darlehen.clone(), b_datum, b_rest, anteil));
            }
        }

        berechnungen.push(ber);
    }

    // Restschuldverlauf über die nächsten Jahre aufbauen
    let mut verlauf = Vec::new();
    if !aktive_daten.is_empty() {
        verlauf.push(RestschuldVerlaufPunkt {
            jahr: ziel_datum.year(),
            datum: stichtag_str.clone(),
            gesamt_restschuld_cent,
        });

        let mut jahre_kandidaten = BTreeSet::new();
        for j in ziel_datum.year()..=max_verlauf_jahr {
            jahre_kandidaten.insert(j);
        }

        for j in jahre_kandidaten {
            let ende_str = format!("{:04}-12-31", j);
            if ende_str <= stichtag_str {
                continue;
            }
            let ende_datum = parse_datum(&ende_str)?;
            let mut summe: i64 = 0;
            for (d, b_datum, b_rest, anteil) in &aktive_daten {
                let r = simuliere_bis_datum(d, *b_datum, *b_rest, ende_datum);
                summe += anteilig_cent(r, *anteil);
            }
            verlauf.push(RestschuldVerlaufPunkt {
                jahr: j,
                datum: ende_str,
                gesamt_restschuld_cent: summe,
            });
            if summe == 0 {
                break;
            }
        }
    }

    Ok(FinanzierungenUebersicht {
        stichtag: stichtag_str,
        gesamt_restschuld_cent,
        monatliche_belastung_cent,
        monatliche_zinsen_cent,
        monatliche_tilgung_cent,
        naechste_zinsbindung,
        naechstes_darlehen_bezeichnung,
        darlehen: berechnungen,
        verlauf,
    })
}

/// Hilfsfunktion für `anlage_v.rs`: berechnet die Summe der bestätigten Jahreszinsen
/// (`darlehen_staende.zinsen_jahr_cent`) für ein Steuerjahr (je Darlehen nur der jüngste Stand
/// im Steuerjahr), anteilig gewichtet nach den zugeordneten Vermietungsobjekten.
pub fn bestaetigte_jahreszinsen_cent(
    conn: &Connection,
    jahr: i32,
    objekt_id: Option<i64>,
) -> AppResult<i64> {
    let jahr_str = format!("{:04}", jahr);
    if let Some(oid) = objekt_id {
        let mut stmt = conn.prepare(
            "SELECT ds.zinsen_jahr_cent, do.anteil_prozent
             FROM darlehen_staende ds
             JOIN darlehen_objekte do ON do.darlehen_id = ds.darlehen_id
             WHERE substr(ds.stichtag, 1, 4) = ?1
               AND do.objekt_id = ?2
               AND ds.id = (
                   SELECT ds2.id FROM darlehen_staende ds2
                   WHERE ds2.darlehen_id = ds.darlehen_id
                     AND substr(ds2.stichtag, 1, 4) = ?1
                   ORDER BY ds2.stichtag DESC, ds2.id DESC
                   LIMIT 1
               )",
        )?;
        let rows = stmt.query_map(params![&jahr_str, oid], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?;
        let mut summe: i64 = 0;
        for row in rows {
            let (zinsen, anteil) = row?;
            summe += anteilig_cent(zinsen, anteil);
        }
        Ok(summe)
    } else {
        // Pro Darlehen nur den jüngsten Stand im Jahr heranziehen und nach den zugeordneten
        // Vermietungsobjekt-Anteilen gewichten (teilweise private/unzugeordnete Darlehen nicht zu 100 % zählen).
        let mut stmt = conn.prepare(
            "SELECT ds.darlehen_id, ds.zinsen_jahr_cent
             FROM darlehen_staende ds
             WHERE substr(ds.stichtag, 1, 4) = ?1
               AND ds.id = (
                   SELECT ds2.id FROM darlehen_staende ds2
                   WHERE ds2.darlehen_id = ds.darlehen_id
                     AND substr(ds2.stichtag, 1, 4) = ?1
                   ORDER BY ds2.stichtag DESC, ds2.id DESC
                   LIMIT 1
               )",
        )?;
        let staende: Vec<(i64, i64)> = stmt
            .query_map(params![&jahr_str], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;

        let mut stmt_anteile = conn.prepare(
            "SELECT anteil_prozent FROM darlehen_objekte WHERE darlehen_id = ?1 ORDER BY id ASC",
        )?;
        let mut summe: i64 = 0;
        for (darlehen_id, zinsen) in staende {
            let anteile: Vec<i64> = stmt_anteile
                .query_map(params![darlehen_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            let gesamt_prozent: i64 = anteile.iter().sum();
            if gesamt_prozent == 100 {
                summe += zinsen;
            } else {
                for a in anteile {
                    summe += anteilig_cent(zinsen, a);
                }
            }
        }
        Ok(summe)
    }
}

/// Hilfsfunktion für den Zinsabgleich in `anlage_v.rs`.
pub fn zinsabgleich_objekt_bezeichnung(
    conn: &Connection,
    objekt_id: Option<i64>,
) -> AppResult<String> {
    match objekt_id {
        None => Ok("Alle Objekte".to_string()),
        Some(oid) => {
            let bez: Option<String> = conn
                .query_row(
                    "SELECT bezeichnung FROM objekte WHERE id = ?1",
                    params![oid],
                    |r| r.get(0),
                )
                .optional()?;
            Ok(bez.unwrap_or_else(|| format!("Objekt ID {}", oid)))
        }
    }
}

// ============================================================================
// Tauri-Commands
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn darlehen_liste(
    state: State<'_, AppState>,
    objekt_id: Option<i64>,
) -> AppResult<Vec<Darlehen>> {
    state.with_conn(|conn| darlehen_liste_db(conn, objekt_id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn darlehen_speichern(
    state: State<'_, AppState>,
    id: Option<i64>,
    input: DarlehenInput,
) -> AppResult<Darlehen> {
    state.with_conn_mut(|conn| darlehen_speichern_db(conn, id, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn darlehen_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.with_conn(|conn| darlehen_loeschen_db(conn, id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn darlehen_stand_speichern(
    state: State<'_, AppState>,
    input: DarlehenStandInput,
) -> AppResult<DarlehenStand> {
    state.with_conn(|conn| darlehen_stand_speichern_db(conn, &input))
}

#[tauri::command(rename_all = "snake_case")]
pub fn darlehen_stand_loeschen(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    state.with_conn(|conn| darlehen_stand_loeschen_db(conn, id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn darlehen_berechnen(
    state: State<'_, AppState>,
    id: i64,
    stichtag: Option<String>,
) -> AppResult<DarlehenBerechnung> {
    state.with_conn(|conn| darlehen_berechnen_db(conn, id, stichtag.as_deref()))
}

#[tauri::command(rename_all = "snake_case")]
pub fn finanzierungen_uebersicht(
    state: State<'_, AppState>,
    stichtag: Option<String>,
    objekt_id: Option<i64>,
) -> AppResult<FinanzierungenUebersicht> {
    state.with_conn(|conn| finanzierungen_uebersicht_db(conn, stichtag.as_deref(), objekt_id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::anlage_v::anlage_v_berechnen_db;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use tempfile::tempdir;

    fn lege_zwei_objekte_an(conn: &Connection) -> (i64, i64) {
        conn.execute(
            "INSERT INTO objekte (bezeichnung) VALUES ('Lindenstraße 14')",
            [],
        )
        .unwrap();
        let o1 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO objekte (bezeichnung) VALUES ('Gartenweg 8')",
            [],
        )
        .unwrap();
        let o2 = conn.last_insert_rowid();
        (o1, o2)
    }

    #[test]
    fn annuitaet_cent_rundung_und_restschuld_zinsbindungsende() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (o1, _) = lege_zwei_objekte_an(&conn);

        // 200.000,00 € Restschuld zum 31.12.2025, 3,45 % Zins (345 bp), 1.000,00 € Rate, Zinsbindung bis 31.12.2030
        let d = darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Hauptdarlehen".into(),
                bank: "Sparkasse".into(),
                darlehensnummer: Some("DE-123".into()),
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 25_000_000,
                zinssatz_bp: 345,
                rate_cent: 100_000,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2025-12-31".into(),
                restschuld_stichtag_cent: 20_000_000,
                zinsbindung_ende: Some("2030-12-31".into()),
                sondertilgung_jahr_cent: 0,
                verwendungszweck: Some("Kaufpreis".into()),
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![DarlehenObjektAnteilInput {
                    objekt_id: o1,
                    anteil_prozent: 100,
                }],
            },
        )
        .unwrap();

        // Exakte kaufmännische Cent-Rundung prüfen:
        // 20_000_000 * 345 / 120_000 = 57_500 Cent (575,00 €)
        assert_eq!(berechne_monatszins_cent(20_000_000, 345), 57_500);
        // Rundungstest: 10_000_000 * 333 / 120_000 = 27_750; 10_000_001 * 333:
        // (10_000_001 * 333 + 60_000) / 120_000 = 27_750; mit 10_000_000 * 335: 27_916,66 -> 27_917
        assert_eq!(berechne_monatszins_cent(10_000_000, 335), 27_917);

        let ber_jan = darlehen_berechnen_db(&conn, d.id, Some("2026-01-31")).unwrap();
        assert_eq!(ber_jan.basis_stichtag, "2025-12-31");
        assert_eq!(ber_jan.basis_restschuld_cent, 20_000_000);
        // Nach 1 Monat (Jan 2026): Tilgung = 100_000 - 57_500 = 42_500 -> Rest = 19_957_500
        assert_eq!(ber_jan.aktuelle_restschuld_cent, 19_957_500);
        // Zinsbindungsende 2030-12-31 = 5 Jahre (60 Monate) -> muss zum 5. Tilgungsplanjahr passen
        assert_eq!(
            ber_jan.restschuld_zinsbindung_ende_cent,
            Some(ber_jan.tilgungsplan[4].restschuld_ende_cent)
        );
        assert!(ber_jan.restschuld_zinsbindung_ende_cent.unwrap() < 20_000_000);
        assert!(ber_jan.getilgt_prozent_bp > 2000);
    }

    #[test]
    fn mn_objekt_anteile_validierung_und_uebersicht_anteilig() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (o1, o2) = lege_zwei_objekte_an(&conn);

        // Summe > 100 % wird abgelehnt
        let err_ueber = darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Ungültig".into(),
                bank: "Bank".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 10_000_000,
                zinssatz_bp: 300,
                rate_cent: 50_000,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2026-01-01".into(),
                restschuld_stichtag_cent: 10_000_000,
                zinsbindung_ende: None,
                sondertilgung_jahr_cent: 0,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![
                    DarlehenObjektAnteilInput {
                        objekt_id: o1,
                        anteil_prozent: 60,
                    },
                    DarlehenObjektAnteilInput {
                        objekt_id: o2,
                        anteil_prozent: 50,
                    },
                ],
            },
        );
        assert!(matches!(err_ueber, Err(AppError::Validierung(_))));

        // Gültiger 60/40-Split
        darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Gemeinschaftskredit".into(),
                bank: "Volksbank".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 10_000_000,
                zinssatz_bp: 300,
                rate_cent: 60_000,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2026-01-01".into(),
                restschuld_stichtag_cent: 10_000_000,
                zinsbindung_ende: Some("2030-12-31".into()),
                sondertilgung_jahr_cent: 0,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![
                    DarlehenObjektAnteilInput {
                        objekt_id: o1,
                        anteil_prozent: 60,
                    },
                    DarlehenObjektAnteilInput {
                        objekt_id: o2,
                        anteil_prozent: 40,
                    },
                ],
            },
        )
        .unwrap();

        let gesamt = finanzierungen_uebersicht_db(&conn, Some("2026-01-01"), None).unwrap();
        let u_o1 = finanzierungen_uebersicht_db(&conn, Some("2026-01-01"), Some(o1)).unwrap();
        let u_o2 = finanzierungen_uebersicht_db(&conn, Some("2026-01-01"), Some(o2)).unwrap();

        assert_eq!(gesamt.gesamt_restschuld_cent, 10_000_000);
        assert_eq!(u_o1.gesamt_restschuld_cent, 6_000_000);
        assert_eq!(u_o2.gesamt_restschuld_cent, 4_000_000);
        assert_eq!(u_o1.monatliche_belastung_cent, 36_000);
        assert_eq!(u_o2.monatliche_belastung_cent, 24_000);
    }

    #[test]
    fn jahresstand_override_und_endfaellig_quartalsweise_sondertilgung() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (o1, _) = lege_zwei_objekte_an(&conn);

        // Annuitätendarlehen ab 2024-12-31 mit späterem Jahresstand 2025-12-31
        let d_ann = darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Modernisierung".into(),
                bank: "KfW".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 5_000_000,
                zinssatz_bp: 200,
                rate_cent: 150_000,
                zahlungsrhythmus: "quartalsweise".into(),
                stichtag: "2024-12-31".into(),
                restschuld_stichtag_cent: 5_000_000,
                zinsbindung_ende: Some("2028-12-31".into()),
                sondertilgung_jahr_cent: 100_000,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![DarlehenObjektAnteilInput {
                    objekt_id: o1,
                    anteil_prozent: 100,
                }],
            },
        )
        .unwrap();

        let stand = darlehen_stand_speichern_db(
            &conn,
            &DarlehenStandInput {
                darlehen_id: d_ann.id,
                stichtag: "2025-12-31".into(),
                restschuld_cent: 4_200_000,
                zinsen_jahr_cent: 92_000,
                tilgung_jahr_cent: 708_000,
                notiz: Some("Kontoauszug 2025".into()),
            },
        )
        .unwrap();

        // Vor Jahresstand (2025-06-30) -> alte Basis 2024-12-31
        let ber_vor = darlehen_berechnen_db(&conn, d_ann.id, Some("2025-06-30")).unwrap();
        assert_eq!(ber_vor.basis_stichtag, "2024-12-31");
        assert_eq!(ber_vor.basis_restschuld_cent, 5_000_000);

        // Nach Jahresstand (2026-01-01) -> neuer Basisstand 2025-12-31 (4.200.000 Cent)
        let ber_nach = darlehen_berechnen_db(&conn, d_ann.id, Some("2026-01-01")).unwrap();
        assert_eq!(ber_nach.basis_stichtag, "2025-12-31");
        assert_eq!(ber_nach.basis_restschuld_cent, 4_200_000);
        assert_eq!(ber_nach.monatliche_rate_cent, 50_000);

        darlehen_stand_loeschen_db(&conn, stand.id).unwrap();

        // Endfälliges Darlehen: keine reguläre Tilgung, nur Sondertilgung mindert Restschuld
        let d_end = darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Endfällig".into(),
                bank: "Privatbank".into(),
                darlehensnummer: None,
                typ: "endfaellig".into(),
                ursprungsbetrag_cent: 3_000_000,
                zinssatz_bp: 400,
                rate_cent: 0,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2025-12-31".into(),
                restschuld_stichtag_cent: 3_000_000,
                zinsbindung_ende: Some("2027-12-31".into()),
                sondertilgung_jahr_cent: 200_000,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![DarlehenObjektAnteilInput {
                    objekt_id: o1,
                    anteil_prozent: 100,
                }],
            },
        )
        .unwrap();
        let ber_end = darlehen_berechnen_db(&conn, d_end.id, Some("2026-12-31")).unwrap();
        assert_eq!(ber_end.aktueller_monat_tilgung_cent, 0);
        assert_eq!(ber_end.aktuelle_restschuld_cent, 2_800_000);
    }

    #[test]
    fn anlage_v_zinsabgleich_erkennt_abweichung_und_anteil() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (o1, o2) = lege_zwei_objekte_an(&conn);

        // Darlehen zu 50 % auf Objekt 1, 50 % auf Objekt 2
        let d = darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Hauskredit".into(),
                bank: "ING".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 20_000_000,
                zinssatz_bp: 350,
                rate_cent: 90_000,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2025-12-31".into(),
                restschuld_stichtag_cent: 18_000_000,
                zinsbindung_ende: None,
                sondertilgung_jahr_cent: 0,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![
                    DarlehenObjektAnteilInput {
                        objekt_id: o1,
                        anteil_prozent: 50,
                    },
                    DarlehenObjektAnteilInput {
                        objekt_id: o2,
                        anteil_prozent: 50,
                    },
                ],
            },
        )
        .unwrap();

        // Bestätigte Jahreszinsen 2026: 600.000 Cent (6.000,00 €) -> 300.000 Cent für o1
        darlehen_stand_speichern_db(
            &conn,
            &DarlehenStandInput {
                darlehen_id: d.id,
                stichtag: "2026-12-31".into(),
                restschuld_cent: 17_500_000,
                zinsen_jahr_cent: 600_000,
                tilgung_jahr_cent: 500_000,
                notiz: None,
            },
        )
        .unwrap();

        // Gebuchte Schuldzinsen auf Objekt 1: 250.000 Cent (2.500,00 €) -> Abweichung +50.000 Cent
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, betrag_brutto_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'schuldzinsen', '2026-06-15', -250000)",
            params![o1],
        )
        .unwrap();

        let av_o1 = anlage_v_berechnen_db(&conn, 2026, Some(o1)).unwrap();
        let zins_hinweis = av_o1
            .pruef_hinweise
            .iter()
            .find(|h| h.kategorie == "zinsabgleich")
            .expect("Zinsabgleich-Hinweis erwartet");
        assert_eq!(zins_hinweis.schweregrad, "hinweis");
        assert_eq!(zins_hinweis.buchung_id, 0);
        assert_eq!(zins_hinweis.betrag_cent, 50_000);
    }

    #[test]
    fn mehrfachstaende_teilprivate_zinsen_quartalsrhythmus_und_obergrenzen() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (o1, _) = lege_zwei_objekte_an(&conn);

        // 1. Obergrenzen-Validierung (> 100.000 bp oder > 100_000_000_000 Cent ablehnen)
        assert!(darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Wucher".into(),
                bank: "Test".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 1_000_000,
                zinssatz_bp: 100_001,
                rate_cent: 10_000,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2026-01-01".into(),
                restschuld_stichtag_cent: 1_000_000,
                zinsbindung_ende: None,
                sondertilgung_jahr_cent: 0,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![],
            }
        )
        .is_err());

        // 2. Darlehen mit 60 % Vermietungsanteil (40 % privat) + 2 Ständen im selben Jahr 2026
        let d_teil = darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Kombi-Darlehen".into(),
                bank: "Sparkasse".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 10_000_000,
                zinssatz_bp: 300,
                rate_cent: 150_000,
                zahlungsrhythmus: "quartalsweise".into(),
                stichtag: "2026-02-28".into(), // Mitten im Quartal!
                restschuld_stichtag_cent: 10_000_000,
                zinsbindung_ende: Some("2028-12-31".into()),
                sondertilgung_jahr_cent: 0,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![DarlehenObjektAnteilInput {
                    objekt_id: o1,
                    anteil_prozent: 60,
                }],
            },
        )
        .unwrap();

        // Nach nur 1 Monat (März 2026) darf bei Stichtag 28.02. noch KEINE volle Quartalsrate abgezogen werden!
        let ber_maerz = darlehen_berechnen_db(&conn, d_teil.id, Some("2026-03-31")).unwrap();
        assert_eq!(ber_maerz.aktuelle_restschuld_cent, 10_000_000);
        // Erst nach 3 vollen Monaten (Ende Mai 2026) greift die erste Quartalsrate (150.000 - 3 * 25.000 = 75.000 Tilgung)
        let ber_mai = darlehen_berechnen_db(&conn, d_teil.id, Some("2026-05-31")).unwrap();
        assert_eq!(ber_mai.aktuelle_restschuld_cent, 9_925_000);

        // Zwei Stände in 2026 (Halbjahr 200.000 + Jahresende 400.000) -> nur der jüngste (400.000) zählt, davon 60 % = 240.000!
        darlehen_stand_speichern_db(
            &conn,
            &DarlehenStandInput {
                darlehen_id: d_teil.id,
                stichtag: "2026-06-30".into(),
                restschuld_cent: 9_900_000,
                zinsen_jahr_cent: 200_000,
                tilgung_jahr_cent: 100_000,
                notiz: None,
            },
        )
        .unwrap();
        darlehen_stand_speichern_db(
            &conn,
            &DarlehenStandInput {
                darlehen_id: d_teil.id,
                stichtag: "2026-12-31".into(),
                restschuld_cent: 9_750_000,
                zinsen_jahr_cent: 400_000,
                tilgung_jahr_cent: 250_000,
                notiz: None,
            },
        )
        .unwrap();

        assert_eq!(
            bestaetigte_jahreszinsen_cent(&conn, 2026, Some(o1)).unwrap(),
            240_000
        );
        assert_eq!(
            bestaetigte_jahreszinsen_cent(&conn, 2026, None).unwrap(),
            240_000
        );

        // 3. Schlussrate im letzten Monat auf zins + tilgung deckeln & endfälligen Tilgungsplan am Zinsbindungsende beenden
        let d_schluss = darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Restdarlehen".into(),
                bank: "Bank".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 1_000_000,
                zinssatz_bp: 120, // 0,10 % pro Monat -> 20 Cent Zins auf 20.000 Cent
                rate_cent: 100_000,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2026-01-31".into(),
                restschuld_stichtag_cent: 20_000,
                zinsbindung_ende: None,
                sondertilgung_jahr_cent: 0,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![],
            },
        )
        .unwrap();
        let ber_schluss = darlehen_berechnen_db(&conn, d_schluss.id, Some("2026-01-31")).unwrap();
        assert_eq!(ber_schluss.aktueller_monat_zins_cent, 20);
        assert_eq!(ber_schluss.aktueller_monat_tilgung_cent, 20_000);
        assert_eq!(ber_schluss.monatliche_rate_cent, 20_020);
    }
}
