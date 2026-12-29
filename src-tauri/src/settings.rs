use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use chrono::Datelike;
use directories::BaseDirs;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const KEYRING_SERVICE: &str = "app.enhed.desktop";
pub const KEYRING_USER_KI_API_KEY: &str = "ki_api_key";
pub const STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM: i64 = 1000;
pub const MAX_INSTANDHALTUNG_SATZ_CENT_PRO_QM: i64 = 1_000_000;

pub fn standard_instandhaltung_satz_cent_pro_qm() -> i64 {
    STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM
}

pub fn validiere_instandhaltung_satz(satz_cent_pro_qm: i64) -> AppResult<i64> {
    if satz_cent_pro_qm < 0 {
        return Err(AppError::Validierung(
            "Der Instandhaltungssatz darf nicht negativ sein.".into(),
        ));
    }
    if satz_cent_pro_qm > MAX_INSTANDHALTUNG_SATZ_CENT_PRO_QM {
        return Err(AppError::Validierung(
            "Der Instandhaltungssatz darf 10.000,00 €/m² nicht überschreiten.".into(),
        ));
    }
    Ok(satz_cent_pro_qm)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum KiAnbieter {
    Aus, Codex, Agy, Claude, Manuell, Api,
}

impl Default for KiAnbieter {
    fn default() -> Self { Self::Aus }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct KiKonfiguration {
    #[serde(default)]
    pub anbieter: KiAnbieter,
    pub base_url: String,
    pub modell: String,
    #[serde(default)]
    pub abo_modelle: std::collections::BTreeMap<String, String>,
}

impl Default for KiKonfiguration {
    fn default() -> Self {
        Self {
            anbieter: KiAnbieter::Aus,
            base_url: "https://api.openai.com/v1".to_string(),
            modell: "gpt-4o-mini".to_string(),
            abo_modelle: Default::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CsvProfil {
    pub id: String,
    pub name: String,
    pub trennzeichen: String,
    pub encoding: String,
    #[serde(default)]
    pub ueberspringe_zeilen: usize,
    pub spalte_buchungstag: String,
    pub spalte_betrag: String,
    #[serde(default)]
    pub spalte_gegenpartei: Option<String>,
    #[serde(default)]
    pub spalte_iban: Option<String>,
    #[serde(default)]
    pub spalte_verwendungszweck: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct VermieterAbsender {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub strasse: String,
    #[serde(default)]
    pub plz_ort: String,
    #[serde(default)]
    pub iban: String,
    #[serde(default)]
    pub kontakt: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct BestandProfil {
    pub name: String,
    pub pfad: String,
}

/// Persistente Datei-Repräsentation (enthält KEINEN API-Schlüssel und kein abgeleitetes Flag).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct EinstellungenDatei {
    pub datenordner: Option<String>,
    #[serde(default)]
    pub bekannte_bestaende: Vec<BestandProfil>,
    #[serde(default)]
    pub ki_konfiguration: KiKonfiguration,
    #[serde(default)]
    pub csv_profile: Vec<CsvProfil>,
    #[serde(default = "standard_stichtag")]
    pub stichtag_standard: String,
    #[serde(default)]
    pub vermieter_absender: VermieterAbsender,
    #[serde(default)]
    pub instandhaltung_ruecklage_aktiv: bool,
    #[serde(default = "standard_instandhaltung_satz_cent_pro_qm")]
    pub instandhaltung_satz_cent_pro_qm: i64,
}

/// Laufzeit-/IPC-Repräsentation der Einstellungen (entspricht `src/types/domain.ts`).
/// Enthält NIEMALS den API-Schlüssel im Klartext — nur `hat_api_schluessel: bool` aus dem OS-Schlüsselbund.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Einstellungen {
    pub datenordner: Option<String>,
    #[serde(default)]
    pub bekannte_bestaende: Vec<BestandProfil>,
    #[serde(default)]
    pub ki_konfiguration: KiKonfiguration,
    #[serde(default)]
    pub hat_api_schluessel: bool,
    #[serde(default)]
    pub csv_profile: Vec<CsvProfil>,
    #[serde(default = "standard_stichtag")]
    pub stichtag_standard: String,
    #[serde(default)]
    pub vermieter_absender: VermieterAbsender,
    #[serde(default)]
    pub instandhaltung_ruecklage_aktiv: bool,
    #[serde(default = "standard_instandhaltung_satz_cent_pro_qm")]
    pub instandhaltung_satz_cent_pro_qm: i64,
}

pub fn standard_stichtag() -> String {
    let jahr = chrono::Local::now().year();
    format!("{:04}-01-01", jahr)
}

pub fn bestaende_basis_ordner() -> AppResult<PathBuf> {
    let base = BaseDirs::new()
        .ok_or_else(|| AppError::Intern("Lokales AppData-Verzeichnis nicht ermittelbar".into()))?;
    Ok(base.data_local_dir().join("Enhed").join("bestaende"))
}

fn normalisiere_pfad_vergleich(pfad: &str) -> String {
    let trimmed = pfad.trim().trim_end_matches(['\\', '/']);
    if cfg!(windows) {
        trimmed.to_lowercase()
    } else {
        trimmed.to_string()
    }
}

pub fn bestand_in_liste_registrieren(
    liste: &mut Vec<BestandProfil>,
    name: Option<&str>,
    pfad: &str,
) {
    let bereinigter_pfad = pfad.trim();
    if bereinigter_pfad.is_empty() {
        return;
    }
    let abgeleiteter_name = Path::new(bereinigter_pfad)
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Mein Bestand")
        .to_string();
    let wunsch_name = name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let key = normalisiere_pfad_vergleich(bereinigter_pfad);
    if let Some(bestehend) = liste
        .iter_mut()
        .find(|p| normalisiere_pfad_vergleich(&p.pfad) == key)
    {
        bestehend.pfad = bereinigter_pfad.to_string();
        if let Some(n) = wunsch_name {
            bestehend.name = n;
        } else if bestehend.name.trim().is_empty() {
            bestehend.name = abgeleiteter_name;
        }
    } else {
        liste.push(BestandProfil {
            name: wunsch_name.unwrap_or(abgeleiteter_name),
            pfad: bereinigter_pfad.to_string(),
        });
    }
}

impl Default for Einstellungen {
    fn default() -> Self {
        Self {
            datenordner: None,
            bekannte_bestaende: Vec::new(),
            ki_konfiguration: KiKonfiguration::default(),
            hat_api_schluessel: false,
            csv_profile: Vec::new(),
            stichtag_standard: standard_stichtag(),
            vermieter_absender: VermieterAbsender::default(),
            instandhaltung_ruecklage_aktiv: false,
            instandhaltung_satz_cent_pro_qm: STANDARD_INSTANDHALTUNG_SATZ_CENT_PRO_QM,
        }
    }
}

/// Liefert `%APPDATA%\app.enhed.desktop\einstellungen.json` auf Windows
/// (und die entsprechenden Standard-Konfigurationspfade auf macOS/Linux).
pub fn einstellungen_pfad() -> AppResult<PathBuf> {
    let base = BaseDirs::new()
        .ok_or_else(|| AppError::Intern("Benutzer-Konfigurationsverzeichnis nicht ermittelbar".into()))?;
    Ok(base
        .config_dir()
        .join(KEYRING_SERVICE)
        .join("einstellungen.json"))
}

pub fn einstellungen_laden() -> AppResult<Einstellungen> {
    let pfad = einstellungen_pfad()?;
    let mut einstellungen = einstellungen_laden_aus_pfad(&pfad)?;
    einstellungen.hat_api_schluessel = hat_api_schluessel();
    Ok(einstellungen)
}

pub fn einstellungen_laden_aus_pfad(pfad: &Path) -> AppResult<Einstellungen> {
    if !pfad.exists() {
        return Ok(Einstellungen::default());
    }
    let inhalt = fs::read_to_string(pfad)?;
    let datei: EinstellungenDatei = serde_json::from_str(&inhalt)?;
    let mut bekannte = datei.bekannte_bestaende;
    if let Some(ref aktiver) = datei.datenordner {
        bestand_in_liste_registrieren(&mut bekannte, None, aktiver);
    }
    Ok(Einstellungen {
        datenordner: datei.datenordner,
        bekannte_bestaende: bekannte,
        ki_konfiguration: datei.ki_konfiguration,
        hat_api_schluessel: false,
        csv_profile: datei.csv_profile,
        stichtag_standard: datei.stichtag_standard,
        vermieter_absender: datei.vermieter_absender,
        instandhaltung_ruecklage_aktiv: datei.instandhaltung_ruecklage_aktiv,
        instandhaltung_satz_cent_pro_qm: datei
            .instandhaltung_satz_cent_pro_qm
            .clamp(0, MAX_INSTANDHALTUNG_SATZ_CENT_PRO_QM),
    })
}

pub fn einstellungen_speichern(einstellungen: &Einstellungen) -> AppResult<()> {
    let pfad = einstellungen_pfad()?;
    einstellungen_speichern_nach_pfad(&pfad, einstellungen)
}

pub fn einstellungen_speichern_nach_pfad(pfad: &Path, einstellungen: &Einstellungen) -> AppResult<()> {
    validiere_instandhaltung_satz(einstellungen.instandhaltung_satz_cent_pro_qm)?;
    let stichtag_trimmed = einstellungen.stichtag_standard.trim();
    if !stichtag_trimmed.is_empty() {
        crate::mietkonto::parse_datum(stichtag_trimmed)?;
    }
    if let Some(eltern) = pfad.parent() {
        fs::create_dir_all(eltern)?;
    }
    let mut bekannte = einstellungen.bekannte_bestaende.clone();
    if let Some(ref aktiver) = einstellungen.datenordner {
        bestand_in_liste_registrieren(&mut bekannte, None, aktiver);
    }
    let datei = EinstellungenDatei {
        datenordner: einstellungen.datenordner.clone(),
        bekannte_bestaende: bekannte,
        ki_konfiguration: einstellungen.ki_konfiguration.clone(),
        csv_profile: einstellungen.csv_profile.clone(),
        stichtag_standard: einstellungen.stichtag_standard.clone(),
        vermieter_absender: einstellungen.vermieter_absender.clone(),
        instandhaltung_ruecklage_aktiv: einstellungen.instandhaltung_ruecklage_aktiv,
        instandhaltung_satz_cent_pro_qm: einstellungen.instandhaltung_satz_cent_pro_qm,
    };
    let json = serde_json::to_string_pretty(&datei)?;
    let mut tmp_pfad = pfad.to_path_buf();
    tmp_pfad.set_file_name(format!("einstellungen.json.tmp.{}", std::process::id()));

    let write_res: AppResult<()> = (|| {
        let mut f = fs::File::create(&tmp_pfad)?;
        f.write_all(json.as_bytes())?;
        f.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_pfad);
        return Err(err);
    }

    if let Err(err) = fs::rename(&tmp_pfad, pfad) {
        let _ = fs::remove_file(&tmp_pfad);
        return Err(err.into());
    }
    Ok(())
}

// ============================================================================
// OS-Schlüsselbund (keyring) — API-Schlüssel verlässt niemals den Rust-Kern
// ============================================================================

fn keyring_eintrag() -> AppResult<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER_KI_API_KEY)
        .map_err(|e| AppError::Keyring(e.to_string()))
}

pub fn api_schluessel_speichern(schluessel: &str) -> AppResult<()> {
    let bereinigt = schluessel.trim();
    if bereinigt.is_empty() {
        return Err(AppError::Validierung(
            "Der API-Schlüssel darf nicht leer sein.".into(),
        ));
    }
    let eintrag = keyring_eintrag()?;
    eintrag
        .set_password(bereinigt)
        .map_err(|e| AppError::Keyring(e.to_string()))
}

/// Interne Rust-Funktion für `ki_client.rs` — NIEMALS als Tauri-Command exponieren!
pub fn api_schluessel_lesen() -> AppResult<Option<String>> {
    let eintrag = keyring_eintrag()?;
    match eintrag.get_password() {
        Ok(pw) => {
            let trimmed = pw.trim().to_string();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed))
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Keyring(e.to_string())),
    }
}

pub fn api_schluessel_loeschen() -> AppResult<()> {
    let eintrag = keyring_eintrag()?;
    match eintrag.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Keyring(e.to_string())),
    }
}

