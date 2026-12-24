use qrcode::render::svg;
use qrcode::{EcLevel, QrCode};

use crate::error::{AppError, AppResult};
use crate::models::{GiroCodeErgebnis, GiroCodeInput};

/// Normalisiert eine IBAN (Großbuchstaben, ohne Leerzeichen) und prüft ISO-13616 Mod-97.
pub fn iban_normalisieren_und_pruefen(iban: &str) -> AppResult<String> {
    let sauber: String = iban
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_uppercase())
        .collect();

    if sauber.len() < 15 || sauber.len() > 34 {
        return Err(AppError::Validierung(
            "Ungültige IBAN-Länge (erwartet 15 bis 34 Zeichen).".into(),
        ));
    }
    let bytes = sauber.as_bytes();
    if !bytes[0].is_ascii_alphabetic()
        || !bytes[1].is_ascii_alphabetic()
        || !bytes[2].is_ascii_digit()
        || !bytes[3].is_ascii_digit()
        || !sauber.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return Err(AppError::Validierung(
            "Ungültiges IBAN-Format (Ländercode + Prüfziffern + Kontokennung erwartet).".into(),
        ));
    }

    // ISO-13616 Mod-97-Prüfung ohne große Zahlen (Ziffer-für-Ziffer)
    let umgestellt = format!("{}{}", &sauber[4..], &sauber[..4]);
    let mut rest: u32 = 0;
    for ch in umgestellt.chars() {
        if let Some(d) = ch.to_digit(10) {
            rest = (rest * 10 + d) % 97;
        } else {
            let val = (ch as u32) - ('A' as u32) + 10;
            rest = (rest * 100 + val) % 97;
        }
    }
    if rest != 1 {
        return Err(AppError::Validierung(format!(
            "IBAN '{}' hat eine ungültige Prüfziffer.",
            sauber
        )));
    }

    Ok(sauber)
}

/// Erzeugt lokal einen standardisierten GiroCode / EPC-QR-Code (EPC069-12 v002)
/// als SVG-Grafik (Fehlerkorrektur M) — ohne Netzwerkzugriff.
pub fn girocode_erzeugen(input: &GiroCodeInput) -> AppResult<GiroCodeErgebnis> {
    let empfaenger: String = input
        .empfaenger
        .trim()
        .replace(['\r', '\n'], " ")
        .chars()
        .take(70)
        .collect();
    if empfaenger.is_empty() {
        return Err(AppError::Validierung(
            "Für den GiroCode muss ein Empfängername angegeben werden.".into(),
        ));
    }

    let iban = iban_normalisieren_und_pruefen(&input.iban)?;

    let betrag_abs = input.betrag_cent.unsigned_abs();
    if betrag_abs == 0 || betrag_abs > 99_999_999_999 {
        return Err(AppError::Validierung(
            "Für den GiroCode muss ein Betrag zwischen 0,01 € und 999.999.999,99 € vorliegen."
                .into(),
        ));
    }
    let euro = betrag_abs / 100;
    let cent = betrag_abs % 100;
    let betrag_epc = format!("EUR{}.{:02}", euro, cent);

    let verwendungszweck: String = input
        .verwendungszweck
        .trim()
        .replace(['\r', '\n'], " ")
        .chars()
        .take(140)
        .collect();

    // EPC069-12 v002 (BCD / 002 / 1=UTF-8 / SCT)
    let payload = format!(
        "BCD\n002\n1\nSCT\n\n{}\n{}\n{}\n\n\n{}",
        empfaenger, iban, betrag_epc, verwendungszweck
    );

    let code = QrCode::with_error_correction_level(payload.as_bytes(), EcLevel::M)
        .map_err(|e| AppError::Intern(format!("QR-Code-Erzeugung fehlgeschlagen: {}", e)))?;

    let svg_bild = code
        .render::<svg::Color>()
        .min_dimensions(220, 220)
        .quiet_zone(true)
        .dark_color(svg::Color("#111827"))
        .light_color(svg::Color("#ffffff"))
        .build();

    Ok(GiroCodeErgebnis {
        payload,
        svg: svg_bild,
        empfaenger,
        iban,
        betrag_cent: betrag_abs as i64,
        verwendungszweck,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epc069_v002_payload_und_svg_korrekt() {
        let erg = girocode_erzeugen(&GiroCodeInput {
            empfaenger: "Musterfirma GmbH".into(),
            iban: "DE89 3704 0044 0532 0130 00".into(),
            betrag_cent: -125_050,
            verwendungszweck: "RE-2026-0412".into(),
        })
        .unwrap();

        assert_eq!(
            erg.payload,
            "BCD\n002\n1\nSCT\n\nMusterfirma GmbH\nDE89370400440532013000\nEUR1250.50\n\n\nRE-2026-0412"
        );
        assert!(erg.svg.contains("<svg"));
        assert!(erg.svg.contains("</svg>"));
        assert_eq!(erg.betrag_cent, 125_050);
    }

    #[test]
    fn ungueltige_iban_wird_abgelehnt() {
        assert!(iban_normalisieren_und_pruefen("DE00370400440532013000").is_err());
        assert!(iban_normalisieren_und_pruefen("kurz").is_err());
    }
}
