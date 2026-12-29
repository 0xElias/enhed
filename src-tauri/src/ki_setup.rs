//! Lokale Erkennung und Einrichtung. Aus der WebView kommen nur Anbieter und
//! Aktion, nie Befehle, Pfade, Paketnamen oder Zugangsdaten.
use directories::BaseDirs;
use serde::Serialize;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::{
    env,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

#[derive(Serialize)]
pub struct KiStatus {
    pub installiert: bool,
    pub angemeldet: Option<bool>,
    pub hinweis: String,
    pub installation: bool,
    pub anmeldung: bool,
}

struct Dienst {
    programm: &'static str,
    paket: &'static str,
    status: &'static [&'static str],
    login: &'static [&'static str],
}

fn dienst(id: &str) -> Result<Dienst, String> {
    Ok(match id {
        "codex" => Dienst {
            programm: "codex",
            paket: "OpenAI.Codex",
            status: &["login", "status"],
            login: &["login"],
        },
        "claude" => Dienst {
            programm: "claude",
            paket: "Anthropic.ClaudeCode",
            status: &["auth", "status", "--json"],
            login: &["auth", "login"],
        },
        "agy" => Dienst {
            programm: "agy",
            paket: "Google.AntigravityCLI",
            status: &["login", "--status"],
            login: &["login"],
        },
        _ => return Err("Dieser KI-Anbieter ist nicht eingerichtet.".into()),
    })
}

fn finde(ordner: &[PathBuf], name: &str) -> Option<PathBuf> {
    let exe = format!("{name}{}", env::consts::EXE_SUFFIX);
    ordner
        .iter()
        .filter(|p| p.is_absolute())
        .map(|p| p.join(&exe))
        .find(|p| p.is_file())
}

#[cfg(windows)]
fn desktop_cli(id: &str) -> windows::core::Result<Vec<PathBuf>> {
    use windows::{core::HSTRING, Management::Deployment::PackageManager};
    // Nur das CLI im registrierten Paket, niemals die gleichnamige Desktop-GUI.
    let familie = match id {
        "codex" => "OpenAI.Codex_2p2nqsd0c76g0",
        "claude" => "Claude_pzs8sxrjxfjjc",
        _ => return Ok(Vec::new()),
    };
    let pakete = PackageManager::new()?
        .FindPackagesByUserSecurityIdPackageFamilyName(&HSTRING::new(), &HSTRING::from(familie))?;
    let mut pfade = vec![];
    for paket in pakete {
        pfade.push(PathBuf::from(paket.InstalledPath()?.to_os_string()).join("app/resources"));
    }
    Ok(pfade)
}

fn paketordner(root: &Path, paket: &str) -> PathBuf {
    root.join(format!(
        "Packages/{paket}_Microsoft.Winget.Source_8wekyb3d8bbwe"
    ))
}

fn verzeichnisse(d: &Dienst) -> (Vec<PathBuf>, bool) {
    let mut ordner = Vec::new();
    #[cfg(windows)]
    let vollstaendig = match desktop_cli(d.programm) {
        Ok(pfade) => {
            ordner.extend(pfade);
            true
        }
        Err(_) => false,
    };
    #[cfg(not(windows))]
    let vollstaendig = true;
    if cfg!(windows) {
        let benutzer = BaseDirs::new().map(|b| b.data_local_dir().join("Microsoft/WinGet"));
        let system = env::var_os("ProgramFiles").map(|p| PathBuf::from(p).join("WinGet"));
        for root in benutzer.into_iter().chain(system) {
            let paket = paketordner(&root, d.paket);
            ordner.extend([root.join("Links"), paket.join("bin"), paket]);
        }
        if let Some(base) = BaseDirs::new() {
            ordner.push(base.data_dir().join("npm"));
            if d.programm == "agy" {
                ordner.push(
                    base.data_local_dir()
                        .join("Programs/Antigravity/resources/app/bin"),
                );
            }
        }
    }
    if let Some(base) = BaseDirs::new() {
        ordner.push(base.home_dir().join(".local/bin"));
    }
    ordner.extend(env::split_paths(&env::var_os("PATH").unwrap_or_default()));
    (ordner, vollstaendig)
}

#[derive(Clone, PartialEq, Eq, Debug)]
struct Programm {
    exe: PathBuf,
    skript: Option<PathBuf>,
}

