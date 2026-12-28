use std::collections::{HashMap, HashSet};

use chrono::{Datelike, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::anlage_v::{kondition_fuer_buchung, teile_miete_ist_cent};
use crate::beleg_archiv::{buchung_aus_zeile, opt_text_trim};
use crate::db::AppState;
use crate::error::{AppError, AppResult};
use crate::kostenarten::{ist_gueltige_kostenart, kostenart_finden, ALLE_KOSTENARTEN};
use crate::mietkonto::parse_datum;
use crate::models::{Buchung, Einheit, Mietkondition, Objekt, Vertrag};
use crate::zaehler::{berechne_periodenverbrauch_tausendstel, ERLAUBTE_ZAEHLER_ARTEN};

pub const ERLAUBTE_UMLAGESCHLUESSEL: &[&str] = &[
    "flaeche",
    "personen_tage",
    "einheiten",
    "verbrauch_zaehler",
    "direkt",
    "nicht_umlagefaehig",
];

// ============================================================================
// Datenstrukturen (strikte Cent-/Tage-/Hundertstel-m²-/Tausendstel-Ganzzahlen)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkUmlageschluessel {
    pub id: Option<i64>,
    pub objekt_id: i64,
    pub kostenart: String,
    pub kostenart_bezeichnung: String,
    pub umlagefaehig_standard: bool,
    pub betrkv_nr: Option<String>,
    pub schluessel: String,
    pub zaehler_art: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NkUmlageschluesselInput {
    pub objekt_id: i64,
    pub kostenart: String,
    pub schluessel: String,
    #[serde(default)]
    pub zaehler_art: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkDirektzuordnung {
    pub id: Option<i64>,
    pub objekt_id: i64,
    pub zeitraum_von: String,
    pub zeitraum_bis: String,
    pub kostenart: String,
    pub einheit_id: i64,
    pub betrag_cent: i64,
    pub notiz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NkDirektzuordnungInput {
    pub objekt_id: i64,
    pub zeitraum_von: String,
    pub zeitraum_bis: String,
    pub kostenart: String,
    pub einheit_id: i64,
    pub betrag_cent: i64,
    #[serde(default)]
    pub notiz: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkPruefHinweis {
    pub schweregrad: String,
    pub titel: String,
    pub beschreibung: String,
    pub buchung_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkKostenartErgebnis {
    pub kostenart: String,
    pub kostenart_bezeichnung: String,
    pub schluessel: String,
    pub zaehler_art: Option<String>,
    pub gesamt_kosten_cent: i64,
    pub umlagefaehig_an_mieter_cent: i64,
    pub vermieter_anteil_cent: i64,
    pub anzahl_buchungen: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkMieterKostenPosition {
    pub kostenart: String,
    pub kostenart_bezeichnung: String,
    pub schluessel: String,
    pub gesamtkosten_cent: i64,
    pub verteilungsbasis_label: String,
    pub einheit_anteil_label: String,
    pub anteil_einheit_cent: i64,
    pub zeitanteil_tage: i64,
    pub periode_tage: i64,
    pub mieter_betrag_cent: i64,
    pub lohnanteil_35a_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkMieterAbrechnung {
    pub vertrag_id: i64,
    pub einheit_id: i64,
    pub einheit_bezeichnung: String,
    pub mietername: String,
    pub mitmieter: Option<String>,
    pub zeitraum_von: String,
    pub zeitraum_bis: String,
    pub aktive_tage: i64,
    pub periode_tage: i64,
    pub wohnflaeche_hundertstel: i64,
    pub summe_kosten_cent: i64,
    pub vorauszahlungen_cent: i64,
    pub saldo_cent: i64,
    pub lohnanteil_35a_cent: i64,
    pub bereits_abgeschlossen: bool,
    pub buchung_id_mietkonto: Option<i64>,
    pub positionen: Vec<NkMieterKostenPosition>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkAbrechnungStatusInfo {
    pub id: Option<i64>,
    pub status: String,
    pub abgeschlossen_am: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkAbrechnungErgebnis {
    pub objekt_id: i64,
    pub objekt_bezeichnung: String,
    pub objekt_adresse: String,
    pub zeitraum_von: String,
    pub zeitraum_bis: String,
    pub periode_tage: i64,
    pub gesamt_flaeche_hundertstel: i64,
    pub gesamt_objektkosten_cent: i64,
    pub summe_umlagefaehig_mieter_cent: i64,
    pub summe_vermieter_anteil_cent: i64,
    pub summe_vorauszahlungen_cent: i64,
    pub summe_saldo_cent: i64,
    pub summe_35a_mieter_cent: i64,
    pub status: NkAbrechnungStatusInfo,
    pub kostenarten: Vec<NkKostenartErgebnis>,
    pub mieter_abrechnungen: Vec<NkMieterAbrechnung>,
    pub pruef_hinweise: Vec<NkPruefHinweis>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NkAbschliessenErgebnis {
    pub abrechnung_status: NkAbrechnungStatusInfo,
    pub erzeugte_buchungen: usize,
    pub aktualisierte_buchungen: usize,
}

// ============================================================================
// Hilfsfunktionen (Ganzzahl-Arithmetik & Formatierung)
// ============================================================================

#[inline]
fn anteilig_i64(gesamt: i64, zaehler: i64, nenner: i64) -> i64 {
    if nenner <= 0 || zaehler == 0 || gesamt == 0 {
        return 0;
    }
    if zaehler == nenner {
        return gesamt;
    }
    let g = gesamt as i128;
    let z = zaehler as i128;
    let n = nenner as i128;
    if g >= 0 {
        ((g * z + n / 2) / n) as i64
    } else {
        ((g * z - n / 2) / n) as i64
    }
}

/// Verteilt `gesamt` proportional nach `gewichte` auf ein Ziel-Array mit `gesamt_nenner`.
/// Wenn `sum(gewichte) == gesamt_nenner`, verteilt das Größter-Rest-Verfahren den Betrag exakt
/// ohne Rundungsdrift (Summe == `gesamt`). Wenn `sum(gewichte) < gesamt_nenner` (z. B. durch
/// Allgemeinzähler im Nenner), erhält jeder Posten seinen kaufmännisch gerundeten Anteil und der
/// ungedeckte Rest bleibt beim Vermieter.
fn verteile_nach_gewichten(gesamt: i64, gewichte: &[i64], gesamt_nenner: i64) -> Vec<i64> {
    if gewichte.is_empty() || gesamt_nenner <= 0 || gesamt == 0 {
        return vec![0; gewichte.len()];
    }

    let summe_gewichte: i64 = gewichte.iter().sum();
    if summe_gewichte != gesamt_nenner {
        return gewichte
            .iter()
            .map(|&w| anteilig_i64(gesamt, w, gesamt_nenner))
            .collect();
    }

    // Exakte Aufteilung (Größter-Rest-Verfahren in i128, funktioniert auch für negative Beträge)
    let vorzeichen: i128 = if gesamt >= 0 { 1 } else { -1 };
    let abs_gesamt = (gesamt as i128).abs();
    let nenner_128 = gesamt_nenner as i128;

    let mut anteile: Vec<i128> = Vec::with_capacity(gewichte.len());
    let mut reste: Vec<(usize, i128)> = Vec::with_capacity(gewichte.len());
    let mut summe_basis: i128 = 0;

    for (idx, &w) in gewichte.iter().enumerate() {
        let w_pos = w.max(0) as i128;
        let produkt = abs_gesamt * w_pos;
        let basis = produkt / nenner_128;
        let rest = produkt % nenner_128;
        anteile.push(basis);
        reste.push((idx, rest));
        summe_basis += basis;
    }

    let mut fehlend = abs_gesamt - summe_basis;
    reste.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    for (idx, _) in reste {
        if fehlend <= 0 {
            break;
        }
        if gewichte[idx] > 0 {
            anteile[idx] += 1;
            fehlend -= 1;
        }
    }

    anteile.into_iter().map(|a| (a * vorzeichen) as i64).collect()
}

fn format_flaeche(hundertstel: i64) -> String {
    let abs = hundertstel.unsigned_abs();
    format!("{},{:02} m²", abs / 100, abs % 100)
}

fn format_tausendstel_mit_label(wert: i64, label: &str) -> String {
    let vz = if wert < 0 { "-" } else { "" };
    let abs = wert.unsigned_abs();
    format!("{}{},{:03} {}", vz, abs / 1000, abs % 1000, label)
}

fn datum_minus_ein_jahr(d: NaiveDate) -> Option<NaiveDate> {
    if d.year() <= 1900 {
        return None;
    }
    NaiveDate::from_ymd_opt(d.year() - 1, d.month(), d.day())
        .or_else(|| NaiveDate::from_ymd_opt(d.year() - 1, d.month(), 28))
}

fn buchung_schneidet_zeitraum(
    b: &Buchung,
    erstellt_am: &str,
    r_von: NaiveDate,
    r_bis: NaiveDate,
) -> bool {
    match (
        b.leistungszeitraum_von.as_deref(),
        b.leistungszeitraum_bis.as_deref(),
    ) {
        (Some(lz_von_str), Some(lz_bis_str))
            if !lz_von_str.trim().is_empty() && !lz_bis_str.trim().is_empty() =>
        {
            let (Ok(lz_von), Ok(lz_bis)) = (parse_datum(lz_von_str), parse_datum(lz_bis_str)) else {
                return false;
            };
            lz_bis >= lz_von && schnitt_tage(lz_von, lz_bis, r_von, r_bis) > 0
        }
        _ => {
            let fallback_str = b
                .leistungszeitraum_von
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .or(b.zahlungsdatum.as_deref())
                .unwrap_or(erstellt_am);
            let Ok(fb_datum) = parse_datum(fallback_str) else {
                return false;
            };
            fb_datum >= r_von && fb_datum <= r_bis
        }
    }
}

fn nk_vorjahres_vollstaendigkeit_pruefen(
    objekt_bezeichnung: &str,
    p_von: NaiveDate,
    p_bis: NaiveDate,
    buchungen_mit_erstellt: &[(Buchung, String)],
    schluessel_liste: &[NkUmlageschluessel],
    ausgabe_anzahl_aktuell: &HashMap<String, usize>,
    pruef_hinweise: &mut Vec<NkPruefHinweis>,
) {
    let (Some(vj_von), Some(vj_bis)) = (datum_minus_ein_jahr(p_von), datum_minus_ein_jahr(p_bis))
    else {
        return;
    };

    let mut ausgabe_anzahl_vorjahr: HashMap<String, usize> = HashMap::new();
    for (b, erstellt_am) in buchungen_mit_erstellt {
        if b.buchungsart != "ausgabe" {
            continue;
        }
        let Some(ref ka) = b.kostenart else {
            continue;
        };
        if ka == "instandhaltung" {
            continue;
        }
        if buchung_schneidet_zeitraum(b, erstellt_am, vj_von, vj_bis) {
            *ausgabe_anzahl_vorjahr.entry(ka.clone()).or_insert(0) += 1;
        }
    }

    for ks in schluessel_liste {
        if ks.kostenart == "instandhaltung" || ks.schluessel == "nicht_umlagefaehig" {
            continue;
        }
        let anzahl_vorjahr = ausgabe_anzahl_vorjahr
            .get(&ks.kostenart)
            .copied()
            .unwrap_or(0);
        let anzahl_aktuell = ausgabe_anzahl_aktuell
            .get(&ks.kostenart)
            .copied()
            .unwrap_or(0);

        if anzahl_vorjahr >= 1 && anzahl_aktuell == 0 {
            pruef_hinweise.push(NkPruefHinweis {
                schweregrad: "hinweis".to_string(),
                titel: format!("{} fehlt bisher im Zeitraum", ks.kostenart_bezeichnung),
                beschreibung: format!(
                    "{}: {} war im Vorjahreszeitraum ({}×) erfasst, fehlt im gewählten Zeitraum aber bisher vollständig.",
                    objekt_bezeichnung, ks.kostenart_bezeichnung, anzahl_vorjahr
                ),
                buchung_id: None,
            });
        } else if anzahl_vorjahr >= 2 && anzahl_aktuell > 0 && anzahl_aktuell < anzahl_vorjahr {
            pruef_hinweise.push(NkPruefHinweis {
                schweregrad: "hinweis".to_string(),
                titel: format!(
                    "{} unvollständig ({} von {})",
                    ks.kostenart_bezeichnung, anzahl_aktuell, anzahl_vorjahr
                ),
                beschreibung: format!(
                    "{}: {} — bisher {} von {} Buchungen gegenüber dem Vorjahreszeitraum.",
                    objekt_bezeichnung, ks.kostenart_bezeichnung, anzahl_aktuell, anzahl_vorjahr
                ),
                buchung_id: None,
            });
        }
    }
}

fn schnitt_tage(a_von: NaiveDate, a_bis: NaiveDate, b_von: NaiveDate, b_bis: NaiveDate) -> i64 {
    let von = a_von.max(b_von);
    let bis = a_bis.min(b_bis);
    if von <= bis {
        (bis - von).num_days() + 1
    } else {
        0
    }
}

fn standard_schluessel_fuer_kostenart(kostenart: &str) -> &'static str {
    match kostenart_finden(kostenart) {
        Some(info) if info.umlagefaehig => "flaeche",
        _ => "nicht_umlagefaehig",
    }
}

fn validiere_zeitraum(von: &str, bis: &str) -> AppResult<(NaiveDate, NaiveDate, i64)> {
    let d_von = parse_datum(von.trim())?;
    let d_bis = parse_datum(bis.trim())?;
    if d_bis < d_von {
        return Err(AppError::Validierung(
            "Das Enddatum des Abrechnungszeitraums darf nicht vor dem Startdatum liegen.".into(),
        ));
    }
    let tage = (d_bis - d_von).num_days() + 1;
    Ok((d_von, d_bis, tage))
}

fn pruefe_objekt_existiert(conn: &Connection, objekt_id: i64) -> AppResult<Objekt> {
    conn.query_row(
        "SELECT id, bezeichnung, strasse, plz, ort, notizen,
                baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
         FROM objekte WHERE id = ?1",
        params![objekt_id],
        |r| {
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
        },
    )
    .optional()?
    .ok_or_else(|| AppError::NichtGefunden(format!("Objekt ID {}", objekt_id)))
}

// ============================================================================
// Umlageschlüssel & Direktzuordnungen (CRUD)
// ============================================================================

pub fn nk_umlageschluessel_liste_db(
    conn: &Connection,
    objekt_id: i64,
) -> AppResult<Vec<NkUmlageschluessel>> {
    pruefe_objekt_existiert(conn, objekt_id)?;

    let mut stmt = conn.prepare(
        "SELECT id, kostenart, schluessel, zaehler_art
         FROM nk_umlageschluessel
         WHERE objekt_id = ?1",
    )?;
    let mut gespeicherte: HashMap<String, (i64, String, Option<String>)> = HashMap::new();
    let rows = stmt.query_map(params![objekt_id], |r| {
        Ok((
            r.get::<_, String>(1)?,
            r.get::<_, i64>(0)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<String>>(3)?,
        ))
    })?;
    for r in rows {
        let (ka, id, schluessel, z_art) = r?;
        gespeicherte.insert(ka, (id, schluessel, z_art));
    }

    let ergebnis = ALLE_KOSTENARTEN
        .iter()
        .map(|info| {
            if let Some((id, schluessel, zaehler_art)) = gespeicherte.get(info.schluessel) {
                NkUmlageschluessel {
                    id: Some(*id),
                    objekt_id,
                    kostenart: info.schluessel.to_string(),
                    kostenart_bezeichnung: info.bezeichnung.to_string(),
                    umlagefaehig_standard: info.umlagefaehig,
                    betrkv_nr: info.betrkv_nr.map(str::to_string),
                    schluessel: schluessel.clone(),
                    zaehler_art: zaehler_art.clone(),
                }
            } else {
                NkUmlageschluessel {
                    id: None,
                    objekt_id,
                    kostenart: info.schluessel.to_string(),
                    kostenart_bezeichnung: info.bezeichnung.to_string(),
                    umlagefaehig_standard: info.umlagefaehig,
                    betrkv_nr: info.betrkv_nr.map(str::to_string),
                    schluessel: standard_schluessel_fuer_kostenart(info.schluessel).to_string(),
                    zaehler_art: None,
                }
            }
        })
        .collect();

    Ok(ergebnis)
}

pub fn nk_umlageschluessel_speichern_db(
    conn: &mut Connection,
    objekt_id: i64,
    eintraege: &[NkUmlageschluesselInput],
) -> AppResult<Vec<NkUmlageschluessel>> {
    pruefe_objekt_existiert(conn, objekt_id)?;

    for e in eintraege {
        if e.objekt_id != objekt_id {
            return Err(AppError::Validierung(
                "Umlageschlüssel enthält eine abweichende Objekt-ID.".into(),
            ));
        }
        if !ist_gueltige_kostenart(&e.kostenart) {
            return Err(AppError::Validierung(format!(
                "Unbekannte Kostenart '{}'.",
                e.kostenart
            )));
        }
        if !ERLAUBTE_UMLAGESCHLUESSEL.contains(&e.schluessel.as_str()) {
            return Err(AppError::Validierung(format!(
                "Ungültiger Umlageschlüssel '{}'.",
                e.schluessel
            )));
        }
        if e.schluessel == "verbrauch_zaehler" {
            let z_art = e.zaehler_art.as_deref().unwrap_or("").trim();
            if !ERLAUBTE_ZAEHLER_ARTEN.contains(&z_art) {
                return Err(AppError::Validierung(format!(
                    "Für Schlüssel 'verbrauch_zaehler' muss eine gültige Zählerart angegeben werden (Kostenart '{}').",
                    e.kostenart
                )));
            }
        }
    }

    let tx = conn.transaction()?;
    for e in eintraege {
        let z_art = if e.schluessel == "verbrauch_zaehler" {
            opt_text_trim(&e.zaehler_art)
        } else {
            None
        };
        tx.execute(
            "INSERT INTO nk_umlageschluessel (objekt_id, kostenart, schluessel, zaehler_art)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(objekt_id, kostenart) DO UPDATE SET
                schluessel = excluded.schluessel,
                zaehler_art = excluded.zaehler_art",
            params![objekt_id, e.kostenart, e.schluessel, z_art],
        )?;
    }
    tx.commit()?;

    nk_umlageschluessel_liste_db(conn, objekt_id)
}

pub fn nk_direktzuordnungen_liste_db(
    conn: &Connection,
    objekt_id: i64,
    zeitraum_von: &str,
    zeitraum_bis: &str,
) -> AppResult<Vec<NkDirektzuordnung>> {
    pruefe_objekt_existiert(conn, objekt_id)?;
    let _ = validiere_zeitraum(zeitraum_von, zeitraum_bis)?;

    let mut stmt = conn.prepare(
        "SELECT id, objekt_id, zeitraum_von, zeitraum_bis, kostenart, einheit_id, betrag_cent, notiz
         FROM nk_direktzuordnungen
         WHERE objekt_id = ?1 AND zeitraum_von = ?2 AND zeitraum_bis = ?3
         ORDER BY kostenart ASC, einheit_id ASC",
    )?;
    let liste = stmt
        .query_map(
            params![objekt_id, zeitraum_von.trim(), zeitraum_bis.trim()],
            |r| {
                Ok(NkDirektzuordnung {
                    id: Some(r.get(0)?),
                    objekt_id: r.get(1)?,
                    zeitraum_von: r.get(2)?,
                    zeitraum_bis: r.get(3)?,
                    kostenart: r.get(4)?,
                    einheit_id: r.get(5)?,
                    betrag_cent: r.get(6)?,
                    notiz: r.get(7)?,
                })
            },
        )?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(liste)
}

pub fn nk_direktzuordnungen_speichern_db(
    conn: &mut Connection,
    objekt_id: i64,
    zeitraum_von: &str,
    zeitraum_bis: &str,
    eintraege: &[NkDirektzuordnungInput],
) -> AppResult<Vec<NkDirektzuordnung>> {
    pruefe_objekt_existiert(conn, objekt_id)?;
    let _ = validiere_zeitraum(zeitraum_von, zeitraum_bis)?;
    let von = zeitraum_von.trim();
    let bis = zeitraum_bis.trim();

    let mut seen = HashSet::new();
    for e in eintraege {
        if e.objekt_id != objekt_id || e.zeitraum_von.trim() != von || e.zeitraum_bis.trim() != bis
        {
            return Err(AppError::Validierung(
                "Direktzuordnung passt nicht zu Objekt oder Abrechnungszeitraum.".into(),
            ));
        }
        if !ist_gueltige_kostenart(&e.kostenart) {
            return Err(AppError::Validierung(format!(
                "Unbekannte Kostenart '{}' in Direktzuordnung.",
                e.kostenart
            )));
        }
        if e.betrag_cent < 0 {
            return Err(AppError::Validierung(
                "Der direkt zugeordnete Betrag darf nicht negativ sein.".into(),
            ));
        }
        if !seen.insert((e.kostenart.clone(), e.einheit_id)) {
            return Err(AppError::Validierung(
                "Pro Kostenart und Einheit darf nur ein Direktbetrag gespeichert werden.".into(),
            ));
        }

        let einheit_objekt: Option<i64> = conn
            .query_row(
                "SELECT objekt_id FROM einheiten WHERE id = ?1",
                params![e.einheit_id],
                |r| r.get(0),
            )
            .optional()?;
        if einheit_objekt != Some(objekt_id) {
            return Err(AppError::Validierung(format!(
                "Einheit ID {} gehört nicht zu Objekt ID {}.",
                e.einheit_id, objekt_id
            )));
        }
    }

    let tx = conn.transaction()?;
    tx.execute(
        "DELETE FROM nk_direktzuordnungen
         WHERE objekt_id = ?1 AND zeitraum_von = ?2 AND zeitraum_bis = ?3",
        params![objekt_id, von, bis],
    )?;

    for e in eintraege {
        tx.execute(
            "INSERT INTO nk_direktzuordnungen (
                objekt_id, zeitraum_von, zeitraum_bis, kostenart, einheit_id, betrag_cent, notiz
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                objekt_id,
                von,
                bis,
                e.kostenart,
                e.einheit_id,
                e.betrag_cent,
                opt_text_trim(&e.notiz),
            ],
        )?;
    }
    tx.commit()?;

    nk_direktzuordnungen_liste_db(conn, objekt_id, von, bis)
}

// ============================================================================
// Kernberechnung (§ 556 BGB, BetrKV, Leerstandsschutz)
// ============================================================================

#[derive(Debug, Clone)]
struct EinheitPersonenStand {
    gueltig_ab: NaiveDate,
    anzahl: i64,
}

fn berechne_personen_tage_fuer_einheit(
    eintraege: &[EinheitPersonenStand],
    p_von: NaiveDate,
    p_bis: NaiveDate,
) -> i64 {
    if eintraege.is_empty() || p_bis < p_von {
        return 0;
    }

    let mut total_tage: i64 = 0;
    let mut akt_datum = p_von;

    // Bestimme Personenzahl für jeden Intervallwechsel innerhalb [p_von, p_bis]
    let mut wechselpunkte: Vec<NaiveDate> = eintraege
        .iter()
        .map(|e| e.gueltig_ab)
        .filter(|&d| d > p_von && d <= p_bis)
        .collect();
    wechselpunkte.sort();
    wechselpunkte.dedup();
    wechselpunkte.push(p_bis.succ_opt().unwrap_or(p_bis));

    for naechster_wechsel in wechselpunkte {
        let seg_ende = if naechster_wechsel > p_bis {
            p_bis
        } else {
            naechster_wechsel.pred_opt().unwrap_or(p_bis)
        };
        if akt_datum <= seg_ende {
            let aktive_personen = eintraege
                .iter()
                .rfind(|e| e.gueltig_ab <= akt_datum)
                .map(|e| e.anzahl)
                .unwrap_or(0);
            let tage = (seg_ende - akt_datum).num_days() + 1;
            total_tage += aktive_personen * tage;
        }
        akt_datum = naechster_wechsel;
        if akt_datum > p_bis {
            break;
        }
    }

    total_tage
}

#[derive(Default)]
struct KostenSammler {
    kosten_cent: i64,
    lohn_35a_cent: i64,
    haus_kosten_cent: i64,
    haus_lohn_35a_cent: i64,
    einheit_kosten_cent: HashMap<i64, i64>,
    einheit_lohn_35a_cent: HashMap<i64, i64>,
    anzahl_buchungen: usize,
}

pub fn nk_abrechnung_berechnen_db(
    conn: &Connection,
    objekt_id: i64,
    zeitraum_von: &str,
    zeitraum_bis: &str,
) -> AppResult<NkAbrechnungErgebnis> {
    let objekt = pruefe_objekt_existiert(conn, objekt_id)?;
    let (p_von, p_bis, periode_tage) = validiere_zeitraum(zeitraum_von, zeitraum_bis)?;
    let von_str = p_von.format("%Y-%m-%d").to_string();
    let bis_str = p_bis.format("%Y-%m-%d").to_string();

    let objekt_adresse = [
        objekt.strasse.trim(),
        &format!("{} {}", objekt.plz.trim(), objekt.ort.trim()),
    ]
    .into_iter()
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(", ");

    // Bei gleichen Resten entscheidet die stabile ID, auch nach Umbenennen einer Einheit.
    let mut stmt_e = conn.prepare(
        "SELECT id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
         FROM einheiten WHERE objekt_id = ?1
         ORDER BY id ASC",
    )?;
    let einheiten = stmt_e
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

    let gesamt_flaeche_hundertstel: i64 =
        einheiten.iter().map(|e| e.wohnflaeche_hundertstel).sum();

    // Personenzahlen pro Einheit
    let mut personen_nach_einheit: HashMap<i64, Vec<EinheitPersonenStand>> = HashMap::new();
    {
        let mut stmt_p = conn.prepare(
            "SELECT ep.einheit_id, ep.gueltig_ab, ep.anzahl
             FROM einheit_personen ep
             JOIN einheiten e ON e.id = ep.einheit_id
             WHERE e.objekt_id = ?1
             ORDER BY ep.einheit_id ASC, ep.gueltig_ab ASC",
        )?;
        let rows_p = stmt_p.query_map(params![objekt_id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for r in rows_p {
            let (eid, ab, anzahl) = r?;
            if let Ok(d) = parse_datum(&ab) {
                personen_nach_einheit
                    .entry(eid)
                    .or_default()
                    .push(EinheitPersonenStand {
                        gueltig_ab: d,
                        anzahl,
                    });
            }
        }
    }

    // Verträge, die den Zeitraum schneiden
    let mut vertraege_in_periode: Vec<(Vertrag, String, i64, i64, NaiveDate, NaiveDate)> =
        Vec::new();
    {
        let mut stmt_v = conn.prepare(
            "SELECT v.id, v.einheit_id, v.mietername, v.mitmieter, v.kontaktdaten, v.mieter_iban,
                    v.vertragsbeginn, v.vertragsende, v.kaution_soll_cent,
                    v.mietkonto_ab, v.startsaldo_cent, v.kaution_erhalten_cent,
                    e.bezeichnung, e.wohnflaeche_hundertstel
             FROM vertraege v
             JOIN einheiten e ON e.id = v.einheit_id
             WHERE e.objekt_id = ?1
             ORDER BY e.bezeichnung ASC, v.vertragsbeginn ASC, v.id ASC",
        )?;
        let rows_v = stmt_v.query_map(params![objekt_id], |r| {
            Ok((
                Vertrag {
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
                },
                r.get::<_, String>(12)?,
                r.get::<_, i64>(13)?,
            ))
        })?;

        for row in rows_v {
            let (v, einheit_bez, flaeche) = row?;
            let v_von = parse_datum(&v.vertragsbeginn)?;
            let v_bis = match v.vertragsende {
                Some(ref ende) if !ende.trim().is_empty() => parse_datum(ende)?,
                _ => p_bis,
            };
            let aktiv_von = v_von.max(p_von);
            let aktiv_bis = v_bis.min(p_bis);
            if aktiv_von <= aktiv_bis {
                let tage = (aktiv_bis - aktiv_von).num_days() + 1;
                vertraege_in_periode.push((v, einheit_bez, flaeche, tage, aktiv_von, aktiv_bis));
            }
        }
    }

    // Mietkonditionen für Split von miete_ist in Kaltmiete / NK-Vorauszahlung
    let mut konditionen_liste = Vec::new();
    {
        let mut stmt_k = conn.prepare(
            "SELECT k.id, k.vertrag_id, k.gueltig_ab, k.kaltmiete_cent, k.nk_vorauszahlung_cent
             FROM mietkonditionen k
             JOIN vertraege v ON v.id = k.vertrag_id
             JOIN einheiten e ON e.id = v.einheit_id
             WHERE e.objekt_id = ?1
             ORDER BY k.vertrag_id ASC, k.gueltig_ab ASC",
        )?;
        let rows_k = stmt_k.query_map(params![objekt_id], |r| {
            Ok(Mietkondition {
                id: r.get(0)?,
                vertrag_id: r.get(1)?,
                gueltig_ab: r.get(2)?,
                kaltmiete_cent: r.get(3)?,
                nk_vorauszahlung_cent: r.get(4)?,
            })
        })?;
        for r in rows_k {
            konditionen_liste.push(r?);
        }
    }
    let mut konditionen_nach_vertrag: HashMap<i64, Vec<&Mietkondition>> = HashMap::new();
    for k in &konditionen_liste {
        konditionen_nach_vertrag
            .entry(k.vertrag_id)
            .or_default()
            .push(k);
    }

    // Alle Buchungen des Objekts laden
    let mut buchungen_mit_erstellt: Vec<(Buchung, String)> = Vec::new();
    {
        let mut stmt_b = conn.prepare(
            "SELECT id, objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
                    buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
                    verwendungszweck, beschreibung, zahlungsdatum,
                    leistungszeitraum_von, leistungszeitraum_bis,
                    betrag_brutto_cent, lohnanteil_35a_cent,
                    substr(erstellt_am, 1, 10)
             FROM buchungen
             WHERE objekt_id = ?1
             ORDER BY id ASC",
        )?;
        let rows_b = stmt_b.query_map(params![objekt_id], |r| {
            Ok((buchung_aus_zeile(r)?, r.get::<_, String>(18)?))
        })?;
        for r in rows_b {
            buchungen_mit_erstellt.push(r?);
        }
    }

    let mut pruef_hinweise: Vec<NkPruefHinweis> = Vec::new();
    let einheiten_ids: HashSet<i64> = einheiten.iter().map(|e| e.id).collect();

    // Vertragsüberlappungen auf derselben Einheit im Zeitraum prüfen
    let mut vertraege_je_einheit: HashMap<i64, Vec<usize>> = HashMap::new();
    for (idx, (v, _, _, _, _, _)) in vertraege_in_periode.iter().enumerate() {
        vertraege_je_einheit
            .entry(v.einheit_id)
            .or_default()
            .push(idx);
    }
    let mut ueberlappende_einheiten: HashSet<i64> = HashSet::new();
    for (&eid, indices) in &vertraege_je_einheit {
        if indices.len() >= 2 {
            let mut zeitfenster: Vec<(NaiveDate, NaiveDate, &str)> = indices
                .iter()
                .map(|&i| {
                    let (ref v, _, _, _, avon, abis) = vertraege_in_periode[i];
                    (avon, abis, v.mietername.as_str())
                })
                .collect();
            zeitfenster.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
            for paar in zeitfenster.windows(2) {
                if paar[0].1 >= paar[1].0 {
                    ueberlappende_einheiten.insert(eid);
                    let einheit_bez = vertraege_in_periode[indices[0]].1.clone();
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!("Überlappende Mietverträge ({})", einheit_bez),
                        beschreibung: format!(
                            "Auf Einheit '{}' überschneiden sich die Verträge von '{}' und '{}' im Abrechnungszeitraum. Bitte Vertragsdaten korrigieren.",
                            einheit_bez, paar[0].2, paar[1].2
                        ),
                        buchung_id: None,
                    });
                    break;
                }
            }
        }
    }

    // 1. Kostenabgrenzung nach Leistungszeitraum (§ 556 BGB)
    let mut sammler_je_ka: HashMap<String, KostenSammler> = HashMap::new();
    let mut ausgabe_anzahl_aktuell: HashMap<String, usize> = HashMap::new();
    let mut vorauszahlungen_je_vertrag: HashMap<i64, i64> = HashMap::new();

    for (b, erstellt_am) in &buchungen_mit_erstellt {
        match b.buchungsart.as_str() {
            "miete_ist" => {
                if b.zahlungsstatus != "bezahlt" {
                    continue;
                }
                let Some(vid) = b.vertrag_id else {
                    continue;
                };
                match (
                    b.leistungszeitraum_von.as_deref(),
                    b.leistungszeitraum_bis.as_deref(),
                ) {
                    (Some(lz_von_str), Some(lz_bis_str))
                        if !lz_von_str.trim().is_empty() && !lz_bis_str.trim().is_empty() =>
                    {
                        let (Ok(lz_von), Ok(lz_bis)) =
                            (parse_datum(lz_von_str), parse_datum(lz_bis_str))
                        else {
                            continue;
                        };
                        if lz_bis < lz_von {
                            continue;
                        }
                        let gesamt_tage = (lz_bis - lz_von).num_days() + 1;
                        let schnitt = schnitt_tage(lz_von, lz_bis, p_von, p_bis);
                        if schnitt <= 0 {
                            continue;
                        }
                        let stichtag_kond = lz_von.max(p_von).format("%Y-%m-%d").to_string();
                        let kond =
                            kondition_fuer_buchung(&konditionen_nach_vertrag, vid, &stichtag_kond);
                        let (_, nk_cent) = teile_miete_ist_cent(b.betrag_brutto_cent, kond);
                        let anteilig_nk = anteilig_i64(nk_cent, schnitt, gesamt_tage);
                        *vorauszahlungen_je_vertrag.entry(vid).or_insert(0) += anteilig_nk;
                    }
                    _ => {
                        let ref_datum = b
                            .leistungszeitraum_von
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .or(b.zahlungsdatum.as_deref());
                        let Some(ref_str) = ref_datum else {
                            continue;
                        };
                        let Ok(fb_datum) = parse_datum(ref_str) else {
                            continue;
                        };
                        if fb_datum >= p_von && fb_datum <= p_bis {
                            let kond =
                                kondition_fuer_buchung(&konditionen_nach_vertrag, vid, ref_str);
                            let (_, nk_cent) = teile_miete_ist_cent(b.betrag_brutto_cent, kond);
                            *vorauszahlungen_je_vertrag.entry(vid).or_insert(0) += nk_cent;
                        }
                    }
                }
            }
            "ausgabe" | "gutschrift" => {
                // Betrag als positive Kosten (Ausgaben negativ in DB -> positiv; Gutschrift positiv -> mindert Kosten)
                let roh_kosten_cent = b.betrag_brutto_cent.saturating_neg();
                let roh_35a_cent = if b.buchungsart == "ausgabe" {
                    b.lohnanteil_35a_cent
                        .max(0)
                        .min(roh_kosten_cent.max(0))
                } else {
                    0
                };

                let (anteil_kosten, anteil_35a, fehlender_lz) = match (
                    b.leistungszeitraum_von.as_deref(),
                    b.leistungszeitraum_bis.as_deref(),
                ) {
                    (Some(lz_von_str), Some(lz_bis_str))
                        if !lz_von_str.trim().is_empty() && !lz_bis_str.trim().is_empty() =>
                    {
                        let lz_von = parse_datum(lz_von_str)?;
                        let lz_bis = parse_datum(lz_bis_str)?;
                        if lz_bis < lz_von {
                            pruef_hinweise.push(NkPruefHinweis {
                                schweregrad: "warnung".to_string(),
                                titel: "Ungültiger Leistungszeitraum (Ende vor Beginn)".to_string(),
                                beschreibung: format!(
                                    "{} ({}) hat einen rückläufigen Leistungszeitraum ({} bis {}) und konnte nicht abgegrenzt werden.",
                                    b.aussteller.as_deref().unwrap_or("Buchung"),
                                    b.beschreibung.as_deref().unwrap_or("ohne Beschreibung"),
                                    lz_von_str,
                                    lz_bis_str,
                                ),
                                buchung_id: Some(b.id),
                            });
                            continue;
                        } else {
                            let gesamt_tage = (lz_bis - lz_von).num_days() + 1;
                            let schnitt = schnitt_tage(lz_von, lz_bis, p_von, p_bis);
                            if schnitt <= 0 {
                                continue;
                            }
                            (
                                anteilig_i64(roh_kosten_cent, schnitt, gesamt_tage),
                                anteilig_i64(roh_35a_cent, schnitt, gesamt_tage),
                                false,
                            )
                        }
                    }
                    _ => {
                        let fallback_str = b
                            .leistungszeitraum_von
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .or(b.zahlungsdatum.as_deref())
                            .unwrap_or(erstellt_am.as_str());
                        let Ok(fb_datum) = parse_datum(fallback_str) else {
                            continue;
                        };
                        if fb_datum < p_von || fb_datum > p_bis {
                            continue;
                        }
                        (roh_kosten_cent, roh_35a_cent, true)
                    }
                };

                if fehlender_lz {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "hinweis".to_string(),
                        titel: "Buchung ohne Leistungszeitraum".to_string(),
                        beschreibung: format!(
                            "{} ({}) besitzt keinen vollständigen Leistungszeitraum und wurde anhand des Datums vollständig dem Zeitraum {} – {} zugeordnet.",
                            b.aussteller.as_deref().unwrap_or("Buchung"),
                            b.beschreibung.as_deref().unwrap_or("ohne Beschreibung"),
                            von_str,
                            bis_str,
                        ),
                        buchung_id: Some(b.id),
                    });
                }

                if b.zahlungsstatus == "offen" {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: "Offene Ausgabe im Abrechnungszeitraum".to_string(),
                        beschreibung: format!(
                            "{} ({}) ist noch als „offen“ markiert.",
                            b.aussteller.as_deref().unwrap_or("Buchung"),
                            b.beschreibung.as_deref().unwrap_or("ohne Beschreibung"),
                        ),
                        buchung_id: Some(b.id),
                    });
                }

                let Some(ref ka) = b.kostenart else {
                    if b.buchungsart == "ausgabe" {
                        pruef_hinweise.push(NkPruefHinweis {
                            schweregrad: "warnung".to_string(),
                            titel: "Ausgabe ohne Kostenart im Zeitraum".to_string(),
                            beschreibung: format!(
                                "{} ({}) hat keine Kostenart und kann nicht umgelegt werden.",
                                b.aussteller.as_deref().unwrap_or("Ausgabe"),
                                b.beschreibung.as_deref().unwrap_or("ohne Beschreibung"),
                            ),
                            buchung_id: Some(b.id),
                        });
                    }
                    continue;
                };

                let entry = sammler_je_ka.entry(ka.clone()).or_default();
                entry.kosten_cent += anteil_kosten;
                entry.lohn_35a_cent += anteil_35a;
                entry.anzahl_buchungen += 1;
                if let Some(eid) = b.einheit_id {
                    if einheiten_ids.contains(&eid) {
                        *entry.einheit_kosten_cent.entry(eid).or_insert(0) += anteil_kosten;
                        *entry.einheit_lohn_35a_cent.entry(eid).or_insert(0) += anteil_35a;
                    } else {
                        pruef_hinweise.push(NkPruefHinweis {
                            schweregrad: "warnung".to_string(),
                            titel: "Buchung mit fremder Einheit".to_string(),
                            beschreibung: format!(
                                "{} ({}) verweist auf eine Einheit außerhalb dieses Objekts und verbleibt beim Vermieter.",
                                b.aussteller.as_deref().unwrap_or("Buchung"),
                                b.beschreibung.as_deref().unwrap_or("ohne Beschreibung"),
                            ),
                            buchung_id: Some(b.id),
                        });
                    }
                } else {
                    entry.haus_kosten_cent += anteil_kosten;
                    entry.haus_lohn_35a_cent += anteil_35a;
                }
                if b.buchungsart == "ausgabe" {
                    *ausgabe_anzahl_aktuell.entry(ka.clone()).or_insert(0) += 1;
                }
            }
            _ => {}
        }
    }

    // 2. Umlageschlüssel & Direktzuordnungen laden
    let schluessel_liste = nk_umlageschluessel_liste_db(conn, objekt_id)?;

    nk_vorjahres_vollstaendigkeit_pruefen(
        &objekt.bezeichnung,
        p_von,
        p_bis,
        &buchungen_mit_erstellt,
        &schluessel_liste,
        &ausgabe_anzahl_aktuell,
        &mut pruef_hinweise,
    );
    let direkt_liste = nk_direktzuordnungen_liste_db(conn, objekt_id, &von_str, &bis_str)?;
    let mut direkt_map: HashMap<(String, i64), i64> = HashMap::new();
    for d in direkt_liste {
        direkt_map.insert((d.kostenart, d.einheit_id), d.betrag_cent);
    }

    // Zähler für verbrauch_zaehler laden (nur aktive Endpunkte der Kette: ersetzt_durch_id IS NULL AND aktiv = 1,
    // damit deaktivierte Zähler ignoriert und Wechselketten nicht doppelt gezählt werden)
    let mut zaehler_nach_art: HashMap<String, Vec<(Option<i64>, i64, String)>> = HashMap::new();
    {
        let mut stmt_z = conn.prepare(
            "SELECT id, einheit_id, art, bezeichnung
             FROM zaehler
             WHERE objekt_id = ?1 AND ersetzt_durch_id IS NULL AND aktiv = 1
             ORDER BY id ASC",
        )?;
        let rows_z = stmt_z.query_map(params![objekt_id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<i64>>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        for r in rows_z {
            let (zid, eid, art, bez) = r?;
            zaehler_nach_art.entry(art).or_default().push((eid, zid, bez));
        }
    }

    // Positionen je Vertrag sammeln
    let mut positionen_je_vertrag: HashMap<i64, Vec<NkMieterKostenPosition>> = HashMap::new();
    for (v, _, _, _, _, _) in &vertraege_in_periode {
        positionen_je_vertrag.insert(v.id, Vec::new());
    }

    let mut kostenarten_ergebnisse: Vec<NkKostenartErgebnis> = Vec::new();
    let mut gesamt_objektkosten_cent: i64 = 0;
    let mut summe_umlagefaehig_mieter_cent: i64 = 0;
    let mut summe_vermieter_anteil_cent: i64 = 0;

    for ks in &schluessel_liste {
        let sammler = sammler_je_ka.get(&ks.kostenart);
        let gesamt_kosten_cent = sammler.map(|s| s.kosten_cent).unwrap_or(0);
        let gesamt_35a_cent = sammler.map(|s| s.lohn_35a_cent).unwrap_or(0);
        let haus_kosten_cent = sammler.map(|s| s.haus_kosten_cent).unwrap_or(0);
        let haus_35a_cent = sammler.map(|s| s.haus_lohn_35a_cent).unwrap_or(0);
        let anzahl_buchungen = sammler.map(|s| s.anzahl_buchungen).unwrap_or(0);

        let hat_direkt_eintraege = ks.schluessel == "direkt"
            && einheiten
                .iter()
                .any(|e| direkt_map.contains_key(&(ks.kostenart.clone(), e.id)));

        if gesamt_kosten_cent == 0 && anzahl_buchungen == 0 && !hat_direkt_eintraege {
            continue;
        }

        gesamt_objektkosten_cent += gesamt_kosten_cent;

        let mut umgelegt_mieter_ka: i64 = 0;

        if ks.schluessel == "nicht_umlagefaehig" {
            let vermieter_cent = gesamt_kosten_cent;
            summe_vermieter_anteil_cent += vermieter_cent;
            kostenarten_ergebnisse.push(NkKostenartErgebnis {
                kostenart: ks.kostenart.clone(),
                kostenart_bezeichnung: ks.kostenart_bezeichnung.clone(),
                schluessel: ks.schluessel.clone(),
                zaehler_art: ks.zaehler_art.clone(),
                gesamt_kosten_cent,
                umlagefaehig_an_mieter_cent: 0,
                vermieter_anteil_cent: vermieter_cent,
                anzahl_buchungen,
            });
            continue;
        }

        // Anteile je Einheit berechnen (ALLER Einheiten im Nenner -> Leerstand & Eigennutzung bleiben beim Vermieter)
        let mut einheit_anteile_cent: HashMap<i64, i64> = HashMap::new();
        let mut einheit_anteile_35a_cent: HashMap<i64, i64> = HashMap::new();
        let mut einheit_labels: HashMap<i64, String> = HashMap::new();
        let mut einheit_personen_tage_map: HashMap<i64, i64> = HashMap::new();
        let mut verteilungsbasis_label = String::new();

        match ks.schluessel.as_str() {
            "flaeche" => {
                let gewichte: Vec<i64> = einheiten
                    .iter()
                    .map(|e| e.wohnflaeche_hundertstel.max(0))
                    .collect();
                let nenner: i64 = gewichte.iter().sum();
                verteilungsbasis_label = format_flaeche(nenner);
                if nenner <= 0 && haus_kosten_cent != 0 {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!("Keine Wohnfläche für {}", ks.kostenart_bezeichnung),
                        beschreibung: "Die Gesamtwohnfläche des Objekts ist 0 m². Kosten bleiben beim Vermieter.".into(),
                        buchung_id: None,
                    });
                } else if nenner > 0 {
                    let anteile_k = verteile_nach_gewichten(haus_kosten_cent, &gewichte, nenner);
                    let anteile_35 = verteile_nach_gewichten(haus_35a_cent, &gewichte, nenner);
                    for (idx, e) in einheiten.iter().enumerate() {
                        einheit_anteile_cent.insert(e.id, anteile_k[idx]);
                        einheit_anteile_35a_cent.insert(e.id, anteile_35[idx]);
                        einheit_labels.insert(e.id, format_flaeche(e.wohnflaeche_hundertstel));
                    }
                }
            }
            "einheiten" => {
                let gewichte: Vec<i64> = vec![1; einheiten.len()];
                let nenner = gewichte.len() as i64;
                verteilungsbasis_label = format!("{} Einheiten", nenner);
                if nenner > 0 {
                    let anteile_k = verteile_nach_gewichten(haus_kosten_cent, &gewichte, nenner);
                    let anteile_35 = verteile_nach_gewichten(haus_35a_cent, &gewichte, nenner);
                    for (idx, e) in einheiten.iter().enumerate() {
                        einheit_anteile_cent.insert(e.id, anteile_k[idx]);
                        einheit_anteile_35a_cent.insert(e.id, anteile_35[idx]);
                        einheit_labels.insert(e.id, "1 Einheit".to_string());
                    }
                }
            }
            "personen_tage" => {
                let mut gewichte: Vec<i64> = Vec::with_capacity(einheiten.len());
                for e in &einheiten {
                    let pt = personen_nach_einheit
                        .get(&e.id)
                        .map(|liste| berechne_personen_tage_fuer_einheit(liste, p_von, p_bis))
                        .unwrap_or(0);
                    einheit_personen_tage_map.insert(e.id, pt);
                    gewichte.push(pt);
                }
                let nenner: i64 = gewichte.iter().sum();
                verteilungsbasis_label = format!("{} Personentage", nenner);
                if nenner <= 0 && haus_kosten_cent != 0 {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!("Keine Personentage für {}", ks.kostenart_bezeichnung),
                        beschreibung: "Für keine Einheit sind Personenzahlen im Abrechnungszeitraum hinterlegt. Kosten bleiben beim Vermieter.".into(),
                        buchung_id: None,
                    });
                } else if nenner > 0 {
                    let anteile_k = verteile_nach_gewichten(haus_kosten_cent, &gewichte, nenner);
                    let anteile_35 = verteile_nach_gewichten(haus_35a_cent, &gewichte, nenner);
                    for (idx, e) in einheiten.iter().enumerate() {
                        einheit_anteile_cent.insert(e.id, anteile_k[idx]);
                        einheit_anteile_35a_cent.insert(e.id, anteile_35[idx]);
                        einheit_labels.insert(e.id, format!("{} P-Tage", gewichte[idx]));
                    }
                }
            }
            "verbrauch_zaehler" => {
                let z_art = ks.zaehler_art.as_deref().unwrap_or("");
                let z_liste = zaehler_nach_art.get(z_art).cloned().unwrap_or_default();
                let mut verbrauch_je_einheit: HashMap<i64, i64> = HashMap::new();
                let mut einheiten_mit_zaehler: HashSet<i64> = HashSet::new();
                let mut fehlende_ablesungen: Vec<String> = Vec::new();
                let mut einheit_label_str = "Einheiten".to_string();

                let erster_einheits_zaehler = z_liste
                    .iter()
                    .find(|(eid_opt, _, _)| eid_opt.is_some())
                    .or_else(|| z_liste.first());
                if let Some((_, zid, _)) = erster_einheits_zaehler {
                    if let Ok(z_obj) = crate::zaehler::zaehler_lesen(conn, *zid) {
                        einheit_label_str = z_obj.einheit_label;
                    }
                }

                // Nur Einheits-Unterzähler (einheit_id IS NOT NULL) bilden die Verteilungsbasis;
                // ein Gebäude-Hauptzähler (einheit_id IS NULL) misst bereits die Summe des Hauses
                // und darf den Nenner niemals verdoppeln!
                for (eid_opt, zid, z_bez) in &z_liste {
                    let Some(eid) = *eid_opt else {
                        continue;
                    };
                    einheiten_mit_zaehler.insert(eid);
                    match berechne_periodenverbrauch_tausendstel(conn, *zid, &von_str, &bis_str)? {
                        Some(v) if v >= 0 => {
                            *verbrauch_je_einheit.entry(eid).or_insert(0) += v;
                        }
                        Some(_) => {
                            fehlende_ablesungen.push(format!("{} (negativer Verbrauch)", z_bez));
                        }
                        None => {
                            fehlende_ablesungen.push(z_bez.clone());
                        }
                    }
                }

                let ungemessene_einheiten: Vec<String> = einheiten
                    .iter()
                    .filter(|e| !einheiten_mit_zaehler.contains(&e.id))
                    .map(|e| e.bezeichnung.clone())
                    .collect();

                if !ungemessene_einheiten.is_empty() || !fehlende_ablesungen.is_empty() {
                    let mut gruende = Vec::new();
                    if !ungemessene_einheiten.is_empty() {
                        gruende.push(format!(
                            "Einheiten ohne aktiven Zähler ({}): {}.",
                            z_art,
                            ungemessene_einheiten.join(", ")
                        ));
                    }
                    if !fehlende_ablesungen.is_empty() {
                        gruende.push(format!(
                            "Fehlende oder ungültige Verbrauchsdaten für Zähler: {}.",
                            fehlende_ablesungen.join(", ")
                        ));
                    }
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!(
                            "Zählerdaten unvollständig ({})",
                            ks.kostenart_bezeichnung
                        ),
                        beschreibung: gruende.join(" "),
                        buchung_id: None,
                    });
                }

                let gewichte: Vec<i64> = einheiten
                    .iter()
                    .map(|e| verbrauch_je_einheit.get(&e.id).copied().unwrap_or(0))
                    .collect();
                let nenner: i64 = gewichte.iter().sum();
                verteilungsbasis_label =
                    format_tausendstel_mit_label(nenner, &einheit_label_str);

                if nenner > 0 {
                    let anteile_k = verteile_nach_gewichten(haus_kosten_cent, &gewichte, nenner);
                    let anteile_35 = verteile_nach_gewichten(haus_35a_cent, &gewichte, nenner);
                    for (idx, e) in einheiten.iter().enumerate() {
                        einheit_anteile_cent.insert(e.id, anteile_k[idx]);
                        einheit_anteile_35a_cent.insert(e.id, anteile_35[idx]);
                        einheit_labels.insert(
                            e.id,
                            format_tausendstel_mit_label(gewichte[idx], &einheit_label_str),
                        );
                    }
                } else if haus_kosten_cent != 0 {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!("Kein Zählerverbrauch für {}", ks.kostenart_bezeichnung),
                        beschreibung: "Gesamtverbrauch der Einheitszähler ist 0; Kosten bleiben beim Vermieter.".into(),
                        buchung_id: None,
                    });
                }
            }
            "direkt" => {
                let mut summe_direkt: i64 = 0;
                for e in &einheiten {
                    let betrag = direkt_map
                        .get(&(ks.kostenart.clone(), e.id))
                        .copied()
                        .unwrap_or(0);
                    summe_direkt += betrag;
                    einheit_anteile_cent.insert(e.id, betrag);
                    let anteil_35 = if gesamt_kosten_cent > 0 && gesamt_35a_cent > 0 {
                        anteilig_i64(gesamt_35a_cent, betrag, gesamt_kosten_cent)
                    } else {
                        0
                    };
                    einheit_anteile_35a_cent.insert(e.id, anteil_35);
                    einheit_labels.insert(e.id, "Direktbetrag".to_string());
                }
                verteilungsbasis_label = "Direktzuordnung".to_string();
                if summe_direkt > gesamt_kosten_cent {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!(
                            "Direktbeträge übersteigen Kosten ({})",
                            ks.kostenart_bezeichnung
                        ),
                        beschreibung: "Die direkt zugeordneten Beträge sind höher als die gebuchten Kosten dieser Kostenart.".into(),
                        buchung_id: None,
                    });
                }
            }
            _ => {}
        }

        // Direkt auf eine Einheit gebuchte Ausgaben/Gutschriften (b.einheit_id == Some(eid))
        // bei Verteilungsschlüsseln unmittelbar dieser Einheit zuschlagen (nicht auf andere Einheiten streuen).
        if ks.schluessel != "direkt" {
            if let Some(s) = sammler {
                for e in &einheiten {
                    if let Some(&ek) = s.einheit_kosten_cent.get(&e.id) {
                        *einheit_anteile_cent.entry(e.id).or_insert(0) += ek;
                        einheit_labels
                            .entry(e.id)
                            .or_insert_with(|| "Direktbuchung Einheit".to_string());
                    }
                    if let Some(&el) = s.einheit_lohn_35a_cent.get(&e.id) {
                        *einheit_anteile_35a_cent.entry(e.id).or_insert(0) += el;
                    }
                }
            }
        }

        // Umlegung je Einheit auf die aktiven Verträge im Abrechnungszeitraum
        // (rundungstreu über verteile_nach_gewichten, ohne doppelte Zeit-Kürzung bei personen_tage!)
        for e in &einheiten {
            let Some(v_indices) = vertraege_je_einheit.get(&e.id) else {
                continue;
            };
            let anteil_einheit_cent = einheit_anteile_cent.get(&e.id).copied().unwrap_or(0);
            let anteil_einheit_35a = einheit_anteile_35a_cent.get(&e.id).copied().unwrap_or(0);
            let ist_ueberlappend = ueberlappende_einheiten.contains(&e.id);

            let (vertrags_betraege, vertrags_35a, vertrags_labels): (
                Vec<i64>,
                Vec<i64>,
                Vec<String>,
            ) = if ks.schluessel == "personen_tage" {
                let pt_einheit = einheit_personen_tage_map.get(&e.id).copied().unwrap_or(0);
                let pt_je_vertrag: Vec<i64> = v_indices
                    .iter()
                    .map(|&idx| {
                        let (_, _, _, _, avon, abis) = vertraege_in_periode[idx];
                        personen_nach_einheit
                            .get(&e.id)
                            .map(|liste| berechne_personen_tage_fuer_einheit(liste, avon, abis))
                            .unwrap_or(0)
                    })
                    .collect();
                let labels: Vec<String> = pt_je_vertrag
                    .iter()
                    .map(|pt| format!("{} P-Tage", pt))
                    .collect();

                if pt_einheit <= 0 {
                    if anteil_einheit_cent == 0 && anteil_einheit_35a == 0 {
                        (
                            vec![0; v_indices.len()],
                            vec![0; v_indices.len()],
                            labels,
                        )
                    } else {
                        let tage_vec: Vec<i64> = v_indices
                            .iter()
                            .map(|&idx| vertraege_in_periode[idx].3)
                            .collect();
                        let sum_t: i64 = tage_vec.iter().sum();
                        if !ist_ueberlappend && sum_t <= periode_tage {
                            let mut gew = tage_vec;
                            if sum_t < periode_tage {
                                gew.push(periode_tage - sum_t);
                            }
                            let mut bk =
                                verteile_nach_gewichten(anteil_einheit_cent, &gew, periode_tage);
                            let mut b35 =
                                verteile_nach_gewichten(anteil_einheit_35a, &gew, periode_tage);
                            bk.truncate(v_indices.len());
                            b35.truncate(v_indices.len());
                            (bk, b35, labels)
                        } else {
                            let bk = tage_vec
                                .iter()
                                .map(|&t| anteilig_i64(anteil_einheit_cent, t, periode_tage))
                                .collect();
                            let b35 = tage_vec
                                .iter()
                                .map(|&t| anteilig_i64(anteil_einheit_35a, t, periode_tage))
                                .collect();
                            (bk, b35, labels)
                        }
                    }
                } else {
                    let sum_pt: i64 = pt_je_vertrag.iter().sum();
                    if !ist_ueberlappend && sum_pt <= pt_einheit {
                        let mut gew = pt_je_vertrag;
                        if sum_pt < pt_einheit {
                            gew.push(pt_einheit - sum_pt);
                        }
                        let mut bk =
                            verteile_nach_gewichten(anteil_einheit_cent, &gew, pt_einheit);
                        let mut b35 =
                            verteile_nach_gewichten(anteil_einheit_35a, &gew, pt_einheit);
                        bk.truncate(v_indices.len());
                        b35.truncate(v_indices.len());
                        (bk, b35, labels)
                    } else {
                        let bk = pt_je_vertrag
                            .iter()
                            .map(|&pt| anteilig_i64(anteil_einheit_cent, pt, pt_einheit))
                            .collect();
                        let b35 = pt_je_vertrag
                            .iter()
                            .map(|&pt| anteilig_i64(anteil_einheit_35a, pt, pt_einheit))
                            .collect();
                        (bk, b35, labels)
                    }
                }
            } else {
                let tage_vec: Vec<i64> = v_indices
                    .iter()
                    .map(|&idx| vertraege_in_periode[idx].3)
                    .collect();
                let sum_tage: i64 = tage_vec.iter().sum();
                let basis_label = einheit_labels
                    .get(&e.id)
                    .cloned()
                    .unwrap_or_else(|| "—".to_string());
                let labels = vec![basis_label; v_indices.len()];

                if !ist_ueberlappend && sum_tage <= periode_tage {
                    let mut gew = tage_vec;
                    if sum_tage < periode_tage {
                        gew.push(periode_tage - sum_tage);
                    }
                    let mut bk =
                        verteile_nach_gewichten(anteil_einheit_cent, &gew, periode_tage);
                    let mut b35 =
                        verteile_nach_gewichten(anteil_einheit_35a, &gew, periode_tage);
                    bk.truncate(v_indices.len());
                    b35.truncate(v_indices.len());
                    (bk, b35, labels)
                } else {
                    let bk = tage_vec
                        .iter()
                        .map(|&t| anteilig_i64(anteil_einheit_cent, t, periode_tage))
                        .collect();
                    let b35 = tage_vec
                        .iter()
                        .map(|&t| anteilig_i64(anteil_einheit_35a, t, periode_tage))
                        .collect();
                    (bk, b35, labels)
                }
            };

            for (pos_i, &v_idx) in v_indices.iter().enumerate() {
                let (ref v, _, _, aktive_tage, _, _) = vertraege_in_periode[v_idx];
                let mieter_betrag_cent = vertrags_betraege[pos_i];
                let lohnanteil_35a_cent = vertrags_35a[pos_i];
                umgelegt_mieter_ka += mieter_betrag_cent;

                if let Some(pos_vec) = positionen_je_vertrag.get_mut(&v.id) {
                    pos_vec.push(NkMieterKostenPosition {
                        kostenart: ks.kostenart.clone(),
                        kostenart_bezeichnung: ks.kostenart_bezeichnung.clone(),
                        schluessel: ks.schluessel.clone(),
                        gesamtkosten_cent: gesamt_kosten_cent,
                        verteilungsbasis_label: verteilungsbasis_label.clone(),
                        einheit_anteil_label: vertrags_labels[pos_i].clone(),
                        anteil_einheit_cent,
                        zeitanteil_tage: aktive_tage,
                        periode_tage,
                        mieter_betrag_cent,
                        lohnanteil_35a_cent,
                    });
                }
            }
        }

        let vermieter_anteil_cent = gesamt_kosten_cent - umgelegt_mieter_ka;
        summe_umlagefaehig_mieter_cent += umgelegt_mieter_ka;
        summe_vermieter_anteil_cent += vermieter_anteil_cent;

        kostenarten_ergebnisse.push(NkKostenartErgebnis {
            kostenart: ks.kostenart.clone(),
            kostenart_bezeichnung: ks.kostenart_bezeichnung.clone(),
            schluessel: ks.schluessel.clone(),
            zaehler_art: ks.zaehler_art.clone(),
            gesamt_kosten_cent,
            umlagefaehig_an_mieter_cent: umgelegt_mieter_ka,
            vermieter_anteil_cent,
            anzahl_buchungen,
        });
    }

    // Abrechnungsstatus aus nk_abrechnungen laden
    let status = conn
        .query_row(
            "SELECT id, status, abgeschlossen_am
             FROM nk_abrechnungen
             WHERE objekt_id = ?1 AND zeitraum_von = ?2 AND zeitraum_bis = ?3",
            params![objekt_id, &von_str, &bis_str],
            |r| {
                Ok(NkAbrechnungStatusInfo {
                    id: Some(r.get(0)?),
                    status: r.get(1)?,
                    abgeschlossen_am: r.get(2)?,
                })
            },
        )
        .optional()?
        .unwrap_or(NkAbrechnungStatusInfo {
            id: None,
            status: "entwurf".to_string(),
            abgeschlossen_am: None,
        });

    let mut mieter_abrechnungen = Vec::with_capacity(vertraege_in_periode.len());
    let mut summe_vorauszahlungen_cent: i64 = 0;
    let mut summe_saldo_cent: i64 = 0;
    let mut summe_35a_mieter_cent: i64 = 0;

    for (v, einheit_bez, flaeche, aktive_tage, aktiv_von, aktiv_bis) in vertraege_in_periode {
        let positionen = positionen_je_vertrag.remove(&v.id).unwrap_or_default();
        let summe_kosten_cent: i64 = positionen.iter().map(|p| p.mieter_betrag_cent).sum();
        let lohnanteil_35a_cent: i64 = positionen.iter().map(|p| p.lohnanteil_35a_cent).sum();
        let vorauszahlungen_cent = vorauszahlungen_je_vertrag.get(&v.id).copied().unwrap_or(0);
        let saldo_cent = summe_kosten_cent - vorauszahlungen_cent;

        let buchung_id_mietkonto: Option<i64> = conn
            .query_row(
                "SELECT id FROM buchungen
                 WHERE buchungsart = 'nk_abrechnung_vorjahr'
                   AND vertrag_id = ?1
                   AND leistungszeitraum_von = ?2
                   AND leistungszeitraum_bis = ?3
                 LIMIT 1",
                params![v.id, &von_str, &bis_str],
                |r| r.get(0),
            )
            .optional()?;

        let bereits_abgeschlossen =
            status.status == "abgeschlossen" || buchung_id_mietkonto.is_some();

        summe_vorauszahlungen_cent += vorauszahlungen_cent;
        summe_saldo_cent += saldo_cent;
        summe_35a_mieter_cent += lohnanteil_35a_cent;

        mieter_abrechnungen.push(NkMieterAbrechnung {
            vertrag_id: v.id,
            einheit_id: v.einheit_id,
            einheit_bezeichnung: einheit_bez,
            mietername: v.mietername,
            mitmieter: v.mitmieter,
            zeitraum_von: aktiv_von.format("%Y-%m-%d").to_string(),
            zeitraum_bis: aktiv_bis.format("%Y-%m-%d").to_string(),
            aktive_tage,
            periode_tage,
            wohnflaeche_hundertstel: flaeche,
            summe_kosten_cent,
            vorauszahlungen_cent,
            saldo_cent,
            lohnanteil_35a_cent,
            bereits_abgeschlossen,
            buchung_id_mietkonto,
            positionen,
        });
    }

    Ok(NkAbrechnungErgebnis {
        objekt_id: objekt.id,
        objekt_bezeichnung: objekt.bezeichnung,
        objekt_adresse,
        zeitraum_von: von_str,
        zeitraum_bis: bis_str,
        periode_tage,
        gesamt_flaeche_hundertstel,
        gesamt_objektkosten_cent,
        summe_umlagefaehig_mieter_cent,
        summe_vermieter_anteil_cent,
        summe_vorauszahlungen_cent,
        summe_saldo_cent,
        summe_35a_mieter_cent,
        status,
        kostenarten: kostenarten_ergebnisse,
        mieter_abrechnungen,
        pruef_hinweise,
    })
}

