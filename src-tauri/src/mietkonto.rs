use std::collections::BTreeMap;

use chrono::{Datelike, NaiveDate};

use crate::error::{AppError, AppResult};
use crate::models::{
    Buchung, Einheit, EinheitFlaechenAnteil, FlaechenAufteilung, Mietkondition, MietkontoMonat,
    MietkontoUebersicht, Vertrag,
};

const MONATSNAMEN: [&str; 12] = [
    "Januar",
    "Februar",
    "März",
    "April",
    "Mai",
    "Juni",
    "Juli",
    "August",
    "September",
    "Oktober",
    "November",
    "Dezember",
];

pub fn parse_datum(s: &str) -> AppResult<NaiveDate> {
    let d = NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").map_err(|_| {
        AppError::Validierung(format!("Ungültiges Datum '{}' (erwartet YYYY-MM-DD)", s))
    })?;
    if !(1900..=2200).contains(&d.year()) {
        return Err(AppError::Validierung(format!(
            "Datum '{}' liegt außerhalb des zulässigen Jahresbereichs (1900–2200).",
            s.trim()
        )));
    }
    Ok(d)
}

pub fn ist_schaltjahr(jahr: i32) -> bool {
    (jahr % 4 == 0 && jahr % 100 != 0) || (jahr % 400 == 0)
}

/// Anzahl der echten Kalendertage im Monat (28, 29, 30 oder 31) ohne Panic-Risiko.
pub fn tage_im_monat(jahr: i32, monat: u32) -> u32 {
    match monat {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if ist_schaltjahr(jahr) => 29,
        2 => 28,
        _ => 30,
    }
}

fn runde_monats_zaehler(zaehler: i128, monats_tage: u32) -> i64 {
    if monats_tage == 0 || zaehler == 0 {
        return 0;
    }
    let t = monats_tage as i128;
    if zaehler >= 0 {
        ((zaehler + t / 2) / t) as i64
    } else {
        ((zaehler - t / 2) / t) as i64
    }
}

/// Deterministische taggenaue Anteilrechnung in ganzen Cent (reine Ganzzahlen, keine Floats!).
/// Rundet kaufmännisch (half-up).
pub fn anteilig_cent(monatsbetrag_cent: i64, aktive_tage: u32, monats_tage: u32) -> i64 {
    if monats_tage == 0 || aktive_tage == 0 {
        return 0;
    }
    if aktive_tage == monats_tage {
        return monatsbetrag_cent;
    }
    let m = monatsbetrag_cent as i128;
    let a = aktive_tage as i128;
    let t = monats_tage as i128;
    if m >= 0 {
        ((m * a + t / 2) / t) as i64
    } else {
        ((m * a - t / 2) / t) as i64
    }
}

fn kondition_fuer_tag<'a>(
    konditionen_sortiert: &'a [(NaiveDate, &'a Mietkondition)],
    tag: NaiveDate,
) -> Option<&'a Mietkondition> {
    let mut aktiv = None;
    for (ab, k) in konditionen_sortiert {
        if *ab <= tag {
            aktiv = Some(*k);
        } else {
            break;
        }
    }
    aktiv
}

fn naechster_monat(jahr: i32, monat: u32) -> (i32, u32) {
    if monat == 12 {
        (jahr + 1, 1)
    } else {
        (jahr, monat + 1)
    }
}

