use std::collections::{BTreeSet, HashMap};

use chrono::{Datelike, Local, NaiveDate};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::beleg_archiv::buchung_aus_zeile;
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
    /// "offene_buchung" | "fehlende_kostenart" | "zehn_tage_regel"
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
    if iso.len() >= 10 {
        if let Ok(d) = NaiveDate::parse_from_str(&iso[..10], "%Y-%m-%d") {
            return format!("{:02}.{:02}.{:04}", d.day(), d.month(), d.year());
        }
    }
    iso.to_string()
}

fn jahr_aus_iso(datum: Option<&str>) -> Option<i32> {
    let s = datum?.trim();
    if s.len() >= 4 {
        s[..4].parse::<i32>().ok()
    } else {
        None
    }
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
        if objekt_id.is_none_or(|fid| fid == o.id) {
            obj_einnahmen.entry(o.id).or_default();
            obj_werbungskosten.entry(o.id).or_default();
            obj_35a_summe.entry(o.id).or_insert(0);
        }
    }

    let mut paragraph_35a_eintraege: Vec<AnlageVParagraph35aEintrag> = Vec::new();
    let mut summe_lohnanteil_35a_cent: i64 = 0;
    let mut pruef_hinweise: Vec<AnlageVPruefHinweis> = Vec::new();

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

        // § 35a EStG Lohnanteile sammeln
        if b.lohnanteil_35a_cent > 0 {
            summe_lohnanteil_35a_cent += b.lohnanteil_35a_cent;
            *obj_35a_summe.entry(b.objekt_id).or_insert(0) += b.lohnanteil_35a_cent;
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
                lohnanteil_35a_cent: b.lohnanteil_35a_cent,
                beleg_id: b.beleg_id,
            });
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
                // Ausgaben sind in der DB negativ gespeichert; in der Anlage V als positive Werbungskosten ausweisen.
                let wk_betrag_cent = -b.betrag_brutto_cent;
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
        if objekt_id.is_some_and(|fid| fid != o.id) {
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
    }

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
            let fmt_eur = |cent: i64| -> String {
                let sign = if cent < 0 { "-" } else { "" };
                let abs = cent.unsigned_abs();
                format!("{}{},{:02} €", sign, abs / 100, abs % 100)
            };
            auswertung.pruef_hinweise.push(AnlageVPruefHinweis {
                kategorie: "zinsabgleich".to_string(),
                schweregrad: "hinweis".to_string(),
                titel: "Zinsabgleich: Abweichung zu bestätigten Darlehenszinsen".to_string(),
                beschreibung: format!(
                    "Für {} sind laut bestätigten Darlehensständen {} Schuldzinsen hinterlegt, in den Buchungen aber {} als Schuldzinsen verbucht (Differenz: {}).",
                    jahr,
                    fmt_eur(bestaetigt_cent),
                    fmt_eur(gebucht_cent),
                    fmt_eur(bestaetigt_cent - gebucht_cent),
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
            });
        }
    }

    Ok(auswertung)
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
}