fn kandidaten(d: &Dienst, ordner: &[PathBuf]) -> Vec<Programm> {
    let mut liste = Vec::new();
    let mut namen = vec![d.programm];
    if cfg!(windows) && d.programm == "codex" {
        namen.push(if cfg!(target_arch = "aarch64") {
            "codex-aarch64-pc-windows-msvc"
        } else {
            "codex-x86_64-pc-windows-msvc"
        });
    }
    let mut aufnehmen = |p: Programm| {
        if !liste.contains(&p) {
            liste.push(p);
        }
    };
    for pfad in ordner.iter().filter(|p| p.is_absolute()) {
        for name in &namen {
            if let Some(exe) = finde(std::slice::from_ref(pfad), name) {
                if d.programm == "claude"
                    && cfg!(windows)
                    && (pfad.join("resources/app.asar").is_file()
                        || pfad.join("chrome_elf.dll").is_file())
                {
                    continue;
                }
                aufnehmen(Programm { exe, skript: None });
            }
        }
        if cfg!(windows) {
            let js = match d.programm {
                "codex" => "node_modules/@openai/codex/bin/codex.js",
                "claude" => "node_modules/@anthropic-ai/claude-code/cli.js",
                _ => continue,
            };
            let skript = pfad.join(js);
            if skript.is_file() {
                if let Some(exe) = finde(ordner, "node") {
                    aufnehmen(Programm {
                        exe,
                        skript: Some(skript),
                    });
                }
            }
        }
    }
    liste
}

fn winget() -> Option<PathBuf> {
    if !cfg!(windows) {
        return None;
    }
    let pfad = BaseDirs::new()?
        .data_local_dir()
        .join("Microsoft/WindowsApps/winget.exe");
    // App-Ausführungsaliase sind unter Windows Reparse Points.
    pfad.symlink_metadata()
        .ok()
        .filter(|m| !m.is_dir())
        .map(|_| pfad)
}

/// Ausschließlich für lokale Prozesse verwenden. Nutzerkonfiguration und
/// Schlüsselbund bleiben unberührt. Keine .cmd-Dateien und kein Shell-Parser.
fn befehl(programm: &Programm) -> Command {
    let mut cmd = Command::new(&programm.exe);
    if let Some(js) = &programm.skript {
        cmd.arg(js);
    }
    for key in [
        "OPENAI_API_KEY",
        "CODEX_API_KEY",
        "OPENAI_BASE_URL",
        "CODEX_ACCESS_TOKEN",
        "OPENAI_ACCESS_TOKEN",
        "OPENAI_WORKLOAD_IDENTITY_TOKEN",
        "CODEX_WORKLOAD_IDENTITY_TOKEN",
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "AGY_ADC_AUTH",
        "GOOGLE_GENAI_USE_VERTEXAI",
        "GOOGLE_GENAI_USE_ENTERPRISE",
        "GOOGLE_GEMINI_BASE_URL",
        "GOOGLE_CLOUD_PROJECT",
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "ANTHROPIC_BASE_URL",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
        "NODE_OPTIONS",
    ] {
        cmd.env_remove(key);
    }
    cmd
}

fn angemeldet(id: &str, erfolg: bool, stdout: &[u8], stderr: &[u8]) -> bool {
    erfolg
        && match id {
            // Auch die Anmeldung mit einem API-Schlüssel liefert Exitcode 0.
            "codex" => [stdout, stderr].iter().any(|daten| {
                String::from_utf8_lossy(daten)
                    .lines()
                    .any(|s| s.trim() == "Logged in using ChatGPT")
            }),
            "claude" => serde_json::from_slice::<serde_json::Value>(stdout)
                .is_ok_and(|v| v["loggedIn"] == true && v["authMethod"] == "claude.ai"),
            // agy login --status liefert 0 nur bei aktiver Kontoanmeldung.
            "agy" => true,
            _ => false,
        }
}

fn hintergrund(cmd: &mut Command, ordner: &Path) {
    cmd.current_dir(ordner).stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
}

fn pruefen(id: &str, mut cmd: Command) -> Result<bool, String> {
    let fehler = "Anmeldung konnte nicht geprüft werden. Bitte erneut versuchen.";
    let ordner = tempfile::tempdir().map_err(|_| fehler)?;
    hintergrund(&mut cmd, ordner.path());
    cmd.args(dienst(id)?.status)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let daten = warten(&mut cmd, fehler)?;
    if !daten.status.success() && daten.status.code() != Some(1) {
        return Err(fehler.into());
    }
    Ok(angemeldet(
        id,
        daten.status.success(),
        &daten.stdout,
        &daten.stderr,
    ))
}