/// Berechnet das vollständige deterministische Mietkonto eines Vertrags (reine i64-Cent-Rechnung).
///
/// Regeln (Konzept Abschnitt 5):
/// - Monatliches Soll ab `max(vertragsbeginn, mietkonto_ab)` aus zeitlich versionierten `mietkonditionen`.
/// - Startet mit `startsaldo_cent` (negativ = Rückstand, positiv = Guthaben).
/// - Taggenaue Berechnung nach echten Tagen des Monats (28/29/30/31) bei Ein-/Auszug oder Konditionswechsel.
/// - Nur `miete_ist` mit `zahlungsstatus == "bezahlt"` und `zahlungsdatum >= mietkonto_ab` zählt als Ist.
/// - `kaution` und `nk_abrechnung_vorjahr` fließen NIE ins Mietkonto ein und werden separat ausgewiesen.
pub fn mietkonto_berechnen(
    vertrag: &Vertrag,
    einheit_bezeichnung: String,
    objekt_bezeichnung: String,
    konditionen: &[Mietkondition],
    buchungen: &[Buchung],
    bis_datum: NaiveDate,
) -> AppResult<MietkontoUebersicht> {
    if !(1900..=2200).contains(&bis_datum.year()) {
        return Err(AppError::Validierung(format!(
            "Stichtag '{}' liegt außerhalb des zulässigen Jahresbereichs (1900–2200).",
            bis_datum
        )));
    }

    let vertragsbeginn = parse_datum(&vertrag.vertragsbeginn)?;
    let mietkonto_ab = parse_datum(&vertrag.mietkonto_ab)?;
    let vertragsende = match &vertrag.vertragsende {
        Some(ende) if !ende.trim().is_empty() => Some(parse_datum(ende)?),
        _ => None,
    };

    let effektiv_start = vertragsbeginn.max(mietkonto_ab);
    // Laufende Verträge schulden jeweils den vollen aktuellen Monat (§ 556b BGB),
    // nicht bloß den Anteil bis zum heutigen Kalendertag. Nur ein echtes Vertragsende
    // begrenzt den letzten Monat taggenau.
    let bis_monatsende = NaiveDate::from_ymd_opt(
        bis_datum.year(),
        bis_datum.month(),
        tage_im_monat(bis_datum.year(), bis_datum.month()),
    )
    .ok_or_else(|| AppError::Validierung(format!("Ungültiges Monatsende für '{}'.", bis_datum)))?;
    let effektiv_ende = match vertragsende {
        Some(ende) => ende.min(bis_monatsende),
        None => bis_monatsende,
    };

    let mut konditionen_sortiert: Vec<(NaiveDate, &Mietkondition)> =
        Vec::with_capacity(konditionen.len());
    for k in konditionen {
        konditionen_sortiert.push((parse_datum(&k.gueltig_ab)?, k));
    }
    konditionen_sortiert.sort_by_key(|(d, _)| *d);

    let mut ist_pro_monat: BTreeMap<(i32, u32), i64> = BTreeMap::new();
    let mut kaution_buchungen_cent: i64 = 0;
    let mut nk_vorjahr_buchungen: Vec<Buchung> = Vec::new();

    for b in buchungen {
        if b.vertrag_id != Some(vertrag.id) {
            continue;
        }
        match b.buchungsart.as_str() {
            "miete_ist" => {
                if b.zahlungsstatus == "bezahlt" {
                    if let Some(ref z_str) = b.zahlungsdatum {
                        let z_datum = parse_datum(z_str)?;
                        if z_datum >= mietkonto_ab && z_datum <= bis_datum {
                            *ist_pro_monat
                                .entry((z_datum.year(), z_datum.month()))
                                .or_insert(0) += b.betrag_brutto_cent;
                        }
                    }
                }
            }
            "kaution" => {
                if b.zahlungsstatus == "bezahlt" {
                    if let Some(ref z_str) = b.zahlungsdatum {
                        let z_datum = parse_datum(z_str)?;
                        if z_datum >= mietkonto_ab && z_datum <= bis_datum {
                            kaution_buchungen_cent += b.betrag_brutto_cent;
                        }
                    }
                }
            }
            "nk_abrechnung_vorjahr" => {
                let im_zeitraum = if let Some(ref z_str) = b.zahlungsdatum {
                    parse_datum(z_str)? <= bis_datum
                } else if let Some(ref lz_von) = b.leistungszeitraum_von {
                    if lz_von.trim().is_empty() {
                        true
                    } else {
                        parse_datum(lz_von)? <= bis_datum
                    }
                } else {
                    true
                };
                if im_zeitraum {
                    nk_vorjahr_buchungen.push(b.clone());
                }
            }
            _ => {}
        }
    }

    let mut monats_menge: BTreeMap<(i32, u32), ()> = BTreeMap::new();
    if effektiv_start <= effektiv_ende {
        let mut ym = (effektiv_start.year(), effektiv_start.month());
        let ende_ym = (effektiv_ende.year(), effektiv_ende.month());
        while ym <= ende_ym {
            monats_menge.insert(ym, ());
            ym = naechster_monat(ym.0, ym.1);
        }
    }
    for ym in ist_pro_monat.keys() {
        monats_menge.insert(*ym, ());
    }

    let mut monate: Vec<MietkontoMonat> = Vec::with_capacity(monats_menge.len());
    let mut laufender_saldo = vertrag.startsaldo_cent;
    let mut summe_soll_cent: i64 = 0;
    let mut summe_ist_cent: i64 = 0;

    for (jahr, monat) in monats_menge.keys().copied() {
        let t_monat = tage_im_monat(jahr, monat);
        let m_erster = NaiveDate::from_ymd_opt(jahr, monat, 1).ok_or_else(|| {
            AppError::Validierung(format!("Ungültiger Monatsanfang {:04}-{:02}", jahr, monat))
        })?;
        let m_letzter = NaiveDate::from_ymd_opt(jahr, monat, t_monat).ok_or_else(|| {
            AppError::Validierung(format!("Ungültiges Monatsende {:04}-{:02}", jahr, monat))
        })?;

        let mut aktive_tage: u32 = 0;
        let mut soll_kalt: i64 = 0;
        let mut soll_nk: i64 = 0;
        let mut hat_wechsel = false;

        if effektiv_start <= effektiv_ende && m_letzter >= effektiv_start && m_erster <= effektiv_ende {
            let von = m_erster.max(effektiv_start);
            let bis = m_letzter.min(effektiv_ende);
            aktive_tage = ((bis - von).num_days() + 1) as u32;

            let mut schnittpunkte: Vec<NaiveDate> = vec![von];
            for (ab, _) in &konditionen_sortiert {
                if *ab > von && *ab <= bis {
                    schnittpunkte.push(*ab);
                    hat_wechsel = true;
                }
            }
            schnittpunkte.sort();
            schnittpunkte.dedup();

            let mut zaehler_kalt: i128 = 0;
            let mut zaehler_nk: i128 = 0;

            for i in 0..schnittpunkte.len() {
                let seg_von = schnittpunkte[i];
                let seg_bis = if i + 1 < schnittpunkte.len() {
                    schnittpunkte[i + 1].pred_opt().ok_or_else(|| {
                        AppError::Validierung("Ungültiger Vortag bei Konditionswechsel.".into())
                    })?
                } else {
                    bis
                };
                let seg_tage = ((seg_bis - seg_von).num_days() + 1) as u32;
                if let Some(k) = kondition_fuer_tag(&konditionen_sortiert, seg_von) {
                    zaehler_kalt += (k.kaltmiete_cent as i128) * (seg_tage as i128);
                    zaehler_nk += (k.nk_vorauszahlung_cent as i128) * (seg_tage as i128);
                }
            }

            soll_kalt = runde_monats_zaehler(zaehler_kalt, t_monat);
            soll_nk = runde_monats_zaehler(zaehler_nk, t_monat);
        }

        let soll_gesamt = soll_kalt + soll_nk;
        let ist_bezahlt = ist_pro_monat.get(&(jahr, monat)).copied().unwrap_or(0);
        let diff = ist_bezahlt - soll_gesamt;
        laufender_saldo += diff;
        summe_soll_cent += soll_gesamt;
        summe_ist_cent += ist_bezahlt;

        let ist_teilmonat = (aktive_tage > 0 && aktive_tage < t_monat) || hat_wechsel;
        let monat_name = MONATSNAMEN[(monat as usize).saturating_sub(1)];

        monate.push(MietkontoMonat {
            monat: format!("{:04}-{:02}", jahr, monat),
            bezeichnung: format!("{} {}", monat_name, jahr),
            tage_im_monat: t_monat,
            aktive_tage,
            ist_teilmonat,
            soll_kaltmiete_cent: soll_kalt,
            soll_nk_cent: soll_nk,
            soll_gesamt_cent: soll_gesamt,
            ist_bezahlt_cent: ist_bezahlt,
            monatsdifferenz_cent: diff,
            laufender_saldo_cent: laufender_saldo,
        });
    }

    let kaution_erhalten_gesamt = vertrag.kaution_erhalten_cent + kaution_buchungen_cent;

    Ok(MietkontoUebersicht {
        vertrag: vertrag.clone(),
        einheit_bezeichnung,
        objekt_bezeichnung,
        mietkonto_ab: vertrag.mietkonto_ab.clone(),
        bis_datum: bis_datum.format("%Y-%m-%d").to_string(),
        startsaldo_cent: vertrag.startsaldo_cent,
        summe_soll_cent,
        summe_ist_cent,
        aktueller_saldo_cent: laufender_saldo,
        monate,
        kaution_soll_cent: vertrag.kaution_soll_cent,
        kaution_vor_stichtag_cent: vertrag.kaution_erhalten_cent,
        kaution_buchungen_cent,
        kaution_erhalten_gesamt_cent: kaution_erhalten_gesamt,
        kaution_offen_cent: vertrag.kaution_soll_cent - kaution_erhalten_gesamt,
        nk_vorjahr_buchungen,
    })
}