pub fn nk_abrechnung_abschliessen_db(
    conn: &mut Connection,
    objekt_id: i64,
    zeitraum_von: &str,
    zeitraum_bis: &str,
) -> AppResult<NkAbschliessenErgebnis> {
    let ergebnis = nk_abrechnung_berechnen_db(conn, objekt_id, zeitraum_von, zeitraum_bis)?;

    // Abschluss blockieren, falls sich Verträge auf derselben Einheit im Zeitraum überschneiden
    let mut zeitfenster_je_einheit: HashMap<i64, Vec<(NaiveDate, NaiveDate, &str, &str)>> =
        HashMap::new();
    for m in &ergebnis.mieter_abrechnungen {
        let avon = parse_datum(&m.zeitraum_von)?;
        let abis = parse_datum(&m.zeitraum_bis)?;
        zeitfenster_je_einheit
            .entry(m.einheit_id)
            .or_default()
            .push((avon, abis, m.mietername.as_str(), m.einheit_bezeichnung.as_str()));
    }
    for liste in zeitfenster_je_einheit.values_mut() {
        if liste.len() >= 2 {
            liste.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
            for paar in liste.windows(2) {
                if paar[0].1 >= paar[1].0 {
                    return Err(AppError::Validierung(format!(
                        "Die Abrechnung kann nicht abgeschlossen werden, da sich auf Einheit '{}' die Verträge von '{}' und '{}' zeitlich überschneiden.",
                        paar[0].3, paar[0].2, paar[1].2
                    )));
                }
            }
        }
    }

    let (p_von, _, _) = validiere_zeitraum(zeitraum_von, zeitraum_bis)?;
    let jahr = p_von.year();

    let tx = conn.transaction()?;

    // Bestehende Abrechnungsbuchungen dieses Objekts und Zeitraums prüfen
    let aktive_salden: HashMap<i64, i64> = ergebnis
        .mieter_abrechnungen
        .iter()
        .filter(|m| m.saldo_cent != 0)
        .map(|m| (m.vertrag_id, m.saldo_cent))
        .collect();

    {
        let mut stmt_alt = tx.prepare(
            "SELECT id, vertrag_id, zahlungsstatus, betrag_brutto_cent
             FROM buchungen
             WHERE buchungsart = 'nk_abrechnung_vorjahr'
               AND objekt_id = ?1
               AND leistungszeitraum_von = ?2
               AND leistungszeitraum_bis = ?3",
        )?;
        let alt_zeilen: Vec<(i64, Option<i64>, String, i64)> = stmt_alt
            .query_map(
                params![objekt_id, &ergebnis.zeitraum_von, &ergebnis.zeitraum_bis],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt_alt);

        for (bid, vid_opt, z_status, alt_betrag) in alt_zeilen {
            let ziel_saldo = vid_opt.and_then(|vid| aktive_salden.get(&vid).copied());
            match ziel_saldo {
                None => {
                    if z_status == "bezahlt" && alt_betrag != 0 {
                        return Err(AppError::Validierung(
                            "Eine bereits als bezahlt markierte NK-Abrechnungsbuchung dieses Zeitraums hat nun einen Saldo von 0,00 € oder gehört zu keinem aktiven Vertrag mehr. Bitte Zahlung/Bankzuordnung zuerst zurücksetzen."
                                .into(),
                        ));
                    }
                    if z_status != "bezahlt" {
                        tx.execute(
                            "DELETE FROM buchungen WHERE id = ?1 AND zahlungsstatus = 'offen'",
                            params![bid],
                        )?;
                    }
                }
                Some(neu_saldo) if z_status == "bezahlt" && alt_betrag != neu_saldo => {
                    return Err(AppError::Validierung(
                        "Für mindestens einen Vertrag existiert bereits eine als bezahlt markierte NK-Abrechnungsbuchung mit abweichendem Betrag. Bitte setzen Sie die Zahlung bzw. Bankzuordnung zuerst zurück, bevor Sie den Abschluss mit geändertem Saldo erneuern."
                            .into(),
                    ));
                }
                _ => {}
            }
        }
    }

    tx.execute(
        "INSERT INTO nk_abrechnungen (objekt_id, jahr, zeitraum_von, zeitraum_bis, status, abgeschlossen_am)
         VALUES (?1, ?2, ?3, ?4, 'abgeschlossen', datetime('now'))
         ON CONFLICT(objekt_id, zeitraum_von, zeitraum_bis) DO UPDATE SET
            jahr = excluded.jahr,
            status = 'abgeschlossen',
            abgeschlossen_am = datetime('now')",
        params![objekt_id, jahr, &ergebnis.zeitraum_von, &ergebnis.zeitraum_bis],
    )?;

    let mut erzeugte_buchungen: usize = 0;
    let mut aktualisierte_buchungen: usize = 0;

    for m in &ergebnis.mieter_abrechnungen {
        if m.saldo_cent == 0 {
            continue;
        }

        let beschreibung = format!(
            "Nebenkostenabrechnung {} bis {} ({})",
            ergebnis.zeitraum_von, ergebnis.zeitraum_bis, m.einheit_bezeichnung
        );

        let bestehend: Option<(i64, String)> = tx
            .query_row(
                "SELECT id, zahlungsstatus FROM buchungen
                 WHERE buchungsart = 'nk_abrechnung_vorjahr'
                   AND vertrag_id = ?1
                   AND leistungszeitraum_von = ?2
                   AND leistungszeitraum_bis = ?3
                 LIMIT 1",
                params![m.vertrag_id, &ergebnis.zeitraum_von, &ergebnis.zeitraum_bis],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;

        if let Some((bid, z_status)) = bestehend {
            // lohnanteil_35a_cent bleibt auf nk_abrechnung_vorjahr stets 0, damit § 35a in Anlage V
            // niemals doppelt (auf Ursprungs-Ausgabe UND Mieter-Nachzahlung) gezählt wird!
            if z_status != "bezahlt" {
                tx.execute(
                    "UPDATE buchungen SET
                        betrag_brutto_cent = ?1,
                        lohnanteil_35a_cent = 0,
                        aussteller = ?2,
                        beschreibung = ?3
                     WHERE id = ?4",
                    params![m.saldo_cent, &m.mietername, &beschreibung, bid],
                )?;
            } else {
                tx.execute(
                    "UPDATE buchungen SET lohnanteil_35a_cent = 0 WHERE id = ?1",
                    params![bid],
                )?;
            }
            aktualisierte_buchungen += 1;
        } else {
            tx.execute(
                "INSERT INTO buchungen (
                    objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
                    buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
                    verwendungszweck, beschreibung, zahlungsdatum,
                    leistungszeitraum_von, leistungszeitraum_bis,
                    betrag_brutto_cent, lohnanteil_35a_cent
                 ) VALUES (
                    ?1, ?2, ?3, NULL, NULL,
                    'nk_abrechnung_vorjahr', 'offen', NULL, ?4, NULL,
                    NULL, ?5, NULL,
                    ?6, ?7,
                    ?8, 0
                 )",
                params![
                    objekt_id,
                    m.einheit_id,
                    m.vertrag_id,
                    &m.mietername,
                    &beschreibung,
                    &ergebnis.zeitraum_von,
                    &ergebnis.zeitraum_bis,
                    m.saldo_cent,
                ],
            )?;
            erzeugte_buchungen += 1;
        }
    }

    let abrechnung_status = tx.query_row(
        "SELECT id, status, abgeschlossen_am
         FROM nk_abrechnungen
         WHERE objekt_id = ?1 AND zeitraum_von = ?2 AND zeitraum_bis = ?3",
        params![objekt_id, &ergebnis.zeitraum_von, &ergebnis.zeitraum_bis],
        |r| {
            Ok(NkAbrechnungStatusInfo {
                id: Some(r.get(0)?),
                status: r.get(1)?,
                abgeschlossen_am: r.get(2)?,
            })
        },
    )?;

    tx.commit()?;

    Ok(NkAbschliessenErgebnis {
        abrechnung_status,
        erzeugte_buchungen,
        aktualisierte_buchungen,
    })
}

