use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use chrono::{Datelike, Local, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::beleg_archiv::{buchung_aus_zeile, endung_normalisieren, normalisiere_ascii_slug};
use crate::error::{AppError, AppResult};
use crate::kostenarten::kostenart_finden;
use crate::mietkonto::parse_datum;
use crate::models::{Buchung, Einheit, Mietkondition, Objekt, Vertrag};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AnlageVBuchungPosten {
    pub buchung_id: i64,
    pub objekt_id: i64,
    pub objekt_bezeichnung: String,
    pub einheit_bezeichnung: Option<String>,
    pub zahlungsdatum: String,
    pub buchungsart: String,
    pub kostenart: Option<String>,
    pub kostenart_bezeichnung: Option<String>,
    pub aussteller: Option<String>,
    pub beschreibung: Option<String>,
    /// Positionsbetrag in Cent (bei Miete-Split ggf. anteilig für Kaltmiete bzw. NK)
    pub betrag_cent: i64,
    /// Ursprünglicher Gesamtbuchungsbetrag in Cent
    pub original_betrag_cent: i64,
    pub beleg_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AnlageVPosition {
    pub schluessel: String,
    pub bezeichnung: String,
    pub untertitel: String,
    pub betrag_cent: i64,
    pub anzahl_buchungen: usize,
    pub buchungen: Vec<AnlageVBuchungPosten>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AnlageVObjektAuswertung {
    pub objekt_id: i64,
    pub objekt_bezeichnung: String,
    pub einnahmen: Vec<AnlageVPosition>,
    pub summe_einnahmen_cent: i64,
    pub werbungskosten: Vec<AnlageVPosition>,
    pub summe_werbungskosten_cent: i64,
    pub ergebnis_cent: i64,
    pub summe_lohnanteil_35a_cent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AnlageVParagraph35aEintrag {
    pub buchung_id: i64,
    pub objekt_id: i64,
    pub objekt_bezeichnung: String,
    pub einheit_bezeichnung: Option<String>,
    pub zahlungsdatum: String,
    pub aussteller: Option<String>,
    pub beschreibung: Option<String>,
    pub kostenart_bezeichnung: Option<String>,
    pub betrag_brutto_cent: i64,
    pub lohnanteil_35a_cent: i64,
    pub beleg_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AnlageVPruefHinweis {
    /// "offene_buchung" | "fehlende_kostenart" | "zehn_tage_regel" | "fehlendes_objekt" | "zinsabgleich" | "vorjahr_fehlend" | "vorjahr_unvollstaendig"
    pub kategorie: String,
    /// "warnung" | "hinweis"
    pub schweregrad: String,
    pub titel: String,
    pub beschreibung: String,
    pub buchung_id: i64,
    pub objekt_id: i64,
    pub objekt_bezeichnung: String,
    pub datum: Option<String>,
    pub betrag_cent: i64,
    pub beleg_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AnlageVKofferErgebnis {
    pub ziel_pfad: String,
    pub anzahl_belege: usize,
    pub fehlende_belege: Vec<String>,
    pub groesse_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AnlageVAuswertung {
    pub jahr: i32,
    pub objekt_id: Option<i64>,
    pub verfuegbare_jahre: Vec<i32>,
    pub einnahmen: Vec<AnlageVPosition>,
    pub summe_einnahmen_cent: i64,
    pub werbungskosten: Vec<AnlageVPosition>,
    pub summe_werbungskosten_cent: i64,
    pub ergebnis_cent: i64,
    pub objekte: Vec<AnlageVObjektAuswertung>,
    pub summe_lohnanteil_35a_cent: i64,
    pub paragraph_35a_eintraege: Vec<AnlageVParagraph35aEintrag>,
    pub pruef_hinweise: Vec<AnlageVPruefHinweis>,
    pub afa_hinweis: String,
}

#[derive(Default)]
struct EinnahmenSammler {
    kaltmieten: Vec<AnlageVBuchungPosten>,
    nebenkosten_umlagen: Vec<AnlageVBuchungPosten>,
    sonstige_einnahmen: Vec<AnlageVBuchungPosten>,
}

#[derive(Default)]
struct WerbungskostenSammler {
    schuldzinsen: Vec<AnlageVBuchungPosten>,
    erhaltungsaufwand: Vec<AnlageVBuchungPosten>,
    betriebskosten: Vec<AnlageVBuchungPosten>,
    verwaltung_sonstige: Vec<AnlageVBuchungPosten>,
    ohne_kostenart: Vec<AnlageVBuchungPosten>,
}

fn baue_position(
    schluessel: &str,
    bezeichnung: &str,
    untertitel: &str,
    mut buchungen: Vec<AnlageVBuchungPosten>,
) -> AnlageVPosition {
    buchungen.sort_by(|a, b| {
        a.zahlungsdatum
            .cmp(&b.zahlungsdatum)
            .then_with(|| a.buchung_id.cmp(&b.buchung_id))
    });
    let betrag_cent: i64 = buchungen.iter().map(|p| p.betrag_cent).sum();
    let anzahl_buchungen = buchungen.len();
    AnlageVPosition {
        schluessel: schluessel.to_string(),
        bezeichnung: bezeichnung.to_string(),
        untertitel: untertitel.to_string(),
        betrag_cent,
        anzahl_buchungen,
        buchungen,
    }
}

fn baue_einnahmen_positionen(s: EinnahmenSammler) -> (Vec<AnlageVPosition>, i64) {
    let positionen = vec![
        baue_position(
            "kaltmieten",
            "Kaltmieten / Mieteinnahmen",
            "Vereinnahmte Grundmieten gemäß aktiver Mietkondition",
            s.kaltmieten,
        ),
        baue_position(
            "nebenkosten_umlagen",
            "Vereinnahmte Nebenkostenvorauszahlungen / NK-Nachzahlungen",
            "Anteilige NK-Vorauszahlungen und Vorjahres-Abrechnungen (§ 11 EStG)",
            s.nebenkosten_umlagen,
        ),
        baue_position(
            "sonstige_einnahmen",
            "Sonstige Einnahmen / Gutschriften",
            "Erstattungen, Rückvergütungen und sonstige Einnahmen",
            s.sonstige_einnahmen,
        ),
    ];
    let summe = positionen.iter().map(|p| p.betrag_cent).sum();
    (positionen, summe)
}

fn baue_werbungskosten_positionen(s: WerbungskostenSammler) -> (Vec<AnlageVPosition>, i64) {
    let mut positionen = vec![
        baue_position(
            "schuldzinsen",
            "Schuldzinsen / Darlehenszinsen",
            "Finanzierungskosten und Darlehenszinsen",
            s.schuldzinsen,
        ),
        baue_position(
            "erhaltungsaufwand",
            "Erhaltungsaufwendungen (Reparatur & Instandhaltung)",
            "Sofort abzugsfähige Instandhaltungs- und Reparaturkosten",
            s.erhaltungsaufwand,
        ),
        baue_position(
            "betriebskosten",
            "Betriebskosten (umlagefähige Nebenkosten)",
            "Grundsteuer, Wasser, Heizung, Müll, Versicherung, Allgemeinstrom u. a.",
            s.betriebskosten,
        ),
        baue_position(
            "verwaltung_sonstige",
            "Verwaltung, Bank & Beratung / Sonstige Werbungskosten",
            "Kontoführung, Hausverwaltung, Steuer-/Rechtsberatung",
            s.verwaltung_sonstige,
        ),
    ];
    if !s.ohne_kostenart.is_empty() {
        positionen.push(baue_position(
            "ohne_kostenart",
            "Ausgaben ohne Kostenart (bitte zuordnen)",
            "Bezahlte Ausgaben ohne hinterlegte Kostenart",
            s.ohne_kostenart,
        ));
    }
    let summe = positionen.iter().map(|p| p.betrag_cent).sum();
    (positionen, summe)
}

pub fn kondition_fuer_buchung<'a>(
    konditionen_nach_vertrag: &'a HashMap<i64, Vec<&'a Mietkondition>>,
    vertrag_id: i64,
    stichtag: &str,
) -> Option<&'a Mietkondition> {
    let liste = konditionen_nach_vertrag.get(&vertrag_id)?;
    if liste.is_empty() {
        return None;
    }
    let mut treffer: Option<&Mietkondition> = None;
    for k in liste {
        if k.gueltig_ab.as_str() <= stichtag {
            treffer = Some(*k);
        } else {
            break;
        }
    }
    treffer.or_else(|| liste.first().copied())
}

/// Teilt eine vereinnahmte Miete (`miete_ist`) rein ganzzahlig in (Kaltmiete, NK-Vorauszahlung).
pub fn teile_miete_ist_cent(
    betrag_cent: i64,
    kondition: Option<&Mietkondition>,
) -> (i64, i64) {
    let Some(k) = kondition else {
        return (betrag_cent, 0);
    };
    let soll_gesamt = k.kaltmiete_cent + k.nk_vorauszahlung_cent;
    if soll_gesamt <= 0 || k.nk_vorauszahlung_cent <= 0 {
        return (betrag_cent, 0);
    }
    if betrag_cent == soll_gesamt {
        return (k.kaltmiete_cent, k.nk_vorauszahlung_cent);
    }
    let betrag_128 = betrag_cent as i128;
    let nk_128 = k.nk_vorauszahlung_cent as i128;
    let gesamt_128 = soll_gesamt as i128;
    let nk_anteil = if betrag_128 >= 0 {
        ((betrag_128 * nk_128 + gesamt_128 / 2) / gesamt_128) as i64
    } else {
        ((betrag_128 * nk_128 - gesamt_128 / 2) / gesamt_128) as i64
    };
    let kalt_anteil = betrag_cent - nk_anteil;
    (kalt_anteil, nk_anteil)
}

fn format_datum_deutsch(iso: &str) -> String {
    if let Some(prefix) = iso.trim().get(..10) {
        if let Ok(d) = NaiveDate::parse_from_str(prefix, "%Y-%m-%d") {
            return format!("{:02}.{:02}.{:04}", d.day(), d.month(), d.year());
        }
    }
    iso.to_string()
}

fn format_eur_text(cent: i64) -> String {
    let sign = if cent < 0 { "-" } else { "" };
    let abs = cent.unsigned_abs();
    format!("{}{},{:02} €", sign, abs / 100, abs % 100)
}

fn format_eur_csv(cent: i64) -> String {
    let sign = if cent < 0 { "-" } else { "" };
    let abs = cent.unsigned_abs();
    format!("{}{},{:02}", sign, abs / 100, abs % 100)
}

/// Neutralisiert potenzielle Tabellenkalkulations-Formeln (`=`, `+`, `-`, `@`, Tab) in Textspalten,
/// ohne numerische Betragsspalten (wie `-100,00`) zu verändern.
fn csv_text_sicher(wert: &str) -> String {
    let getrimmt = wert.trim_start_matches(' ');
    if wert_startet_mit_formelzeichen(getrimmt) {
        format!("'{}", wert)
    } else {
        wert.to_string()
    }
}

fn wert_startet_mit_formelzeichen(s: &str) -> bool {
    matches!(
        s.chars().next(),
        Some('=' | '+' | '-' | '@' | '\t' | '\r' | '\n')
    )
}

fn csv_feld(wert: &str) -> String {
    if wert.contains(';') || wert.contains('"') || wert.contains('\n') || wert.contains('\r') {
        format!("\"{}\"", wert.replace('"', "\"\""))
    } else {
        wert.to_string()
    }
}

fn csv_zeile(spalten: &[&str]) -> String {
    spalten
        .iter()
        .map(|s| csv_feld(s))
        .collect::<Vec<_>>()
        .join(";")
}

/// Vergleicht bezahlte Ausgaben pro `(objekt_id, kostenart)` (ohne `instandhaltung`)
/// zwischen Vorjahr (`jahr - 1`) und Steuerjahr (`jahr`).
fn vorjahres_vollstaendigkeit_pruefen(
    jahr: i32,
    objekt_id: Option<i64>,
    objekte_map: &HashMap<i64, &Objekt>,
    buchungen: &[Buchung],
    pruef_hinweise: &mut Vec<AnlageVPruefHinweis>,
) {
    let vorjahr = jahr - 1;
    let vorjahr_start = format!("{:04}-01-01", vorjahr);
    let vorjahr_ende = format!("{:04}-12-31", vorjahr);
    let jahr_start = format!("{:04}-01-01", jahr);
    let jahr_ende = format!("{:04}-12-31", jahr);

    let mut vorjahr_zaehler: BTreeMap<(i64, String), usize> = BTreeMap::new();
    let mut aktuell_zaehler: BTreeMap<(i64, String), usize> = BTreeMap::new();

    for b in buchungen {
        if let Some(filter_oid) = objekt_id {
            if b.objekt_id != filter_oid {
                continue;
            }
        }
        if b.zahlungsstatus != "bezahlt" || b.buchungsart != "ausgabe" {
            continue;
        }
        let Some(ref z_datum) = b.zahlungsdatum else {
            continue;
        };
        let Some(ref ka) = b.kostenart else {
            continue;
        };
        let ka_trim = ka.trim();
        if ka_trim.is_empty() || ka_trim == "instandhaltung" {
            continue;
        }

        if z_datum.as_str() >= vorjahr_start.as_str() && z_datum.as_str() <= vorjahr_ende.as_str()
        {
            *vorjahr_zaehler
                .entry((b.objekt_id, ka_trim.to_string()))
                .or_insert(0) += 1;
        } else if z_datum.as_str() >= jahr_start.as_str() && z_datum.as_str() <= jahr_ende.as_str()
        {
            *aktuell_zaehler
                .entry((b.objekt_id, ka_trim.to_string()))
                .or_insert(0) += 1;
        }
    }

    for ((oid, ka), anzahl_vorjahr) in vorjahr_zaehler {
        let anzahl_aktuell = aktuell_zaehler
            .get(&(oid, ka.clone()))
            .copied()
            .unwrap_or(0);
        let objekt_bez = objekte_map
            .get(&oid)
            .map(|o| o.bezeichnung.clone())
            .unwrap_or_else(|| "Ohne Objekt".to_string());
        let ka_bez = kostenart_finden(&ka)
            .map(|k| k.bezeichnung)
            .unwrap_or(ka.as_str());

        if anzahl_vorjahr >= 1 && anzahl_aktuell == 0 {
            pruef_hinweise.push(AnlageVPruefHinweis {
                kategorie: "vorjahr_fehlend".to_string(),
                schweregrad: "hinweis".to_string(),
                titel: format!("{}: {} fehlt bisher für {}", objekt_bez, ka_bez, jahr),
                beschreibung: format!(
                    "{}: {} war im Vorjahr {} ({}×) erfasst, fehlt bisher für {}.",
                    objekt_bez, ka_bez, vorjahr, anzahl_vorjahr, jahr
                ),
                buchung_id: 0,
                objekt_id: oid,
                objekt_bezeichnung: objekt_bez,
                datum: Some(format!("{:04}-12-31", jahr)),
                betrag_cent: 0,
                beleg_id: None,
            });
        } else if anzahl_vorjahr >= 2 && anzahl_aktuell > 0 && anzahl_aktuell < anzahl_vorjahr {
            pruef_hinweise.push(AnlageVPruefHinweis {
                kategorie: "vorjahr_unvollstaendig".to_string(),
                schweregrad: "hinweis".to_string(),
                titel: format!(
                    "{}: {} ({} von {} Zahlungen)",
                    objekt_bez, ka_bez, anzahl_aktuell, anzahl_vorjahr
                ),
                beschreibung: format!(
                    "{}: {} — bisher {} von {} Zahlungen gegenüber dem Vorjahr {}.",
                    objekt_bez, ka_bez, anzahl_aktuell, anzahl_vorjahr, vorjahr
                ),
                buchung_id: 0,
                objekt_id: oid,
                objekt_bezeichnung: objekt_bez,
                datum: Some(format!("{:04}-12-31", jahr)),
                betrag_cent: 0,
                beleg_id: None,
            });
        }
    }
}

fn jahr_aus_iso(datum: Option<&str>) -> Option<i32> {
    let s = datum?.trim();
    s.get(..4)?.parse::<i32>().ok()
}

fn pruefe_zehn_tage_fenster(zahlungsdatum: &str, steuerjahr: i32) -> Option<(bool, &'static str)> {
    let datum = parse_datum(zahlungsdatum).ok()?;
    let vorjahr_start = NaiveDate::from_ymd_opt(steuerjahr - 1, 12, 22)?;
    let vorjahr_ende = NaiveDate::from_ymd_opt(steuerjahr - 1, 12, 31)?;
    let jahr_start = NaiveDate::from_ymd_opt(steuerjahr, 1, 1)?;
    let jahr_jan_ende = NaiveDate::from_ymd_opt(steuerjahr, 1, 10)?;
    let jahr_dez_start = NaiveDate::from_ymd_opt(steuerjahr, 12, 22)?;
    let jahr_dez_ende = NaiveDate::from_ymd_opt(steuerjahr, 12, 31)?;
    let folgejahr_start = NaiveDate::from_ymd_opt(steuerjahr + 1, 1, 1)?;
    let folgejahr_ende = NaiveDate::from_ymd_opt(steuerjahr + 1, 1, 10)?;

    if datum >= vorjahr_start && datum <= vorjahr_ende {
        Some((
            false,
            "Zahlung zwischen 22.12. und 31.12. des Vorjahres: Bei regelmäßig wiederkehrenden Zahlungen (z. B. Miete/Grundsteuer) wirtschaftliche Zugehörigkeit zum Steuerjahr prüfen (§ 11 Abs. 1 S. 2 EStG). Aktuell im Steuerjahr nicht enthalten.",
        ))
    } else if datum >= jahr_start && datum <= jahr_jan_ende {
        Some((
            true,
            "Zahlung zwischen 01.01. und 10.01. des Steuerjahres: Bei regelmäßig wiederkehrenden Zahlungen prüfen, ob die Zahlung wirtschaftlich zum Vorjahr gehört (§ 11 Abs. 1 S. 2 EStG). Aktuell im Steuerjahr enthalten.",
        ))
    } else if datum >= jahr_dez_start && datum <= jahr_dez_ende {
        Some((
            true,
            "Zahlung zwischen 22.12. und 31.12. des Steuerjahres: Bei regelmäßig wiederkehrenden Zahlungen prüfen, ob sie wirtschaftlich dem Folgejahr zuzurechnen ist (§ 11 Abs. 1 S. 2 EStG). Aktuell im Steuerjahr enthalten.",
        ))
    } else if datum >= folgejahr_start && datum <= folgejahr_ende {
        Some((
            false,
            "Zahlung zwischen 01.01. und 10.01. des Folgejahres: Bei regelmäßig wiederkehrenden Zahlungen prüfen, ob sie wirtschaftlich zum Steuerjahr gehört (§ 11 Abs. 1 S. 2 EStG). Aktuell im Steuerjahr nicht enthalten.",
        ))
    } else {
        None
    }
}

#[allow(clippy::too_many_arguments)]
pub fn anlage_v_berechnen_daten(
    jahr: i32,
    objekt_id: Option<i64>,
    objekte: &[Objekt],
    einheiten: &[Einheit],
    vertraege: &[Vertrag],
    mietkonditionen: &[Mietkondition],
    buchungen: &[Buchung],
    erstellt_am_map: &HashMap<i64, String>,
) -> AnlageVAuswertung {
    let mut objekte_map: HashMap<i64, &Objekt> = HashMap::new();
    for o in objekte {
        objekte_map.insert(o.id, o);
    }

    let mut einheiten_map: HashMap<i64, &Einheit> = HashMap::new();
    for e in einheiten {
        einheiten_map.insert(e.id, e);
    }

    let mut vertraege_map: HashMap<i64, &Vertrag> = HashMap::new();
    for v in vertraege {
        vertraege_map.insert(v.id, v);
    }

    let mut konditionen_nach_vertrag: HashMap<i64, Vec<&Mietkondition>> = HashMap::new();
    for k in mietkonditionen {
        konditionen_nach_vertrag
            .entry(k.vertrag_id)
            .or_default()
            .push(k);
    }
    for liste in konditionen_nach_vertrag.values_mut() {
        liste.sort_by(|a, b| a.gueltig_ab.cmp(&b.gueltig_ab));
    }

    let mut jahre_set = BTreeSet::new();
    jahre_set.insert(jahr);
    jahre_set.insert(Local::now().year());
    for b in buchungen {
        if let Some(j) = jahr_aus_iso(b.zahlungsdatum.as_deref()) {
            jahre_set.insert(j);
        }
        if let Some(j) = jahr_aus_iso(b.leistungszeitraum_von.as_deref()) {
            jahre_set.insert(j);
        }
    }
    let verfuegbare_jahre: Vec<i32> = jahre_set.into_iter().rev().collect();

    let jahr_start = format!("{:04}-01-01", jahr);
    let jahr_ende = format!("{:04}-12-31", jahr);

    let mut gesamt_einnahmen = EinnahmenSammler::default();
    let mut gesamt_werbungskosten = WerbungskostenSammler::default();
    let mut obj_einnahmen: HashMap<i64, EinnahmenSammler> = HashMap::new();
    let mut obj_werbungskosten: HashMap<i64, WerbungskostenSammler> = HashMap::new();
    let mut obj_35a_summe: HashMap<i64, i64> = HashMap::new();

    // Alle relevanten Objekte vorbelegen, damit Objekt-Aufschlüsselung stabil bleibt
    for o in objekte {
        if objekt_id.map_or(true, |fid| fid == o.id) {
            obj_einnahmen.entry(o.id).or_default();
            obj_werbungskosten.entry(o.id).or_default();
            obj_35a_summe.entry(o.id).or_insert(0);
        }
    }

    let mut paragraph_35a_eintraege: Vec<AnlageVParagraph35aEintrag> = Vec::new();
    let mut summe_lohnanteil_35a_cent: i64 = 0;
    let mut pruef_hinweise: Vec<AnlageVPruefHinweis> = Vec::new();
    let mut objekte_mit_hausweiten_ausgaben: HashSet<i64> = HashSet::new();

    for b in buchungen {
        if let Some(filter_oid) = objekt_id {
            if b.objekt_id != filter_oid {
                continue;
            }
        }

        // Kautionen sind erfolgsneutrale Sicherheitsleistungen und fließen niemals in Anlage V ein.
        if b.buchungsart == "kaution" {
            continue;
        }

        let objekt_bekannt = objekte_map.contains_key(&b.objekt_id);
        let objekt_bez = objekte_map
            .get(&b.objekt_id)
            .map(|o| o.bezeichnung.clone())
            .unwrap_or_else(|| "Ohne Objekt".to_string());

        let einheit_bez = b
            .einheit_id
            .and_then(|eid| einheiten_map.get(&eid))
            .map(|e| e.bezeichnung.clone())
            .or_else(|| {
                b.vertrag_id
                    .and_then(|vid| vertraege_map.get(&vid))
                    .and_then(|v| einheiten_map.get(&v.einheit_id))
                    .map(|e| e.bezeichnung.clone())
            });

        let ka_info = b.kostenart.as_deref().and_then(kostenart_finden);
        let ka_bezeichnung = ka_info.map(|k| k.bezeichnung.to_string());

        // 1. Prüf-Hinweis: Offene (unbezahlte) Buchungen mit Bezug zum Steuerjahr
        if b.zahlungsstatus != "bezahlt" {
            let ref_datum = b
                .leistungszeitraum_von
                .as_deref()
                .or(b.leistungszeitraum_bis.as_deref())
                .or_else(|| erstellt_am_map.get(&b.id).map(String::as_str));
            if jahr_aus_iso(ref_datum) == Some(jahr) {
                let titel = if b.buchungsart == "ausgabe" {
                    "Offene Ausgabe im Steuerjahr"
                } else {
                    "Offene Buchung im Steuerjahr"
                };
                let aussteller_text = b
                    .aussteller
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Unbekannter Aussteller");
                pruef_hinweise.push(AnlageVPruefHinweis {
                    kategorie: "offene_buchung".to_string(),
                    schweregrad: "warnung".to_string(),
                    titel: titel.to_string(),
                    beschreibung: format!(
                        "{} ({}) ist als „offen“ markiert und zählt nach § 11 EStG noch nicht für {}.",
                        aussteller_text,
                        b.beschreibung.as_deref().unwrap_or("ohne Beschreibung"),
                        jahr
                    ),
                    buchung_id: b.id,
                    objekt_id: b.objekt_id,
                    objekt_bezeichnung: objekt_bez,
                    datum: ref_datum.map(str::to_string),
                    betrag_cent: b.betrag_brutto_cent,
                    beleg_id: b.beleg_id,
                });
            }
            continue;
        }

        // Ab hier nur bezahlte Buchungen
        let Some(ref z_datum) = b.zahlungsdatum else {
            continue;
        };

        // 2. Prüf-Hinweis: 10-Tage-Regel um die Jahreswechsel
        if let Some((_enthalten, text)) = pruefe_zehn_tage_fenster(z_datum, jahr) {
            let aussteller_text = b
                .aussteller
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Buchung");
            pruef_hinweise.push(AnlageVPruefHinweis {
                kategorie: "zehn_tage_regel".to_string(),
                schweregrad: "hinweis".to_string(),
                titel: format!("10-Tage-Regel prüfen ({})", format_datum_deutsch(z_datum)),
                beschreibung: format!("{}: {}", aussteller_text, text),
                buchung_id: b.id,
                objekt_id: b.objekt_id,
                objekt_bezeichnung: objekt_bez.clone(),
                datum: Some(z_datum.clone()),
                betrag_cent: b.betrag_brutto_cent,
                beleg_id: b.beleg_id,
            });
        }

        // Strenges Zufluss-/Abflussprinzip (§ 11 EStG): Zahlungsdatum muss im Kalenderjahr liegen
        if z_datum.as_str() < jahr_start.as_str() || z_datum.as_str() > jahr_ende.as_str() {
            continue;
        }

        if !objekt_bekannt {
            pruef_hinweise.push(AnlageVPruefHinweis {
                kategorie: "fehlendes_objekt".to_string(),
                schweregrad: "warnung".to_string(),
                titel: "Buchung ohne gültiges Objekt".to_string(),
                beschreibung: format!(
                    "{} hat keine gültige Objektzuordnung.",
                    b.aussteller.as_deref().unwrap_or("Buchung")
                ),
                buchung_id: b.id,
                objekt_id: b.objekt_id,
                objekt_bezeichnung: objekt_bez.clone(),
                datum: Some(z_datum.clone()),
                betrag_cent: b.betrag_brutto_cent,
                beleg_id: b.beleg_id,
            });
        }

        // § 35a EStG Lohnanteile ausschließlich bei tatsächlichen Ausgaben sammeln (niemals bei
        // nk_abrechnung_vorjahr, miete_ist oder gutschrift!) und auf den Ausgabenbetrag begrenzen.
        if b.buchungsart == "ausgabe" && b.lohnanteil_35a_cent > 0 {
            let max_35a = b.betrag_brutto_cent.saturating_neg().max(0);
            if b.lohnanteil_35a_cent > max_35a {
                pruef_hinweise.push(AnlageVPruefHinweis {
                    kategorie: "paragraph_35a".to_string(),
                    schweregrad: "warnung".to_string(),
                    titel: "§ 35a-Lohnanteil übersteigt Ausgabenbetrag".to_string(),
                    beschreibung: format!(
                        "{}: Der hinterlegte § 35a-Lohnanteil ({}) überschreitet den Rechnungsbetrag ({}) und wurde auf diesen begrenzt.",
                        b.aussteller.as_deref().unwrap_or("Ausgabe"),
                        format_eur_text(b.lohnanteil_35a_cent),
                        format_eur_text(max_35a),
                    ),
                    buchung_id: b.id,
                    objekt_id: b.objekt_id,
                    objekt_bezeichnung: objekt_bez.clone(),
                    datum: Some(z_datum.clone()),
                    betrag_cent: b.betrag_brutto_cent,
                    beleg_id: b.beleg_id,
                });
            }
            let effektiver_35a = b.lohnanteil_35a_cent.min(max_35a);
            if effektiver_35a > 0 {
                summe_lohnanteil_35a_cent += effektiver_35a;
                *obj_35a_summe.entry(b.objekt_id).or_insert(0) += effektiver_35a;
                paragraph_35a_eintraege.push(AnlageVParagraph35aEintrag {
                    buchung_id: b.id,
                    objekt_id: b.objekt_id,
                    objekt_bezeichnung: objekt_bez.clone(),
                    einheit_bezeichnung: einheit_bez.clone(),
                    zahlungsdatum: z_datum.clone(),
                    aussteller: b.aussteller.clone(),
                    beschreibung: b.beschreibung.clone(),
                    kostenart_bezeichnung: ka_bezeichnung.clone(),
                    betrag_brutto_cent: b.betrag_brutto_cent,
                    lohnanteil_35a_cent: effektiver_35a,
                    beleg_id: b.beleg_id,
                });
            }
        }

        let oe = obj_einnahmen.entry(b.objekt_id).or_default();
        let ow = obj_werbungskosten.entry(b.objekt_id).or_default();

        match b.buchungsart.as_str() {
            "miete_ist" => {
                let stichtag = b
                    .leistungszeitraum_von
                    .as_deref()
                    .unwrap_or(z_datum.as_str());
                let kondition = b
                    .vertrag_id
                    .and_then(|vid| kondition_fuer_buchung(&konditionen_nach_vertrag, vid, stichtag));
                let (kalt_cent, nk_cent) = teile_miete_ist_cent(b.betrag_brutto_cent, kondition);

                if kalt_cent != 0 || nk_cent == 0 {
                    let posten = AnlageVBuchungPosten {
                        buchung_id: b.id,
                        objekt_id: b.objekt_id,
                        objekt_bezeichnung: objekt_bez.clone(),
                        einheit_bezeichnung: einheit_bez.clone(),
                        zahlungsdatum: z_datum.clone(),
                        buchungsart: b.buchungsart.clone(),
                        kostenart: b.kostenart.clone(),
                        kostenart_bezeichnung: ka_bezeichnung.clone(),
                        aussteller: b.aussteller.clone(),
                        beschreibung: b.beschreibung.clone(),
                        betrag_cent: kalt_cent,
                        original_betrag_cent: b.betrag_brutto_cent,
                        beleg_id: b.beleg_id,
                    };
                    gesamt_einnahmen.kaltmieten.push(posten.clone());
                    oe.kaltmieten.push(posten);
                }

                if nk_cent != 0 {
                    let posten = AnlageVBuchungPosten {
                        buchung_id: b.id,
                        objekt_id: b.objekt_id,
                        objekt_bezeichnung: objekt_bez.clone(),
                        einheit_bezeichnung: einheit_bez.clone(),
                        zahlungsdatum: z_datum.clone(),
                        buchungsart: b.buchungsart.clone(),
                        kostenart: b.kostenart.clone(),
                        kostenart_bezeichnung: ka_bezeichnung.clone(),
                        aussteller: b.aussteller.clone(),
                        beschreibung: b.beschreibung.clone(),
                        betrag_cent: nk_cent,
                        original_betrag_cent: b.betrag_brutto_cent,
                        beleg_id: b.beleg_id,
                    };
                    gesamt_einnahmen.nebenkosten_umlagen.push(posten.clone());
                    oe.nebenkosten_umlagen.push(posten);
                }
            }
            "nk_abrechnung_vorjahr" => {
                // Nachzahlungen sind positiv, Erstattungen an Mieter negativ -> mindern Umlagen.
                let posten = AnlageVBuchungPosten {
                    buchung_id: b.id,
                    objekt_id: b.objekt_id,
                    objekt_bezeichnung: objekt_bez.clone(),
                    einheit_bezeichnung: einheit_bez.clone(),
                    zahlungsdatum: z_datum.clone(),
                    buchungsart: b.buchungsart.clone(),
                    kostenart: b.kostenart.clone(),
                    kostenart_bezeichnung: ka_bezeichnung.clone(),
                    aussteller: b.aussteller.clone(),
                    beschreibung: b.beschreibung.clone(),
                    betrag_cent: b.betrag_brutto_cent,
                    original_betrag_cent: b.betrag_brutto_cent,
                    beleg_id: b.beleg_id,
                };
                gesamt_einnahmen.nebenkosten_umlagen.push(posten.clone());
                oe.nebenkosten_umlagen.push(posten);
            }
            "gutschrift" => {
                let posten = AnlageVBuchungPosten {
                    buchung_id: b.id,
                    objekt_id: b.objekt_id,
                    objekt_bezeichnung: objekt_bez.clone(),
                    einheit_bezeichnung: einheit_bez.clone(),
                    zahlungsdatum: z_datum.clone(),
                    buchungsart: b.buchungsart.clone(),
                    kostenart: b.kostenart.clone(),
                    kostenart_bezeichnung: ka_bezeichnung.clone(),
                    aussteller: b.aussteller.clone(),
                    beschreibung: b.beschreibung.clone(),
                    betrag_cent: b.betrag_brutto_cent,
                    original_betrag_cent: b.betrag_brutto_cent,
                    beleg_id: b.beleg_id,
                };
                gesamt_einnahmen.sonstige_einnahmen.push(posten.clone());
                oe.sonstige_einnahmen.push(posten);
            }
            "ausgabe" => {
                if let Some(eid) = b.einheit_id {
                    if einheiten_map
                        .get(&eid)
                        .map_or(false, |e| e.nutzungsart == "eigengenutzt")
                    {
                        pruef_hinweise.push(AnlageVPruefHinweis {
                            kategorie: "eigennutzung_aufteilung".to_string(),
                            schweregrad: "warnung".to_string(),
                            titel: "Ausgabe direkt auf eigengenutzter Einheit".to_string(),
                            beschreibung: format!(
                                "{} ({}) ist direkt einer eigengenutzten Einheit zugeordnet und darf in der Anlage V nicht als Werbungskosten abgezogen werden.",
                                b.aussteller.as_deref().unwrap_or("Ausgabe"),
                                b.beschreibung.as_deref().unwrap_or("ohne Beschreibung"),
                            ),
                            buchung_id: b.id,
                            objekt_id: b.objekt_id,
                            objekt_bezeichnung: objekt_bez.clone(),
                            datum: Some(z_datum.clone()),
                            betrag_cent: b.betrag_brutto_cent,
                            beleg_id: b.beleg_id,
                        });
                    }
                } else {
                    objekte_mit_hausweiten_ausgaben.insert(b.objekt_id);
                }

                // Ausgaben sind in der DB negativ gespeichert; in der Anlage V als positive Werbungskosten ausweisen.
                let wk_betrag_cent = b.betrag_brutto_cent.saturating_neg();
                let posten = AnlageVBuchungPosten {
                    buchung_id: b.id,
                    objekt_id: b.objekt_id,
                    objekt_bezeichnung: objekt_bez.clone(),
                    einheit_bezeichnung: einheit_bez.clone(),
                    zahlungsdatum: z_datum.clone(),
                    buchungsart: b.buchungsart.clone(),
                    kostenart: b.kostenart.clone(),
                    kostenart_bezeichnung: ka_bezeichnung.clone(),
                    aussteller: b.aussteller.clone(),
                    beschreibung: b.beschreibung.clone(),
                    betrag_cent: wk_betrag_cent,
                    original_betrag_cent: b.betrag_brutto_cent,
                    beleg_id: b.beleg_id,
                };

                match ka_info.map(|k| k.anlage_v_gruppe) {
                    Some("Schuldzinsen") => {
                        gesamt_werbungskosten.schuldzinsen.push(posten.clone());
                        ow.schuldzinsen.push(posten);
                    }
                    Some("Erhaltungsaufwand") => {
                        gesamt_werbungskosten.erhaltungsaufwand.push(posten.clone());
                        ow.erhaltungsaufwand.push(posten);
                    }
                    Some("Betriebskosten") => {
                        gesamt_werbungskosten.betriebskosten.push(posten.clone());
                        ow.betriebskosten.push(posten);
                    }
                    Some("Verwaltungskosten") => {
                        gesamt_werbungskosten.verwaltung_sonstige.push(posten.clone());
                        ow.verwaltung_sonstige.push(posten);
                    }
                    _ => {
                        gesamt_werbungskosten.ohne_kostenart.push(posten.clone());
                        ow.ohne_kostenart.push(posten);
                        pruef_hinweise.push(AnlageVPruefHinweis {
                            kategorie: "fehlende_kostenart".to_string(),
                            schweregrad: "warnung".to_string(),
                            titel: "Bezahlte Ausgabe ohne Kostenart".to_string(),
                            beschreibung: format!(
                                "{} ({}) hat keine zugeordnete Kostenart und kann keiner Anlage-V-Zeile fest zugeordnet werden.",
                                b.aussteller.as_deref().unwrap_or("Ausgabe"),
                                b.beschreibung.as_deref().unwrap_or("ohne Beschreibung"),
                            ),
                            buchung_id: b.id,
                            objekt_id: b.objekt_id,
                            objekt_bezeichnung: objekt_bez,
                            datum: Some(z_datum.clone()),
                            betrag_cent: b.betrag_brutto_cent,
                            beleg_id: b.beleg_id,
                        });
                    }
                }
            }
            _ => {}
        }
    }

    let (einnahmen, summe_einnahmen_cent) = baue_einnahmen_positionen(gesamt_einnahmen);
    let (werbungskosten, summe_werbungskosten_cent) =
        baue_werbungskosten_positionen(gesamt_werbungskosten);
    let ergebnis_cent = summe_einnahmen_cent - summe_werbungskosten_cent;

    let mut objekte_auswertung: Vec<AnlageVObjektAuswertung> = Vec::new();
    for o in objekte {
        if objekt_id.map_or(false, |fid| fid != o.id) {
            continue;
        }
        let oe = obj_einnahmen.remove(&o.id).unwrap_or_default();
        let ow = obj_werbungskosten.remove(&o.id).unwrap_or_default();
        let (o_ein, o_sum_ein) = baue_einnahmen_positionen(oe);
        let (o_wk, o_sum_wk) = baue_werbungskosten_positionen(ow);
        let o_35a = obj_35a_summe.get(&o.id).copied().unwrap_or(0);
        objekte_auswertung.push(AnlageVObjektAuswertung {
            objekt_id: o.id,
            objekt_bezeichnung: o.bezeichnung.clone(),
            einnahmen: o_ein,
            summe_einnahmen_cent: o_sum_ein,
            werbungskosten: o_wk,
            summe_werbungskosten_cent: o_sum_wk,
            ergebnis_cent: o_sum_ein - o_sum_wk,
            summe_lohnanteil_35a_cent: o_35a,
        });

        // Hinweis auf anteilige Werbungskosten-Kürzung bei gemischt genutzten Objekten (Eigennutzung + Vermietung)
        if objekte_mit_hausweiten_ausgaben.contains(&o.id) {
            let mut eigen_qm: i64 = 0;
            let mut vermiet_qm: i64 = 0;
            for e in einheiten.iter().filter(|e| e.objekt_id == o.id) {
                let fl = e.wohnflaeche_hundertstel.max(0);
                if e.nutzungsart == "eigengenutzt" {
                    eigen_qm += fl;
                } else {
                    vermiet_qm += fl;
                }
            }
            let gesamt_qm = eigen_qm + vermiet_qm;
            if eigen_qm > 0 && vermiet_qm > 0 && gesamt_qm > 0 {
                let eigen_bp =
                    ((eigen_qm as i128 * 10_000 + gesamt_qm as i128 / 2) / gesamt_qm as i128) as i64;
                pruef_hinweise.push(AnlageVPruefHinweis {
                    kategorie: "eigennutzung_aufteilung".to_string(),
                    schweregrad: "hinweis".to_string(),
                    titel: format!(
                        "{}: Gemischte Nutzung (Eigennutzungsanteil {},{:02} %)",
                        o.bezeichnung,
                        eigen_bp / 100,
                        eigen_bp % 100
                    ),
                    beschreibung: format!(
                        "{} enthält eigengenutzte Wohnfläche ({},{:02} m² von {},{:02} m²). Hausweite Werbungskosten sind in der Steuererklärung entsprechend dem vermieteten Flächenanteil aufzuteilen.",
                        o.bezeichnung,
                        eigen_qm / 100,
                        eigen_qm % 100,
                        gesamt_qm / 100,
                        gesamt_qm % 100,
                    ),
                    buchung_id: 0,
                    objekt_id: o.id,
                    objekt_bezeichnung: o.bezeichnung.clone(),
                    datum: Some(format!("{:04}-12-31", jahr)),
                    betrag_cent: 0,
                    beleg_id: None,
                });
            }
        }
    }

    vorjahres_vollstaendigkeit_pruefen(jahr, objekt_id, &objekte_map, buchungen, &mut pruef_hinweise);

    paragraph_35a_eintraege.sort_by(|a, b| {
        a.objekt_bezeichnung
            .cmp(&b.objekt_bezeichnung)
            .then_with(|| a.zahlungsdatum.cmp(&b.zahlungsdatum))
            .then_with(|| a.buchung_id.cmp(&b.buchung_id))
    });

    pruef_hinweise.sort_by(|a, b| {
        let prio = |s: &str| if s == "warnung" { 0 } else { 1 };
        prio(&a.schweregrad)
            .cmp(&prio(&b.schweregrad))
            .then_with(|| a.datum.cmp(&b.datum))
            .then_with(|| a.buchung_id.cmp(&b.buchung_id))
            .then_with(|| a.titel.cmp(&b.titel))
    });

    AnlageVAuswertung {
        jahr,
        objekt_id,
        verfuegbare_jahre,
        einnahmen,
        summe_einnahmen_cent,
        werbungskosten,
        summe_werbungskosten_cent,
        ergebnis_cent,
        objekte: objekte_auswertung,
        summe_lohnanteil_35a_cent,
        paragraph_35a_eintraege,
        pruef_hinweise,
        afa_hinweis: "Hinweis: Die Gebäude-AfA (Absetzung für Abnutzung) wird nicht automatisch berechnet und ist separat im Steuerprogramm / in ELSTER zu ergänzen. Erhaltene oder zurückgezahlte Kautionen sind erfolgsneutral und bleiben unberücksichtigt.".to_string(),
    }
}

pub fn anlage_v_berechnen_db(
    conn: &Connection,
    jahr: i32,
    objekt_id: Option<i64>,
) -> AppResult<AnlageVAuswertung> {
    if !(1900..=2100).contains(&jahr) {
        return Err(AppError::Validierung(format!(
            "Ungültiges Steuerjahr '{}' (erwartet 1900–2100).",
            jahr
        )));
    }

    let mut stmt_o = conn.prepare(
        "SELECT id, bezeichnung, strasse, plz, ort, notizen,
                baujahr, heizungsart, energieausweis_typ, energiekennwert, energie_gueltig_bis
         FROM objekte ORDER BY bezeichnung, id",
    )?;
    let objekte = stmt_o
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

    let mut stmt_e = conn.prepare(
        "SELECT id, objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel,
                zimmerzahl_zehntel, etage, balkon_terrasse, stellplatz, ausstattung_kurz
         FROM einheiten ORDER BY objekt_id, bezeichnung, id",
    )?;
    let einheiten = stmt_e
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

    let mut stmt_v = conn.prepare(
        "SELECT id, einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
                vertragsbeginn, vertragsende, kaution_soll_cent,
                mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
         FROM vertraege ORDER BY id",
    )?;
    let vertraege = stmt_v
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

    let mut stmt_k = conn.prepare(
        "SELECT id, vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent
         FROM mietkonditionen ORDER BY vertrag_id, gueltig_ab ASC",
    )?;
    let mietkonditionen = stmt_k
        .query_map([], |r| {
            Ok(Mietkondition {
                id: r.get(0)?,
                vertrag_id: r.get(1)?,
                gueltig_ab: r.get(2)?,
                kaltmiete_cent: r.get(3)?,
                nk_vorauszahlung_cent: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut stmt_b = conn.prepare(
        "SELECT id, objekt_id, einheit_id, vertrag_id, beleg_id, bankumsatz_id,
                buchungsart, zahlungsstatus, kostenart, aussteller, empfaenger_iban,
                verwendungszweck, beschreibung, zahlungsdatum,
                leistungszeitraum_von, leistungszeitraum_bis,
                betrag_brutto_cent, lohnanteil_35a_cent,
                substr(erstellt_am, 1, 10)
         FROM buchungen
         ORDER BY COALESCE(zahlungsdatum, leistungszeitraum_von, substr(erstellt_am, 1, 10)) ASC, id ASC",
    )?;

    let mut buchungen = Vec::new();
    let mut erstellt_am_map = HashMap::new();
    let rows = stmt_b.query_map([], |r| {
        let buchung = buchung_aus_zeile(r)?;
        let erstellt: String = r.get(18)?;
        Ok((buchung, erstellt))
    })?;
    for row in rows {
        let (b, erstellt) = row?;
        erstellt_am_map.insert(b.id, erstellt);
        buchungen.push(b);
    }

    let mut auswertung = anlage_v_berechnen_daten(
        jahr,
        objekt_id,
        &objekte,
        &einheiten,
        &vertraege,
        &mietkonditionen,
        &buchungen,
        &erstellt_am_map,
    );

    let bestaetigt_cent = crate::finanzierungen::bestaetigte_jahreszinsen_cent(conn, jahr, objekt_id)?;
    if bestaetigt_cent > 0 {
        let gebucht_cent = auswertung
            .werbungskosten
            .iter()
            .find(|p| p.schluessel == "schuldzinsen")
            .map(|p| p.betrag_cent)
            .unwrap_or(0);
        if bestaetigt_cent != gebucht_cent {
            let objekt_bez =
                crate::finanzierungen::zinsabgleich_objekt_bezeichnung(conn, objekt_id)?;
            auswertung.pruef_hinweise.push(AnlageVPruefHinweis {
                kategorie: "zinsabgleich".to_string(),
                schweregrad: "hinweis".to_string(),
                titel: "Zinsabgleich: Abweichung zu bestätigten Darlehenszinsen".to_string(),
                beschreibung: format!(
                    "Für {} sind laut bestätigten Darlehensständen {} Schuldzinsen hinterlegt, in den Buchungen aber {} als Schuldzinsen verbucht (Differenz: {}).",
                    jahr,
                    format_eur_text(bestaetigt_cent),
                    format_eur_text(gebucht_cent),
                    format_eur_text(bestaetigt_cent - gebucht_cent),
                ),
                buchung_id: 0,
                objekt_id: objekt_id.unwrap_or(0),
                objekt_bezeichnung: objekt_bez,
                datum: Some(format!("{:04}-12-31", jahr)),
                betrag_cent: bestaetigt_cent - gebucht_cent,
                beleg_id: None,
            });
            auswertung.pruef_hinweise.sort_by(|a, b| {
                let prio = |s: &str| if s == "warnung" { 0 } else { 1 };
                prio(&a.schweregrad)
                    .cmp(&prio(&b.schweregrad))
                    .then_with(|| a.datum.cmp(&b.datum))
                    .then_with(|| a.buchung_id.cmp(&b.buchung_id))
                    .then_with(|| a.titel.cmp(&b.titel))
            });
        }
    }

    Ok(auswertung)
}

fn aufloesen_sicherer_beleg_pfad(datenordner: &Path, relativer_pfad: &str) -> AppResult<PathBuf> {
    let bereinigt = relativer_pfad.trim();
    if bereinigt.is_empty() || bereinigt.contains('\\') || bereinigt.contains('\0') {
        return Err(AppError::Validierung(
            "Ungültiger Belegpfad (leer, Backslash oder Nullbyte nicht erlaubt).".into(),
        ));
    }
    let teile: Vec<&str> = bereinigt.split('/').collect();
    let mut ziel = if teile.first().copied() == Some("belege") {
        datenordner.to_path_buf()
    } else {
        datenordner.join("belege")
    };
    for teil in teile {
        if teil.is_empty() || teil == "." || teil == ".." {
            return Err(AppError::Validierung(
                "Pfad-Traversal im Belegpfad abgelehnt.".into(),
            ));
        }
        let mut comps = Path::new(teil).components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(seg)), None) => ziel.push(seg),
            _ => {
                return Err(AppError::Validierung(
                    "Pfad-Traversal im Belegpfad abgelehnt.".into(),
                ));
            }
        }
    }
    Ok(ziel)
}

fn erzeuge_koffer_csv(auswertung: &AnlageVAuswertung) -> String {
    let mut zeilen: Vec<String> = Vec::new();
    let jahr_str = auswertung.jahr.to_string();
    let filter_label = csv_text_sicher(&match auswertung.objekt_id {
        Some(oid) => auswertung
            .objekte
            .iter()
            .find(|o| o.objekt_id == oid)
            .map(|o| o.objekt_bezeichnung.clone())
            .unwrap_or_else(|| format!("Objekt #{}", oid)),
        None => "Alle Objekte".to_string(),
    });

    zeilen.push(csv_zeile(&[
        "Steuerberater-Koffer Anlage V",
        &jahr_str,
        &filter_label,
    ]));
    zeilen.push(String::new());
    zeilen.push(csv_zeile(&[
        "Bereich",
        "Position",
        "Anzahl Buchungen",
        "Betrag (EUR)",
    ]));

    for p in &auswertung.einnahmen {
        let anz = p.anzahl_buchungen.to_string();
        let betrag = format_eur_csv(p.betrag_cent);
        zeilen.push(csv_zeile(&["Einnahmen", &p.bezeichnung, &anz, &betrag]));
    }
    let sum_ein = format_eur_csv(auswertung.summe_einnahmen_cent);
    zeilen.push(csv_zeile(&["Einnahmen", "Summe Einnahmen", "", &sum_ein]));

    for p in &auswertung.werbungskosten {
        let anz = p.anzahl_buchungen.to_string();
        let betrag = format_eur_csv(p.betrag_cent);
        zeilen.push(csv_zeile(&["Werbungskosten", &p.bezeichnung, &anz, &betrag]));
    }
    let sum_wk = format_eur_csv(auswertung.summe_werbungskosten_cent);
    zeilen.push(csv_zeile(&[
        "Werbungskosten",
        "Summe Werbungskosten",
        "",
        &sum_wk,
    ]));

    let ergebnis = format_eur_csv(auswertung.ergebnis_cent);
    zeilen.push(csv_zeile(&[
        "Ergebnis",
        "Einnahmen minus Werbungskosten",
        "",
        &ergebnis,
    ]));

    let lohn_35a = format_eur_csv(auswertung.summe_lohnanteil_35a_cent);
    zeilen.push(csv_zeile(&[
        "§ 35a EStG",
        "Summe begünstigte Lohnanteile",
        &auswertung.paragraph_35a_eintraege.len().to_string(),
        &lohn_35a,
    ]));

    zeilen.push(String::new());
    zeilen.push(csv_zeile(&[
        "Objekt",
        "Einnahmen (EUR)",
        "Werbungskosten (EUR)",
        "Ergebnis (EUR)",
        "Lohnanteil § 35a (EUR)",
    ]));
    for o in &auswertung.objekte {
        let obj_sicher = csv_text_sicher(&o.objekt_bezeichnung);
        let oe = format_eur_csv(o.summe_einnahmen_cent);
        let ow = format_eur_csv(o.summe_werbungskosten_cent);
        let oerg = format_eur_csv(o.ergebnis_cent);
        let o35a = format_eur_csv(o.summe_lohnanteil_35a_cent);
        zeilen.push(csv_zeile(&[
            &obj_sicher,
            &oe,
            &ow,
            &oerg,
            &o35a,
        ]));
    }

    zeilen.push(String::new());
    zeilen.push(csv_zeile(&[
        "Einzelposten",
        "Position",
        "Objekt",
        "Einheit",
        "Zahlungsdatum",
        "Buchungsart",
        "Kostenart",
        "Aussteller",
        "Beschreibung",
        "Betrag (EUR)",
        "Originalbetrag (EUR)",
        "Beleg-ID",
    ]));
    for (bereich, pos_liste) in [
        ("Einnahmen", &auswertung.einnahmen),
        ("Werbungskosten", &auswertung.werbungskosten),
    ] {
        for pos in pos_liste {
            for b in &pos.buchungen {
                let betrag = format_eur_csv(b.betrag_cent);
                let orig = format_eur_csv(b.original_betrag_cent);
                let beleg_str = b.beleg_id.map(|id| id.to_string()).unwrap_or_default();
                let ka_str = csv_text_sicher(
                    b.kostenart_bezeichnung
                        .as_deref()
                        .or(b.kostenart.as_deref())
                        .unwrap_or(""),
                );
                let obj_sicher = csv_text_sicher(&b.objekt_bezeichnung);
                let einh_sicher = csv_text_sicher(b.einheit_bezeichnung.as_deref().unwrap_or(""));
                let ausst_sicher = csv_text_sicher(b.aussteller.as_deref().unwrap_or(""));
                let beschr_sicher = csv_text_sicher(b.beschreibung.as_deref().unwrap_or(""));
                zeilen.push(csv_zeile(&[
                    bereich,
                    &pos.bezeichnung,
                    &obj_sicher,
                    &einh_sicher,
                    &b.zahlungsdatum,
                    &b.buchungsart,
                    &ka_str,
                    &ausst_sicher,
                    &beschr_sicher,
                    &betrag,
                    &orig,
                    &beleg_str,
                ]));
            }
        }
    }

    if !auswertung.paragraph_35a_eintraege.is_empty() {
        zeilen.push(String::new());
        zeilen.push(csv_zeile(&[
            "§ 35a EStG Einzelposten",
            "Objekt",
            "Einheit",
            "Zahlungsdatum",
            "Kostenart",
            "Aussteller",
            "Beschreibung",
            "Bruttobetrag (EUR)",
            "Lohnanteil § 35a (EUR)",
            "Beleg-ID",
        ]));
        for e in &auswertung.paragraph_35a_eintraege {
            let brutto = format_eur_csv(e.betrag_brutto_cent);
            let lohn = format_eur_csv(e.lohnanteil_35a_cent);
            let beleg_str = e.beleg_id.map(|id| id.to_string()).unwrap_or_default();
            let obj_sicher = csv_text_sicher(&e.objekt_bezeichnung);
            let einh_sicher = csv_text_sicher(e.einheit_bezeichnung.as_deref().unwrap_or(""));
            let ka_sicher = csv_text_sicher(e.kostenart_bezeichnung.as_deref().unwrap_or(""));
            let ausst_sicher = csv_text_sicher(e.aussteller.as_deref().unwrap_or(""));
            let beschr_sicher = csv_text_sicher(e.beschreibung.as_deref().unwrap_or(""));
            zeilen.push(csv_zeile(&[
                "§ 35a EStG",
                &obj_sicher,
                &einh_sicher,
                &e.zahlungsdatum,
                &ka_sicher,
                &ausst_sicher,
                &beschr_sicher,
                &brutto,
                &lohn,
                &beleg_str,
            ]));
        }
    }

    format!("\u{FEFF}{}\r\n", zeilen.join("\r\n"))
}

fn erzeuge_koffer_zusammenfassung(
    auswertung: &AnlageVAuswertung,
    anzahl_belege: usize,
    fehlende_belege: &[String],
) -> String {
    let mut out = String::new();
    out.push_str(&format!(
        "Steuerberater-Koffer Anlage V ({})\r\n",
        auswertung.jahr
    ));
    out.push_str("==================================================\r\n\r\n");

    out.push_str("Gesamtübersicht:\r\n");
    out.push_str(&format!(
        "  Summe Einnahmen:      {}\r\n",
        format_eur_text(auswertung.summe_einnahmen_cent)
    ));
    out.push_str(&format!(
        "  Summe Werbungskosten: {}\r\n",
        format_eur_text(auswertung.summe_werbungskosten_cent)
    ));
    out.push_str(&format!(
        "  Ergebnis (Überschuss): {}\r\n",
        format_eur_text(auswertung.ergebnis_cent)
    ));
    out.push_str(&format!(
        "  § 35a EStG Lohnanteil: {} ({} Einträge)\r\n",
        format_eur_text(auswertung.summe_lohnanteil_35a_cent),
        auswertung.paragraph_35a_eintraege.len()
    ));
    out.push_str(&format!(
        "  Exportierte Belege:    {}\r\n\r\n",
        anzahl_belege
    ));

    out.push_str("Aufschlüsselung je Objekt:\r\n");
    if auswertung.objekte.is_empty() {
        out.push_str("  Keine Objekte vorhanden.\r\n\r\n");
    } else {
        for o in &auswertung.objekte {
            out.push_str(&format!("  - {} (ID {}):\r\n", o.objekt_bezeichnung, o.objekt_id));
            out.push_str(&format!(
                "      Einnahmen:      {}\r\n",
                format_eur_text(o.summe_einnahmen_cent)
            ));
            out.push_str(&format!(
                "      Werbungskosten: {}\r\n",
                format_eur_text(o.summe_werbungskosten_cent)
            ));
            out.push_str(&format!(
                "      Ergebnis:       {}\r\n",
                format_eur_text(o.ergebnis_cent)
            ));
            out.push_str(&format!(
                "      § 35a Lohn:     {}\r\n",
                format_eur_text(o.summe_lohnanteil_35a_cent)
            ));
        }
        out.push_str("\r\n");
    }

    out.push_str(&format!(
        "Offene Prüfhinweise ({}):\r\n",
        auswertung.pruef_hinweise.len()
    ));
    if auswertung.pruef_hinweise.is_empty() {
        out.push_str("  Keine offenen Prüfhinweise.\r\n\r\n");
    } else {
        for h in &auswertung.pruef_hinweise {
            let datum = h.datum.as_deref().unwrap_or("-");
            out.push_str(&format!(
                "  - [{}] {} ({}): {}\r\n",
                h.schweregrad.to_uppercase(),
                h.titel,
                datum,
                h.beschreibung
            ));
        }
        out.push_str("\r\n");
    }

    if !fehlende_belege.is_empty() {
        out.push_str(&format!(
            "Fehlende Belegdateien ({}):\r\n",
            fehlende_belege.len()
        ));
        for pfad in fehlende_belege {
            out.push_str(&format!("  - {}\r\n", pfad));
        }
        out.push_str("\r\n");
    }

    out.push_str(&format!("{}\r\n", auswertung.afa_hinweis));
    out
}

fn kanonisiere_mit_existierendem_vorfahren(pfad: &Path) -> PathBuf {
    let mut absolut = if pfad.is_absolute() {
        pfad.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(pfad)
    };
    // Lexikalische Bereinigung von `.` und `..`
    let mut norm = PathBuf::new();
    for comp in absolut.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                let _ = norm.pop();
            }
            andere => norm.push(andere.as_os_str()),
        }
    }
    absolut = norm;

    let mut rest_segmente = Vec::new();
    let mut cursor: &Path = &absolut;
    loop {
        if cursor.exists() {
            if let Ok(mut canon) = fs::canonicalize(cursor) {
                for seg in rest_segmente.into_iter().rev() {
                    canon.push(seg);
                }
                return canon;
            }
            break;
        }
        match (cursor.file_name(), cursor.parent()) {
            (Some(name), Some(parent)) => {
                rest_segmente.push(name.to_os_string());
                cursor = parent;
            }
            _ => break,
        }
    }
    absolut
}

fn pruefe_zielpfad_ausserhalb_datenordner(datenordner: &Path, zielpfad: &Path) -> AppResult<()> {
    if zielpfad.as_os_str().is_empty() {
        return Err(AppError::Validierung(
            "Bitte einen Zielpfad für den Steuerberater-Koffer angeben.".into(),
        ));
    }
    let canon_daten = kanonisiere_mit_existierendem_vorfahren(datenordner);
    let canon_ziel = kanonisiere_mit_existierendem_vorfahren(zielpfad);

    let liegt_innerhalb = if cfg!(windows) {
        let d_low = canon_daten.to_string_lossy().to_ascii_lowercase();
        let z_low = canon_ziel.to_string_lossy().to_ascii_lowercase();
        let d_clean = d_low.trim_end_matches(['\\', '/']);
        z_low == d_clean
            || z_low
                .strip_prefix(d_clean)
                .map_or(false, |rest| rest.starts_with('\\') || rest.starts_with('/'))
    } else {
        canon_ziel.starts_with(&canon_daten)
    };

    if liegt_innerhalb {
        return Err(AppError::Validierung(
            "Der Zielpfad für den Steuerberater-Koffer darf nicht innerhalb des aktiven Enhed-Datenordners liegen."
                .into(),
        ));
    }
    Ok(())
}

struct KofferBelegEintrag {
    beleg_id: i64,
    buchung_id: i64,
    zahlungsdatum: String,
    kostenart: Option<String>,
    buchungsart: String,
    aussteller: Option<String>,
    db_zeile: Option<(String, String, String)>,
}

struct VorbereiteterKofferExport {
    auswertung: AnlageVAuswertung,
    datenordner: PathBuf,
    zielpfad: PathBuf,
    belege: Vec<KofferBelegEintrag>,
}

fn bereite_koffer_export_vor(
    conn: &Connection,
    datenordner: &Path,
    jahr: i32,
    objekt_id: Option<i64>,
    zielpfad: &Path,
) -> AppResult<VorbereiteterKofferExport> {
    pruefe_zielpfad_ausserhalb_datenordner(datenordner, zielpfad)?;
    let auswertung = anlage_v_berechnen_db(conn, jahr, objekt_id)?;

    // Alle eindeutigen beleg_id aus bezahlten Buchungen (ohne Kautionen) sammeln
    let mut eindeutige_belege: BTreeMap<i64, &AnlageVBuchungPosten> = BTreeMap::new();
    for pos in auswertung
        .einnahmen
        .iter()
        .chain(auswertung.werbungskosten.iter())
    {
        for posten in &pos.buchungen {
            if let Some(bid) = posten.beleg_id {
                eindeutige_belege
                    .entry(bid)
                    .and_modify(|bestehend| {
                        if (posten.zahlungsdatum.as_str(), posten.buchung_id)
                            < (bestehend.zahlungsdatum.as_str(), bestehend.buchung_id)
                        {
                            *bestehend = posten;
                        }
                    })
                    .or_insert(posten);
            }
        }
    }

    let mut sortierte_belege: Vec<(i64, &AnlageVBuchungPosten)> =
        eindeutige_belege.into_iter().collect();
    sortierte_belege.sort_by(|(id_a, a), (id_b, b)| {
        a.zahlungsdatum
            .cmp(&b.zahlungsdatum)
            .then_with(|| a.buchung_id.cmp(&b.buchung_id))
            .then_with(|| id_a.cmp(id_b))
    });

    let mut stmt_beleg = conn.prepare(
        "SELECT original_dateiname, relativer_pfad, mime_type
         FROM belege WHERE id = ?1",
    )?;
    let mut belege = Vec::with_capacity(sortierte_belege.len());
    for (beleg_id, posten) in sortierte_belege {
        let db_zeile: Option<(String, String, String)> = stmt_beleg
            .query_row(params![beleg_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
        belege.push(KofferBelegEintrag {
            beleg_id,
            buchung_id: posten.buchung_id,
            zahlungsdatum: posten.zahlungsdatum.clone(),
            kostenart: posten.kostenart.clone(),
            buchungsart: posten.buchungsart.clone(),
            aussteller: posten.aussteller.clone(),
            db_zeile,
        });
    }

    Ok(VorbereiteterKofferExport {
        auswertung,
        datenordner: datenordner.to_path_buf(),
        zielpfad: zielpfad.to_path_buf(),
        belege,
    })
}

fn schreibe_koffer_zip(plan: VorbereiteterKofferExport) -> AppResult<AnlageVKofferErgebnis> {
    let jahr = plan.auswertung.jahr;
    let zielpfad = &plan.zielpfad;
    let parent = zielpfad
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;

    let tmp_name = format!(
        ".enhed_koffer_tmp_{}_{}.zip",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let tmp_pfad = parent.join(tmp_name);

    let write_res: AppResult<(usize, Vec<String>)> = (|| {
        let zip_file = fs::File::create(&tmp_pfad)?;
        let mut zip = ZipWriter::new(zip_file);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        let csv_name = format!("00_Uebersicht_AnlageV_{}.csv", jahr);
        zip.start_file(&csv_name, options)
            .map_err(|e| AppError::Intern(format!("ZIP-Schreibfehler: {}", e)))?;
        let csv_inhalt = erzeuge_koffer_csv(&plan.auswertung);
        zip.write_all(csv_inhalt.as_bytes())?;

        let mut anzahl_belege: usize = 0;
        let mut fehlende_belege: Vec<String> = Vec::new();

        for eintrag in &plan.belege {
            let Some((ref original_dateiname, ref relativer_pfad, ref mime_type)) =
                eintrag.db_zeile
            else {
                fehlende_belege.push(format!(
                    "Beleg #{} (Buchung #{}, nicht in Datenbank)",
                    eintrag.beleg_id, eintrag.buchung_id
                ));
                continue;
            };

            let voll_pfad = match aufloesen_sicherer_beleg_pfad(&plan.datenordner, relativer_pfad) {
                Ok(p) if p.is_file() => p,
                _ => {
                    fehlende_belege.push(relativer_pfad.clone());
                    continue;
                }
            };

            let mut beleg_file = match fs::File::open(&voll_pfad) {
                Ok(f) => f,
                Err(_) => {
                    fehlende_belege.push(relativer_pfad.clone());
                    continue;
                }
            };

            anzahl_belege += 1;
            let ka_raw = eintrag
                .kostenart
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(eintrag.buchungsart.as_str());
            let ka_slug = normalisiere_ascii_slug(ka_raw);
            let datum_slug = normalisiere_ascii_slug(&eintrag.zahlungsdatum);
            let aussteller_slug =
                normalisiere_ascii_slug(eintrag.aussteller.as_deref().unwrap_or("unbekannt"));
            let ext = endung_normalisieren(original_dateiname, mime_type);
            let zip_eintrag = format!(
                "belege/{:02}_{}_{}_{}.{}",
                anzahl_belege, ka_slug, datum_slug, aussteller_slug, ext
            );

            zip.start_file(&zip_eintrag, options)
                .map_err(|e| AppError::Intern(format!("ZIP-Eintrag fehlgeschlagen: {}", e)))?;
            std::io::copy(&mut beleg_file, &mut zip)?;
        }

        let txt_name = format!("00_Zusammenfassung_{}.txt", jahr);
        zip.start_file(&txt_name, options)
            .map_err(|e| AppError::Intern(format!("ZIP-Schreibfehler: {}", e)))?;
        let txt_inhalt =
            erzeuge_koffer_zusammenfassung(&plan.auswertung, anzahl_belege, &fehlende_belege);
        zip.write_all(txt_inhalt.as_bytes())?;

        zip.finish()
            .map_err(|e| AppError::Intern(format!("ZIP-Abschluss fehlgeschlagen: {}", e)))?;

        Ok((anzahl_belege, fehlende_belege))
    })();

    let (anzahl_belege, fehlende_belege) = match write_res {
        Ok(res) => res,
        Err(err) => {
            let _ = fs::remove_file(&tmp_pfad);
            return Err(err);
        }
    };

    if let Err(rename_err) = fs::rename(&tmp_pfad, zielpfad) {
        if fs::copy(&tmp_pfad, zielpfad).is_err() {
            let _ = fs::remove_file(&tmp_pfad);
            return Err(AppError::from(rename_err));
        }
        let _ = fs::remove_file(&tmp_pfad);
    }

    let groesse_bytes = fs::metadata(zielpfad)?.len();
    Ok(AnlageVKofferErgebnis {
        ziel_pfad: zielpfad.to_string_lossy().to_string(),
        anzahl_belege,
        fehlende_belege,
        groesse_bytes,
    })
}

pub fn anlage_v_koffer_exportieren_db(
    conn: &Connection,
    datenordner: &Path,
    jahr: i32,
    objekt_id: Option<i64>,
    zielpfad: &Path,
) -> AppResult<AnlageVKofferErgebnis> {
    let plan = bereite_koffer_export_vor(conn, datenordner, jahr, objekt_id, zielpfad)?;
    schreibe_koffer_zip(plan)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn anlage_v_koffer_exportieren(
    state: tauri::State<'_, crate::db::AppState>,
    jahr: i32,
    objekt_id: Option<i64>,
    zielpfad: String,
) -> AppResult<AnlageVKofferErgebnis> {
    let bereinigt = zielpfad.trim().to_string();
    if bereinigt.is_empty() {
        return Err(AppError::Validierung(
            "Bitte einen Zielpfad für den Steuerberater-Koffer angeben.".into(),
        ));
    }
    let datenordner = state.datenordner()?;
    let plan = state.with_conn(|conn| {
        bereite_koffer_export_vor(conn, &datenordner, jahr, objekt_id, Path::new(&bereinigt))
    })?;
    tauri::async_runtime::spawn_blocking(move || schreibe_koffer_zip(plan))
        .await
        .map_err(|e| AppError::Intern(format!("Hintergrund-ZIP-Export fehlgeschlagen: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use tempfile::tempdir;

    fn test_objekt(id: i64, name: &str) -> Objekt {
        Objekt {
            id,
            bezeichnung: name.to_string(),
            strasse: "Musterstraße 1".to_string(),
            plz: "10115".to_string(),
            ort: "Berlin".to_string(),
            notizen: None,
            baujahr: None,
            heizungsart: None,
            energieausweis_typ: None,
            energiekennwert: None,
            energie_gueltig_bis: None,
        }
    }

    fn test_einheit(id: i64, objekt_id: i64, name: &str) -> Einheit {
        Einheit {
            id,
            objekt_id,
            bezeichnung: name.to_string(),
            nutzungsart: "vermietet".to_string(),
            wohnflaeche_hundertstel: 6000,
            zimmerzahl_zehntel: None,
            etage: None,
            balkon_terrasse: None,
            stellplatz: None,
            ausstattung_kurz: None,
        }
    }

    fn test_vertrag(id: i64, einheit_id: i64, mieter: &str) -> Vertrag {
        Vertrag {
            id,
            einheit_id,
            mietername: mieter.to_string(),
            mitmieter: None,
            kontaktdaten: None,
            mieter_iban: None,
            vertragsbeginn: "2024-01-01".to_string(),
            vertragsende: None,
            kaution_soll_cent: 200000,
            mietkonto_ab: "2024-01-01".to_string(),
            startsaldo_cent: 0,
            kaution_erhalten_cent: 0,
        }
    }

    fn test_buchung(
        id: i64,
        objekt_id: i64,
        buchungsart: &str,
        zahlungsstatus: &str,
        zahlungsdatum: Option<&str>,
        betrag_brutto_cent: i64,
    ) -> Buchung {
        Buchung {
            id,
            objekt_id,
            einheit_id: None,
            vertrag_id: None,
            beleg_id: None,
            bankumsatz_id: None,
            buchungsart: buchungsart.to_string(),
            zahlungsstatus: zahlungsstatus.to_string(),
            kostenart: None,
            aussteller: Some(format!("Aussteller {}", id)),
            empfaenger_iban: None,
            verwendungszweck: None,
            beschreibung: Some(format!("Buchung {}", id)),
            zahlungsdatum: zahlungsdatum.map(str::to_string),
            leistungszeitraum_von: None,
            leistungszeitraum_bis: None,
            betrag_brutto_cent,
            lohnanteil_35a_cent: 0,
        }
    }

    #[test]
    fn zufluss_abfluss_prinzip_und_offene_buchungen() {
        let objekte = vec![test_objekt(1, "Haus A")];
        let mut b_vorjahr = test_buchung(1, 1, "ausgabe", "bezahlt", Some("2025-12-15"), -50000);
        b_vorjahr.kostenart = Some("instandhaltung".into());
        b_vorjahr.leistungszeitraum_von = Some("2026-01-01".into());

        let mut b_steuerjahr = test_buchung(2, 1, "ausgabe", "bezahlt", Some("2026-05-10"), -12345);
        b_steuerjahr.kostenart = Some("instandhaltung".into());

        let mut b_folgejahr = test_buchung(3, 1, "ausgabe", "bezahlt", Some("2027-01-20"), -40000);
        b_folgejahr.kostenart = Some("instandhaltung".into());
        b_folgejahr.leistungszeitraum_von = Some("2026-12-01".into());

        let mut b_offen = test_buchung(4, 1, "ausgabe", "offen", None, -80000);
        b_offen.kostenart = Some("grundsteuer".into());
        b_offen.leistungszeitraum_von = Some("2026-11-01".into());

        let erg = anlage_v_berechnen_daten(
            2026,
            None,
            &objekte,
            &[],
            &[],
            &[],
            &[b_vorjahr, b_steuerjahr, b_folgejahr, b_offen],
            &HashMap::new(),
        );

        assert_eq!(erg.summe_einnahmen_cent, 0);
        assert_eq!(erg.summe_werbungskosten_cent, 12345);
        assert_eq!(erg.ergebnis_cent, -12345);
        assert!(erg
            .pruef_hinweise
            .iter()
            .any(|h| h.kategorie == "offene_buchung" && h.buchung_id == 4));
    }

    #[test]
    fn kautionen_werden_komplett_ausgeschlossen() {
        let objekte = vec![test_objekt(1, "Haus A")];
        let mut b_kaution_ein =
            test_buchung(1, 1, "kaution", "bezahlt", Some("2026-02-01"), 240000);
        b_kaution_ein.lohnanteil_35a_cent = 5000;
        let b_kaution_aus =
            test_buchung(2, 1, "kaution", "bezahlt", Some("2026-12-29"), -120000);
        let b_kaution_offen = test_buchung(3, 1, "kaution", "offen", None, 100000);

        let erg = anlage_v_berechnen_daten(
            2026,
            None,
            &objekte,
            &[],
            &[],
            &[],
            &[b_kaution_ein, b_kaution_aus, b_kaution_offen],
            &HashMap::new(),
        );

        assert_eq!(erg.summe_einnahmen_cent, 0);
        assert_eq!(erg.summe_werbungskosten_cent, 0);
        assert_eq!(erg.ergebnis_cent, 0);
        assert_eq!(erg.summe_lohnanteil_35a_cent, 0);
        assert!(erg.pruef_hinweise.is_empty());
    }

    #[test]
    fn gutschriften_und_negative_nk_erstattungen() {
        let objekte = vec![test_objekt(1, "Haus A")];
        let b_gutschrift =
            test_buchung(1, 1, "gutschrift", "bezahlt", Some("2026-04-12"), 34567);
        let b_nk_nachzahlung = test_buchung(
            2,
            1,
            "nk_abrechnung_vorjahr",
            "bezahlt",
            Some("2026-06-01"),
            20000,
        );
        let b_nk_erstattung = test_buchung(
            3,
            1,
            "nk_abrechnung_vorjahr",
            "bezahlt",
            Some("2026-06-15"),
            -7550,
        );

        let erg = anlage_v_berechnen_daten(
            2026,
            None,
            &objekte,
            &[],
            &[],
            &[],
            &[b_gutschrift, b_nk_nachzahlung, b_nk_erstattung],
            &HashMap::new(),
        );

        let nk_pos = erg
            .einnahmen
            .iter()
            .find(|p| p.schluessel == "nebenkosten_umlagen")
            .unwrap();
        let sonst_pos = erg
            .einnahmen
            .iter()
            .find(|p| p.schluessel == "sonstige_einnahmen")
            .unwrap();

        assert_eq!(nk_pos.betrag_cent, 12450);
        assert_eq!(sonst_pos.betrag_cent, 34567);
        assert_eq!(erg.summe_einnahmen_cent, 47017);
        assert_eq!(erg.ergebnis_cent, 47017);
    }

    #[test]
    fn zehn_tage_regel_hinweise() {
        let objekte = vec![test_objekt(1, "Haus A")];
        let mut b_vorjahr_ende =
            test_buchung(1, 1, "miete_ist", "bezahlt", Some("2025-12-28"), 80000);
        b_vorjahr_ende.aussteller = Some("Miete Jan vorab".into());

        let mut b_jan_anfang =
            test_buchung(2, 1, "ausgabe", "bezahlt", Some("2026-01-03"), -24500);
        b_jan_anfang.kostenart = Some("grundsteuer".into());

        let mut b_dez_ende =
            test_buchung(3, 1, "miete_ist", "bezahlt", Some("2026-12-30"), 80000);
        b_dez_ende.aussteller = Some("Miete Jan".into());

        let mut b_folgejahr_anfang =
            test_buchung(4, 1, "miete_ist", "bezahlt", Some("2027-01-05"), 80000);
        b_folgejahr_anfang.aussteller = Some("Miete Dez spät".into());

        let erg = anlage_v_berechnen_daten(
            2026,
            None,
            &objekte,
            &[],
            &[],
            &[],
            &[b_vorjahr_ende, b_jan_anfang, b_dez_ende, b_folgejahr_anfang],
            &HashMap::new(),
        );

        let zehn_tage: Vec<&AnlageVPruefHinweis> = erg
            .pruef_hinweise
            .iter()
            .filter(|h| h.kategorie == "zehn_tage_regel")
            .collect();
        assert_eq!(zehn_tage.len(), 4);
        assert_eq!(erg.summe_einnahmen_cent, 80000);
        assert_eq!(erg.summe_werbungskosten_cent, 24500);
    }

    #[test]
    fn kostenarten_mapping_mietsplit_und_paragraph_35a() {
        let dir = tempdir().unwrap();
        let (conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        let objekte = vec![test_objekt(1, "Haus Nord"), test_objekt(2, "Haus Süd")];
        let einheiten = vec![test_einheit(10, 1, "EG links")];
        let vertraege = vec![test_vertrag(20, 10, "Max Mustermann")];
        let konditionen = vec![Mietkondition {
            id: 1,
            vertrag_id: 20,
            gueltig_ab: "2024-01-01".to_string(),
            kaltmiete_cent: 80000,
            nk_vorauszahlung_cent: 20000,
        }];

        // Exakte Miete (1000,00 € -> 800,00 € Kalt + 200,00 € NK)
        let mut b1 = test_buchung(1, 1, "miete_ist", "bezahlt", Some("2026-02-03"), 100000);
        b1.einheit_id = Some(10);
        b1.vertrag_id = Some(20);
        b1.leistungszeitraum_von = Some("2026-02-01".into());

        // Teilzahlung (500,03 € -> proportional 400,02 € Kalt + 100,01 € NK, exakte Cent-Summe!)
        let mut b2 = test_buchung(2, 1, "miete_ist", "bezahlt", Some("2026-03-03"), 50003);
        b2.einheit_id = Some(10);
        b2.vertrag_id = Some(20);
        b2.leistungszeitraum_von = Some("2026-03-01".into());

        // Alle 4 Werbungskosten-Gruppen + § 35a
        let mut w_zins = test_buchung(3, 1, "ausgabe", "bezahlt", Some("2026-03-15"), -31000);
        w_zins.kostenart = Some("schuldzinsen".into());

        let mut w_erhalt = test_buchung(4, 1, "ausgabe", "bezahlt", Some("2026-04-20"), -45000);
        w_erhalt.kostenart = Some("instandhaltung".into());
        w_erhalt.lohnanteil_35a_cent = 28000;

        let mut w_betr = test_buchung(5, 1, "ausgabe", "bezahlt", Some("2026-05-05"), -19500);
        w_betr.kostenart = Some("schornsteinfeger".into());
        w_betr.lohnanteil_35a_cent = 19500;

        let mut w_verw = test_buchung(6, 1, "ausgabe", "bezahlt", Some("2026-06-01"), -4900);
        w_verw.kostenart = Some("verwaltung".into());

        let w_ohne_ka = test_buchung(7, 1, "ausgabe", "bezahlt", Some("2026-07-01"), -2500);

        // Buchung auf zweitem Objekt (muss beim Objektfilter auf Objekt 1 herausfallen)
        let mut w_obj2 = test_buchung(8, 2, "ausgabe", "bezahlt", Some("2026-08-01"), -99900);
        w_obj2.kostenart = Some("grundsteuer".into());
        w_obj2.lohnanteil_35a_cent = 10000;

        let buchungen = vec![b1, b2, w_zins, w_erhalt, w_betr, w_verw, w_ohne_ka, w_obj2];

        let erg_alle = anlage_v_berechnen_daten(
            2026,
            None,
            &objekte,
            &einheiten,
            &vertraege,
            &konditionen,
            &buchungen,
            &HashMap::new(),
        );
        assert_eq!(erg_alle.summe_einnahmen_cent, 150003);
        assert_eq!(
            erg_alle.summe_werbungskosten_cent,
            31000 + 45000 + 19500 + 4900 + 2500 + 99900
        );
        assert_eq!(erg_alle.summe_lohnanteil_35a_cent, 28000 + 19500 + 10000);
        assert_eq!(erg_alle.objekte.len(), 2);

        let erg_obj1 = anlage_v_berechnen_daten(
            2026,
            Some(1),
            &objekte,
            &einheiten,
            &vertraege,
            &konditionen,
            &buchungen,
            &HashMap::new(),
        );
        let kalt_pos = erg_obj1
            .einnahmen
            .iter()
            .find(|p| p.schluessel == "kaltmieten")
            .unwrap();
        let nk_pos = erg_obj1
            .einnahmen
            .iter()
            .find(|p| p.schluessel == "nebenkosten_umlagen")
            .unwrap();
        assert_eq!(kalt_pos.betrag_cent + nk_pos.betrag_cent, 150003);
        assert_eq!(kalt_pos.betrag_cent, 80000 + 40002);
        assert_eq!(nk_pos.betrag_cent, 20000 + 10001);
        assert_eq!(erg_obj1.summe_werbungskosten_cent, 31000 + 45000 + 19500 + 4900 + 2500);
        assert_eq!(erg_obj1.ergebnis_cent, 150003 - 102900);
        assert_eq!(erg_obj1.summe_lohnanteil_35a_cent, 47500);
        assert!(erg_obj1
            .pruef_hinweise
            .iter()
            .any(|h| h.kategorie == "fehlende_kostenart" && h.buchung_id == 7));

        // DB-Wrapper smoke test auf leerer migrierter DB
        let erg_db = anlage_v_berechnen_db(&conn, 2026, None).unwrap();
        assert_eq!(erg_db.summe_einnahmen_cent, 0);
        assert_eq!(erg_db.summe_werbungskosten_cent, 0);
    }

    #[test]
    fn vorjahres_vollstaendigkeit_erkennt_fehlende_und_unvollstaendige_kostenarten() {
        let objekte = vec![test_objekt(1, "Haus A"), test_objekt(2, "Haus B")];

        // Vorjahr 2025:
        // - Haus A: Versicherung 1x (fehlt 2026 komplett -> vorjahr_fehlend)
        // - Haus A: Grundsteuer 4x (2026 nur 2x -> vorjahr_unvollstaendig)
        // - Haus A: Instandhaltung 2x (2026 0x -> muss ignoriert werden!)
        // - Haus B: Müll 1x (bei Filter Some(1) ignorieren!)
        let mut vj_vers = test_buchung(1, 1, "ausgabe", "bezahlt", Some("2025-02-01"), -42000);
        vj_vers.kostenart = Some("versicherung".into());

        let mut vj_gs1 = test_buchung(2, 1, "ausgabe", "bezahlt", Some("2025-02-15"), -15000);
        vj_gs1.kostenart = Some("grundsteuer".into());
        let mut vj_gs2 = test_buchung(3, 1, "ausgabe", "bezahlt", Some("2025-05-15"), -15000);
        vj_gs2.kostenart = Some("grundsteuer".into());
        let mut vj_gs3 = test_buchung(4, 1, "ausgabe", "bezahlt", Some("2025-08-15"), -15000);
        vj_gs3.kostenart = Some("grundsteuer".into());
        let mut vj_gs4 = test_buchung(5, 1, "ausgabe", "bezahlt", Some("2025-11-15"), -15000);
        vj_gs4.kostenart = Some("grundsteuer".into());

        let mut vj_inst1 = test_buchung(6, 1, "ausgabe", "bezahlt", Some("2025-04-01"), -50000);
        vj_inst1.kostenart = Some("instandhaltung".into());
        let mut vj_inst2 = test_buchung(7, 1, "ausgabe", "bezahlt", Some("2025-09-01"), -30000);
        vj_inst2.kostenart = Some("instandhaltung".into());

        let mut vj_obj2 = test_buchung(8, 2, "ausgabe", "bezahlt", Some("2025-06-01"), -20000);
        vj_obj2.kostenart = Some("muell_strassenreinigung".into());

        // Aktuelles Jahr 2026: nur 2 von 4 Grundsteuer-Zahlungen auf Haus A
        let mut akt_gs1 = test_buchung(9, 1, "ausgabe", "bezahlt", Some("2026-02-15"), -15000);
        akt_gs1.kostenart = Some("grundsteuer".into());
        let mut akt_gs2 = test_buchung(10, 1, "ausgabe", "bezahlt", Some("2026-05-15"), -15000);
        akt_gs2.kostenart = Some("grundsteuer".into());

        let erg = anlage_v_berechnen_daten(
            2026,
            Some(1),
            &objekte,
            &[],
            &[],
            &[],
            &[
                vj_vers, vj_gs1, vj_gs2, vj_gs3, vj_gs4, vj_inst1, vj_inst2, vj_obj2, akt_gs1,
                akt_gs2,
            ],
            &HashMap::new(),
        );

        let fehlend: Vec<&AnlageVPruefHinweis> = erg
            .pruef_hinweise
            .iter()
            .filter(|h| h.kategorie == "vorjahr_fehlend")
            .collect();
        assert_eq!(fehlend.len(), 1);
        assert_eq!(fehlend[0].schweregrad, "hinweis");
        assert_eq!(fehlend[0].buchung_id, 0);
        assert_eq!(fehlend[0].beleg_id, None);
        assert_eq!(fehlend[0].datum.as_deref(), Some("2026-12-31"));
        assert_eq!(
            fehlend[0].titel,
            "Haus A: Gebäude- & Haftpflichtversicherung fehlt bisher für 2026"
        );
        assert!(fehlend[0].beschreibung.contains("1×"));

        let unvollst: Vec<&AnlageVPruefHinweis> = erg
            .pruef_hinweise
            .iter()
            .filter(|h| h.kategorie == "vorjahr_unvollstaendig")
            .collect();
        assert_eq!(unvollst.len(), 1);
        assert_eq!(unvollst[0].schweregrad, "hinweis");
        assert_eq!(unvollst[0].buchung_id, 0);
        assert_eq!(unvollst[0].beleg_id, None);
        assert_eq!(unvollst[0].titel, "Haus A: Grundsteuer (2 von 4 Zahlungen)");
        assert!(unvollst[0].beschreibung.contains("2 von 4"));
    }

    #[test]
    fn steuerberater_koffer_zip_export_nummerierung_und_fehlende_belege() {
        use crate::beleg_archiv::beleg_und_buchungen_speichern;
        use crate::models::{BelegArchivBuchungInput, BelegUndBuchungenSpeichernInput};
        use std::io::Read;
        use zip::ZipArchive;

        let dir = tempdir().unwrap();
        let bestand_dir = dir.path().join("bestand");
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(&bestand_dir).unwrap();

        conn.execute(
            "INSERT INTO objekte (bezeichnung, strasse, plz, ort)
             VALUES ('Lindenstraße 14', 'Lindenstraße 14', '10115', 'Berlin')",
            [],
        )
        .unwrap();
        let oid = conn.last_insert_rowid();

        let quell_pdf = dir.path().join("rechnung_allianz.pdf");
        fs::write(&quell_pdf, b"%PDF-1.4 Versicherung 2026").unwrap();
        let quell_png = dir.path().join("grundsteuer.png");
        fs::write(&quell_png, b"\x89PNG\r\n\x1a\nGrundsteuer").unwrap();
        let quell_fehlend = dir.path().join("fehlend.pdf");
        fs::write(&quell_fehlend, b"%PDF-1.4 Wird geloescht").unwrap();
        let quell_kaution = dir.path().join("kaution.pdf");
        fs::write(&quell_kaution, b"%PDF-1.4 Kaution darf nicht rein").unwrap();

        // Beleg 1: Versicherung (bezahlt, späteres Datum -> muss 02_ werden!)
        let b1 = beleg_und_buchungen_speichern(
            &mut conn,
            &bestand_dir,
            &BelegUndBuchungenSpeichernInput {
                quell_pfad: Some(quell_pdf.to_string_lossy().to_string()),
                datei_base64: None,
                original_dateiname: "Allianz.pdf".into(),
                mime_type: "application/pdf".into(),
                belegdatum: Some("2026-05-10".into()),
                objekt_id: oid,
                aussteller: "Allianz Versicherung AG".into(),
                gesamtbetrag_cent: -48_000,
                buchungen: vec![BelegArchivBuchungInput {
                    objekt_id: oid,
                    einheit_id: None,
                    vertrag_id: None,
                    buchungsart: "ausgabe".into(),
                    zahlungsstatus: "bezahlt".into(),
                    kostenart: Some("versicherung".into()),
                    aussteller: Some("Allianz Versicherung AG".into()),
                    empfaenger_iban: None,
                    verwendungszweck: None,
                    beschreibung: Some("Gebäudeversicherung".into()),
                    zahlungsdatum: Some("2026-05-10".into()),
                    leistungszeitraum_von: Some("2026-01-01".into()),
                    leistungszeitraum_bis: Some("2026-12-31".into()),
                    betrag_brutto_cent: -48_000,
                    lohnanteil_35a_cent: 0,
                }],
            },
        )
        .unwrap();

        // Beleg 2: Grundsteuer mit Aufsplittung -> selbe beleg_id nur 1x exportieren, früheres Datum -> 01_!
        let _b2 = beleg_und_buchungen_speichern(
            &mut conn,
            &bestand_dir,
            &BelegUndBuchungenSpeichernInput {
                quell_pfad: Some(quell_png.to_string_lossy().to_string()),
                datei_base64: None,
                original_dateiname: "Bescheid.png".into(),
                mime_type: "image/png".into(),
                belegdatum: Some("2026-02-15".into()),
                objekt_id: oid,
                aussteller: "Stadt Berlin".into(),
                gesamtbetrag_cent: -30_000,
                buchungen: vec![
                    BelegArchivBuchungInput {
                        objekt_id: oid,
                        einheit_id: None,
                        vertrag_id: None,
                        buchungsart: "ausgabe".into(),
                        zahlungsstatus: "bezahlt".into(),
                        kostenart: Some("grundsteuer".into()),
                        aussteller: Some("Stadt Berlin".into()),
                        empfaenger_iban: None,
                        verwendungszweck: None,
                        beschreibung: Some("Grundsteuer Q1".into()),
                        zahlungsdatum: Some("2026-02-15".into()),
                        leistungszeitraum_von: None,
                        leistungszeitraum_bis: None,
                        betrag_brutto_cent: -20_000,
                        lohnanteil_35a_cent: 0,
                    },
                    BelegArchivBuchungInput {
                        objekt_id: oid,
                        einheit_id: None,
                        vertrag_id: None,
                        buchungsart: "ausgabe".into(),
                        zahlungsstatus: "bezahlt".into(),
                        kostenart: Some("wasser_abwasser".into()),
                        aussteller: Some("Stadt Berlin".into()),
                        empfaenger_iban: None,
                        verwendungszweck: None,
                        beschreibung: Some("Niederschlagswasser".into()),
                        zahlungsdatum: Some("2026-02-15".into()),
                        leistungszeitraum_von: None,
                        leistungszeitraum_bis: None,
                        betrag_brutto_cent: -10_000,
                        lohnanteil_35a_cent: 0,
                    },
                ],
            },
        )
        .unwrap();

        // Beleg 3: Datei auf Platte entfernen -> darf nicht abstürzen, sondern landet in fehlende_belege
        let b3 = beleg_und_buchungen_speichern(
            &mut conn,
            &bestand_dir,
            &BelegUndBuchungenSpeichernInput {
                quell_pfad: Some(quell_fehlend.to_string_lossy().to_string()),
                datei_base64: None,
                original_dateiname: "Schornstein.pdf".into(),
                mime_type: "application/pdf".into(),
                belegdatum: Some("2026-06-01".into()),
                objekt_id: oid,
                aussteller: "Kaminkehrer Meier".into(),
                gesamtbetrag_cent: -12_000,
                buchungen: vec![BelegArchivBuchungInput {
                    objekt_id: oid,
                    einheit_id: None,
                    vertrag_id: None,
                    buchungsart: "ausgabe".into(),
                    zahlungsstatus: "bezahlt".into(),
                    kostenart: Some("schornsteinfeger".into()),
                    aussteller: Some("Kaminkehrer Meier".into()),
                    empfaenger_iban: None,
                    verwendungszweck: None,
                    beschreibung: Some("Kehrung".into()),
                    zahlungsdatum: Some("2026-06-01".into()),
                    leistungszeitraum_von: None,
                    leistungszeitraum_bis: None,
                    betrag_brutto_cent: -12_000,
                    lohnanteil_35a_cent: 10_000,
                }],
            },
        )
        .unwrap();
        crate::beleg_archiv::datei_sicher_entfernen(&bestand_dir.join(&b3.beleg.relativer_pfad));

        // Beleg 4: Kaution (bezahlt) -> darf NICHT im Koffer landen!
        let _b4_kaution = beleg_und_buchungen_speichern(
            &mut conn,
            &bestand_dir,
            &BelegUndBuchungenSpeichernInput {
                quell_pfad: Some(quell_kaution.to_string_lossy().to_string()),
                datei_base64: None,
                original_dateiname: "Kaution.pdf".into(),
                mime_type: "application/pdf".into(),
                belegdatum: Some("2026-01-15".into()),
                objekt_id: oid,
                aussteller: "Mieter Kaution".into(),
                gesamtbetrag_cent: 150_000,
                buchungen: vec![BelegArchivBuchungInput {
                    objekt_id: oid,
                    einheit_id: None,
                    vertrag_id: None,
                    buchungsart: "kaution".into(),
                    zahlungsstatus: "bezahlt".into(),
                    kostenart: None,
                    aussteller: Some("Mieter Kaution".into()),
                    empfaenger_iban: None,
                    verwendungszweck: None,
                    beschreibung: Some("Kaution".into()),
                    zahlungsdatum: Some("2026-01-15".into()),
                    leistungszeitraum_von: None,
                    leistungszeitraum_bis: None,
                    betrag_brutto_cent: 150_000,
                    lohnanteil_35a_cent: 0,
                }],
            },
        )
        .unwrap();

        let _ = b1;
        // Zielpfad innerhalb des Datenordners muss abgelehnt werden!
        assert!(anlage_v_koffer_exportieren_db(
            &conn,
            &bestand_dir,
            2026,
            Some(oid),
            &bestand_dir.join("export").join("unerlaubt.zip")
        )
        .is_err());

        let zip_pfad = dir.path().join("export").join("koffer_2026.zip");
        let erg =
            anlage_v_koffer_exportieren_db(&conn, &bestand_dir, 2026, Some(oid), &zip_pfad).unwrap();

        assert_eq!(erg.anzahl_belege, 2);
        assert_eq!(erg.fehlende_belege, vec![b3.beleg.relativer_pfad.clone()]);
        assert!(erg.groesse_bytes > 0);
        assert!(zip_pfad.is_file());

        let f = fs::File::open(&zip_pfad).unwrap();
        let mut archive = ZipArchive::new(f).unwrap();
        let mut namen: Vec<String> = (0..archive.len())
            .map(|i| archive.by_index(i).unwrap().name().to_string())
            .collect();
        namen.sort();

        assert_eq!(
            namen,
            vec![
                "00_Uebersicht_AnlageV_2026.csv".to_string(),
                "00_Zusammenfassung_2026.txt".to_string(),
                "belege/01_grundsteuer_2026-02-15_stadt-berlin.png".to_string(),
                "belege/02_versicherung_2026-05-10_allianz-versicherung-ag.pdf".to_string(),
            ]
        );

        let mut csv_text = String::new();
        archive
            .by_name("00_Uebersicht_AnlageV_2026.csv")
            .unwrap()
            .read_to_string(&mut csv_text)
            .unwrap();
        assert!(csv_text.starts_with('\u{FEFF}'));
        assert!(csv_text.contains("Allianz Versicherung AG"));
        assert!(csv_text.contains("100,00"));

        let mut txt_text = String::new();
        archive
            .by_name("00_Zusammenfassung_2026.txt")
            .unwrap()
            .read_to_string(&mut txt_text)
            .unwrap();
        assert!(txt_text.contains("Lindenstraße 14"));
        assert!(txt_text.contains("Fehlende Belegdateien (1)"));
        assert!(txt_text.contains(&b3.beleg.relativer_pfad));
    }

    #[test]
    fn utf8_datums_sicherheit_35a_ausschluss_auf_nk_vorjahr_und_csv_formel_schutz() {
        // Mehrbytige UTF-8-Zeichen an Byte-Index 4 bzw. 10 dürfen niemals paniken!
        assert_eq!(jahr_aus_iso(Some("äöüß")), None);
        assert_eq!(jahr_aus_iso(Some("202€")), None);
        assert_eq!(format_datum_deutsch("2026-01-äöü"), "2026-01-äöü");

        let objekte = vec![test_objekt(1, "Haus A")];
        let mut e_eigen = test_einheit(10, 1, "EG Eigen");
        e_eigen.nutzungsart = "eigengenutzt".into();
        e_eigen.wohnflaeche_hundertstel = 8000;
        let e_miete = test_einheit(11, 1, "OG Miete");

        // nk_abrechnung_vorjahr und gutschrift dürfen § 35a NIEMALS erhöhen (kein Doppelabzug!)
        let mut b_nk = test_buchung(
            1,
            1,
            "nk_abrechnung_vorjahr",
            "bezahlt",
            Some("2026-03-01"),
            15_000,
        );
        b_nk.lohnanteil_35a_cent = 12_000;

        let mut b_gs = test_buchung(2, 1, "gutschrift", "bezahlt", Some("2026-04-01"), 5_000);
        b_gs.lohnanteil_35a_cent = 5_000;

        // Ausgabe mit überhöhtem § 35a-Lohnanteil + Formel-Zeichen im Aussteller
        let mut b_ausg = test_buchung(3, 1, "ausgabe", "bezahlt", Some("2026-05-01"), -10_000);
        b_ausg.kostenart = Some("schornsteinfeger".into());
        b_ausg.lohnanteil_35a_cent = 18_000;
        b_ausg.aussteller = Some("=CMD|' /C calc'!A0".into());

        let erg = anlage_v_berechnen_daten(
            2026,
            None,
            &objekte,
            &[e_eigen, e_miete],
            &[],
            &[],
            &[b_nk, b_gs, b_ausg],
            &HashMap::new(),
        );

        assert_eq!(erg.summe_lohnanteil_35a_cent, 10_000);
        assert_eq!(erg.paragraph_35a_eintraege.len(), 1);
        assert!(erg
            .pruef_hinweise
            .iter()
            .any(|h| h.kategorie == "paragraph_35a"));
        assert!(erg
            .pruef_hinweise
            .iter()
            .any(|h| h.kategorie == "eigennutzung_aufteilung"));

        let csv = erzeuge_koffer_csv(&erg);
        assert!(csv.contains("'=CMD|' /C calc'!A0"));
        // Numerische Beträge (inkl. negative Werte wie -100,00) bleiben unberührt
        assert!(csv.contains("-100,00"));
        assert!(!csv.contains("'-100,00"));
    }
}