fn verteile_hamilton(gesamt_ziel: i64, gewichte: &[i64], gesamt_gewicht: i64) -> Vec<i64> {
    if gesamt_gewicht <= 0 || gewichte.is_empty() {
        return vec![0; gewichte.len()];
    }
    let vorzeichen: i128 = if gesamt_ziel < 0 { -1 } else { 1 };
    let abs_ziel = (gesamt_ziel as i128).abs();
    let g = gesamt_gewicht as i128;

    let mut basis: Vec<i128> = Vec::with_capacity(gewichte.len());
    let mut reste: Vec<(usize, i128)> = Vec::with_capacity(gewichte.len());
    let mut verteilt: i128 = 0;

    for (idx, &w) in gewichte.iter().enumerate() {
        let w_pos = w.max(0) as i128;
        let zaehler = abs_ziel * w_pos;
        let ganz = zaehler / g;
        let rest = zaehler % g;
        basis.push(ganz);
        reste.push((idx, rest));
        verteilt += ganz;
    }

    let fehlend = (abs_ziel - verteilt).max(0) as usize;
    reste.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    for (idx, _) in reste.into_iter().take(fehlend) {
        basis[idx] += 1;
    }

    basis.into_iter().map(|v| (v * vorzeichen) as i64).collect()
}

