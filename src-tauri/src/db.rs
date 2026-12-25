use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Local;
use rusqlite::{params, Connection, OpenFlags};

use crate::error::{AppError, AppResult};
use crate::models::{DatenordnerStatus, SicherungErgebnis};
use crate::settings::{einstellungen_speichern, Einstellungen};

pub const AKTUELLE_DB_VERSION: i32 = 4;

const MIGRATIONEN: &[(i32, &str, &str)] = &[
    (
        1,
        "0001_basis.sql",
        include_str!("../migrations/0001_basis.sql"),
    ),
    (
        2,
        "0002_medien_und_vermarktung.sql",
        include_str!("../migrations/0002_medien_und_vermarktung.sql"),
    ),
    (
        3,
        "0003_finanzierungen.sql",
        include_str!("../migrations/0003_finanzierungen.sql"),
    ),
    (
        4,
        "0004_zaehler_und_nk.sql",
        include_str!("../migrations/0004_zaehler_und_nk.sql"),
    ),
];

/// Zentraler Anwendungszustand (wird von `commands_core`, `csv_import` und `ki_client` genutzt).
pub struct AppState {
    conn: Mutex<Option<Connection>>,
    datenordner: Mutex<Option<PathBuf>>,
    db_version: Mutex<Option<i32>>,
    schreibgeschuetzt: Mutex<bool>,
    letzter_fehler: Mutex<Option<String>>,
    einstellungen: Mutex<Einstellungen>,
}

impl AppState {
    pub fn neu(einstellungen: Einstellungen) -> Self {
        Self {
            conn: Mutex::new(None),
            datenordner: Mutex::new(None),
            db_version: Mutex::new(None),
            schreibgeschuetzt: Mutex::new(false),
            letzter_fehler: Mutex::new(None),
            einstellungen: Mutex::new(einstellungen),
        }
    }

    pub fn oeffne_datenordner(&self, pfad: &Path) -> AppResult<i32> {
        match datenbank_oeffnen_und_migrieren(pfad) {
            Ok((neue_conn, version)) => {
                *self
                    .conn
                    .lock()
                    .map_err(|_| AppError::Intern("DB-Lock vergiftet".into()))? = Some(neue_conn);
                *self
                    .datenordner
                    .lock()
                    .map_err(|_| AppError::Intern("Datenordner-Lock vergiftet".into()))? =
                    Some(pfad.to_path_buf());
                *self
                    .db_version
                    .lock()
                    .map_err(|_| AppError::Intern("DB-Version-Lock vergiftet".into()))? =
                    Some(version);
                *self
                    .schreibgeschuetzt
                    .lock()
                    .map_err(|_| AppError::Intern("Status-Lock vergiftet".into()))? = false;
                *self
                    .letzter_fehler
                    .lock()
                    .map_err(|_| AppError::Intern("Fehler-Lock vergiftet".into()))? = None;
                Ok(version)
            }
            Err(AppError::DbZuNeu {
                db_version,
                app_version,
            }) => {
                let err = AppError::DbZuNeu {
                    db_version,
                    app_version,
                };
                *self
                    .conn
                    .lock()
                    .map_err(|_| AppError::Intern("DB-Lock vergiftet".into()))? = None;
                *self
                    .datenordner
                    .lock()
                    .map_err(|_| AppError::Intern("Datenordner-Lock vergiftet".into()))? =
                    Some(pfad.to_path_buf());
                *self
                    .db_version
                    .lock()
                    .map_err(|_| AppError::Intern("DB-Version-Lock vergiftet".into()))? =
                    Some(db_version);
                *self
                    .schreibgeschuetzt
                    .lock()
                    .map_err(|_| AppError::Intern("Status-Lock vergiftet".into()))? = true;
                *self
                    .letzter_fehler
                    .lock()
                    .map_err(|_| AppError::Intern("Fehler-Lock vergiftet".into()))? =
                    Some(err.to_string());
                Err(err)
            }
            Err(err) => {
                *self
                    .conn
                    .lock()
                    .map_err(|_| AppError::Intern("DB-Lock vergiftet".into()))? = None;
                *self
                    .schreibgeschuetzt
                    .lock()
                    .map_err(|_| AppError::Intern("Status-Lock vergiftet".into()))? = false;
                *self
                    .letzter_fehler
                    .lock()
                    .map_err(|_| AppError::Intern("Fehler-Lock vergiftet".into()))? =
                    Some(err.to_string());
                Err(err)
            }
        }
    }