// ============================================================================
// Tauri-Commands
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn nk_umlageschluessel_liste(
    state: State<'_, AppState>,
    objekt_id: i64,
) -> AppResult<Vec<NkUmlageschluessel>> {
    state.with_conn(|conn| nk_umlageschluessel_liste_db(conn, objekt_id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn nk_umlageschluessel_speichern(
    state: State<'_, AppState>,
    objekt_id: i64,
    eintraege: Vec<NkUmlageschluesselInput>,
) -> AppResult<Vec<NkUmlageschluessel>> {
    state.with_conn_mut(|conn| nk_umlageschluessel_speichern_db(conn, objekt_id, &eintraege))
}

#[tauri::command(rename_all = "snake_case")]
pub fn nk_direktzuordnungen_liste(
    state: State<'_, AppState>,
    objekt_id: i64,
    zeitraum_von: String,
    zeitraum_bis: String,
) -> AppResult<Vec<NkDirektzuordnung>> {
    state.with_conn(|conn| {
        nk_direktzuordnungen_liste_db(conn, objekt_id, &zeitraum_von, &zeitraum_bis)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn nk_direktzuordnungen_speichern(
    state: State<'_, AppState>,
    objekt_id: i64,
    zeitraum_von: String,
    zeitraum_bis: String,
    eintraege: Vec<NkDirektzuordnungInput>,
) -> AppResult<Vec<NkDirektzuordnung>> {
    state.with_conn_mut(|conn| {
        nk_direktzuordnungen_speichern_db(
            conn,
            objekt_id,
            &zeitraum_von,
            &zeitraum_bis,
            &eintraege,
        )
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn nk_abrechnung_berechnen(
    state: State<'_, AppState>,
    objekt_id: i64,
    zeitraum_von: String,
    zeitraum_bis: String,
) -> AppResult<NkAbrechnungErgebnis> {
    state.with_conn(|conn| {
        nk_abrechnung_berechnen_db(conn, objekt_id, &zeitraum_von, &zeitraum_bis)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn nk_abrechnung_abschliessen(
    state: State<'_, AppState>,
    objekt_id: i64,
    zeitraum_von: String,
    zeitraum_bis: String,
) -> AppResult<NkAbschliessenErgebnis> {
    state.with_conn_mut(|conn| {
        nk_abrechnung_abschliessen_db(conn, objekt_id, &zeitraum_von, &zeitraum_bis)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use crate::zaehler::{
        zaehler_speichern_db, zaehlerstand_speichern_db, ZaehlerInput, ZaehlerstandInput,
    };
    use tempfile::tempdir;

    fn lege_test_objekt_mit_drei_einheiten_an(conn: &Connection) -> (i64, i64, i64, i64) {
        conn.execute(
            "INSERT INTO objekte (bezeichnung, strasse, plz, ort)
             VALUES ('Lindenstraße 14', 'Lindenstraße 14', '10115', 'Berlin')",
            [],
        )
        .unwrap();
        let oid = conn.last_insert_rowid();

        // Einheit 1: 60,00 m² vermietet
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'EG links', 'vermietet', 6000)",
            params![oid],
        )
        .unwrap();
        let e1 = conn.last_insert_rowid();

        // Einheit 2: 40,00 m² leerstand (Leerstandsschutz!)
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'OG rechts', 'leerstand', 4000)",
            params![oid],
        )
        .unwrap();
        let e2 = conn.last_insert_rowid();

        // Einheit 3: 100,00 m² eigengenutzt (Eigennutzungsschutz!)
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'DG', 'eigengenutzt', 10000)",
            params![oid],
        )
        .unwrap();
        let e3 = conn.last_insert_rowid();

        (oid, e1, e2, e3)
    }

    #[test]
    fn jahreswechsel_abgrenzung_leerstand_eigennutzung_und_cent_summenkontrolle() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, e1, _, _) = lege_test_objekt_mit_drei_einheiten_an(&conn);
        // Gesamtfläche = 200,00 m² (e1 = 60,00 m² -> exakt 30 %)

        // Vertrag auf e1 das ganze Jahr 2025
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'Max Mustermann', '2024-01-01', '2024-01-01')",
            params![e1],
        )
        .unwrap();
        let v1 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (?1, '2024-01-01', 70000, 15000)",
            params![v1],
        )
        .unwrap();

        // Versicherung über Jahreswechsel: 2025-07-01 bis 2026-06-30 (365 Tage), 365,00 €
        // Schnitt mit 2025-01-01..2025-12-31 = 184 Tage -> 184,00 € (18.400 Cent)
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, aussteller, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'versicherung', 'Allianz', '2025-07-01', '2025-07-01', '2026-06-30', -36500)",
            params![oid],
        )
        .unwrap();

        // Instandhaltung (nicht umlagefähig): 100.000 Cent -> 100 % Vermieter
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, aussteller, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent, lohnanteil_35a_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'instandhaltung', 'Handwerker', '2025-04-01', '2025-04-01', '2025-04-01', -100000, 60000)",
            params![oid],
        )
        .unwrap();

        // Gartenpflege mit § 35a-Anteil: 50.000 Cent, Lohn 40.000 Cent -> 30 % an e1 (15.000 / 12.000)
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, aussteller, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent, lohnanteil_35a_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'reinigung_garten', 'Gärtner', '2025-05-01', '2025-05-01', '2025-10-31', -50000, 40000)",
            params![oid],
        )
        .unwrap();

        // Vorauszahlung Miete: 1 Zahlung (850,00 € -> 700 € Kalt + 150 € NK)
        conn.execute(
            "INSERT INTO buchungen (objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus, zahlungsdatum, leistungszeitraum_von, betrag_brutto_cent)
             VALUES (?1, ?2, ?3, 'miete_ist', 'bezahlt', '2025-02-03', '2025-02-01', 85000)",
            params![oid, e1, v1],
        )
        .unwrap();

        let erg = nk_abrechnung_berechnen_db(&conn, oid, "2025-01-01", "2025-12-31").unwrap();

        // Exakte Summenkontrolle: mieter + vermieter == gesamt
        assert_eq!(erg.gesamt_objektkosten_cent, 18_400 + 100_000 + 50_000);
        assert_eq!(
            erg.summe_umlagefaehig_mieter_cent + erg.summe_vermieter_anteil_cent,
            erg.gesamt_objektkosten_cent
        );

        // e1 hat 30 % von 18.400 (5.520) + 30 % von 50.000 (15.000) = 20.520 Cent
        assert_eq!(erg.mieter_abrechnungen.len(), 1);
        let m1 = &erg.mieter_abrechnungen[0];
        assert_eq!(m1.summe_kosten_cent, 5_520 + 15_000);
        assert_eq!(m1.vorauszahlungen_cent, 15_000);
        assert_eq!(m1.saldo_cent, 5_520); // Nachzahlung 55,20 €
        assert_eq!(m1.lohnanteil_35a_cent, 12_000); // 30 % von 40.000 (Instandhaltung zählt nicht!)
        assert_eq!(erg.summe_vermieter_anteil_cent, 168_400 - 20_520);

        // Idempotenter Abschluss
        let ab1 = nk_abrechnung_abschliessen_db(&mut conn, oid, "2025-01-01", "2025-12-31").unwrap();
        assert_eq!(ab1.abrechnung_status.status, "abgeschlossen");
        assert_eq!(ab1.erzeugte_buchungen, 1);
        assert_eq!(ab1.aktualisierte_buchungen, 0);

        let ab2 = nk_abrechnung_abschliessen_db(&mut conn, oid, "2025-01-01", "2025-12-31").unwrap();
        assert_eq!(ab2.erzeugte_buchungen, 0);
        assert_eq!(ab2.aktualisierte_buchungen, 1);

        let cnt_nk_buchungen: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM buchungen WHERE buchungsart = 'nk_abrechnung_vorjahr'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(cnt_nk_buchungen, 1);
    }

    #[test]
    fn alle_sechs_umlageschluessel_und_mieterwechsel_mitten_im_jahr() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        conn.execute(
            "INSERT INTO objekte (bezeichnung) VALUES ('Zweifamilienhaus')",
            [],
        )
        .unwrap();
        let oid = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'EG', 'vermietet', 5000)",
            params![oid],
        )
        .unwrap();
        let e1 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'OG', 'vermietet', 5000)",
            params![oid],
        )
        .unwrap();
        let e2 = conn.last_insert_rowid();

        // Mieterwechsel auf EG genau in der Mitte eines Schaltjahrs? Nein, 2025 (365 Tage):
        // Mieter A: 2025-01-01 .. 2025-06-30 (181 Tage)
        // Mieter B: 2025-07-01 .. 2025-12-31 (184 Tage)
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, vertragsbeginn, vertragsende, mietkonto_ab)
             VALUES (?1, 'Mieter Alt', '2020-01-01', '2025-06-30', '2020-01-01')",
            params![e1],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'Mieter Neu', '2025-07-01', '2025-07-01')",
            params![e1],
        )
        .unwrap();
        // OG: 1 Mieter ganzjährig
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'Mieter OG', '2022-01-01', '2022-01-01')",
            params![e2],
        )
        .unwrap();

        // Personenzahlen: EG = 1 Person, OG = 3 Personen (Verhältnis 1:3)
        conn.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, '2024-01-01', 1)",
            params![e1],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, '2024-01-01', 3)",
            params![e2],
        )
        .unwrap();

        // Wasserzähler: EG = 40,000 m³, OG = 60,000 m³
        let z1 = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: Some(e1),
                art: "kaltwasser".into(),
                zaehlernummer: "W-1".into(),
                bezeichnung: "Wasser EG".into(),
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
                einheit_id: Some(e2),
                art: "kaltwasser".into(),
                zaehlernummer: "W-2".into(),
                bezeichnung: "Wasser OG".into(),
                einheit_label: "m³".into(),
                eichfrist_bis: None,
                aktiv: true,
            },
        )
        .unwrap();
        for (zid, start, ende) in [(z1.id, 10_000, 50_000), (z2.id, 20_000, 80_000)] {
            zaehlerstand_speichern_db(
                &conn,
                &ZaehlerstandInput {
                    zaehler_id: zid,
                    datum: "2024-12-31".into(),
                    stand_tausendstel: start,
                    anlass: "jahresablesung".into(),
                    notiz: None,
                },
            )
            .unwrap();
            zaehlerstand_speichern_db(
                &conn,
                &ZaehlerstandInput {
                    zaehler_id: zid,
                    datum: "2025-12-31".into(),
                    stand_tausendstel: ende,
                    anlass: "jahresablesung".into(),
                    notiz: None,
                },
            )
            .unwrap();
        }

        // Alle 6 Schlüssel konfigurieren:
        nk_umlageschluessel_speichern_db(
            &mut conn,
            oid,
            &[
                NkUmlageschluesselInput {
                    objekt_id: oid,
                    kostenart: "grundsteuer".into(),
                    schluessel: "flaeche".into(),
                    zaehler_art: None,
                },
                NkUmlageschluesselInput {
                    objekt_id: oid,
                    kostenart: "muell_strassenreinigung".into(),
                    schluessel: "personen_tage".into(),
                    zaehler_art: None,
                },
                NkUmlageschluesselInput {
                    objekt_id: oid,
                    kostenart: "allgemeinstrom".into(),
                    schluessel: "einheiten".into(),
                    zaehler_art: None,
                },
                NkUmlageschluesselInput {
                    objekt_id: oid,
                    kostenart: "wasser_abwasser".into(),
                    schluessel: "verbrauch_zaehler".into(),
                    zaehler_art: Some("kaltwasser".into()),
                },
                NkUmlageschluesselInput {
                    objekt_id: oid,
                    kostenart: "heizung_warmwasser".into(),
                    schluessel: "direkt".into(),
                    zaehler_art: None,
                },
                NkUmlageschluesselInput {
                    objekt_id: oid,
                    kostenart: "instandhaltung".into(),
                    schluessel: "nicht_umlagefaehig".into(),
                    zaehler_art: None,
                },
            ],
        )
        .unwrap();

        // Direktzuordnung Heizung: gebucht 50.000 Cent, direkt 20.000 EG + 25.000 OG (5.000 bleibt Vermieter)
        nk_direktzuordnungen_speichern_db(
            &mut conn,
            oid,
            "2025-01-01",
            "2025-12-31",
            &[
                NkDirektzuordnungInput {
                    objekt_id: oid,
                    zeitraum_von: "2025-01-01".into(),
                    zeitraum_bis: "2025-12-31".into(),
                    kostenart: "heizung_warmwasser".into(),
                    einheit_id: e1,
                    betrag_cent: 20_000,
                    notiz: Some("ISTA EG".into()),
                },
                NkDirektzuordnungInput {
                    objekt_id: oid,
                    zeitraum_von: "2025-01-01".into(),
                    zeitraum_bis: "2025-12-31".into(),
                    kostenart: "heizung_warmwasser".into(),
                    einheit_id: e2,
                    betrag_cent: 25_000,
                    notiz: Some("ISTA OG".into()),
                },
            ],
        )
        .unwrap();

        for (ka, betrag) in [
            ("grundsteuer", -10_000),
            ("muell_strassenreinigung", -40_000),
            ("allgemeinstrom", -10_000),
            ("wasser_abwasser", -100_000),
            ("heizung_warmwasser", -50_000),
            ("instandhaltung", -30_000),
        ] {
            conn.execute(
                "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent)
                 VALUES (?1, 'ausgabe', 'bezahlt', ?2, '2025-06-01', '2025-01-01', '2025-12-31', ?3)",
                params![oid, ka, betrag],
            )
            .unwrap();
        }

        let erg = nk_abrechnung_berechnen_db(&conn, oid, "2025-01-01", "2025-12-31").unwrap();
        assert_eq!(erg.gesamt_objektkosten_cent, 240_000);
        assert_eq!(
            erg.summe_umlagefaehig_mieter_cent + erg.summe_vermieter_anteil_cent,
            erg.gesamt_objektkosten_cent
        );

        // Mieter OG erhält:
        // Grundsteuer (50% von 100€) = 5.000
        // Müll (3/4 von 400€) = 30.000
        // Strom (1/2 von 100€) = 5.000
        // Wasser (60/100 von 1000€) = 60.000
        // Heizung direkt = 25.000
        // Summe OG = 125.000 Cent
        let m_og = erg
            .mieter_abrechnungen
            .iter()
            .find(|m| m.mietername == "Mieter OG")
            .unwrap();
        assert_eq!(m_og.aktive_tage, 365);
        assert_eq!(m_og.summe_kosten_cent, 125_000);

        // EG Gesamtanteil = 5.000 + 10.000 + 5.000 + 40.000 + 20.000 = 80.000 Cent, zeitanteilig auf Alt (181) + Neu (184)
        let m_alt = erg
            .mieter_abrechnungen
            .iter()
            .find(|m| m.mietername == "Mieter Alt")
            .unwrap();
        let m_neu = erg
            .mieter_abrechnungen
            .iter()
            .find(|m| m.mietername == "Mieter Neu")
            .unwrap();
        assert_eq!(m_alt.aktive_tage, 181);
        assert_eq!(m_neu.aktive_tage, 184);
        assert!(m_alt.summe_kosten_cent + m_neu.summe_kosten_cent >= 79_995);
        assert!(m_alt.summe_kosten_cent + m_neu.summe_kosten_cent <= 80_005);
    }

    #[test]
    fn vorjahres_vollstaendigkeitspruefung_erkennt_fehlende_und_unvollstaendige_kostenarten() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let (oid, _, _, _) = lege_test_objekt_mit_drei_einheiten_an(&conn);

        // Umlageschlüssel: Allgemeinstrom explizit nicht umlagefähig machen
        nk_umlageschluessel_speichern_db(
            &mut conn,
            oid,
            &[NkUmlageschluesselInput {
                objekt_id: oid,
                kostenart: "allgemeinstrom".into(),
                schluessel: "nicht_umlagefaehig".into(),
                zaehler_art: None,
            }],
        )
        .unwrap();

        // Vorjahreszeitraum 2024:
        // - versicherung: 1x (fehlt 2025 komplett -> Hinweis)
        // - grundsteuer: 4x (2025 nur 2x -> Hinweis unvollständig 2 von 4)
        // - instandhaltung: 1x (muss ignoriert werden)
        // - allgemeinstrom (nicht_umlagefaehig): 1x (muss ignoriert werden)
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent)
             VALUES
               (?1, 'ausgabe', 'bezahlt', 'versicherung', '2024-03-01', '2024-01-01', '2024-12-31', -38000),
               (?1, 'ausgabe', 'bezahlt', 'grundsteuer', '2024-02-15', '2024-01-01', '2024-03-31', -12000),
               (?1, 'ausgabe', 'bezahlt', 'grundsteuer', '2024-05-15', '2024-04-01', '2024-06-30', -12000),
               (?1, 'ausgabe', 'bezahlt', 'grundsteuer', '2024-08-15', '2024-07-01', '2024-09-30', -12000),
               (?1, 'ausgabe', 'bezahlt', 'grundsteuer', '2024-11-15', '2024-10-01', '2024-12-31', -12000),
               (?1, 'ausgabe', 'bezahlt', 'instandhaltung', '2024-07-01', '2024-07-01', '2024-07-01', -95000),
               (?1, 'ausgabe', 'bezahlt', 'allgemeinstrom', '2024-06-01', '2024-01-01', '2024-12-31', -15000)",
            params![oid],
        )
        .unwrap();

        // Aktueller Zeitraum 2025: nur 2 von 4 Grundsteuer-Buchungen
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent)
             VALUES
               (?1, 'ausgabe', 'bezahlt', 'grundsteuer', '2025-02-15', '2025-01-01', '2025-03-31', -12500),
               (?1, 'ausgabe', 'bezahlt', 'grundsteuer', '2025-05-15', '2025-04-01', '2025-06-30', -12500)",
            params![oid],
        )
        .unwrap();

        let erg = nk_abrechnung_berechnen_db(&conn, oid, "2025-01-01", "2025-12-31").unwrap();

        assert_eq!(erg.pruef_hinweise.len(), 2);
        assert!(erg.pruef_hinweise.iter().all(|h| h.schweregrad == "hinweis" && h.buchung_id.is_none()));
        assert!(erg.pruef_hinweise.iter().any(|h| {
            h.titel == "Gebäude- & Haftpflichtversicherung fehlt bisher im Zeitraum"
                && h.beschreibung.contains("1×")
        }));
        assert!(erg.pruef_hinweise.iter().any(|h| {
            h.titel == "Grundsteuer unvollständig (2 von 4)"
                && h.beschreibung.contains("2 von 4")
        }));
    }

    #[test]
    fn personen_tage_ohne_doppelkuerzung_mieterwechsel_centgenau_und_abschluss_schutz() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Testobjekt')", [])
            .unwrap();
        let oid = conn.last_insert_rowid();

        // Einheit 1: ganzjährig vermietet mit 1 Person (365 P-Tage)
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'EG', 'vermietet', 5000)",
            params![oid],
        )
        .unwrap();
        let e1 = conn.last_insert_rowid();

        // Einheit 2: Leerstand 01.01.–14.11. (0 Personen), Einzug am 15.11.2025 mit 1 Person (47 P-Tage)
        conn.execute(
            "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (?1, 'DG', 'vermietet', 5000)",
            params![oid],
        )
        .unwrap();
        let e2 = conn.last_insert_rowid();

        // Mieterwechsel auf EG: Alt (181 Tage) + Neu (184 Tage) = 365 Tage
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, vertragsbeginn, vertragsende, mietkonto_ab)
             VALUES (?1, 'EG Alt', '2024-01-01', '2025-06-30', '2024-01-01')",
            params![e1],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'EG Neu', '2025-07-01', '2025-07-01')",
            params![e1],
        )
        .unwrap();
        // Unterjähriger Einzug auf DG am 15.11.2025 (47 Tage)
        conn.execute(
            "INSERT INTO vertraege (einheit_id, mietername, vertragsbeginn, mietkonto_ab)
             VALUES (?1, 'DG Einzug', '2025-11-15', '2025-11-15')",
            params![e2],
        )
        .unwrap();
        let v_dg = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, '2024-01-01', 1)",
            params![e1],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO einheit_personen (einheit_id, gueltig_ab, anzahl) VALUES (?1, '2025-11-15', 1)",
            params![e2],
        )
        .unwrap();

        nk_umlageschluessel_speichern_db(
            &mut conn,
            oid,
            &[
                NkUmlageschluesselInput {
                    objekt_id: oid,
                    kostenart: "muell_strassenreinigung".into(),
                    schluessel: "personen_tage".into(),
                    zaehler_art: None,
                },
                NkUmlageschluesselInput {
                    objekt_id: oid,
                    kostenart: "wasser_abwasser".into(),
                    schluessel: "verbrauch_zaehler".into(),
                    zaehler_art: Some("kaltwasser".into()),
                },
            ],
        )
        .unwrap();

        // Müll: 41.200 Cent bei (365 + 47 = 412 P-Tage) -> exakt 100 Cent pro Personentag!
        // DG Einzug (47 P-Tage) MUSS exakt 4.700 Cent erhalten (NICHT 4.700 * 47 / 365 = 605 Cent!),
        // EG Alt (181 P-Tage) + EG Neu (184 P-Tage) MÜSSEN exakt 18.100 + 18.400 = 36.500 Cent ergeben!
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent, lohnanteil_35a_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'muell_strassenreinigung', '2025-05-01', '2025-01-01', '2025-12-31', -41200, 8240)",
            params![oid],
        )
        .unwrap();

        // Ungerade Grundsteuer (10.001 Cent -> 5.001 EG, 5.000 DG): EG Alt + EG Neu muss exakt 5.001 ergeben (0 Cent Drift!)
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'grundsteuer', '2025-05-01', '2025-01-01', '2025-12-31', -10001)",
            params![oid],
        )
        .unwrap();

        // Wasser: Gebäude-Hauptzähler (einheit_id = NULL, 100 m³) darf den Nenner der Einheitszähler (40 + 60 = 100 m³) NICHT verdoppeln!
        let z_haupt = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: None,
                art: "kaltwasser".into(),
                zaehlernummer: "HW-1".into(),
                bezeichnung: "Hauptwasserzähler".into(),
                einheit_label: "m³".into(),
                eichfrist_bis: None,
                aktiv: true,
            },
        )
        .unwrap();
        let z_eg = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: Some(e1),
                art: "kaltwasser".into(),
                zaehlernummer: "KW-EG".into(),
                bezeichnung: "Wasser EG".into(),
                einheit_label: "m³".into(),
                eichfrist_bis: None,
                aktiv: true,
            },
        )
        .unwrap();
        let z_dg = zaehler_speichern_db(
            &conn,
            None,
            &ZaehlerInput {
                objekt_id: oid,
                einheit_id: Some(e2),
                art: "kaltwasser".into(),
                zaehlernummer: "KW-DG".into(),
                bezeichnung: "Wasser DG".into(),
                einheit_label: "m³".into(),
                eichfrist_bis: None,
                aktiv: true,
            },
        )
        .unwrap();
        for (zid, ende) in [(z_haupt.id, 100_000), (z_eg.id, 40_000), (z_dg.id, 60_000)] {
            for (d, st) in [("2024-12-31", 0), ("2025-12-31", ende)] {
                zaehlerstand_speichern_db(
                    &conn,
                    &ZaehlerstandInput {
                        zaehler_id: zid,
                        datum: d.into(),
                        stand_tausendstel: st,
                        anlass: "jahresablesung".into(),
                        notiz: None,
                    },
                )
                .unwrap();
            }
        }
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'wasser_abwasser', '2025-11-01', '2025-01-01', '2025-12-31', -10000)",
            params![oid],
        )
        .unwrap();

        let erg = nk_abrechnung_berechnen_db(&conn, oid, "2025-01-01", "2025-12-31").unwrap();
        let m_alt = erg
            .mieter_abrechnungen
            .iter()
            .find(|m| m.mietername == "EG Alt")
            .unwrap();
        let m_neu = erg
            .mieter_abrechnungen
            .iter()
            .find(|m| m.mietername == "EG Neu")
            .unwrap();
        let m_dg = erg
            .mieter_abrechnungen
            .iter()
            .find(|m| m.mietername == "DG Einzug")
            .unwrap();

        let muell_dg = m_dg
            .positionen
            .iter()
            .find(|p| p.kostenart == "muell_strassenreinigung")
            .unwrap();
        assert_eq!(muell_dg.mieter_betrag_cent, 4_700);

        let gs_alt = m_alt
            .positionen
            .iter()
            .find(|p| p.kostenart == "grundsteuer")
            .unwrap();
        let gs_neu = m_neu
            .positionen
            .iter()
            .find(|p| p.kostenart == "grundsteuer")
            .unwrap();
        assert_eq!(gs_alt.mieter_betrag_cent + gs_neu.mieter_betrag_cent, 5_001);

        let wasser_alt = m_alt
            .positionen
            .iter()
            .find(|p| p.kostenart == "wasser_abwasser")
            .unwrap();
        let wasser_neu = m_neu
            .positionen
            .iter()
            .find(|p| p.kostenart == "wasser_abwasser")
            .unwrap();
        assert_eq!(
            wasser_alt.mieter_betrag_cent + wasser_neu.mieter_betrag_cent,
            4_000
        );

        // Abschluss erzeugt nk_abrechnung_vorjahr mit lohnanteil_35a_cent = 0
        nk_abrechnung_abschliessen_db(&mut conn, oid, "2025-01-01", "2025-12-31").unwrap();
        let max_35a_nk: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(lohnanteil_35a_cent), 0) FROM buchungen WHERE buchungsart = 'nk_abrechnung_vorjahr'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(max_35a_nk, 0);

        // Bezahlte Abrechnungsbuchung darf bei geändertem Saldo nicht still überschrieben werden
        conn.execute(
            "UPDATE buchungen SET zahlungsstatus = 'bezahlt', zahlungsdatum = '2026-03-01'
             WHERE buchungsart = 'nk_abrechnung_vorjahr' AND vertrag_id = ?1",
            params![v_dg],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent)
             VALUES (?1, 'ausgabe', 'bezahlt', 'grundsteuer', '2025-11-15', '2025-10-01', '2025-12-31', -5000)",
            params![oid],
        )
        .unwrap();
        assert!(nk_abrechnung_abschliessen_db(&mut conn, oid, "2025-01-01", "2025-12-31").is_err());
    }
}
