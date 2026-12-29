pub mod anlage_v;
pub mod beleg_archiv;
pub mod commands_core;
pub mod csv_import;
pub mod dashboard;
pub mod db;
pub mod demo_data;
pub mod error;
pub mod error_log;
pub mod finanzierungen;
pub mod girocode;
pub mod grundriss_renderer;
pub mod ki_client;
mod ki_setup;
mod ki_auftrag;
pub mod kostenarten;
pub mod medien;
pub mod mietkonto;
pub mod models;
pub mod nk_abrechnung;
pub mod settings;
pub mod vermarktung;
pub mod zaehler;

pub use db::AppState;

use std::path::PathBuf;
use tauri::Manager;

use crate::error::AppError;

fn installiere_panic_hook() {
    let alter_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let ort = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_else(|| "unbekannt".to_string());
        let msg = info
            .payload()
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(String::as_str))
            .unwrap_or("Panic ohne Nachricht");
        error_log::log_fehler("panic", &format!("{} ({})", msg, ort));
        alter_hook(info);
    }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    installiere_panic_hook();

    let einstellungen = match settings::einstellungen_laden() {
        Ok(e) => e,
        Err(err) => {
            error_log::log_fehler("start::einstellungen_laden", &err.to_string());
            settings::Einstellungen::default()
        }
    };
    let app_state = AppState::neu(einstellungen.clone());

    if let Some(ref pfad) = einstellungen.datenordner {
        if !pfad.trim().is_empty() {
            if let Err(err) = app_state.oeffne_bestehenden_datenordner(&PathBuf::from(pfad)) {
                if !matches!(err, AppError::DbZuNeu { .. }) {
                    error_log::log_fehler("start::oeffne_datenordner", &err.to_string());
                }
            }
        }
    }

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }))
            .plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .manage(app_state)
        .manage(ki_auftrag::Austausch::default())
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
            commands_core::einheit_personen_alle,
            commands_core::einheit_person_speichern,
            commands_core::einheit_person_loeschen,
            commands_core::vertraege_liste,
            commands_core::vertrag_speichern,
            commands_core::vertrag_loeschen,
            commands_core::mietkonditionen_liste,
            commands_core::mietkondition_speichern,
            commands_core::mietkondition_loeschen,
            commands_core::mietkonto_berechnen,
            commands_core::mietkonten_alle_berechnen,
            commands_core::buchungen_liste,
            commands_core::buchung_speichern,
            commands_core::buchung_als_bezahlt_markieren,
            commands_core::buchung_loeschen,
            commands_core::girocode_erzeugen,
            commands_core::belege_liste,
            commands_core::beleg_datei_lesen,
            commands_core::beleg_und_buchungen_speichern,
            commands_core::aussteller_gedaechtnis,
            commands_core::anlage_v_berechnen,
            anlage_v::anlage_v_koffer_exportieren,
            dashboard::dashboard_daten,
            commands_core::text_datei_speichern,
            commands_core::extern_oeffnen,
            medien::medien_auflisten,
            medien::medium_hinzufuegen,
            medien::medium_aktualisieren,
            medien::medium_loeschen,
            medien::medium_datei_lesen,
            error_log::frontend_fehler_loggen,
            csv_import::csv_vorschau,
            csv_import::csv_importieren,
            csv_import::bankumsaetze_mit_vorschlaegen,
            csv_import::bankumsatz_mit_offener_buchung_abgleichen,
            csv_import::bankumsatz_als_buchung_zuordnen,
            csv_import::bankumsatz_ignorieren,
            csv_import::bankumsatz_status_zuruecksetzen,
            ki_setup::ki_status,
            ki_setup::ki_einrichten,
            ki_client::ki_start,
            ki_auftrag::ki_uebergabe,
            grundriss_renderer::grundriss_entwurf_speichern,
            grundriss_renderer::grundriss_entwurf_laden,
            grundriss_renderer::grundriss_svg_exportieren,
            ki_client::grundriss_plan_rendern,
            ki_client::grundriss_als_inserat_speichern,
            vermarktung::inserat_paket_exportieren,
            finanzierungen::darlehen_liste,
            finanzierungen::darlehen_speichern,
            finanzierungen::darlehen_loeschen,
            finanzierungen::darlehen_stand_speichern,
            finanzierungen::darlehen_stand_loeschen,
            finanzierungen::darlehen_berechnen,
            finanzierungen::finanzierungen_uebersicht,
            zaehler::zaehler_liste,
            zaehler::zaehler_speichern,
            zaehler::zaehler_loeschen,
            zaehler::zaehler_wechseln,
            zaehler::zaehlerstaende_liste,
            zaehler::zaehlerstand_speichern,
            zaehler::zaehlerstaende_stapel_speichern,
            zaehler::zaehlerstand_loeschen,
            zaehler::zaehler_verbrauch_uebersicht,
            nk_abrechnung::nk_umlageschluessel_liste,
            nk_abrechnung::nk_umlageschluessel_speichern,
            nk_abrechnung::nk_direktzuordnungen_liste,
            nk_abrechnung::nk_direktzuordnungen_speichern,
            nk_abrechnung::nk_abrechnung_berechnen,
            nk_abrechnung::nk_abrechnung_abschliessen,
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von Enhed");
}
