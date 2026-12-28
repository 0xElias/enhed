use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use chrono::Local;
use directories::BaseDirs;

const MAX_LOG_BYTES: u64 = 512 * 1024;
const MAX_MSG_CHARS: usize = 240;
const MAX_RAW_INPUT_CHARS: usize = 2048;

static LOG_MUTEX: OnceLock<Mutex<()>> = OnceLock::new();

fn log_mutex() -> &'static Mutex<()> {
    LOG_MUTEX.get_or_init(|| Mutex::new(()))
}

fn log_basis_ordner() -> Option<PathBuf> {
    BaseDirs::new().map(|b| b.data_local_dir().join("Enhed").join("logs"))
}

fn ist_iban_start(chars: &[char], idx: usize) -> bool {
    idx + 4 <= chars.len()
        && chars[idx].is_ascii_alphabetic()
        && chars[idx + 1].is_ascii_alphabetic()
        && chars[idx + 2].is_ascii_digit()
        && chars[idx + 3].is_ascii_digit()
        && (idx == 0 || !chars[idx - 1].is_ascii_alphanumeric())
}

fn scan_iban_ende(chars: &[char], start: usize) -> Option<usize> {
    let mut i = start;
    let mut alnum_count = 0usize;
    let mut last_alnum_end = start;

    while i < chars.len() {
        let ch = chars[i];
        if ch.is_ascii_alphanumeric() {
            alnum_count += 1;
            last_alnum_end = i + 1;
            i += 1;
        } else if ch == ' ' && i + 1 < chars.len() && chars[i + 1].is_ascii_alphanumeric() {
            i += 1;
        } else {
            break;
        }
    }

    let boundary_ok =
        last_alnum_end >= chars.len() || !chars[last_alnum_end].is_ascii_alphanumeric();
    if boundary_ok && (12..=34).contains(&alnum_count) {
        Some(last_alnum_end)
    } else {
        None
    }
}

fn ist_email_token(token: &str) -> bool {
    let trimmed = token.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '@' && c != '.');
    if let Some((local, domain)) = trimmed.split_once('@') {
        !local.is_empty()
            && !domain.is_empty()
            && domain.contains('.')
            && !domain.starts_with('.')
            && !domain.ends_with('.')
    } else {
        false
    }
}