/// Berechnet die Wohnflächen-Aufteilung (Eigennutzung / Vermietet / Leerstand)
/// auf Basis von `wohnflaeche_hundertstel` ausschließlich mit Ganzzahlen.
/// Sowohl Basispunkte (`10_000` bp) als auch ein optionaler Kostenbetrag (`betrag_cent`)
/// werden summengenau nach dem Höchstzahl-/Restverfahren (Hamilton) verteilt.
pub fn flaechen_aufteilung_berechnen(
    objekt_id: i64,
    einheiten: &[Einheit],
    betrag_cent: Option<i64>,
) -> FlaechenAufteilung {
    let flaechen: Vec<i64> = einheiten
        .iter()
        .map(|e| e.wohnflaeche_hundertstel)
        .collect();
    let gesamt: i64 = flaechen.iter().sum();
    let vermietet: i64 = einheiten
        .iter()
        .filter(|e| e.nutzungsart == "vermietet")
        .map(|e| e.wohnflaeche_hundertstel)
        .sum();
    let eigengenutzt: i64 = einheiten
        .iter()
        .filter(|e| e.nutzungsart == "eigengenutzt")
        .map(|e| e.wohnflaeche_hundertstel)
        .sum();
    let leerstand: i64 = einheiten
        .iter()
        .filter(|e| e.nutzungsart == "leerstand")
        .map(|e| e.wohnflaeche_hundertstel)
        .sum();

    let verteilte_bp = verteile_hamilton(10_000, &flaechen, gesamt);
    let verteilte_cent: Option<Vec<i64>> =
        betrag_cent.map(|gesamt_betrag| verteile_hamilton(gesamt_betrag, &flaechen, gesamt));

    let mut vermietet_bp: i64 = 0;
    let mut eigengenutzt_bp: i64 = 0;
    let mut leerstand_bp: i64 = 0;

    let einheiten_anteile = einheiten
        .iter()
        .enumerate()
        .map(|(i, e)| {
            let bp = verteilte_bp[i];
            match e.nutzungsart.as_str() {
                "vermietet" => vermietet_bp += bp,
                "eigengenutzt" => eigengenutzt_bp += bp,
                "leerstand" => leerstand_bp += bp,
                _ => {}
            }
            EinheitFlaechenAnteil {
                einheit_id: e.id,
                bezeichnung: e.bezeichnung.clone(),
                nutzungsart: e.nutzungsart.clone(),
                wohnflaeche_hundertstel: e.wohnflaeche_hundertstel,
                anteil_basispunkte: bp,
                betrag_anteil_cent: verteilte_cent.as_ref().map(|v| v[i]),
            }
        })
        .collect();

    FlaechenAufteilung {
        objekt_id,
        gesamt_flaeche_hundertstel: gesamt,
        vermietet_hundertstel: vermietet,
        eigengenutzt_hundertstel: eigengenutzt,
        leerstand_hundertstel: leerstand,
        vermietet_basispunkte: vermietet_bp,
        eigengenutzt_basispunkte: eigengenutzt_bp,
        leerstand_basispunkte: leerstand_bp,
        einheiten: einheiten_anteile,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn muster_vertrag() -> Vertrag {
        Vertrag {
            id: 1,
            einheit_id: 10,
            mietername: "Max Mustermann".into(),
            mitmieter: None,
            kontaktdaten: None,
            mieter_iban: None,
            vertragsbeginn: "2024-06-01".into(),
            vertragsende: None,
            kaution_soll_cent: 240_000,
            mietkonto_ab: "2026-01-01".into(),
            startsaldo_cent: -10_000,
            kaution_erhalten_cent: 200_000,
        }
    }

    fn buchung_helper(
        id: i64,
        art: &str,
        status: &str,
        datum: Option<&str>,
        betrag: i64,
    ) -> Buchung {
        Buchung {
            id,
            objekt_id: 1,
            einheit_id: Some(10),
            vertrag_id: Some(1),
            beleg_id: None,
            bankumsatz_id: None,
            buchungsart: art.into(),
            zahlungsstatus: status.into(),
            kostenart: None,
            aussteller: None,
            empfaenger_iban: None,
            verwendungszweck: None,
            beschreibung: None,
            zahlungsdatum: datum.map(|s| s.into()),
            leistungszeitraum_von: None,
            leistungszeitraum_bis: None,
            betrag_brutto_cent: betrag,
            lohnanteil_35a_cent: 0,
        }
    }

    #[test]
    fn schaltjahr_und_monatstage_korrekt() {
        assert_eq!(tage_im_monat(2024, 2), 29);
        assert_eq!(tage_im_monat(2026, 2), 28);
        assert_eq!(tage_im_monat(2026, 1), 31);
        assert_eq!(tage_im_monat(2026, 4), 30);
    }

    #[test]
    fn stichtag_startsaldo_konditionswechsel_und_trennung_kaution_nk_vorjahr() {
        let vertrag = muster_vertrag();
        let konditionen = vec![
            Mietkondition {
                id: 1,
                vertrag_id: 1,
                gueltig_ab: "2024-06-01".into(),
                kaltmiete_cent: 80_000,
                nk_vorauszahlung_cent: 20_000,
            },
            Mietkondition {
                id: 2,
                vertrag_id: 1,
                gueltig_ab: "2026-03-01".into(),
                kaltmiete_cent: 85_000,
                nk_vorauszahlung_cent: 22_000,
            },
        ];

        let buchungen = vec![
            buchung_helper(1, "miete_ist", "bezahlt", Some("2025-12-03"), 100_000),
            buchung_helper(2, "miete_ist", "bezahlt", Some("2026-01-03"), 100_000),
            buchung_helper(3, "miete_ist", "bezahlt", Some("2026-02-03"), 100_000),
            buchung_helper(4, "miete_ist", "bezahlt", Some("2026-03-03"), 107_000),
            buchung_helper(5, "miete_ist", "offen", None, 50_000),
            buchung_helper(6, "kaution", "bezahlt", Some("2026-01-15"), 40_000),
            buchung_helper(7, "nk_abrechnung_vorjahr", "bezahlt", Some("2026-02-15"), 18_500),
        ];

        let bis = NaiveDate::from_ymd_opt(2026, 3, 31).unwrap();
        let erg = mietkonto_berechnen(
            &vertrag,
            "OG links".into(),
            "Haus 1".into(),
            &konditionen,
            &buchungen,
            bis,
        )
        .unwrap();

        assert_eq!(erg.monate.len(), 3);
        assert_eq!(erg.summe_soll_cent, 100_000 + 100_000 + 107_000);
        assert_eq!(erg.summe_ist_cent, 100_000 + 100_000 + 107_000);
        assert_eq!(erg.aktueller_saldo_cent, -10_000);

        assert_eq!(erg.kaution_erhalten_gesamt_cent, 240_000);
        assert_eq!(erg.kaution_offen_cent, 0);
        assert_eq!(erg.nk_vorjahr_buchungen.len(), 1);
    }

    #[test]
    fn teilmonat_einzug_auszug_und_untermonatlicher_konditionswechsel() {
        let mut vertrag = muster_vertrag();
        vertrag.vertragsbeginn = "2026-02-15".into();
        vertrag.vertragsende = Some("2026-04-10".into());
        vertrag.startsaldo_cent = 0;

        let konditionen = vec![
            Mietkondition {
                id: 1,
                vertrag_id: 1,
                gueltig_ab: "2026-02-15".into(),
                kaltmiete_cent: 60_000,
                nk_vorauszahlung_cent: 14_000,
            },
            Mietkondition {
                id: 2,
                vertrag_id: 1,
                gueltig_ab: "2026-03-16".into(),
                kaltmiete_cent: 93_000,
                nk_vorauszahlung_cent: 31_000,
            },
        ];

        let bis = NaiveDate::from_ymd_opt(2026, 5, 31).unwrap();
        let erg = mietkonto_berechnen(
            &vertrag,
            "DG".into(),
            "Haus 1".into(),
            &konditionen,
            &[],
            bis,
        )
        .unwrap();

        assert_eq!(erg.monate.len(), 3);
        assert!(erg.monate[0].ist_teilmonat);
        assert_eq!(erg.monate[0].aktive_tage, 14);
        assert_eq!(erg.monate[0].soll_gesamt_cent, 37_000);

        let m_kalt = anteilig_cent(60_000, 15, 31) + anteilig_cent(93_000, 16, 31);
        let m_nk = anteilig_cent(14_000, 15, 31) + anteilig_cent(31_000, 16, 31);
        assert!(erg.monate[1].ist_teilmonat);
        assert_eq!(erg.monate[1].soll_kaltmiete_cent, m_kalt);
        assert_eq!(erg.monate[1].soll_nk_cent, m_nk);

        assert!(erg.monate[2].ist_teilmonat);
        assert_eq!(erg.monate[2].aktive_tage, 10);
        assert_eq!(erg.monate[2].soll_kaltmiete_cent, 31_000);
        assert_eq!(erg.monate[2].soll_nk_cent, 10_333);
    }

    #[test]
    fn flaechen_aufteilung_verteilt_betrag_cent_genau_ohne_floats() {
        let einheiten = vec![
            Einheit {
                id: 1,
                objekt_id: 1,
                bezeichnung: "EG".into(),
                nutzungsart: "eigengenutzt".into(),
                wohnflaeche_hundertstel: 10_000,
                zimmerzahl_zehntel: None,
                etage: None,
                balkon_terrasse: None,
                stellplatz: None,
                ausstattung_kurz: None,
            },
            Einheit {
                id: 2,
                objekt_id: 1,
                bezeichnung: "OG".into(),
                nutzungsart: "vermietet".into(),
                wohnflaeche_hundertstel: 10_000,
                zimmerzahl_zehntel: None,
                etage: None,
                balkon_terrasse: None,
                stellplatz: None,
                ausstattung_kurz: None,
            },
            Einheit {
                id: 3,
                objekt_id: 1,
                bezeichnung: "DG".into(),
                nutzungsart: "leerstand".into(),
                wohnflaeche_hundertstel: 10_000,
                zimmerzahl_zehntel: None,
                etage: None,
                balkon_terrasse: None,
                stellplatz: None,
                ausstattung_kurz: None,
            },
        ];

        let erg = flaechen_aufteilung_berechnen(1, &einheiten, Some(-10_000));
        let summe: i64 = erg
            .einheiten
            .iter()
            .map(|e| e.betrag_anteil_cent.unwrap())
            .sum();
        assert_eq!(summe, -10_000);
        assert_eq!(erg.eigengenutzt_hundertstel, 10_000);
        assert_eq!(erg.vermietet_hundertstel, 10_000);
        assert_eq!(erg.leerstand_hundertstel, 10_000);
    }

    #[test]
    fn laufender_monat_zaehlt_voll_kein_kuenstliches_guthaben() {
        let mut vertrag = muster_vertrag();
        vertrag.startsaldo_cent = 0;
        vertrag.mietkonto_ab = "2026-12-01".into();
        let konditionen = vec![Mietkondition {
            id: 1,
            vertrag_id: 1,
            gueltig_ab: "2024-06-01".into(),
            kaltmiete_cent: 65_000,
            nk_vorauszahlung_cent: 16_000,
        }];
        let buchungen = vec![buchung_helper(
            1,
            "miete_ist",
            "bezahlt",
            Some("2026-12-04"),
            81_000,
        )];

        let bis = NaiveDate::from_ymd_opt(2026, 12, 23).unwrap();
        let erg = mietkonto_berechnen(
            &vertrag,
            "Whg. 1 (EG)".into(),
            "Gartenweg 8".into(),
            &konditionen,
            &buchungen,
            bis,
        )
        .unwrap();

        assert_eq!(erg.monate.len(), 1);
        let vorher = mietkonto_berechnen(
            &vertrag, "EG".into(), "Haus".into(), &konditionen, &buchungen,
            NaiveDate::from_ymd_opt(2026, 12, 3).unwrap(),
        ).unwrap();
        assert_eq!(vorher.summe_soll_cent, 81_000);
        assert_eq!(vorher.summe_ist_cent, 0);
        assert_eq!(erg.monate[0].aktive_tage, 31);
        assert!(!erg.monate[0].ist_teilmonat);
        assert_eq!(erg.monate[0].soll_gesamt_cent, 81_000);
        assert_eq!(erg.aktueller_saldo_cent, 0);
    }

    #[test]
    fn untermonatlicher_nk_wechsel_ohne_cent_drift_und_hamilton_basispunkte() {
        let mut vertrag = muster_vertrag();
        vertrag.startsaldo_cent = 0;
        vertrag.mietkonto_ab = "2026-04-01".into();

        // Kaltmiete bleibt unverändert bei 1000,01 € (100_001 Cent); nur NK ändert sich am 16.04. (15 + 15 Tage).
        // Ohne gemeinsame Zähler-Akkumulation ergäbe 15/30 + 15/30 = 50_001 + 50_001 = 100_002 Cent (+1 Cent Drift!).
        let konditionen = vec![
            Mietkondition {
                id: 1,
                vertrag_id: 1,
                gueltig_ab: "2026-04-01".into(),
                kaltmiete_cent: 100_001,
                nk_vorauszahlung_cent: 20_000,
            },
            Mietkondition {
                id: 2,
                vertrag_id: 1,
                gueltig_ab: "2026-04-16".into(),
                kaltmiete_cent: 100_001,
                nk_vorauszahlung_cent: 26_000,
            },
        ];

        // Kaution vor mietkonto_ab (darf nicht doppelt zu kaution_erhalten_cent gezählt werden) + Zukunftskaution
        let buchungen = vec![
            buchung_helper(1, "kaution", "bezahlt", Some("2025-05-01"), 50_000),
            buchung_helper(2, "kaution", "bezahlt", Some("2026-04-10"), 40_000),
            buchung_helper(3, "kaution", "bezahlt", Some("2026-08-01"), 99_000),
            buchung_helper(4, "nk_abrechnung_vorjahr", "bezahlt", Some("2026-09-01"), 12_000),
        ];

        let bis = NaiveDate::from_ymd_opt(2026, 4, 15).unwrap();
        let erg = mietkonto_berechnen(
            &vertrag,
            "EG".into(),
            "Haus".into(),
            &konditionen,
            &buchungen,
            bis,
        )
        .unwrap();

        assert_eq!(erg.monate[0].soll_kaltmiete_cent, 100_001);
        assert_eq!(erg.monate[0].soll_nk_cent, 23_000);
        assert_eq!(erg.kaution_buchungen_cent, 40_000);
        assert_eq!(erg.kaution_erhalten_gesamt_cent, 240_000);
        assert!(erg.nk_vorjahr_buchungen.is_empty());

        // 3 gleich große Einheiten müssen in Basispunkten exakt 10_000 ergeben (nicht 9_999)
        let einheiten = vec![
            Einheit {
                id: 1,
                objekt_id: 1,
                bezeichnung: "E1".into(),
                nutzungsart: "vermietet".into(),
                wohnflaeche_hundertstel: 10_000,
                zimmerzahl_zehntel: None,
                etage: None,
                balkon_terrasse: None,
                stellplatz: None,
                ausstattung_kurz: None,
            },
            Einheit {
                id: 2,
                objekt_id: 1,
                bezeichnung: "E2".into(),
                nutzungsart: "eigengenutzt".into(),
                wohnflaeche_hundertstel: 10_000,
                zimmerzahl_zehntel: None,
                etage: None,
                balkon_terrasse: None,
                stellplatz: None,
                ausstattung_kurz: None,
            },
            Einheit {
                id: 3,
                objekt_id: 1,
                bezeichnung: "E3".into(),
                nutzungsart: "leerstand".into(),
                wohnflaeche_hundertstel: 10_000,
                zimmerzahl_zehntel: None,
                etage: None,
                balkon_terrasse: None,
                stellplatz: None,
                ausstattung_kurz: None,
            },
        ];
        let aufteilung = flaechen_aufteilung_berechnen(1, &einheiten, None);
        let bp_summe: i64 = aufteilung.einheiten.iter().map(|e| e.anteil_basispunkte).sum();
        assert_eq!(bp_summe, 10_000);
        assert_eq!(
            aufteilung.vermietet_basispunkte
                + aufteilung.eigengenutzt_basispunkte
                + aufteilung.leerstand_basispunkte,
            10_000
        );

        assert!(parse_datum("1899-12-31").is_err());
        assert!(parse_datum("2201-01-01").is_err());
    }
}
