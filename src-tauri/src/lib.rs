pub mod beleg_archiv;
pub mod commands_core;
pub mod csv_import;
pub mod db;
pub mod demo_data;
pub mod error;
pub mod girocode;
pub mod ki_client;
pub mod kostenarten;
pub mod mietkonto;
pub mod models;
pub mod settings;

pub use db::AppState;

use std::path::PathBuf;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let einstellungen = settings::einstellungen_laden().unwrap_or_default();
    let app_state = AppState::neu(einstellungen.clone());

    if let Some(ref pfad) = einstellungen.datenordner {
        if !pfad.trim().is_empty() {
            let _ = app_state.oeffne_datenordner(&PathBuf::from(pfad));
        }
    }

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            commands_core::einstellungen_laden,
            commands_core::einstellungen_speichern,
            commands_core::datenordner_waehlen_und_oeffnen,
            commands_core::datenordner_status,
            commands_core::ki_api_schluessel_speichern,
            commands_core::ki_api_schluessel_loeschen,
            commands_core::sicherung_erstellen,
            commands_core::beispielbestand_laden,
            commands_core::bestand_neu_anlegen,
            commands_core::bestand_pruefen,
            commands_core::bestand_zip_exportieren,
            commands_core::objekte_liste,
            commands_core::objekt_speichern,
            commands_core::objekt_loeschen,
            commands_core::einheiten_liste,
            commands_core::einheit_speichern,
            commands_core::einheit_loeschen,
            commands_core::flaechen_aufteilung,
            commands_core::einheit_personen_liste,
            commands_core::einheit_person_speichern,
            commands_core::einheit_person_loeschen,
            commands_core::vertraege_liste,
            commands_core::vertrag_speichern,
            commands_core::vertrag_loeschen,
            commands_core::mietkonditionen_liste,
            commands_core::mietkondition_speichern,
            commands_core::mietkondition_loeschen,
            commands_core::mietkonto_berechnen,
            commands_core::buchungen_liste,
            commands_core::buchung_speichern,
            commands_core::buchung_als_bezahlt_markieren,
            commands_core::buchung_loeschen,
            commands_core::girocode_erzeugen,
            commands_core::belege_liste,
            commands_core::beleg_datei_lesen,
            commands_core::beleg_und_buchungen_speichern,
            commands_core::aussteller_gedaechtnis,
            commands_core::extern_oeffnen,
            csv_import::csv_vorschau,
            csv_import::csv_importieren,
            csv_import::bankumsaetze_mit_vorschlaegen,
            csv_import::bankumsatz_mit_offener_buchung_abgleichen,
            csv_import::bankumsatz_als_buchung_zuordnen,
            csv_import::bankumsatz_ignorieren,
            csv_import::bankumsatz_status_zuruecksetzen,
            ki_client::ki_beleg_auslesen,
            ki_client::ki_vertrag_auslesen,
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von Enhed");
}
