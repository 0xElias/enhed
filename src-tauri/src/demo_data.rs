use chrono::{Datelike, Local};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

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

/// Lädt einen realistischen deutschen Beispielbestand (Stufe 1) in eine leere Datenbank.
pub fn beispielbestand_laden(conn: &mut Connection) -> AppResult<()> {
    let anzahl_objekte: i64 =
        conn.query_row("SELECT COUNT(*) FROM objekte", [], |r| r.get(0))?;
    if anzahl_objekte > 0 {
        return Err(AppError::Validierung(
            "Die Datenbank enthält bereits Objekte. Bitte für den Beispielbestand einen leeren Datenordner wählen."
                .into(),
        ));
    }

    let jahr = Local::now().year();
    let stichtag = format!("{:04}-01-01", jahr);
    let tx = conn.transaction()?;

    // 1. Objekt: Zweifamilien-/Mehrfamilienhaus mit Eigennutzung & Vermietung
    tx.execute(
        "INSERT INTO objekte (bezeichnung, strasse, plz, ort, notizen)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            "Lindenstraße 14",
            "Lindenstraße 14",
            "80331",
            "München",
            "Dreifamilienhaus — EG eigengenutzt, OG und DG vermietet (Beispielbestand)"
        ],
    )?;
    let objekt_id = tx.last_insert_rowid();

    // 2. Einheiten (insgesamt 200,00 m² = 20000 Hundertstel m²)
    tx.execute(
        "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
         VALUES (?1, 'EG – Eigennutzung', 'eigengenutzt', 8500)",
        params![objekt_id],
    )?;
    let eg_id = tx.last_insert_rowid();

    tx.execute(
        "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
         VALUES (?1, 'OG links – 3-Zi.-Wohnung', 'vermietet', 6550)",
        params![objekt_id],
    )?;
    let og_id = tx.last_insert_rowid();

    tx.execute(
        "INSERT INTO einheiten (objekt_id, bezeichnung, nutzungsart, wohnflaeche_hundertstel)
         VALUES (?1, 'DG rechts – 2-Zi.-Wohnung', 'vermietet', 4950)",
        params![objekt_id],
    )?;
    let dg_id = tx.last_insert_rowid();

    // 3. Historische Personenzahlen (für vermietete UND eigengenutzte Einheiten)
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
        params![dg_id, format!("{:04}-11-15", jahr - 1)],
    )?;

    // 4. Verträge mit Stichtags-Startwerten
    tx.execute(
        "INSERT INTO vertraege (
            einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
            vertragsbeginn, vertragsende, kaution_soll_cent,
            mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 240000, ?7, 0, 240000)",
        params![
            og_id,
            "Anna Weber",
            "Tobias Weber",
            "anna.weber@beispiel.de · 0170 1234567",
            "DE89370400440532013000",
            format!("{:04}-05-01", jahr - 3),
            &stichtag
        ],
    )?;
    let vertrag_og_id = tx.last_insert_rowid();

    tx.execute(
        "INSERT INTO vertraege (
            einheit_id, mietername, mitmieter, kontaktdaten, mieter_iban,
            vertragsbeginn, vertragsende, kaution_soll_cent,
            mietkonto_ab, startsaldo_cent, kaution_erhalten_cent
         ) VALUES (?1, ?2, '', ?3, ?4, ?5, NULL, 150000, ?6, -15000, 100000)",
        params![
            dg_id,
            "Lukas Hartmann",
            "lukas.hartmann@beispiel.de · 0171 9876543",
            "DE12500105170648489890",
            format!("{:04}-11-15", jahr - 1),
            &stichtag
        ],
    )?;
    let vertrag_dg_id = tx.last_insert_rowid();

    // 5. Zeitlich versionierte Mietkonditionen (inkl. Anpassung ab 01.03.)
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
    tx.execute(
        "INSERT INTO mietkonditionen (vertrag_id, gueltig_ab, kaltmiete_cent, nk_vorauszahlung_cent)
         VALUES (?1, ?2, 62000, 14000)",
        params![vertrag_dg_id, format!("{:04}-11-15", jahr - 1)],
    )?;

    // 6. Buchungen (Miete-Ist, Kaution, NK-Vorjahr, bezahlte & offene Ausgaben inkl. GiroCode)
    // Miete OG (Jan & Feb bezahlt, März noch als offener Bankumsatz)
    for (monat, betrag) in [(1, 98000i64), (2, 98000i64)] {
        tx.execute(
            "INSERT INTO buchungen (
                objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus,
                aussteller, beschreibung, zahlungsdatum,
                leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent
             ) VALUES (?1, ?2, ?3, 'miete_ist', 'bezahlt', 'Anna Weber', ?4, ?5, ?6, ?7, ?8)",
            params![
                objekt_id,
                og_id,
                vertrag_og_id,
                format!("Miete {:02}/{:04}", monat, jahr),
                format!("{:04}-{:02}-03", jahr, monat),
                format!("{:04}-{:02}-01", jahr, monat),
                format!("{:04}-{:02}-28", jahr, monat),
                betrag
            ],
        )?;
    }

    // Miete DG (Jan & Feb bezahlt) + Kautions-Teilzahlung (250 €)
    for monat in [1, 2] {
        tx.execute(
            "INSERT INTO buchungen (
                objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus,
                aussteller, beschreibung, zahlungsdatum,
                leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent
             ) VALUES (?1, ?2, ?3, 'miete_ist', 'bezahlt', 'Lukas Hartmann', ?4, ?5, ?6, ?7, 76000)",
            params![
                objekt_id,
                dg_id,
                vertrag_dg_id,
                format!("Miete {:02}/{:04}", monat, jahr),
                format!("{:04}-{:02}-02", jahr, monat),
                format!("{:04}-{:02}-01", jahr, monat),
                format!("{:04}-{:02}-28", jahr, monat),
            ],
        )?;
    }
    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus,
            aussteller, beschreibung, zahlungsdatum, betrag_brutto_cent
         ) VALUES (?1, ?2, ?3, 'kaution', 'bezahlt', 'Lukas Hartmann', 'Kaution Rate 2', ?4, 25000)",
        params![objekt_id, dg_id, vertrag_dg_id, format!("{:04}-01-20", jahr)],
    )?;

    // Vorjahres-NK-Abrechnung (fließt nicht ins Mietkonto!)
    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, einheit_id, vertrag_id, buchungsart, zahlungsstatus,
            aussteller, beschreibung, zahlungsdatum,
            leistungszeitraum_von, leistungszeitraum_bis, betrag_brutto_cent
         ) VALUES (?1, ?2, ?3, 'nk_abrechnung_vorjahr', 'bezahlt', 'Anna Weber', ?4, ?5, ?6, ?7, 18550)",
        params![
            objekt_id,
            og_id,
            vertrag_og_id,
            format!("NK-Abrechnung {} Nachzahlung", jahr - 1),
            format!("{:04}-02-18", jahr),
            format!("{:04}-01-01", jahr - 1),
            format!("{:04}-12-31", jahr - 1),
        ],
    )?;

    // Bezahlte Gebäudeausgaben
    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, buchungsart, zahlungsstatus, kostenart,
            aussteller, empfaenger_iban, verwendungszweck, beschreibung,
            zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis,
            betrag_brutto_cent, lohnanteil_35a_cent
         ) VALUES (?1, 'ausgabe', 'bezahlt', 'versicherung',
            'Allianz Wohngebäudeversicherung', 'DE02500105170137075030', 'POL-9941203',
            'Wohngebäude- und Haftpflichtversicherung', ?2, ?3, ?4, -96400, 0)",
        params![
            objekt_id,
            format!("{:04}-01-12", jahr),
            format!("{:04}-01-01", jahr),
            format!("{:04}-12-31", jahr),
        ],
    )?;

    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, buchungsart, zahlungsstatus, kostenart,
            aussteller, empfaenger_iban, verwendungszweck, beschreibung,
            zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis,
            betrag_brutto_cent, lohnanteil_35a_cent
         ) VALUES (?1, 'ausgabe', 'bezahlt', 'schornsteinfeger',
            'Kaminkehrermeister Huber', 'DE02120300000000202051', 'Kehr-2026-114',
            'Feuerstättenschau und Abgasmessung', ?2, ?2, ?2, -14280, 14280)",
        params![objekt_id, format!("{:04}-02-09", jahr)],
    )?;

    // Offene Ausgaben (zahlungsdatum NULL, mit valider IBAN für sofortigen GiroCode!)
    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, einheit_id, buchungsart, zahlungsstatus, kostenart,
            aussteller, empfaenger_iban, verwendungszweck, beschreibung,
            zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis,
            betrag_brutto_cent, lohnanteil_35a_cent
         ) VALUES (?1, ?2, 'ausgabe', 'offen', 'instandhaltung',
            'Sanitär Meyer GmbH', 'DE02120300000000202051', 'RE-2026-0412',
            'Austausch Eckventil und Siphon Bad', NULL, ?3, ?3, -48500, 29000)",
        params![objekt_id, og_id, format!("{:04}-03-04", jahr)],
    )?;

    tx.execute(
        "INSERT INTO buchungen (
            objekt_id, buchungsart, zahlungsstatus, kostenart,
            aussteller, empfaenger_iban, verwendungszweck, beschreibung,
            zahlungsdatum, leistungszeitraum_von, leistungszeitraum_bis,
            betrag_brutto_cent, lohnanteil_35a_cent
         ) VALUES (?1, 'ausgabe', 'offen', 'grundsteuer',
            'Landeshauptstadt München Kassenamt', 'DE02500105170137075030', 'GST-88412-Q1',
            'Grundsteuer B Quartal 1', NULL, ?2, ?3, -24500, 0)",
        params![
            objekt_id,
            format!("{:04}-01-01", jahr),
            format!("{:04}-03-31", jahr),
        ],
    )?;

    // 7. Beispiel-Bankumsätze (offen — direkt bereit für automatischen Abgleich!)
    let b1_datum = format!("{:04}-03-03", jahr);
    let b1_hash = demo_duplikat_hash(
        &b1_datum,
        105000,
        "DE89370400440532013000",
        "Miete Maerz Lindenstrasse 14 OG",
        1,
    );
    tx.execute(
        "INSERT INTO bankumsaetze (buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status)
         VALUES (?1, 105000, 'Anna Weber', 'DE89370400440532013000', 'Miete Maerz Lindenstrasse 14 OG', ?2, 'offen')",
        params![b1_datum, b1_hash],
    )?;

    let b2_datum = format!("{:04}-03-08", jahr);
    let b2_hash = demo_duplikat_hash(
        &b2_datum,
        -48500,
        "DE02120300000000202051",
        "RE-2026-0412 Sanitaer Meyer",
        1,
    );
    tx.execute(
        "INSERT INTO bankumsaetze (buchungstag, betrag_cent, gegenpartei, iban, verwendungszweck, duplikat_hash, status)
         VALUES (?1, -48500, 'Sanitaer Meyer GmbH', 'DE02120300000000202051', 'RE-2026-0412 Sanitaer Meyer', ?2, 'offen')",
        params![b2_datum, b2_hash],
    )?;

    let b3_datum = format!("{:04}-03-10", jahr);
    let b3_hash = demo_duplikat_hash(
        &b3_datum,
        -18000,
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
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::datenbank_oeffnen_und_migrieren;
    use tempfile::tempdir;

    #[test]
    fn beispielbestand_laedt_vollstaendig_und_blockiert_doppelt() {
        let dir = tempdir().unwrap();
        let (mut conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();

        beispielbestand_laden(&mut conn).unwrap();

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

        assert_eq!(obj, 1);
        assert_eq!(einh, 3);
        assert_eq!(vertr, 2);
        assert_eq!(bank, 3);

        // Zweiter Aufruf auf nicht-leerer DB muss abbrechen
        assert!(beispielbestand_laden(&mut conn).is_err());
    }
}