    pub fn datenordner_status(&self) -> AppResult<DatenordnerStatus> {
        let einstellungen = self.einstellungen_kopie()?;
        let verbunden = self.ist_verbunden();
        let schema_version = self.db_version().unwrap_or(AKTUELLE_DB_VERSION);
        let schreibgeschuetzt = *self
            .schreibgeschuetzt
            .lock()
            .map_err(|_| AppError::Intern("Status-Lock vergiftet".into()))?;
        let fehler = self
            .letzter_fehler
            .lock()
            .map_err(|_| AppError::Intern("Fehler-Lock vergiftet".into()))?
            .clone();
        let pfad = self
            .datenordner
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|p| p.to_string_lossy().to_string()))
            .or(einstellungen.datenordner);

        Ok(DatenordnerStatus {
            datenordner: pfad,
            verbunden,
            schema_version,
            schreibgeschuetzt,
            fehler,
        })
    }

    pub fn with_conn<T, F>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&Connection) -> AppResult<T>,
    {
        let guard = self
            .conn
            .lock()
            .map_err(|_| AppError::Intern("DB-Lock vergiftet".into()))?;
        let conn = guard.as_ref().ok_or(AppError::KeinDatenordner)?;
        f(conn)
    }

    pub fn with_conn_mut<T, F>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&mut Connection) -> AppResult<T>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::Intern("DB-Lock vergiftet".into()))?;
        let conn = guard.as_mut().ok_or(AppError::KeinDatenordner)?;
        f(conn)
    }

    pub fn datenordner(&self) -> AppResult<PathBuf> {
        let guard = self
            .datenordner
            .lock()
            .map_err(|_| AppError::Intern("Datenordner-Lock vergiftet".into()))?;
        guard.clone().ok_or(AppError::KeinDatenordner)
    }

    pub fn ist_verbunden(&self) -> bool {
        self.conn
            .lock()
            .map(|g| g.is_some())
            .unwrap_or(false)
    }

    pub fn db_version(&self) -> Option<i32> {
        self.db_version.lock().ok().and_then(|g| *g)
    }

    pub fn einstellungen_kopie(&self) -> AppResult<Einstellungen> {
        let guard = self
            .einstellungen
            .lock()
            .map_err(|_| AppError::Intern("Einstellungen-Lock vergiftet".into()))?;
        Ok(guard.clone())
    }

    pub fn einstellungen_aktualisieren<F>(&self, f: F) -> AppResult<Einstellungen>
    where
        F: FnOnce(&mut Einstellungen),
    {
        let mut guard = self
            .einstellungen
            .lock()
            .map_err(|_| AppError::Intern("Einstellungen-Lock vergiftet".into()))?;
        f(&mut guard);
        einstellungen_speichern(&guard)?;
        Ok(guard.clone())
    }
}

