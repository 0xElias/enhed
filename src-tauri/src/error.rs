use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Kein Datenordner konfiguriert. Bitte zuerst einen Datenordner wählen.")]
    KeinDatenordner,

    #[error("Datenbankversion {db_version} ist neuer als diese Enhed-Version (unterstützt bis Version {app_version}). Schreibgeschützter Abbruch zum Schutz vor Datenverlust — bitte Enhed aktualisieren.")]
    DbZuNeu { db_version: i32, app_version: i32 },

    #[error("Integritätsprüfung der Sicherung fehlgeschlagen: {0}")]
    SicherungIntegritaet(String),

    #[error("Validierungsfehler: {0}")]
    Validierung(String),

    #[error("Nicht gefunden: {0}")]
    NichtGefunden(String),

    #[error("Duplikat: {0}")]
    Duplikat(String),

    #[error("Schlüsselbund-Fehler: {0}")]
    Keyring(String),

    #[error("KI-Fehler: {0}")]
    KiFehler(String),

    #[error("Datenbankfehler: {0}")]
    Datenbank(#[from] rusqlite::Error),

    #[error("Dateisystemfehler: {0}")]
    Io(#[from] std::io::Error),

    #[error("JSON-Fehler: {0}")]
    Json(#[from] serde_json::Error),

    #[error("CSV-Fehler: {0}")]
    Csv(#[from] csv::Error),

    #[error("HTTP-Fehler: {0}")]
    Http(#[from] reqwest::Error),

    #[error("Interner Fehler: {0}")]
    Intern(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