fn warten(cmd: &mut Command, fehler: &str) -> Result<std::process::Output, String> {
    let mut prozess = cmd.spawn().map_err(|_| fehler)?;
    let start = Instant::now();
    loop {
        match prozess.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() < Duration::from_secs(12) => {
                std::thread::sleep(Duration::from_millis(100))
            }
            _ => {
                let _ = prozess.kill();
                let _ = prozess.wait();
                return Err(fehler.into());
            }
        }
    }
    prozess.wait_with_output().map_err(|_| fehler.to_owned())
}

fn auswahl(
    liste: Vec<Programm>,
    mut test: impl FnMut(&Programm) -> Result<bool, String>,
) -> Result<Option<(Programm, bool)>, String> {
    let mut fallback = None;
    let mut fehler = None;
    for programm in liste {
        match test(&programm) {
            Ok(true) => return Ok(Some((programm, true))),
            Ok(false) => {
                fallback.get_or_insert((programm, false));
            }
            Err(e) => fehler = Some(e),
        }
    }
    if let Some(e) = fehler.filter(|_| fallback.is_none()) {
        return Err(e);
    }
    Ok(fallback)
}

fn installiert(code: Option<i32>) -> Result<bool, String> {
    match code.map(|c| c as u32) {
        Some(0) => Ok(true),
        Some(0x8A150014) => Ok(false), // APPINSTALLER_CLI_ERROR_NO_APPLICATIONS_FOUND
        _ => Err(
            "Windows konnte die installierten Programme nicht prüfen. Bitte erneut prüfen.".into(),
        ),
    }
}

fn paket_vorhanden(d: &Dienst, winget: PathBuf) -> Result<bool, String> {
    let fehler = "Windows konnte die installierten Programme nicht prüfen. Bitte erneut prüfen.";
    let ordner = tempfile::tempdir().map_err(|_| fehler)?;
    let mut cmd = Command::new(winget);
    hintergrund(&mut cmd, ordner.path());
    cmd.args([
        "list",
        "--source",
        "winget",
        "--id",
        d.paket,
        "--exact",
        "--disable-interactivity",
    ])
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    installiert(warten(&mut cmd, fehler)?.status.code())
}

fn suchen(id: &str) -> Result<Option<(Programm, bool)>, String> {
    let d = dienst(id)?;
    let (ordner, vollstaendig) = verzeichnisse(&d);
    let gefunden = auswahl(kandidaten(&d, &ordner), |p| pruefen(id, befehl(p)))?;
    if gefunden.is_none() {
        if !vollstaendig {
            return Err("Windows konnte die Desktop-App nicht prüfen. Bitte erneut prüfen.".into());
        }
        if let Some(manager) = winget() {
            if paket_vorhanden(&d, manager)? {
                return Err(format!("{} ist installiert, aber Enhed findet das Startprogramm nicht. Bitte prüfen Sie die Installation.", d.paket));
            }
        }
    }
    Ok(gefunden)
}

fn status(id: &str) -> Result<KiStatus, String> {
    let d = dienst(id)?;
    let gefunden = suchen(id)?;
    let Some((_, aktiv)) = gefunden else {
        let installation = winget().is_some();
        return Ok(KiStatus {
            installiert: false,
            angemeldet: None,
            installation,
            anmeldung: false,
            hinweis: if installation {
                format!("Kein passendes Kommandozeilenprogramm gefunden. Enhed kann {} mit Windows installieren.", d.paket)
            } else {
                format!(
                    "Bitte {} installieren und im Terminal anmelden.",
                    d.programm
                )
            },
        });
    };
    let hinweis = match (id, aktiv) {
        (_, true) => "Konto erkannt. Es wurde keine KI-Anfrage gesendet.",
        ("codex", _) => "Bitte bei Codex mit ChatGPT anmelden.",
        ("claude", _) => "Bitte in Claude Code mit dem persönlichen Claude-Konto anmelden.",
        _ => "Bitte bei Antigravity mit dem Google-Konto anmelden.",
    }
    .into();
    Ok(KiStatus {
        installiert: true,
        angemeldet: Some(aktiv),
        hinweis,
        installation: false,
        anmeldung: cfg!(windows) && !aktiv,
    })
}

pub fn gepruefter_befehl(id: &str) -> Result<Command, String> {
    match suchen(id)? {
        Some((programm, true)) => Ok(befehl(&programm)),
        _ => Err("Bitte unter Einstellungen → KI verbinden den Zugang prüfen und anmelden.".into()),
    }
}

