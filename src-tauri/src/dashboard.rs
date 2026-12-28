use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Datelike, Local, NaiveDate};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::anlage_v::anlage_v_berechnen_db;
use crate::error::AppResult;
use crate::finanzierungen::finanzierungen_uebersicht_db;
use crate::mietkonto::parse_datum;
use crate::models::{Einheit, Mietkondition, Objekt, Vertrag};
use crate::settings::{validiere_instandhaltung_satz, STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM};

/// Kalkulatorischer Instandhaltungs-Puffer: Standard 10,00 €/m²/Jahr (1000 Cent).
pub const INSTANDHALTUNG_SATZ_CENT_PRO_QM_JAHR: i64 = STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DashboardJahresPunkt {
    pub jahr: i32,
    pub einnahmen_cent: i64,
    pub ausgaben_cent: i64,
    pub netto_cent: i64,
    pub einnahmen_delta_bp: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DashboardMonatsPunkt {
    pub monat_key: String,
    pub einnahmen_cent: i64,
    pub ausgaben_cent: i64,
    pub netto_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DashboardNaechsteZinsbindung {
    pub darlehen_id: i64,
    pub bezeichnung: String,
    pub datum: String,
    pub monate_verbleibend: i64,
    pub restschuld_bei_ende_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DashboardFinanzierungSnapshot {
    pub anzahl_aktiv: usize,
    pub ursprungssumme_cent: i64,
    pub gesamt_restschuld_cent: i64,
    pub getilgt_prozent_bp: i64,
    pub monatliche_rate_cent: i64,
    pub monatlicher_zins_cent: i64,
    pub monatliche_tilgung_cent: i64,
    pub naechste_zinsbindung: Option<DashboardNaechsteZinsbindung>,
    pub auslaufende_zinsbindungen: Vec<DashboardNaechsteZinsbindung>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DashboardObjektErtrag {
    pub objekt_id: i64,
    pub bezeichnung: String,
    pub adresse: String,
    pub einnahmen_jahr_cent: i64,
    pub ausgaben_jahr_cent: i64,
    pub netto_jahr_cent: i64,
    pub durchschnitt_kaltmiete_pro_qm_cent: Option<i64>,
    pub flaeche_hundertstel_qm: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DashboardAbschlussStatus {
    pub steuer_jahr: i32,
    pub anlage_v_pruefpunkte_offen: usize,
    pub nk_vorjahr: i32,
    pub nk_vorjahr_offen_anzahl: usize,
    pub nk_vorjahr_gesamt_objekte: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DashboardDaten {
    pub stichtag: String,
    pub aktuelles_jahr: i32,
    pub aktuelles_jahr_einnahmen_cent: i64,
    pub aktuelles_jahr_ausgaben_cent: i64,
    pub aktuelles_jahr_netto_cent: i64,
    pub aktuelles_jahr_einnahmen_delta_bp: Option<i64>,
    pub soll_kaltmiete_monat_cent: i64,
    pub freier_cashflow_monat_cent: i64,
    pub gesamt_flaeche_hundertstel_qm: i64,
    pub instandhaltung_satz_cent_pro_qm: i64,
    pub instandhaltung_puffer_jahr_cent: i64,
    pub jahres_entwicklung: Vec<DashboardJahresPunkt>,
    pub monats_entwicklung_12m: Vec<DashboardMonatsPunkt>,
    pub finanzierungen: DashboardFinanzierungSnapshot,
    pub objekt_ertraege: Vec<DashboardObjektErtrag>,
    pub abschluss_status: DashboardAbschlussStatus,
}

fn berechne_delta_bp(aktuell: i64, vorjahr: i64) -> Option<i64> {
    if vorjahr <= 0 {
        return None;
    }
    let diff = (aktuell as i128) - (vorjahr as i128);
    let prev = vorjahr as i128;
    let bp = if diff >= 0 {
        (diff * 10_000 + prev / 2) / prev
    } else {
        -((-diff * 10_000 + prev / 2) / prev)
    };
    Some(bp as i64)
}

fn monate_zwischen(von: NaiveDate, bis: NaiveDate) -> i64 {
    if bis <= von {
        return 0;
    }
    let mut m = (bis.year() - von.year()) * 12 + (bis.month() as i32 - von.month() as i32);
    if bis.day() < von.day() {
        m -= 1;
    }
    m.max(0) as i64
}

fn baue_12_monatsschluessel(stichtag: NaiveDate) -> Vec<String> {
    let mut jahr = stichtag.year();
    let mut monat = stichtag.month() as i32;
    let mut keys = Vec::with_capacity(12);
    for _ in 0..12 {
        keys.push(format!("{:04}-{:02}", jahr, monat));
        monat -= 1;
        if monat < 1 {
            monat = 12;
            jahr -= 1;
        }
    }
    keys.reverse();
    keys
}

pub fn dashboard_daten_db(conn: &Connection, stichtag: Option<&str>) -> AppResult<DashboardDaten> {
    dashboard_daten_db_mit_satz(conn, stichtag, INSTANDHALTUNG_SATZ_CENT_PRO_QM_JAHR)
}

pub fn dashboard_daten_db_mit_satz(
    conn: &Connection,
    stichtag: Option<&str>,
    instandhaltung_satz_cent_pro_qm: i64,
) -> AppResult<DashboardDaten> {
    let satz_cent_pro_qm = validiere_instandhaltung_satz(instandhaltung_satz_cent_pro_qm)?;
    let ziel_datum = match stichtag.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => parse_datum(s)?,
        None => Local::now().date_naive(),
    };
    let stichtag_str = ziel_datum.format("%Y-%m-%d").to_string();
    let aktuelles_jahr = ziel_datum.year();

    // 1. Bezahlte Buchungen (ohne Kautionen) für Jahres-, 12M- und Objekt-Aggregation
    let mut jahres_map: BTreeMap<i32, (i64, i64)> = BTreeMap::new();
    jahres_map.entry(aktuelles_jahr).or_insert((0, 0));

    let monats_keys = baue_12_monatsschluessel(ziel_datum);
    let monats_set: HashSet<String> = monats_keys.iter().cloned().collect();
    let mut monats_map: HashMap<String, (i64, i64)> = HashMap::new();
    let mut objekt_jahr_map: HashMap<i64, (i64, i64)> = HashMap::new();

    {
        let mut stmt = conn.prepare_cached(
            "SELECT objekt_id, zahlungsdatum, betrag_brutto_cent
             FROM buchungen
             WHERE zahlungsstatus = 'bezahlt'
               AND zahlungsdatum IS NOT NULL
               AND buchungsart != 'kaution'
               AND zahlungsdatum <= ?1",
        )?;
        let rows = stmt.query_map(params![&stichtag_str], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (objekt_id, z_datum, betrag) = row?;
            if z_datum.as_str() > stichtag_str.as_str() {
                continue;
            }
            let (Some(jahr_slice), Some(m_key)) = (z_datum.get(0..4), z_datum.get(0..7)) else {
                continue;
            };
            let Ok(b_jahr) = jahr_slice.parse::<i32>() else {
                continue;
            };
            let ein = if betrag > 0 { betrag } else { 0 };
            let aus = if betrag < 0 {
                betrag.saturating_neg()
            } else {
                0
            };

            let j_eintrag = jahres_map.entry(b_jahr).or_insert((0, 0));
            j_eintrag.0 = j_eintrag.0.saturating_add(ein);
            j_eintrag.1 = j_eintrag.1.saturating_add(aus);

            if monats_set.contains(m_key) {
                let m_eintrag = monats_map.entry(m_key.to_string()).or_insert((0, 0));
                m_eintrag.0 = m_eintrag.0.saturating_add(ein);
                m_eintrag.1 = m_eintrag.1.saturating_add(aus);
            }

            if b_jahr == aktuelles_jahr {
                let o_eintrag = objekt_jahr_map.entry(objekt_id).or_insert((0, 0));
                o_eintrag.0 = o_eintrag.0.saturating_add(ein);
                o_eintrag.1 = o_eintrag.1.saturating_add(aus);
            }
        }
    }

    let jahre_einnahmen_lookup: HashMap<i32, i64> =
        jahres_map.iter().map(|(&j, &(ein, _))| (j, ein)).collect();
    let jahres_entwicklung: Vec<DashboardJahresPunkt> = jahres_map
        .into_iter()
        .map(|(jahr, (ein, aus))| {
            let delta = jahre_einnahmen_lookup
                .get(&(jahr - 1))
                .and_then(|&prev| berechne_delta_bp(ein, prev));
            DashboardJahresPunkt {
                jahr,
                einnahmen_cent: ein,
                ausgaben_cent: aus,
                netto_cent: ein.saturating_sub(aus),
                einnahmen_delta_bp: delta,
            }
        })
        .collect();

    let (aktuelles_jahr_einnahmen_cent, aktuelles_jahr_ausgaben_cent, aktuelles_jahr_netto_cent, aktuelles_jahr_einnahmen_delta_bp) =
        jahres_entwicklung
            .iter()
            .find(|p| p.jahr == aktuelles_jahr)
            .map(|p| (p.einnahmen_cent, p.ausgaben_cent, p.netto_cent, p.einnahmen_delta_bp))
            .unwrap_or((0, 0, 0, None));

    let monats_entwicklung_12m: Vec<DashboardMonatsPunkt> = monats_keys
        .into_iter()
        .map(|monat_key| {
            let (ein, aus) = monats_map.get(&monat_key).copied().unwrap_or((0, 0));
            DashboardMonatsPunkt {
                monat_key,
                einnahmen_cent: ein,
                ausgaben_cent: aus,
                netto_cent: ein.saturating_sub(aus),
            }
        })
        .collect();

    // 2. Finanzierungs-Snapshot (aktive Darlehen)
    let finanz_uebersicht = finanzierungen_uebersicht_db(conn, Some(&stichtag_str), None)?;
    let mut anzahl_aktiv: usize = 0;
    let mut ursprungssumme_cent: i64 = 0;
    let mut zinsbindungen: Vec<DashboardNaechsteZinsbindung> = Vec::new();

    for ber in &finanz_uebersicht.darlehen {
        if ber.darlehen.status != "aktiv" {
            continue;
        }
        anzahl_aktiv += 1;
        ursprungssumme_cent = ursprungssumme_cent.saturating_add(ber.darlehen.ursprungsbetrag_cent);

        if let Some(ref zb_str) = ber.darlehen.zinsbindung_ende {
            if zb_str.as_str() >= stichtag_str.as_str() {
                if let Ok(zb_datum) = parse_datum(zb_str) {
                    let monate_verbleibend = monate_zwischen(ziel_datum, zb_datum);
                    zinsbindungen.push(DashboardNaechsteZinsbindung {
                        darlehen_id: ber.darlehen.id,
                        bezeichnung: ber.darlehen.bezeichnung.clone(),
                        datum: zb_str.clone(),
                        monate_verbleibend,
                        restschuld_bei_ende_cent: ber
                            .restschuld_zinsbindung_ende_cent
                            .unwrap_or(ber.aktuelle_restschuld_cent),
                    });
                }
            }
        }
    }

    zinsbindungen.sort_by(|a, b| {
        a.datum
            .cmp(&b.datum)
            .then_with(|| a.darlehen_id.cmp(&b.darlehen_id))
    });

    let getilgt_prozent_bp = if ursprungssumme_cent <= 0 {
        0
    } else if finanz_uebersicht.gesamt_restschuld_cent <= 0 {
        10_000
    } else if finanz_uebersicht.gesamt_restschuld_cent >= ursprungssumme_cent {
        0
    } else {
        let getilgt = (ursprungssumme_cent - finanz_uebersicht.gesamt_restschuld_cent) as i128;
        let ursprung = ursprungssumme_cent as i128;
        ((getilgt * 10_000 + ursprung / 2) / ursprung) as i64
    };

    let naechste_zinsbindung = zinsbindungen.first().cloned();
    let auslaufende_zinsbindungen: Vec<DashboardNaechsteZinsbindung> = zinsbindungen
        .into_iter()
        .filter(|z| z.monate_verbleibend <= 12)
        .collect();

    let finanzierungen = DashboardFinanzierungSnapshot {
        anzahl_aktiv,
        ursprungssumme_cent,
        gesamt_restschuld_cent: finanz_uebersicht.gesamt_restschuld_cent,
        getilgt_prozent_bp,
        monatliche_rate_cent: finanz_uebersicht.monatliche_belastung_cent,
        monatlicher_zins_cent: finanz_uebersicht.monatliche_zinsen_cent,
        monatliche_tilgung_cent: finanz_uebersicht.monatliche_tilgung_cent,
        naechste_zinsbindung,
        auslaufende_zinsbindungen,
    };

    // 3. Objekte, Einheiten, aktive Verträge & Kaltmieten am Stichtag
    let objekte: Vec<Objekt> = {
        let mut stmt = conn.prepare_cached(
            "SELECT id, bezeichnung, strasse, plz, ort, notizen,
                    baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
             FROM objekte
             ORDER BY bezeichnung ASC, id ASC",
        )?;
        let res = stmt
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
        res
    };

    let einheiten: Vec<Einheit> = {
        let mut stmt = conn.prepare_cached(
            "SELECT id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                    zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
             FROM einheiten
             ORDER BY objekt_id ASC, bezeichnung ASC, id ASC",
        )?;
        let res = stmt
            .query_map([], |r| {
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
        res
    };

    let vertraege: Vec<Vertrag> = {
        let mut stmt = conn.prepare_cached(
            "SELECT id, einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                    vertragsbeginn, vertragsende, kaution_soll_cent,
                    mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
             FROM vertraege
             ORDER BY id ASC",
        )?;
        let res = stmt
            .query_map([], |r| {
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
            })?
            .collect::<Result<Vec<_>, _>>()?;
        res
    };

    let mut konditionen_map: HashMap<i64, Vec<Mietkondition>> = HashMap::new();
    {
        let mut stmt = conn.prepare_cached(
            "SELECT id, vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent
             FROM mietkonditionen
             ORDER BY vertrag_id ASC, gueltig_ab ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(Mietkondition {
                id: r.get(0)?,
                vertrag_id: r.get(1)?,
                gueltig_ab: r.get(2)?,
                kaltmiete_cent: r.get(3)?,
                nk_vorauszahlung_cent: r.get(4)?,
            })
        })?;
        for row in rows {
            let k = row?;
            konditionen_map.entry(k.vertrag_id).or_default().push(k);
        }
    }

    let einheit_map: HashMap<i64, &Einheit> = einheiten.iter().map(|e| (e.id, e)).collect();

    let mut soll_kaltmiete_monat_cent: i64 = 0;
    let mut objekt_kaltmiete_summe: HashMap<i64, i64> = HashMap::new();
    let mut objekt_vermietete_einheiten: HashMap<i64, HashSet<i64>> = HashMap::new();

    for v in &vertraege {
        let aktiv = v.vertragsbeginn.as_str() <= stichtag_str.as_str()
            && v
                .vertragsende
                .as_deref()
                .map_or(true, |ende| ende >= stichtag_str.as_str());
        if !aktiv {
            continue;
        }
        let kalt_cent = konditionen_map
            .get(&v.id)
            .and_then(|liste| {
                liste
                    .iter()
                    .rev()
                    .find(|k| k.gueltig_ab.as_str() <= stichtag_str.as_str())
            })
            .map(|k| k.kaltmiete_cent)
            .unwrap_or(0);

        soll_kaltmiete_monat_cent = soll_kaltmiete_monat_cent.saturating_add(kalt_cent);
        if let Some(einheit) = einheit_map.get(&v.einheit_id) {
            let entry = objekt_kaltmiete_summe.entry(einheit.objekt_id).or_insert(0);
            *entry = entry.saturating_add(kalt_cent);
            objekt_vermietete_einheiten
                .entry(einheit.objekt_id)
                .or_default()
                .insert(einheit.id);
        }
    }

    let mut gesamt_flaeche_hundertstel_qm: i64 = 0;
    let mut objekt_flaeche_map: HashMap<i64, i64> = HashMap::new();
    for e in &einheiten {
        gesamt_flaeche_hundertstel_qm =
            gesamt_flaeche_hundertstel_qm.saturating_add(e.wohnflaeche_hundertstel);
        let entry = objekt_flaeche_map.entry(e.objekt_id).or_insert(0);
        *entry = entry.saturating_add(e.wohnflaeche_hundertstel);
    }

    let objekt_ertraege: Vec<DashboardObjektErtrag> = objekte
        .iter()
        .map(|o| {
            let (ein_jahr, aus_jahr) = objekt_jahr_map.get(&o.id).copied().unwrap_or((0, 0));
            let flaeche_gesamt = objekt_flaeche_map.get(&o.id).copied().unwrap_or(0);
            let sum_kalt = objekt_kaltmiete_summe.get(&o.id).copied().unwrap_or(0);
            let sum_vermietete_flaeche: i64 = objekt_vermietete_einheiten
                .get(&o.id)
                .map(|ids| {
                    ids.iter()
                        .filter_map(|eid| einheit_map.get(eid))
                        .map(|e| e.wohnflaeche_hundertstel)
                        .sum()
                })
                .unwrap_or(0);
            let durchschnitt_kaltmiete_pro_qm_cent = if sum_vermietete_flaeche > 0 {
                Some(
                    (((sum_kalt as i128) * 100 + (sum_vermietete_flaeche as i128) / 2)
                        / (sum_vermietete_flaeche as i128)) as i64,
                )
            } else {
                None
            };
            let plz_ort = format!("{} {}", o.plz.trim(), o.ort.trim())
                .trim()
                .to_string();
            let adresse = [o.strasse.trim(), plz_ort.as_str()]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(", ");

            DashboardObjektErtrag {
                objekt_id: o.id,
                bezeichnung: o.bezeichnung.clone(),
                adresse,
                einnahmen_jahr_cent: ein_jahr,
                ausgaben_jahr_cent: aus_jahr,
                netto_jahr_cent: ein_jahr.saturating_sub(aus_jahr),
                durchschnitt_kaltmiete_pro_qm_cent,
                flaeche_hundertstel_qm: flaeche_gesamt,
            }
        })
        .collect();

    let freier_cashflow_monat_cent =
        soll_kaltmiete_monat_cent.saturating_sub(finanzierungen.monatliche_rate_cent);
    let instandhaltung_puffer_jahr_cent = (((gesamt_flaeche_hundertstel_qm as i128)
        * (satz_cent_pro_qm as i128)
        + 50)
        / 100) as i64;

    // 4. Abschluss-Kurzstatus (Anlage V aktuelles Jahr + NK-Abrechnung Vorjahr)
    let anlage_v_pruefpunkte_offen = anlage_v_berechnen_db(conn, aktuelles_jahr, None)?
        .pruef_hinweise
        .len();
    let nk_vorjahr = aktuelles_jahr - 1;
    let mut abgeschlossene_nk: HashSet<i64> = HashSet::new();
    {
        let mut stmt = conn.prepare_cached(
            "SELECT DISTINCT objekt_id
             FROM nk_abrechnungen
             WHERE jahr = ?1 AND status = 'abgeschlossen'",
        )?;
        let rows = stmt.query_map(params![nk_vorjahr], |r| r.get::<_, i64>(0))?;
        for row in rows {
            abgeschlossene_nk.insert(row?);
        }
    }
    let nk_vorjahr_gesamt_objekte = objekte.len();
    let nk_vorjahr_offen_anzahl = objekte
        .iter()
        .filter(|o| !abgeschlossene_nk.contains(&o.id))
        .count();

    Ok(DashboardDaten {
        stichtag: stichtag_str,
        aktuelles_jahr,
        aktuelles_jahr_einnahmen_cent,
        aktuelles_jahr_ausgaben_cent,
        aktuelles_jahr_netto_cent,
        aktuelles_jahr_einnahmen_delta_bp,
        soll_kaltmiete_monat_cent,
        freier_cashflow_monat_cent,
        gesamt_flaeche_hundertstel_qm,
        instandhaltung_satz_cent_pro_qm: satz_cent_pro_qm,
        instandhaltung_puffer_jahr_cent,
        jahres_entwicklung,
        monats_entwicklung_12m,
        finanzierungen,
        objekt_ertraege,
        abschluss_status: DashboardAbschlussStatus {
            steuer_jahr: aktuelles_jahr,
            anlage_v_pruefpunkte_offen,
            nk_vorjahr,
            nk_vorjahr_offen_anzahl,
            nk_vorjahr_gesamt_objekte,
        },
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn dashboard_daten(
    state: tauri::State<'_, crate::AppState>,
    stichtag: Option<String>,
) -> AppResult<DashboardDaten> {
    let satz_cent_pro_qm = state
        .einstellungen_kopie()?
        .instandhaltung_satz_cent_pro_qm
        .max(0);
    state.with_conn(|conn| {
        dashboard_daten_db_mit_satz(conn, stichtag.as_deref(), satz_cent_pro_qm)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use crate::finanzierungen::{
        darlehen_speichern_db, DarlehenInput, DarlehenObjektAnteilInput,
    };
    use tempfile::tempdir;

    #[test]
    fn dashboard_aggregiert_mehrjahres_cashflow_finanzierung_objektertrag_und_abschluss() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        // Zwei Objekte
        conn.execute(
            "INSERT INTO objekte (id, bezeichnung, strasse, plz, ort)
             VALUES (1, 'Lindenstraße 14', 'Lindenstraße 14', '48143', 'Münster'),
                    (2, 'Gartenweg 8', 'Gartenweg 8', '86150', 'Augsburg')",
            [],
        )
        .unwrap();

        // Einheiten: Objekt 1 vermietet (100 m²) + Leerstand (50 m²); Objekt 2 vermietet (80 m²)
        // Gesamtfläche = 230,00 m² -> Rücklage 2.300,00 € = 230.000 Cent
        conn.execute(
            "INSERT INTO einheiten (id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (10, 1, 'EG links', 'vermietet', 10000),
                    (11, 1, 'DG leer', 'leerstand', 5000),
                    (20, 2, 'OG rechts', 'vermietet', 8000)",
            [],
        )
        .unwrap();

        // Aktive Verträge + Mietkonditionen (Objekt 1: 1.000,00 € = 10,00 €/m², Objekt 2: 960,00 € = 12,00 €/m²)
        conn.execute(
            "INSERT INTO vertraege (id, einheit_id, mietername, vertragsbeginn, mietkonto_ab)
             VALUES (100, 10, 'Mieter A', '2024-01-01', '2024-01-01'),
                    (200, 20, 'Mieter B', '2025-01-01', '2025-01-01')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (100, '2024-01-01', 100000, 20000),
                    (200, '2025-01-01', 96000, 18000)",
            [],
        )
        .unwrap();

        // Buchungen über 2025 und 2026 (inkl. Kaution & offene Rechnung zum Ausschluss)
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, zahlungsdatum, betrag_brutto_cent)
             VALUES
               (1, 'miete_ist', 'bezahlt', NULL, '2025-06-01', 1000000),
               (1, 'ausgabe', 'bezahlt', 'instandhaltung', '2025-09-10', -200000),
               (1, 'miete_ist', 'bezahlt', NULL, '2026-03-01', 600000),
               (2, 'miete_ist', 'bezahlt', NULL, '2026-05-01', 500000),
               (1, 'ausgabe', 'bezahlt', 'grundsteuer', '2026-04-15', -100000),
               (1, 'kaution', 'bezahlt', NULL, '2026-02-01', 300000)",
            [],
        )
        .unwrap();
        // Eine offene Ausgabe 2026 -> zählt nicht in Cashflow, erzeugt aber 1 Anlage-V-Prüfpunkt
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, kostenart, leistungszeitraum_von, betrag_brutto_cent)
             VALUES (2, 'ausgabe', 'offen', 'versicherung', '2026-06-01', -45000)",
            [],
        )
        .unwrap();

        // NK-Abrechnung 2025 nur für Objekt 1 abgeschlossen -> 1 von 2 offen
        conn.execute(
            "INSERT INTO nk_abrechnungen (objekt_id, jahr, zeitraum_von, zeitraum_bis, status, abgeschlossen_am)
             VALUES (1, 2025, '2025-01-01', '2025-12-31', 'abgeschlossen', '2026-03-01')",
            [],
        )
        .unwrap();

        // Darlehen: 1 aktives (Stichtag 2026-06-01, Restschuld 80.000 €, Ursprung 100.000 €, Rate 800 €, Zinsbindung 2027-03-01), 1 abgelöstes
        darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Hauptkredit".into(),
                bank: "Sparkasse".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 10_000_000,
                zinssatz_bp: 300,
                rate_cent: 80_000,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2026-06-01".into(),
                restschuld_stichtag_cent: 8_000_000,
                zinsbindung_ende: Some("2027-03-01".into()),
                sondertilgung_jahr_cent: 0,
                verwendungszweck: None,
                status: "aktiv".into(),
                notizen: None,
                objekte: vec![DarlehenObjektAnteilInput {
                    objekt_id: 1,
                    anteil_prozent: 100,
                }],
            },
        )
        .unwrap();

        darlehen_speichern_db(
            &mut conn,
            None,
            &DarlehenInput {
                bezeichnung: "Alt-Darlehen".into(),
                bank: "Volksbank".into(),
                darlehensnummer: None,
                typ: "annuitaet".into(),
                ursprungsbetrag_cent: 5_000_000,
                zinssatz_bp: 250,
                rate_cent: 50_000,
                zahlungsrhythmus: "monatlich".into(),
                stichtag: "2025-01-01".into(),
                restschuld_stichtag_cent: 0,
                zinsbindung_ende: None,
                sondertilgung_jahr_cent: 0,
                verwendungszweck: None,
                status: "abgeloest".into(),
                notizen: None,
                objekte: vec![],
            },
        )
        .unwrap();

        let daten = dashboard_daten_db(&conn, Some("2026-06-01")).unwrap();

        assert_eq!(daten.aktuelles_jahr, 2026);
        assert_eq!(daten.aktuelles_jahr_einnahmen_cent, 1_100_000);
        assert_eq!(daten.aktuelles_jahr_ausgaben_cent, 100_000);
        assert_eq!(daten.aktuelles_jahr_netto_cent, 1_000_000);
        // 1.100.000 vs 1.000.000 = +10,00 % = 1000 bp
        assert_eq!(daten.aktuelles_jahr_einnahmen_delta_bp, Some(1000));

        assert_eq!(daten.jahres_entwicklung.len(), 2);
        assert_eq!(daten.jahres_entwicklung[0].jahr, 2025);
        assert_eq!(daten.jahres_entwicklung[0].einnahmen_cent, 1_000_000);
        assert_eq!(daten.jahres_entwicklung[0].ausgaben_cent, 200_000);

        assert_eq!(daten.monats_entwicklung_12m.len(), 12);
        assert_eq!(daten.monats_entwicklung_12m.first().unwrap().monat_key, "2025-07");
        assert_eq!(daten.monats_entwicklung_12m.last().unwrap().monat_key, "2026-06");

        // Finanzierung & freier Cashflow: Soll-Kaltmieten (1000 + 960 = 1960 €) - Rate (800 €) = 1160 €
        assert_eq!(daten.soll_kaltmiete_monat_cent, 196_000);
        assert_eq!(daten.finanzierungen.anzahl_aktiv, 1);
        assert_eq!(daten.finanzierungen.ursprungssumme_cent, 10_000_000);
        assert_eq!(daten.finanzierungen.gesamt_restschuld_cent, 8_000_000);
        assert_eq!(daten.finanzierungen.getilgt_prozent_bp, 2000);
        assert_eq!(daten.finanzierungen.monatliche_rate_cent, 80_000);
        assert_eq!(daten.freier_cashflow_monat_cent, 116_000);
        assert_eq!(daten.finanzierungen.auslaufende_zinsbindungen.len(), 1);
        assert_eq!(
            daten.finanzierungen.auslaufende_zinsbindungen[0].monate_verbleibend,
            9
        );

        // Instandhaltungspuffer: 230 m² * 10 € = 2.300 €
        assert_eq!(daten.gesamt_flaeche_hundertstel_qm, 23_000);
        assert_eq!(daten.instandhaltung_puffer_jahr_cent, 230_000);

        // Objekt-Erträge (alphabetisch: Gartenweg 8, Lindenstraße 14)
        assert_eq!(daten.objekt_ertraege.len(), 2);
        let gartenweg = &daten.objekt_ertraege[0];
        assert_eq!(gartenweg.bezeichnung, "Gartenweg 8");
        assert_eq!(gartenweg.durchschnitt_kaltmiete_pro_qm_cent, Some(1200));
        assert_eq!(gartenweg.netto_jahr_cent, 500_000);

        let linden = &daten.objekt_ertraege[1];
        assert_eq!(linden.bezeichnung, "Lindenstraße 14");
        // Leerstand (50 m²) darf vermietete Ø Kaltmiete (1000 €/100 m² = 10,00 €/m²) nicht verwässern
        assert_eq!(linden.durchschnitt_kaltmiete_pro_qm_cent, Some(1000));
        assert_eq!(linden.netto_jahr_cent, 500_000);

        // Abschluss-Kurzstatus
        assert_eq!(daten.abschluss_status.steuer_jahr, 2026);
        assert_eq!(daten.abschluss_status.anlage_v_pruefpunkte_offen, 1);
        assert_eq!(daten.abschluss_status.nk_vorjahr, 2025);
        assert_eq!(daten.abschluss_status.nk_vorjahr_offen_anzahl, 1);
        assert_eq!(daten.abschluss_status.nk_vorjahr_gesamt_objekte, 2);

        // Konfigurierbarer Instandhaltungssatz in Cent/m² (ganzzahlig)
        let daten_custom = dashboard_daten_db_mit_satz(&conn, Some("2026-06-01"), 1250).unwrap();
        assert_eq!(daten_custom.instandhaltung_satz_cent_pro_qm, 1250);
        // 230 m² * 12,50 € = 2.875,00 € = 287.500 Cent
        assert_eq!(daten_custom.instandhaltung_puffer_jahr_cent, 287_500);

        let daten_null = dashboard_daten_db_mit_satz(&conn, Some("2026-06-01"), 0).unwrap();
        assert_eq!(daten_null.instandhaltung_puffer_jahr_cent, 0);
        assert!(dashboard_daten_db_mit_satz(&conn, Some("2026-06-01"), -1).is_err());
    }

    #[test]
    fn dashboard_ignoriert_zukunfts_buchungen_zukunfts_konditionen_und_ungueltige_utf8_grenzen() {
        let dir = tempdir().unwrap();
        let (conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        conn.execute("INSERT INTO objekte (id, bezeichnung) VALUES (1, 'Haus A')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO einheiten (id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
             VALUES (10, 1, 'WE 1', 'vermietet', 5000)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO vertraege (id, einheit_id, mietername, vertragsbeginn, mietkonto_ab)
             VALUES (100, 10, 'Mieter Zukunft', '2026-01-01', '2026-01-01')",
            [],
        )
        .unwrap();
        // Kondition gilt erst ab 2026-08-01 (nach Stichtag 2026-06-01) -> darf am 2026-06-01 noch nicht zählen
        conn.execute(
            "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
             VALUES (100, '2026-08-01', 90000, 15000)",
            [],
        )
        .unwrap();

        // Zahlung vor Stichtag, Zahlung nach Stichtag und kaputtes Multibyte-Datum (Länge 10 Zeichen/Bytes beachten)
        conn.execute(
            "INSERT INTO buchungen (objekt_id, buchungsart, zahlungsstatus, zahlungsdatum, betrag_brutto_cent)
             VALUES
               (1, 'miete_ist', 'bezahlt', '2026-05-01', 70000),
               (1, 'miete_ist', 'bezahlt', '2026-09-01', 90000),
               (1, 'ausgabe', 'bezahlt', '199ä-01-11', -10000)",
            [],
        )
        .unwrap();

        let daten = dashboard_daten_db(&conn, Some("2026-06-01")).unwrap();
        assert_eq!(daten.aktuelles_jahr_einnahmen_cent, 70_000);
        assert_eq!(daten.aktuelles_jahr_ausgaben_cent, 0);
        assert_eq!(daten.soll_kaltmiete_monat_cent, 0);
    }
}