pub fn hat_api_schluessel() -> bool {
    matches!(api_schluessel_lesen(), Ok(Some(_)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn einstellungen_roundtrip_ohne_api_schluessel_auf_festplatte() {
        let dir = tempdir().unwrap();
        let pfad = dir.path().join("einstellungen.json");
        let mut e = Einstellungen {
            datenordner: Some("C:\\Daten\\Enhed".to_string()),
            hat_api_schluessel: true,
            ki_konfiguration: KiKonfiguration {
                modell: "gpt-4.1-mini".to_string(),
                ..KiKonfiguration::default()
            },
            instandhaltung_ruecklage_aktiv: true,
            instandhaltung_satz_cent_pro_qm: 1250,
            vermieter_absender: VermieterAbsender {
                name: "Maria Muster".into(),
                strasse: "Hauptstr. 1".into(),
                plz_ort: "80331 München".into(),
                iban: "DE89 3704 0044 0532 0130 00".into(),
                kontakt: "maria@beispiel.de".into(),
            },
            ..Einstellungen::default()
        };
        bestand_in_liste_registrieren(
            &mut e.bekannte_bestaende,
            Some("Hauptbestand"),
            "C:\\Daten\\Enhed",
        );
        e.csv_profile.push(CsvProfil {
            id: "sparkasse".into(),
            name: "Sparkasse Standard".into(),
            trennzeichen: ";".into(),
            encoding: "windows-1252".into(),
            ueberspringe_zeilen: 0,
            spalte_buchungstag: "Buchungstag".into(),
            spalte_betrag: "Betrag".into(),
            spalte_gegenpartei: Some("Beguenstigter/Zahlungspflichtiger".into()),
            spalte_iban: Some("Kontonummer/IBAN".into()),
            spalte_verwendungszweck: Some("Verwendungszweck".into()),
        });

        einstellungen_speichern_nach_pfad(&pfad, &e).unwrap();
        let roh = fs::read_to_string(&pfad).unwrap();
        assert!(!roh.contains("api_key"));
        assert!(!roh.contains("schluessel"));

        let geladen = einstellungen_laden_aus_pfad(&pfad).unwrap();
        assert_eq!(geladen.datenordner, e.datenordner);
        assert_eq!(geladen.ki_konfiguration, e.ki_konfiguration);
        assert_eq!(geladen.csv_profile, e.csv_profile);
        assert_eq!(geladen.vermieter_absender, e.vermieter_absender);
        assert_eq!(geladen.bekannte_bestaende.len(), 1);
        assert_eq!(geladen.bekannte_bestaende[0].name, "Hauptbestand");
        assert!(geladen.instandhaltung_ruecklage_aktiv);
        assert_eq!(geladen.instandhaltung_satz_cent_pro_qm, 1250);
        assert!(!geladen.hat_api_schluessel);
    }

    #[test]
    fn ruecklagen_konfiguration_defaults_und_validierung() {
        let dir = tempdir().unwrap();
        let pfad = dir.path().join("einstellungen_alt.json");
        // Älteres JSON ohne Rücklagen-Felder -> abwärtskompatible Defaults
        fs::write(
            &pfad,
            r#"{
                "datenordner": null,
                "bekannte_bestaende": [],
                "stichtag_standard": "2026-01-01"
            }"#,
        )
        .unwrap();

        let geladen = einstellungen_laden_aus_pfad(&pfad).unwrap();
        assert!(!geladen.instandhaltung_ruecklage_aktiv);
        assert_eq!(geladen.instandhaltung_satz_cent_pro_qm, 1000);

        let mut ungueltig = Einstellungen {
            instandhaltung_satz_cent_pro_qm: -1,
            ..Einstellungen::default()
        };
        assert!(einstellungen_speichern_nach_pfad(&pfad, &ungueltig).is_err());

        ungueltig.instandhaltung_satz_cent_pro_qm = MAX_INSTANDHALTUNG_SATZ_CENT_PRO_QM + 1;
        assert!(einstellungen_speichern_nach_pfad(&pfad, &ungueltig).is_err());

        ungueltig.instandhaltung_satz_cent_pro_qm = 1000;
        ungueltig.stichtag_standard = "kein-datum".into();
        assert!(einstellungen_speichern_nach_pfad(&pfad, &ungueltig).is_err());

        ungueltig.stichtag_standard = "2026-01-01".into();
        ungueltig.instandhaltung_satz_cent_pro_qm = 0;
        einstellungen_speichern_nach_pfad(&pfad, &ungueltig).unwrap();
        let null_geladen = einstellungen_laden_aus_pfad(&pfad).unwrap();
        assert_eq!(null_geladen.instandhaltung_satz_cent_pro_qm, 0);
    }
}