#[tauri::command]
pub async fn ki_status(anbieter: String) -> Result<KiStatus, String> {
    tauri::async_runtime::spawn_blocking(move || status(&anbieter))
        .await
        .map_err(|_| "Verbindung konnte nicht geprüft werden.")?
}

fn einrichten(id: &str, aktion: &str) -> Result<String, String> {
    let d = dienst(id)?;
    match aktion {
        "installieren" if cfg!(windows) => {
            static INSTALLATION: std::sync::Mutex<()> = std::sync::Mutex::new(());
            let _guard = INSTALLATION.try_lock().map_err(|_| "Eine Installation läuft bereits. Bitte warten Sie und prüfen Sie anschließend erneut.")?;
            if suchen(id)?.is_some() {
                return Ok("Bereits installiert.".into());
            }
            let mut cmd = Command::new(winget().ok_or("Der Windows-Paketmanager fehlt.")?);
            let ordner = tempfile::tempdir().map_err(|_| "Arbeitsordner fehlt.")?;
            hintergrund(&mut cmd, ordner.path());
            let ende = cmd
                .args([
                    "install",
                    "--source",
                    "winget",
                    "--id",
                    d.paket,
                    "--exact",
                    "--silent",
                    "--disable-interactivity",
                    "--no-upgrade",
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map_err(|_| "Windows konnte den Paketmanager nicht starten.")?;
            // Auch nach einem gleichzeitigen Installationsversuch zählt der tatsächliche Zustand.
            if suchen(id)?.is_none() {
                return Err(format!("{} konnte nicht eingerichtet werden (Windows-Code {:08X}). Bitte erneut prüfen.", d.paket, ende.code().unwrap_or(-1) as u32));
            }
            Ok("Installation abgeschlossen. Jetzt beim Anbieter anmelden.".into())
        }
        "anmelden" if cfg!(windows) => {
            let (programm, aktiv) = suchen(id)?.ok_or("Bitte das Programm zuerst installieren.")?;
            if aktiv {
                return Ok("Konto bereits verbunden.".into());
            }
            let mut cmd = befehl(&programm);
            let ordner = tempfile::tempdir().map_err(|_| "Arbeitsordner fehlt.")?;
            // Der Hersteller führt die Anmeldung selbst durch. Keine Umleitung von
            // Einmalcodes, URLs oder Tokens an die WebView.
            #[cfg(windows)]
            cmd.creation_flags(0x00000010); // CREATE_NEW_CONSOLE
            let mut kind = cmd
                .current_dir(ordner.path())
                .args(d.login)
                .spawn()
                .map_err(|_| "Das Anmeldefenster konnte nicht geöffnet werden.")?;
            std::thread::spawn(move || {
                let _ = kind.wait();
                drop(ordner);
            });
            Ok("Folgen Sie der Anmeldung beim Anbieter und prüfen Sie anschließend die Verbindung.".into())
        }
        _ => Err("Diese Einrichtung ist hier nicht verfügbar.".into()),
    }
}

#[tauri::command]
pub async fn ki_einrichten(anbieter: String, aktion: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || einrichten(&anbieter, &aktion))
        .await
        .map_err(|_| "Die Einrichtung wurde unterbrochen.")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paketpruefung_nur_eindeutig_fehlend_erlaubt_installation() {
        assert_eq!(installiert(Some(0)), Ok(true));
        assert_eq!(installiert(Some(0x8a150014u32 as i32)), Ok(false));
        assert!(installiert(Some(0x8a150061u32 as i32)).is_err());
        assert!(installiert(None).is_err());
    }

    #[test]
    fn angemeldeter_zugang_gewinnt_auch_nach_fehler() {
        let liste: Vec<_> = ["defekt", "abgemeldet", "verbunden"]
            .map(|name| Programm {
                exe: name.into(),
                skript: None,
            })
            .into();
        assert!(auswahl(liste.clone(), |_| Err("Fehler".into())).is_err());
        let (p, aktiv) = auswahl(liste, |p| match p.exe.to_str().unwrap() {
            "defekt" => Err("Fehler".into()),
            "verbunden" => Ok(true),
            _ => Ok(false),
        })
        .unwrap()
        .unwrap();
        assert!(aktiv);
        assert_eq!(p.exe, Path::new("verbunden"));
    }

    #[cfg(windows)]
    #[test]
    fn winget_ohne_links_und_ohne_path() {
        let dir = tempfile::tempdir().unwrap();
        for id in ["codex", "claude", "agy"] {
            let d = dienst(id).unwrap();
            let paket = paketordner(dir.path(), d.paket);
            std::fs::create_dir_all(&paket).unwrap();
            let exe = paket.join(match id {
                "codex" if cfg!(target_arch = "aarch64") => "codex-aarch64-pc-windows-msvc.exe",
                "codex" => "codex-x86_64-pc-windows-msvc.exe",
                "claude" => "claude.exe",
                _ => "agy.exe",
            });
            std::fs::write(&exe, []).unwrap();
            assert_eq!(
                kandidaten(&d, &[paket.clone(), paket]),
                [Programm { exe, skript: None }]
            );
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "Lokale Windows-Programme prüfen, keine Installation und keine Modellanfrage"]
    fn windows_zugaenge_pruefen() {
        for id in ["codex", "claude", "agy"] {
            let s = status(id).unwrap();
            println!(
                "{id}: installiert={}, angemeldet={:?}, Installation angeboten={}",
                s.installiert, s.angemeldet, s.installation
            );
        }
        let d = dienst("codex").unwrap();
        let desktop = desktop_cli("codex").unwrap();
        let winget = paketordner(
            &BaseDirs::new()
                .unwrap()
                .data_local_dir()
                .join("Microsoft/WinGet"),
            d.paket,
        );
        for ordner in [desktop, vec![winget]] {
            let cli = kandidaten(&d, &ordner);
            let (programm, aktiv) = auswahl(cli, |p| pruefen("codex", befehl(p)))
                .unwrap()
                .unwrap();
            println!(
                "Codex separat: {:?}, angemeldet={aktiv}",
                programm.exe.file_name()
            );
            assert!(aktiv);
        }
    }

    #[test]
    fn prueft_abo_statt_nur_exitcode() {
        assert!(angemeldet(
            "codex",
            true,
            b"",
            b"Logged in using ChatGPT\r\n"
        ));
        assert!(!angemeldet(
            "codex",
            true,
            b"",
            b"Logged in using an API key"
        ));
        assert!(!angemeldet("codex", false, b"Logged in using ChatGPT", b""));
        assert!(angemeldet(
            "claude",
            true,
            br#"{"loggedIn":true,"authMethod":"claude.ai"}"#,
            b""
        ));
        assert!(!angemeldet(
            "claude",
            true,
            br#"{"loggedIn":true,"authMethod":"api_key"}"#,
            b""
        ));
        assert!(angemeldet("agy", true, b"", b""));
        assert!(!angemeldet("agy", false, b"", b""));
    }

    #[test]
    fn nur_feste_anbieter_aktionen_und_absolute_pfade() {
        assert!(dienst("cmd").is_err());
        assert!(suchen("..\\codex").is_err());
        assert!(einrichten("codex", "exec").is_err());
        assert!(finde(&[PathBuf::from(".")], "cargo").is_none());
        let basis = tempfile::tempdir().unwrap();
        let pfad = basis
            .path()
            .join(format!("codex{}", env::consts::EXE_SUFFIX));
        std::fs::write(&pfad, b"Test").unwrap();
        let ordner = [basis.path().to_path_buf()];
        assert_eq!(finde(&ordner, "codex"), Some(pfad));
        assert!(finde(&ordner, "claude").is_none());
    }

    #[test]
    fn n8n_hat_nur_manuellen_start_und_das_passende_paket() {
        for (id, vorlage) in [
            ("codex", include_str!("../../docs/n8n/codex.json")),
            ("agy", include_str!("../../docs/n8n/antigravity.json")),
            ("claude", include_str!("../../docs/n8n/claude.json")),
        ] {
            let d = dienst(id).unwrap();
            let flow: serde_json::Value = serde_json::from_str(vorlage).unwrap();
            assert_eq!(flow["active"], false);
            let knoten = flow["nodes"].as_array().unwrap();
            assert_eq!(knoten.len(), 2);
            assert_eq!(knoten[0]["type"], "n8n-nodes-base.manualTrigger");
            assert_eq!(knoten[1]["type"], "n8n-nodes-base.executeCommand");
            let cmd = knoten[1]["parameters"]["command"].as_str().unwrap();
            assert!(!cmd.contains("{{"));
            assert!(cmd.contains(&format!("--source winget --id {} --exact", d.paket)));
            assert!(cmd.contains(&format!("-ArgumentList '{}'", d.login.join(" "))));
            assert!(cmd.contains(&format!("Get-Command {}.exe", d.programm)));
            assert!(cmd.contains("list --source winget"));
            assert!(cmd.contains("0x8A150014"));
            assert!(cmd.contains("Konto bereits verbunden"));
        }
    }
}
