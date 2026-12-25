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

struct KostenSammler {
    kosten_cent: i64,
    lohn_35a_cent: i64,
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

    // Einheiten des Objekts (alle Einheiten im Nenner!)
    let mut stmt_e = conn.prepare(
        "SELECT id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
         FROM einheiten WHERE objekt_id = ?1
         ORDER BY bezeichnung ASC, id ASC",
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

    // 1. Kostenabgrenzung nach Leistungszeitraum (§ 556 BGB)
    let mut sammler_je_ka: HashMap<String, KostenSammler> = HashMap::new();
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
                let ref_datum = b
                    .leistungszeitraum_von
                    .as_deref()
                    .or(b.zahlungsdatum.as_deref());
                let Some(ref_str) = ref_datum else {
                    continue;
                };
                if ref_str >= von_str.as_str() && ref_str <= bis_str.as_str() {
                    let kond = kondition_fuer_buchung(&konditionen_nach_vertrag, vid, ref_str);
                    let (_, nk_cent) = teile_miete_ist_cent(b.betrag_brutto_cent, kond);
                    *vorauszahlungen_je_vertrag.entry(vid).or_insert(0) += nk_cent;
                }
            }
            "ausgabe" | "gutschrift" => {
                // Betrag als positive Kosten (Ausgaben negativ in DB -> positiv; Gutschrift positiv -> mindert Kosten)
                let roh_kosten_cent = -b.betrag_brutto_cent;
                let roh_35a_cent = if b.buchungsart == "ausgabe" {
                    b.lohnanteil_35a_cent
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
                            (0, 0, false)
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

                let entry = sammler_je_ka.entry(ka.clone()).or_insert(KostenSammler {
                    kosten_cent: 0,
                    lohn_35a_cent: 0,
                    anzahl_buchungen: 0,
                });
                entry.kosten_cent += anteil_kosten;
                entry.lohn_35a_cent += anteil_35a;
                entry.anzahl_buchungen += 1;
            }
            _ => {}
        }
    }

    // 2. Umlageschlüssel & Direktzuordnungen laden
    let schluessel_liste = nk_umlageschluessel_liste_db(conn, objekt_id)?;
    let direkt_liste = nk_direktzuordnungen_liste_db(conn, objekt_id, &von_str, &bis_str)?;
    let mut direkt_map: HashMap<(String, i64), i64> = HashMap::new();
    for d in direkt_liste {
        direkt_map.insert((d.kostenart, d.einheit_id), d.betrag_cent);
    }

    // Zähler für verbrauch_zaehler laden (nur Endpunkte der Kette: ersetzt_durch_id IS NULL,
    // damit bei Zählerwechsel nichts doppelt gezählt wird)
    let mut zaehler_nach_art: HashMap<String, Vec<(Option<i64>, i64, String)>> = HashMap::new();
    {
        let mut stmt_z = conn.prepare(
            "SELECT id, einheit_id, art, bezeichnung
             FROM zaehler
             WHERE objekt_id = ?1 AND ersetzt_durch_id IS NULL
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
        let mut verteilungsbasis_label = String::new();

        match ks.schluessel.as_str() {
            "flaeche" => {
                let gewichte: Vec<i64> = einheiten
                    .iter()
                    .map(|e| e.wohnflaeche_hundertstel.max(0))
                    .collect();
                let nenner: i64 = gewichte.iter().sum();
                verteilungsbasis_label = format_flaeche(nenner);
                if nenner <= 0 {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!("Keine Wohnfläche für {}", ks.kostenart_bezeichnung),
                        beschreibung: "Die Gesamtwohnfläche des Objekts ist 0 m². Kosten bleiben beim Vermieter.".into(),
                        buchung_id: None,
                    });
                } else {
                    let anteile_k = verteile_nach_gewichten(gesamt_kosten_cent, &gewichte, nenner);
                    let anteile_35 = verteile_nach_gewichten(gesamt_35a_cent, &gewichte, nenner);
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
                    let anteile_k = verteile_nach_gewichten(gesamt_kosten_cent, &gewichte, nenner);
                    let anteile_35 = verteile_nach_gewichten(gesamt_35a_cent, &gewichte, nenner);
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
                    gewichte.push(pt);
                }
                let nenner: i64 = gewichte.iter().sum();
                verteilungsbasis_label = format!("{} Personentage", nenner);
                if nenner <= 0 {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!("Keine Personentage für {}", ks.kostenart_bezeichnung),
                        beschreibung: "Für keine Einheit sind Personenzahlen im Abrechnungszeitraum hinterlegt. Kosten bleiben beim Vermieter.".into(),
                        buchung_id: None,
                    });
                } else {
                    let anteile_k = verteile_nach_gewichten(gesamt_kosten_cent, &gewichte, nenner);
                    let anteile_35 = verteile_nach_gewichten(gesamt_35a_cent, &gewichte, nenner);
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
                let mut allgemein_verbrauch: i64 = 0;
                let mut fehlende_ablesungen: Vec<String> = Vec::new();
                let mut einheit_label_str = "Einheiten".to_string();

                if let Some((_, zid, _)) = z_liste.first() {
                    if let Ok(z_obj) = crate::zaehler::zaehler_lesen(conn, *zid) {
                        einheit_label_str = z_obj.einheit_label;
                    }
                }

                for (eid_opt, zid, z_bez) in &z_liste {
                    match berechne_periodenverbrauch_tausendstel(conn, *zid, &von_str, &bis_str)? {
                        Some(v) if v >= 0 => {
                            if let Some(eid) = eid_opt {
                                *verbrauch_je_einheit.entry(*eid).or_insert(0) += v;
                            } else {
                                allgemein_verbrauch += v;
                            }
                        }
                        Some(_) => {
                            fehlende_ablesungen.push(format!("{} (negativer Verbrauch)", z_bez));
                        }
                        None => {
                            fehlende_ablesungen.push(z_bez.clone());
                        }
                    }
                }

                if z_liste.is_empty() || !fehlende_ablesungen.is_empty() {
                    let grund = if z_liste.is_empty() {
                        format!("Keine Zähler der Art '{}' im Objekt vorhanden.", z_art)
                    } else {
                        format!(
                            "Fehlende Verbrauchsdaten für Zähler: {}.",
                            fehlende_ablesungen.join(", ")
                        )
                    };
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "hinweis".to_string(),
                        titel: format!(
                            "Zählerdaten unvollständig ({})",
                            ks.kostenart_bezeichnung
                        ),
                        beschreibung: grund,
                        buchung_id: None,
                    });
                }

                let gewichte: Vec<i64> = einheiten
                    .iter()
                    .map(|e| verbrauch_je_einheit.get(&e.id).copied().unwrap_or(0))
                    .collect();
                let summe_einheiten_verbrauch: i64 = gewichte.iter().sum();
                let nenner = summe_einheiten_verbrauch + allgemein_verbrauch;
                verteilungsbasis_label =
                    format_tausendstel_mit_label(nenner, &einheit_label_str);

                if nenner > 0 {
                    let anteile_k = verteile_nach_gewichten(gesamt_kosten_cent, &gewichte, nenner);
                    let anteile_35 = verteile_nach_gewichten(gesamt_35a_cent, &gewichte, nenner);
                    for (idx, e) in einheiten.iter().enumerate() {
                        einheit_anteile_cent.insert(e.id, anteile_k[idx]);
                        einheit_anteile_35a_cent.insert(e.id, anteile_35[idx]);
                        einheit_labels.insert(
                            e.id,
                            format_tausendstel_mit_label(gewichte[idx], &einheit_label_str),
                        );
                    }
                } else {
                    pruef_hinweise.push(NkPruefHinweis {
                        schweregrad: "warnung".to_string(),
                        titel: format!("Kein Zählerverbrauch für {}", ks.kostenart_bezeichnung),
                        beschreibung: "Gesamtverbrauch ist 0; Kosten bleiben beim Vermieter.".into(),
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

        // Zeitanteilige Umlegung auf Verträge innerhalb des Abrechnungszeitraums
        for (v, _, _, aktive_tage, _, _) in &vertraege_in_periode {
            let anteil_einheit_cent = einheit_anteile_cent.get(&v.einheit_id).copied().unwrap_or(0);
            let anteil_einheit_35a = einheit_anteile_35a_cent
                .get(&v.einheit_id)
                .copied()
                .unwrap_or(0);
            let mieter_betrag_cent = anteilig_i64(anteil_einheit_cent, *aktive_tage, periode_tage);
            let lohnanteil_35a_cent = anteilig_i64(anteil_einheit_35a, *aktive_tage, periode_tage);

            umgelegt_mieter_ka += mieter_betrag_cent;

            if let Some(pos_vec) = positionen_je_vertrag.get_mut(&v.id) {
                pos_vec.push(NkMieterKostenPosition {
                    kostenart: ks.kostenart.clone(),
                    kostenart_bezeichnung: ks.kostenart_bezeichnung.clone(),
                    schluessel: ks.schluessel.clone(),
                    gesamtkosten_cent: gesamt_kosten_cent,
                    verteilungsbasis_label: verteilungsbasis_label.clone(),
                    einheit_anteil_label: einheit_labels
                        .get(&v.einheit_id)
                        .cloned()
                        .unwrap_or_else(|| "—".to_string()),
                    anteil_einheit_cent,
                    zeitanteil_tage: *aktive_tage,
                    periode_tage,
                    mieter_betrag_cent,
                    lohnanteil_35a_cent,
                });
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
    let (p_von, _, _) = validiere_zeitraum(zeitraum_von, zeitraum_bis)?;
    let jahr = p_von.year();

    let tx = conn.transaction()?;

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

        let bestehend_id: Option<i64> = tx
            .query_row(
                "SELECT id FROM buchungen
                 WHERE buchungsart = 'nk_abrechnung_vorjahr'
                   AND vertrag_id = ?1
                   AND leistungszeitraum_von = ?2
                   AND leistungszeitraum_bis = ?3
                 LIMIT 1",
                params![m.vertrag_id, &ergebnis.zeitraum_von, &ergebnis.zeitraum_bis],
                |r| r.get(0),
            )
            .optional()?;

        if let Some(bid) = bestehend_id {
            tx.execute(
                "UPDATE buchungen SET
                    betrag_brutto_cent = ?1,
                    lohnanteil_35a_cent = ?2,
                    aussteller = ?3,
                    beschreibung = ?4
                 WHERE id = ?5",
                params![
                    m.saldo_cent,
                    m.lohnanteil_35a_cent,
                    &m.mietername,
                    &beschreibung,
                    bid,
                ],
            )?;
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
                    ?8, ?9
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
                    m.lohnanteil_35a_cent,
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
}