fn ist_key_zeichen(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

/// Maskiert eingebettete API-Schlüssel (`sk-...`, `AIza...`) auch innerhalb von
/// Anführungszeichen, JSON-Feldern, Headern oder Query-Strings (`?key=AIza...`).
fn maskiere_eingebettete_schluessel(tok: &str) -> String {
    let bytes = tok.as_bytes();
    let mut out = String::with_capacity(tok.len());
    let mut i = 0usize;

    while i < bytes.len() {
        let boundary_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if boundary_ok && tok[i..].starts_with("sk-") {
            let mut ende = i + 3;
            while ende < bytes.len() && ist_key_zeichen(bytes[ende] as char) {
                ende += 1;
            }
            if ende - i >= 11 {
                out.push_str("[REDACTED]");
                i = ende;
                continue;
            }
        }
        if boundary_ok && tok[i..].starts_with("AIza") {
            let mut ende = i + 4;
            while ende < bytes.len() && ist_key_zeichen(bytes[ende] as char) {
                ende += 1;
            }
            if ende - i >= 20 {
                out.push_str("[REDACTED]");
                i = ende;
                continue;
            }
        }
        let ch = tok[i..].chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

/// Bereinigt Fehlernachrichten für das lokale Fehler-Log:
/// - begrenzt den Eingabepuffer vorab gegen Speicher-Spitzen
/// - entfernt Zeilenumbrüche
/// - maskiert API-Keys (`sk-...`, `AIza...`), `Bearer ...`, IBANs und E-Mail-Adressen
/// - kürzt in einem Durchlauf auf maximal 240 Zeichen
pub fn bereinige_log_nachricht(text: &str) -> String {
    let mut chars: Vec<char> = Vec::with_capacity(text.len().min(MAX_RAW_INPUT_CHARS));
    for c in text.chars().take(MAX_RAW_INPUT_CHARS) {
        let sauber = match c {
            '\r' | '\n' | '\t' => ' ',
            ch if ch.is_control() => ' ',
            ch => ch,
        };
        chars.push(sauber);
    }

    // 1. IBANs (auch mit Leerzeichen) maskieren
    let mut nach_iban = String::with_capacity(chars.len());
    let mut i = 0usize;
    while i < chars.len() {
        if ist_iban_start(&chars, i) {
            if let Some(ende) = scan_iban_ende(&chars, i) {
                nach_iban.push_str("[REDACTED]");
                i = ende;
                continue;
            }
        }
        nach_iban.push(chars[i]);
        i += 1;
    }

    // 2. Token-basierte Maskierung (API-Keys, Bearer-Tokens, E-Mails)
    let mut out_tokens: Vec<String> = Vec::new();
    let mut skip_next_bearer_token = false;

    for tok in nach_iban.split_whitespace() {
        if skip_next_bearer_token {
            out_tokens.push("[REDACTED]".to_string());
            skip_next_bearer_token = false;
            continue;
        }
        // Auch eingebettete Header (z. B. hdr=Bearer:...) erfassen.
        // Auf Bytes vergleichen, damit ein Umlaut an Position 6 nicht panikt.
        let lower = tok.to_ascii_lowercase();
        if let Some((prefix, suffix)) = lower.rsplit_once("bearer") {
            if !prefix.ends_with(|c: char| c.is_ascii_alphanumeric())
                && (suffix.is_empty() || suffix.starts_with(['=', ':']))
            {
                skip_next_bearer_token = suffix.len() <= 1;
                out_tokens.push("Bearer=[REDACTED]".to_string());
                continue;
            }
        }
        if ist_email_token(tok) {
            out_tokens.push("[REDACTED]".to_string());
            continue;
        }
        out_tokens.push(maskiere_eingebettete_schluessel(tok));
    }

    let bereinigt = out_tokens.join(" ");
    let mut iter = bereinigt.chars();
    let mut gekuerzt: String = (&mut iter).take(MAX_MSG_CHARS).collect();
    if iter.next().is_some() {
        gekuerzt.push_str("...");
    }
    gekuerzt
}

pub fn log_fehler_in_ordner(log_dir: &Path, quelle: &str, nachricht: &str) {
    let _guard = match log_mutex().lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    };

    if fs::create_dir_all(log_dir).is_err() {
        return;
    }

    let log_pfad = log_dir.join("enhed.log");
    let backup_pfad = log_dir.join("enhed.log.1");

    if let Ok(meta) = fs::metadata(&log_pfad) {
        if meta.len() >= MAX_LOG_BYTES {
            let _ = fs::remove_file(&backup_pfad);
            let _ = fs::rename(&log_pfad, &backup_pfad);
        }
    }

    let zeit = Local::now().format("%Y-%m-%dT%H:%M:%S");
    let quelle_sauber = bereinige_log_nachricht(quelle);
    let msg_sauber = bereinige_log_nachricht(nachricht);
    let zeile = format!("[{}] [{}] {}\n", zeit, quelle_sauber, msg_sauber);

    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&log_pfad) {
        let _ = file.write_all(zeile.as_bytes());
    }
}

pub fn log_fehler(quelle: &str, nachricht: &str) {
    if let Some(dir) = log_basis_ordner() {
        log_fehler_in_ordner(&dir, quelle, nachricht);
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn frontend_fehler_loggen(quelle: String, fehlertyp: String) {
    log_fehler(&format!("frontend::{}", quelle), &fehlertyp);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn bereinigung_maskiert_api_keys_bearer_ibans_und_emails() {
        let roh = "Fehler bei Bearer sk-abc123456789xyz und \
                   DE89 3704 0044 0532 0130 00 für max@beispiel.de\nNeue Zeile";
        let sauber = bereinige_log_nachricht(roh);

        assert!(!sauber.contains("sk-abc123456789xyz"));
        assert!(!sauber.contains("DE89"));
        assert!(!sauber.contains("0532"));
        assert!(!sauber.contains("max@beispiel.de"));
        assert!(!sauber.contains('\n'));
        assert!(sauber.contains("[REDACTED]"));
    }

    #[test]
    fn log_rotation_begrenzt_auf_zwei_dateien_ab_512_kb() {
        let dir = tempdir().unwrap();
        let log_pfad = dir.path().join("enhed.log");
        let backup_pfad = dir.path().join("enhed.log.1");

        let fuellung = vec![b'x'; (MAX_LOG_BYTES as usize) + 128];
        fs::write(&log_pfad, fuellung).unwrap();

        log_fehler_in_ordner(dir.path(), "test", "Rotationspruefung");

        assert!(backup_pfad.is_file());
        assert!(log_pfad.is_file());
        let neu_inhalt = fs::read_to_string(&log_pfad).unwrap();
        assert!(neu_inhalt.contains("Rotationspruefung"));
        assert!(fs::metadata(&log_pfad).unwrap().len() < 1024);
    }

    #[test]
    fn bereinigung_maskiert_eingebettete_gemini_und_openai_keys_und_kuerzt_effizient() {
        let roh = r#"HTTP 401 url=https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSyD1234567890abcdefXYZ&alt=json body={"api_key":"sk-proj-9876543210abcdef"} hdr=Bearer:geheim123"#;
        let sauber = bereinige_log_nachricht(roh);
        assert!(!sauber.contains("AIzaSyD"));
        assert!(!sauber.contains("sk-proj-"));
        assert!(!sauber.contains("geheim123"));
        assert!(sauber.contains("key=[REDACTED]&alt=json"));
        assert!(sauber.contains(r#"{"api_key":"[REDACTED]"}"#));

        assert_eq!(bereinige_log_nachricht("Wohnfläche"), "Wohnfläche");
        assert!(!bereinige_log_nachricht("hdr=Bearer: Testwert").contains("Testwert"));
        let riesig = "x".repeat(100_000);
        let gekuerzt = bereinige_log_nachricht(&riesig);
        assert_eq!(gekuerzt.chars().count(), MAX_MSG_CHARS + 3);
        assert!(gekuerzt.ends_with("..."));
    }
}