/// Setzt verbindliche PRAGMAs auf jeder SQLite-Verbindung.
pub fn pragmas_setzen(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

/// Öffnet (oder erstellt) `datenbank.sqlite` im gewählten Datenordner und führt
/// ausstehende Migrationen datenverlustfrei aus.
pub fn datenbank_oeffnen_und_migrieren(datenordner: &Path) -> AppResult<(Connection, i32)> {
    datenbank_migrieren_mit_liste(datenordner, MIGRATIONEN, AKTUELLE_DB_VERSION)
}

/// Interner, für Unit-Tests parametrisierbarer Migrations-Runner.
pub fn datenbank_migrieren_mit_liste(
    datenordner: &Path,
    migrationen: &[(i32, &str, &str)],
    ziel_version: i32,
) -> AppResult<(Connection, i32)> {
    fs::create_dir_all(datenordner)?;
    fs::create_dir_all(datenordner.join("belege"))?;
    fs::create_dir_all(datenordner.join("medien"))?;
    fs::create_dir_all(datenordner.join("sicherungen"))?;

    let hinweis_pfad = datenordner.join("NICHT_MANUELL_AENDERN.txt");
    if !hinweis_pfad.exists() {
        let hinweis_text = "WICHTIGER HINWEIS — ENHED DATENORDNER\r\n\
            ========================================\r\n\r\n\
            Dieser Ordner enthält Ihre Vermietungsdatenbank (datenbank.sqlite),\r\n\
            die archivierten Originalbelege (belege/) und lokale Sicherungen (sicherungen/).\r\n\r\n\
            Bitte benennen Sie Dateien in diesem Ordner NICHT manuell um, verschieben\r\n\
            oder löschen Sie nichts über den Windows-Explorer.\r\n\
            Archivierte Originalbelege sind schreibgeschützt und per SHA-256-Prüfsumme\r\n\
            mit der Datenbank verknüpft.\r\n\r\n\
            Für Backups nutzen Sie direkt in Enhed unter Einstellungen den\r\n\
            „Komplett-Backup (ZIP)“-Export oder „Datenbank sichern“.\r\n";
        let _ = fs::write(&hinweis_pfad, hinweis_text);
    }

    let db_pfad = datenordner.join("datenbank.sqlite");
    let existierte_mit_inhalt = db_pfad
        .metadata()
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false);

    // 1. Schreibgeschützte Versionsprüfung VOR jeglichem Schreibzugriff!
    if existierte_mit_inhalt {
        let ro_conn = Connection::open_with_flags(&db_pfad, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        ro_conn.execute_batch("PRAGMA busy_timeout = 5000;")?;
        let aktuelle_version: i32 =
            ro_conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if aktuelle_version > ziel_version {
            return Err(AppError::DbZuNeu {
                db_version: aktuelle_version,
                app_version: ziel_version,
            });
        }
    }

    // 2. Reguläre Verbindung öffnen & PRAGMAs setzen
    let mut conn = Connection::open(&db_pfad)?;
    pragmas_setzen(&conn)?;

    let aktuelle_version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if aktuelle_version > ziel_version {
        return Err(AppError::DbZuNeu {
            db_version: aktuelle_version,
            app_version: ziel_version,
        });
    }

    let ausstehend: Vec<&(i32, &str, &str)> = migrationen
        .iter()
        .filter(|(v, _, _)| *v > aktuelle_version && *v <= ziel_version)
        .collect();

    if !ausstehend.is_empty() {
        // 3. Vor jeder Migration auf bestehender DB zwingend VACUUM INTO + integrity_check
        if existierte_mit_inhalt {
            let grund = format!("vor_migration_v{}_zu_v{}", aktuelle_version, ziel_version);
            sicherung_erstellen(&conn, datenordner, &grund)?;
        }

        // 4. Jede Migration atomar in einer Transaktion ausführen
        for (version, _name, sql) in ausstehend {
            let tx = conn.transaction()?;
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", version)?;
            tx.commit()?;
        }
    }

    let finale_version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    Ok((conn, finale_version))
}

/// Erstellt eine konsistente Sicherung via `VACUUM INTO` in `<datenordner>/sicherungen/`
/// und prüft die erzeugte Datei unmittelbar mittels `PRAGMA integrity_check`.
pub fn sicherung_erstellen(
    conn: &Connection,
    datenordner: &Path,
    grund: &str,
) -> AppResult<SicherungErgebnis> {
    let sicherungs_ordner = datenordner.join("sicherungen");
    fs::create_dir_all(&sicherungs_ordner)?;

    let zeitstempel = Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    let grund_slug: String = grund
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let grund_slug = if grund_slug.is_empty() {
        "manuell".to_string()
    } else {
        grund_slug
    };

    let mut dateiname = format!("enhed_sicherung_{}_{}.sqlite", zeitstempel, grund_slug);
    let mut ziel_pfad = sicherungs_ordner.join(&dateiname);
    let mut zaehler = 2u32;
    while ziel_pfad.exists() {
        dateiname = format!(
            "enhed_sicherung_{}_{}_{}.sqlite",
            zeitstempel, grund_slug, zaehler
        );
        ziel_pfad = sicherungs_ordner.join(&dateiname);
        zaehler += 1;
    }

    let ziel_str = ziel_pfad
        .to_str()
        .ok_or_else(|| AppError::Intern("Ungültiger UTF-8-Pfad für Sicherung".into()))?;

    conn.execute("VACUUM INTO ?1", params![ziel_str])?;

    // Unabhängige Integritätsprüfung der erzeugten Sicherungsdatei
    let pruef_ergebnis = pruefe_sicherung_integritaet(&ziel_pfad);
    if let Err(err) = pruef_ergebnis {
        let _ = fs::remove_file(&ziel_pfad);
        return Err(err);
    }

    let groesse_bytes = fs::metadata(&ziel_pfad)?.len();
    Ok(SicherungErgebnis {
        dateipfad: ziel_pfad.to_string_lossy().to_string(),
        dateiname,
        groesse_bytes,
        erstellt_am: Local::now().to_rfc3339(),
        integritaet_ok: true,
    })
}

pub fn pruefe_sicherung_integritaet(pfad: &Path) -> AppResult<()> {
    let ro = Connection::open_with_flags(pfad, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    ro.execute_batch("PRAGMA busy_timeout = 5000;")?;
    let mut stmt = ro.prepare("PRAGMA integrity_check")?;
    let zeilen: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;

    if zeilen.len() == 1 && zeilen[0].eq_ignore_ascii_case("ok") {
        Ok(())
    } else {
        Err(AppError::SicherungIntegritaet(zeilen.join("; ")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn erstelle_neue_db_mit_exakt_17_tabellen_und_pragmas() {
        let dir = tempdir().unwrap();
        let (conn, version) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        assert_eq!(version, 4);

        let fk: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk, 1);

        let jm: String = conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(jm.to_lowercase(), "wal");

        let mut stmt = conn
            .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .unwrap();
        let tabellen: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();

        assert_eq!(
            tabellen,
            vec![
                "bankumsaetze",
                "belege",
                "buchungen",
                "darlehen",
                "darlehen_objekte",
                "darlehen_staende",
                "einheit_personen",
                "einheiten",
                "medien",
                "mietkonditionen",
                "nk_abrechnungen",
                "nk_direktzuordnungen",
                "nk_umlageschluessel",
                "objekte",
                "vertraege",
                "zaehler",
                "zaehlerstaende",
            ]
        );
        assert!(dir.path().join("medien").is_dir());
    }

    #[test]
    fn upgrade_von_v1_auf_v2_mit_backup_und_datenintegritaet() {
        let dir = tempdir().unwrap();
        let migs_v1: &[(i32, &str, &str)] = &[(
            1,
            "0001_basis.sql",
            include_str!("../migrations/0001_basis.sql"),
        )];
        let migs_v2: &[(i32, &str, &str)] = &[
            (
                1,
                "0001_basis.sql",
                include_str!("../migrations/0001_basis.sql"),
            ),
            (
                2,
                "0002_medien_und_vermarktung.sql",
                include_str!("../migrations/0002_medien_und_vermarktung.sql"),
            ),
        ];

        // 1. Frische Schema-v1-Datenbank anlegen und mit realistischem Beispielbestand füllen
        {
            let (mut conn, v) = datenbank_migrieren_mit_liste(dir.path(), migs_v1, 1).unwrap();
            assert_eq!(v, 1);
            crate::demo_data::beispielbestand_laden(&mut conn).unwrap();
        }

        // 2. Auf v2 migrieren
        let (conn, v) = datenbank_migrieren_mit_liste(dir.path(), migs_v2, 2).unwrap();
        assert_eq!(v, 2);

        // Vorab-Backup muss existieren und Integritätsprüfung bestehen
        let sicherungen: Vec<_> = fs::read_dir(dir.path().join("sicherungen"))
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert_eq!(sicherungen.len(), 1);
        let backup_name = sicherungen[0].file_name().to_string_lossy().to_string();
        assert!(backup_name.contains("vor_migration_v1_zu_v2"));
        pruefe_sicherung_integritaet(&sicherungen[0].path()).unwrap();

        // Bestehende Daten müssen unverändert vorhanden sein
        let obj_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM objekte", [], |r| r.get(0))
            .unwrap();
        let einh_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM einheiten", [], |r| r.get(0))
            .unwrap();
        let vert_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM vertraege", [], |r| r.get(0))
            .unwrap();
        let buch_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM buchungen", [], |r| r.get(0))
            .unwrap();
        assert_eq!(obj_cnt, 1);
        assert_eq!(einh_cnt, 3);
        assert_eq!(vert_cnt, 2);
        assert!(buch_cnt >= 6);

        // Neue GEG- & Vermarktungsspalten müssen beschreib- und lesbar sein
        conn.execute(
            "UPDATE objekte SET baujahr = 1998, heizungsart = 'Gas', energieausweis_typ = 'bedarf', energiekennwert = 112, energie_gueltig_bis = '2032-05-01' WHERE id = 1",
            [],
        )
        .unwrap();
        let (bj, kw): (Option<i32>, Option<i32>) = conn
            .query_row(
                "SELECT baujahr, energiekennwert FROM objekte WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(bj, Some(1998));
        assert_eq!(kw, Some(112));

        conn.execute(
            "UPDATE einheiten SET zimmerzahl_zehntel = 35, etage = 'OG links', balkon_terrasse = 'Balkon', stellplatz = 'Außenstellplatz', ausstattung_kurz = 'EBK, Parkett' WHERE id = 2",
            [],
        )
        .unwrap();
        let (zim, et): (Option<i32>, Option<String>) = conn
            .query_row(
                "SELECT zimmerzahl_zehntel, etage FROM einheiten WHERE id = 2",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(zim, Some(35));
        assert_eq!(et.as_deref(), Some("OG links"));

        // Tabelle medien muss nutzbar sein
        let med_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM medien", [], |r| r.get(0))
            .unwrap();
        assert_eq!(med_cnt, 0);
    }

    #[test]
    fn upgrade_von_v2_auf_v3_mit_backup_und_datenintegritaet() {
        let dir = tempdir().unwrap();
        let migs_v1: &[(i32, &str, &str)] = &[(
            1,
            "0001_basis.sql",
            include_str!("../migrations/0001_basis.sql"),
        )];
        let migs_v2: &[(i32, &str, &str)] = &[
            (
                1,
                "0001_basis.sql",
                include_str!("../migrations/0001_basis.sql"),
            ),
            (
                2,
                "0002_medien_und_vermarktung.sql",
                include_str!("../migrations/0002_medien_und_vermarktung.sql"),
            ),
        ];

        // 1. Mit v1 + Beispielbestand starten
        {
            let (mut conn, v) = datenbank_migrieren_mit_liste(dir.path(), migs_v1, 1).unwrap();
            assert_eq!(v, 1);
            crate::demo_data::beispielbestand_laden(&mut conn).unwrap();
        }

        // 2. Auf v2 migrieren und ein Medium anlegen
        {
            let (conn, v) = datenbank_migrieren_mit_liste(dir.path(), migs_v2, 2).unwrap();
            assert_eq!(v, 2);
            conn.execute(
                "INSERT INTO medien (objekt_id, kategorie, titel, fuer_inserat, ist_titelbild, sortierung, datei_relativ, original_dateiname, mime_type, groesse_bytes, sha256)
                 VALUES (1, 'foto', 'Fassade', 1, 1, 1, 'medien/lindenstrasse-14/foto_fassade.jpg', 'fassade.jpg', 'image/jpeg', 123, '0000000000000000000000000000000000000000000000000000000000000000')",
                [],
            )
            .unwrap();
        }

        // 3. Auf v3 migrieren
        let (conn, v) = datenbank_migrieren_mit_liste(
            dir.path(),
            &MIGRATIONEN[..3],
            3,
        )
        .unwrap();
        assert_eq!(v, 3);

        // Backup vor_migration_v2_zu_v3 prüfen
        let sicherungen: Vec<String> = fs::read_dir(dir.path().join("sicherungen"))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| {
                pruefe_sicherung_integritaet(&e.path()).unwrap();
                e.file_name().to_string_lossy().to_string()
            })
            .collect();
        assert!(sicherungen
            .iter()
            .any(|name| name.contains("vor_migration_v2_zu_v3")));

        // Alte Daten und Medium müssen vollständig erhalten sein
        let obj_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM objekte", [], |r| r.get(0))
            .unwrap();
        let med_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM medien", [], |r| r.get(0))
            .unwrap();
        assert_eq!(obj_cnt, 1);
        assert_eq!(med_cnt, 1);

        // Neue Tabellen & Spalte darlehen_id in medien prüfen
        conn.execute(
            "INSERT INTO darlehen (bezeichnung, bank, typ, ursprungsbetrag_cent, zinssatz_bp, rate_cent, zahlungsrhythmus, stichtag, restschuld_stichtag_cent)
             VALUES ('Hauptdarlehen', 'Sparkasse', 'annuitaet', 25000000, 325, 110000, 'monatlich', '2025-12-31', 21000000)",
            [],
        )
        .unwrap();
        let d_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO darlehen_objekte (darlehen_id, objekt_id, anteil_prozent) VALUES (?1, 1, 100)",
            params![d_id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO darlehen_staende (darlehen_id, stichtag, restschuld_cent, zinsen_jahr_cent, tilgung_jahr_cent) VALUES (?1, '2025-12-31', 21000000, 700000, 620000)",
            params![d_id],
        )
        .unwrap();
        let d_med: Option<i64> = conn
            .query_row("SELECT darlehen_id FROM medien LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(d_med, None);
    }

    #[test]
    fn upgrade_von_v3_auf_v4_mit_backup_und_datenintegritaet() {
        let dir = tempdir().unwrap();

        // 1. Mit v1 + Beispielbestand starten
        {
            let (mut conn, v) =
                datenbank_migrieren_mit_liste(dir.path(), &MIGRATIONEN[..1], 1).unwrap();
            assert_eq!(v, 1);
            crate::demo_data::beispielbestand_laden(&mut conn).unwrap();
        }

        // 2. Auf v2 und dann v3 migrieren, Darlehen anlegen
        {
            let (_, v2) = datenbank_migrieren_mit_liste(dir.path(), &MIGRATIONEN[..2], 2).unwrap();
            assert_eq!(v2, 2);
            let (conn, v3) =
                datenbank_migrieren_mit_liste(dir.path(), &MIGRATIONEN[..3], 3).unwrap();
            assert_eq!(v3, 3);

            conn.execute(
                "INSERT INTO darlehen (bezeichnung, bank, typ, ursprungsbetrag_cent, zinssatz_bp, rate_cent, zahlungsrhythmus, stichtag, restschuld_stichtag_cent)
                 VALUES ('Bestandsdarlehen', 'Sparkasse', 'annuitaet', 15000000, 310, 75000, 'monatlich', '2025-12-31', 12000000)",
                [],
            )
            .unwrap();
            let did = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO darlehen_objekte (darlehen_id, objekt_id, anteil_prozent) VALUES (?1, 1, 100)",
                params![did],
            )
            .unwrap();
        }

        // 3. Auf aktuelle v4 migrieren
        let (conn, v4) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        assert_eq!(v4, 4);

        // Backup vor_migration_v3_zu_v4 prüfen
        let sicherungen: Vec<String> = fs::read_dir(dir.path().join("sicherungen"))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| {
                pruefe_sicherung_integritaet(&e.path()).unwrap();
                e.file_name().to_string_lossy().to_string()
            })
            .collect();
        assert!(sicherungen
            .iter()
            .any(|name| name.contains("vor_migration_v3_zu_v4")));

        // Vorherige Daten (Objekte, Einheiten, Darlehen) müssen vollständig erhalten sein
        let obj_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM objekte", [], |r| r.get(0))
            .unwrap();
        let darl_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM darlehen", [], |r| r.get(0))
            .unwrap();
        assert_eq!(obj_cnt, 1);
        assert_eq!(darl_cnt, 1);

        // Alle 5 neuen Tabellen müssen nutzbar sein
        conn.execute(
            "INSERT INTO zaehler (objekt_id, einheit_id, art, zaehlernummer, bezeichnung, einheit_label)
             VALUES (1, 1, 'kaltwasser', 'KW-100', 'Kaltwasser Küche', 'm³')",
            [],
        )
        .unwrap();
        let zid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO zaehlerstaende (zaehler_id, datum, stand_tausendstel, anlass)
             VALUES (?1, '2025-12-31', 120000, 'jahresablesung')",
            params![zid],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO nk_umlageschluessel (objekt_id, kostenart, schluessel, zaehler_art)
             VALUES (1, 'wasser_abwasser', 'verbrauch_zaehler', 'kaltwasser')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO nk_abrechnungen (objekt_id, jahr, zeitraum_von, zeitraum_bis, status)
             VALUES (1, 2025, '2025-01-01', '2025-12-31', 'entwurf')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO nk_direktzuordnungen (objekt_id, zeitraum_von, zeitraum_bis, kostenart, einheit_id, betrag_cent)
             VALUES (1, '2025-01-01', '2025-12-31', 'instandhaltung', 1, 5000)",
            [],
        )
        .unwrap();
    }

    #[test]
    fn migration_erstellt_gepruefte_sicherung_und_migriert_transaktional() {
        let dir = tempdir().unwrap();
        {
            let (conn, v) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
            assert_eq!(v, 4);
            conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Testobjekt')", [])
                .unwrap();
        }

        let migs_v5: &[(i32, &str, &str)] = &[
            (
                1,
                "0001_basis.sql",
                include_str!("../migrations/0001_basis.sql"),
            ),
            (
                2,
                "0002_medien_und_vermarktung.sql",
                include_str!("../migrations/0002_medien_und_vermarktung.sql"),
            ),
            (
                3,
                "0003_finanzierungen.sql",
                include_str!("../migrations/0003_finanzierungen.sql"),
            ),
            (
                4,
                "0004_zaehler_und_nk.sql",
                include_str!("../migrations/0004_zaehler_und_nk.sql"),
            ),
            (
                5,
                "0005_test.sql",
                "ALTER TABLE objekte ADD COLUMN test_spalte TEXT NOT NULL DEFAULT 'ok';",
            ),
        ];

        let (conn, v) = datenbank_migrieren_mit_liste(dir.path(), migs_v5, 5).unwrap();
        assert_eq!(v, 5);

        let wert: String = conn
            .query_row("SELECT test_spalte FROM objekte LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(wert, "ok");

        // Sicherung im Ordner sicherungen/ muss angelegt und valide sein
        let sicherungen: Vec<_> = fs::read_dir(dir.path().join("sicherungen"))
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert_eq!(sicherungen.len(), 1);
        pruefe_sicherung_integritaet(&sicherungen[0].path()).unwrap();
    }

    #[test]
    fn neuere_db_bricht_schreibgeschuetzt_ab() {
        let dir = tempdir().unwrap();
        {
            let (conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
            conn.pragma_update(None, "user_version", 99).unwrap();
        }

        let err = datenbank_oeffnen_und_migrieren(dir.path()).unwrap_err();
        assert!(matches!(
            err,
            AppError::DbZuNeu {
                db_version: 99,
                app_version: 4
            }
        ));
    }

    #[test]
    fn fehlerhafte_migration_rollt_transaktion_zurueck() {
        let dir = tempdir().unwrap();
        {
            let (conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
            conn.execute("INSERT INTO objekte (bezeichnung) VALUES ('Bleibt')", [])
                .unwrap();
        }

        let fehler_migs: &[(i32, &str, &str)] = &[
            (
                1,
                "0001_basis.sql",
                include_str!("../migrations/0001_basis.sql"),
            ),
            (
                2,
                "0002_medien_und_vermarktung.sql",
                include_str!("../migrations/0002_medien_und_vermarktung.sql"),
            ),
            (
                3,
                "0003_finanzierungen.sql",
                include_str!("../migrations/0003_finanzierungen.sql"),
            ),
            (
                4,
                "0004_zaehler_und_nk.sql",
                include_str!("../migrations/0004_zaehler_und_nk.sql"),
            ),
            (
                5,
                "0005_kaputt.sql",
                "DELETE FROM objekte; INVALID SQL STATEMENT;",
            ),
        ];

        assert!(datenbank_migrieren_mit_liste(dir.path(), fehler_migs, 5).is_err());

        // Daten müssen unversehrt geblieben und user_version noch 4 sein
        let (conn, v) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        assert_eq!(v, 4);
        let anzahl: i64 = conn
            .query_row("SELECT COUNT(*) FROM objekte", [], |r| r.get(0))
            .unwrap();
        assert_eq!(anzahl, 1);
    }

    #[test]
    fn manuelle_sicherung_erfolgreich_und_geprueft() {
        let dir = tempdir().unwrap();
        let (conn, _) = datenbank_oeffnen_und_migrieren(dir.path()).unwrap();
        let erg = sicherung_erstellen(&conn, dir.path(), "manuell").unwrap();
        assert!(erg.integritaet_ok);
        assert!(erg.groesse_bytes > 0);
        assert!(Path::new(&erg.dateipfad).exists());
    }

    #[test]
    fn app_state_merkt_db_zu_neu_beim_start_und_leert_bei_erfolg() {
        let dir_neu = tempdir().unwrap();
        {
            let (conn, _) = datenbank_oeffnen_und_migrieren(dir_neu.path()).unwrap();
            conn.pragma_update(None, "user_version", 42).unwrap();
        }
        let dir_ok = tempdir().unwrap();

        let state = AppState::neu(Einstellungen::default());
        assert!(matches!(
            state.oeffne_datenordner(dir_neu.path()),
            Err(AppError::DbZuNeu {
                db_version: 42,
                app_version: 4
            })
        ));
        let status = state.datenordner_status().unwrap();
        assert!(!status.verbunden);
        assert!(status.schreibgeschuetzt);
        assert_eq!(status.schema_version, 42);
        assert!(status.fehler.is_some());

        // Nach Wechsel auf kompatiblen Ordner wird der Fehlerstatus zurückgesetzt
        assert_eq!(state.oeffne_datenordner(dir_ok.path()).unwrap(), 4);
        let status_ok = state.datenordner_status().unwrap();
        assert!(status_ok.verbunden);
        assert!(!status_ok.schreibgeschuetzt);
        assert_eq!(status_ok.schema_version, 4);
        assert!(status_ok.fehler.is_none());
    }
}
