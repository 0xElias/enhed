use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri_plugin_dialog::DialogExt;

use crate::beleg_archiv::normalisiere_ascii_slug;
use crate::db::AppState;
use crate::error::{AppError, AppResult};
use crate::medien::{aufloesen_sicherer_medien_pfad, entwurfsdateien, medium_lesen, medium_mit_entwurf_db};
use crate::models::{Medium, MediumHinzufuegenInput};

// ============================================================================
// Konstanten für erlaubte Baustein-Kategorien und -Typen
// ============================================================================

pub const ERLAUBTE_RAUM_KATEGORIEN: &[&str] = &[
    "wohnen",
    "schlafen",
    "kueche",
    "bad",
    "flur",
    "balkon",
    "abstell",
    "sonstiges",
];

pub const ERLAUBTE_WAND_TYPEN: &[&str] = &["aussen", "innen", "bruestung"];

pub const ERLAUBTE_OEFFNUNG_TYPEN: &[&str] = &[
    "tuer",
    "doppeltuer",
    "schiebetuer",
    "fenster",
    "bodentiefes_fenster",
    "durchgang",
];

pub const ERLAUBTE_SYMBOL_TYPEN: &[&str] = &[
    "wc",
    "waschbecken",
    "dusche",
    "badewanne",
    "herd",
    "spuele",
    "kuehlschrank",
    "waschmaschine",
    "treppe",
    "heizkoerper",
];

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum GrundrissStil {
    Klassisch,
    #[default]
    Modern,
    Moebliert,
}

pub const MIN_KOORDINATE_CM: i32 = -100_000;
pub const MAX_KOORDINATE_CM: i32 = 100_000;
pub const MAX_SYMBOL_MASS_CM: i32 = 100_000;

// ============================================================================
// Datenstrukturen (alle Maße streng in cm i32, Flächen in 1/100 m² i64)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GrundrissPlan {
    #[serde(default)]
    pub stil: GrundrissStil,
    #[serde(default)]
    pub massstab_bekannt: bool,
    pub titel: String,
    #[serde(default)]
    pub untertitel: Option<String>,
    #[serde(default)]
    pub gesamtflaeche_hundertstel_qm: Option<i64>,
    #[serde(default)]
    pub nordpfeil_grad: Option<i32>,
    pub raeume: Vec<Raum>,
    #[serde(default)]
    pub waende: Vec<Wand>,
    #[serde(default)]
    pub oeffnungen: Vec<Oeffnung>,
    #[serde(default)]
    pub symbole: Vec<Symbol>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Raum {
    pub name: String,
    pub kategorie: String,
    pub polygon_cm: Vec<(i32, i32)>,
    #[serde(default)]
    pub flaeche_hundertstel_qm: Option<i64>,
    #[serde(default)]
    pub label_pos_cm: Option<(i32, i32)>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Wand {
    pub x1_cm: i32,
    pub y1_cm: i32,
    pub x2_cm: i32,
    pub y2_cm: i32,
    pub typ: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Oeffnung {
    pub typ: String,
    pub x1_cm: i32,
    pub y1_cm: i32,
    pub x2_cm: i32,
    pub y2_cm: i32,
    #[serde(default)]
    pub anschlag: Option<String>,
    #[serde(default)]
    pub oeffnungsseite: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Symbol {
    pub typ: String,
    pub x_cm: i32,
    pub y_cm: i32,
    pub breite_cm: i32,
    pub tiefe_cm: i32,
    pub rotation_grad: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GrundrissRenderErgebnis {
    pub plan: GrundrissPlan,
    pub svg: String,
}

// ============================================================================
// Pure Integer-Geometrie & Validierung
// ============================================================================

/// Berechnet die Polygonfläche mittels Gaußscher Trapezformel in `i128`
/// und gibt das Ergebnis gerundet in Hundertstel-m² (`0,01 m² = 100 cm²`) zurück.
/// Bei weniger als 3 Punkten wird `0` zurückgegeben.
pub fn berechne_polygon_flaeche_hundertstel_qm(polygon_cm: &[(i32, i32)]) -> i64 {
    if polygon_cm.len() < 3 {
        return 0;
    }

    let mut zweifache_flaeche_cm2: i128 = 0;
    let n = polygon_cm.len();
    for i in 0..n {
        let (x1, y1) = polygon_cm[i];
        let (x2, y2) = polygon_cm[(i + 1) % n];
        zweifache_flaeche_cm2 += (x1 as i128) * (y2 as i128) - (x2 as i128) * (y1 as i128);
    }

    let abs_zweifach = zweifache_flaeche_cm2.abs();
    // 1 Hundertstel-m² = 100 cm² -> doppelte Fläche durch 200 (mit halber Aufrundung)
    let ergebnis = (abs_zweifach + 100) / 200;
    ergebnis.min(i64::MAX as i128) as i64
}

/// Berechnet den Flächenschwerpunkt eines Polygons in cm (rein ganzzahlig über `i128` -> `i64`).
fn berechne_polygon_schwerpunkt_cm(polygon_cm: &[(i32, i32)]) -> (i64, i64) {
    let n = polygon_cm.len();
    if n == 0 {
        return (0, 0);
    }
    if n < 3 {
        let sx: i128 = polygon_cm.iter().map(|(x, _)| *x as i128).sum();
        let sy: i128 = polygon_cm.iter().map(|(_, y)| *y as i128).sum();
        return ((sx / n as i128) as i64, (sy / n as i128) as i64);
    }

    let mut area2: i128 = 0;
    let mut cx_num: i128 = 0;
    let mut cy_num: i128 = 0;
    for i in 0..n {
        let (x1, y1) = (polygon_cm[i].0 as i128, polygon_cm[i].1 as i128);
        let (x2, y2) = (
            polygon_cm[(i + 1) % n].0 as i128,
            polygon_cm[(i + 1) % n].1 as i128,
        );
        let cross = x1 * y2 - x2 * y1;
        area2 += cross;
        cx_num += (x1 + x2) * cross;
        cy_num += (y1 + y2) * cross;
    }

    if area2 == 0 {
        let sx: i128 = polygon_cm.iter().map(|(x, _)| *x as i128).sum();
        let sy: i128 = polygon_cm.iter().map(|(_, y)| *y as i128).sum();
        return ((sx / n as i128) as i64, (sy / n as i128) as i64);
    }

    let denom = 3 * area2;
    let cx = (cx_num / denom).clamp(i64::MIN as i128, i64::MAX as i128) as i64;
    let cy = (cy_num / denom).clamp(i64::MIN as i128, i64::MAX as i128) as i64;
    (cx, cy)
}

fn pruefe_koordinate_cm(wert: i32, kontext: &str) -> AppResult<()> {
    if !(MIN_KOORDINATE_CM..=MAX_KOORDINATE_CM).contains(&wert) {
        return Err(AppError::Validierung(format!(
            "Koordinate {} cm liegt außerhalb des zulässigen Bereichs ({}..={} cm) bei {}.",
            wert, MIN_KOORDINATE_CM, MAX_KOORDINATE_CM, kontext
        )));
    }
    Ok(())
}

/// Validiert alle Pflichtfelder, Typ-Enums, Polygon-Punktzahlen, Koordinatengrenzen und Rotationen.
pub fn validiere_grundriss_plan(plan: &GrundrissPlan) -> AppResult<()> {
    if plan.raeume.len() > 200 || plan.waende.len() > 2_000 || plan.oeffnungen.len() > 1_000
        || plan.symbole.len() > 1_000 || plan.raeume.iter().any(|r| r.polygon_cm.len() > 500)
    {
        return Err(AppError::Validierung("Dieser Grundriss enthält zu viele Bausteine.".into()));
    }
    if plan.titel.trim().is_empty() {
        return Err(AppError::Validierung(
            "Der Grundriss-Titel darf nicht leer sein.".into(),
        ));
    }

    if let Some(gesamt) = plan.gesamtflaeche_hundertstel_qm {
        if gesamt < 0 {
            return Err(AppError::Validierung(
                "Die Gesamtfläche darf nicht negativ sein.".into(),
            ));
        }
    }

    if plan.raeume.is_empty() {
        return Err(AppError::Validierung(
            "Der Grundriss muss mindestens einen Raum enthalten.".into(),
        ));
    }

    for (idx, raum) in plan.raeume.iter().enumerate() {
        if raum.name.trim().is_empty() {
            return Err(AppError::Validierung(format!(
                "Raum #{} hat keinen Namen.",
                idx + 1
            )));
        }
        if !ERLAUBTE_RAUM_KATEGORIEN.contains(&raum.kategorie.as_str()) {
            return Err(AppError::Validierung(format!(
                "Ungültige Raum-Kategorie '{}' bei Raum '{}'.",
                raum.kategorie, raum.name
            )));
        }
        if raum.polygon_cm.len() < 3 {
            return Err(AppError::Validierung(format!(
                "Raum '{}' benötigt mindestens 3 Polygon-Punkte.",
                raum.name
            )));
        }
        let raum_ctx = format!("Raum '{}'", raum.name);
        for &(x, y) in &raum.polygon_cm {
            pruefe_koordinate_cm(x, &raum_ctx)?;
            pruefe_koordinate_cm(y, &raum_ctx)?;
        }
        if let Some((lx, ly)) = raum.label_pos_cm {
            pruefe_koordinate_cm(lx, &raum_ctx)?;
            pruefe_koordinate_cm(ly, &raum_ctx)?;
        }
        if let Some(fl) = raum.flaeche_hundertstel_qm {
            if fl < 0 {
                return Err(AppError::Validierung(format!(
                    "Fläche von Raum '{}' darf nicht negativ sein.",
                    raum.name
                )));
            }
        }
    }

    for (idx, wand) in plan.waende.iter().enumerate() {
        if !ERLAUBTE_WAND_TYPEN.contains(&wand.typ.as_str()) {
            return Err(AppError::Validierung(format!(
                "Ungültiger Wandtyp '{}' bei Wand #{}.",
                wand.typ,
                idx + 1
            )));
        }
        let wand_ctx = format!("Wand #{}", idx + 1);
        for k in [wand.x1_cm, wand.y1_cm, wand.x2_cm, wand.y2_cm] {
            pruefe_koordinate_cm(k, &wand_ctx)?;
        }
    }

    for (idx, oeffnung) in plan.oeffnungen.iter().enumerate() {
        if !ERLAUBTE_OEFFNUNG_TYPEN.contains(&oeffnung.typ.as_str()) {
            return Err(AppError::Validierung(format!(
                "Ungültiger Öffnungstyp '{}' bei Öffnung #{}.",
                oeffnung.typ,
                idx + 1
            )));
        }
        let oeff_ctx = format!("Öffnung #{}", idx + 1);
        for k in [oeffnung.x1_cm, oeffnung.y1_cm, oeffnung.x2_cm, oeffnung.y2_cm] {
            pruefe_koordinate_cm(k, &oeff_ctx)?;
        }
        if let Some(ref anschlag) = oeffnung.anschlag {
            if anschlag != "links" && anschlag != "rechts" {
                return Err(AppError::Validierung(format!(
                    "Ungültiger Tür-Anschlag '{}' bei Öffnung #{} (erlaubt: links, rechts).",
                    anschlag,
                    idx + 1
                )));
            }
        }
        if let Some(ref seite) = oeffnung.oeffnungsseite {
            if seite != "positiv" && seite != "negativ" {
                return Err(AppError::Validierung(format!(
                    "Ungültige Öffnungsseite '{}' bei Öffnung #{} (erlaubt: positiv, negativ).",
                    seite,
                    idx + 1
                )));
            }
        }
    }

    for (idx, symbol) in plan.symbole.iter().enumerate() {
        if !ERLAUBTE_SYMBOL_TYPEN.contains(&symbol.typ.as_str()) {
            return Err(AppError::Validierung(format!(
                "Ungültiger Symboltyp '{}' bei Symbol #{}.",
                symbol.typ,
                idx + 1
            )));
        }
        if !matches!(symbol.rotation_grad, 0 | 90 | 180 | 270) {
            return Err(AppError::Validierung(format!(
                "Ungültige Rotation {}° bei Symbol #{} (erlaubt: 0, 90, 180, 270).",
                symbol.rotation_grad,
                idx + 1
            )));
        }
        let sym_ctx = format!("Symbol #{} ('{}')", idx + 1, symbol.typ);
        pruefe_koordinate_cm(symbol.x_cm, &sym_ctx)?;
        pruefe_koordinate_cm(symbol.y_cm, &sym_ctx)?;
        if symbol.breite_cm <= 0
            || symbol.tiefe_cm <= 0
            || symbol.breite_cm > MAX_SYMBOL_MASS_CM
            || symbol.tiefe_cm > MAX_SYMBOL_MASS_CM
        {
            return Err(AppError::Validierung(format!(
                "Symbol #{} ('{}') benötigt Maße zwischen 1 und {} cm.",
                idx + 1,
                symbol.typ,
                MAX_SYMBOL_MASS_CM
            )));
        }
    }

    Ok(())
}

// ============================================================================
// XML-Escaping & Formatierung
// ============================================================================

fn escape_xml(eingabe: &str) -> String {
    let mut out = String::with_capacity(eingabe.len());
    for ch in eingabe.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

fn format_flaeche_deutsch(hundertstel_qm: i64) -> String {
    let abs = hundertstel_qm.unsigned_abs();
    let vorzeichen = if hundertstel_qm < 0 { "-" } else { "" };
    format!("{}{},{:02} m²", vorzeichen, abs / 100, abs % 100)
}

fn raum_fuellung(kategorie: &str) -> &'static str {
    match kategorie {
        "wohnen" => "#F5F3EE",
        "schlafen" => "#EFF3EF",
        "kueche" => "#F7F3EA",
        "bad" => "#EAF0F2",
        "flur" => "#F1EFEA",
        "balkon" => "url(#balkon-schraffur)",
        "abstell" => "#ECEAE3",
        _ => "#F3F2EE",
    }
}

// ============================================================================
// Bounding-Box & Koordinatenprojektion
// ============================================================================

struct BoundingBoxCm {
    min_x: i64,
    min_y: i64,
    max_x: i64,
    max_y: i64,
    hat_punkte: bool,
}

impl BoundingBoxCm {
    fn neu() -> Self {
        Self {
            min_x: i64::MAX,
            min_y: i64::MAX,
            max_x: i64::MIN,
            max_y: i64::MIN,
            hat_punkte: false,
        }
    }

    fn erweitern(&mut self, x: i64, y: i64) {
        self.min_x = self.min_x.min(x);
        self.min_y = self.min_y.min(y);
        self.max_x = self.max_x.max(x);
        self.max_y = self.max_y.max(y);
        self.hat_punkte = true;
    }
}

fn berechne_bounding_box(plan: &GrundrissPlan) -> (i64, i64, i64, i64) {
    let mut bb = BoundingBoxCm::neu();

    for raum in &plan.raeume {
        for &(x, y) in &raum.polygon_cm {
            bb.erweitern(x as i64, y as i64);
        }
        if let Some((lx, ly)) = raum.label_pos_cm {
            bb.erweitern(lx as i64, ly as i64);
        }
    }

    for wand in &plan.waende {
        bb.erweitern(wand.x1_cm as i64, wand.y1_cm as i64);
        bb.erweitern(wand.x2_cm as i64, wand.y2_cm as i64);
    }

    for oeffnung in &plan.oeffnungen {
        let x1 = oeffnung.x1_cm as i64;
        let y1 = oeffnung.y1_cm as i64;
        let x2 = oeffnung.x2_cm as i64;
        let y2 = oeffnung.y2_cm as i64;
        bb.erweitern(x1, y1);
        bb.erweitern(x2, y2);
        if oeffnung.typ == "tuer" || oeffnung.typ == "doppeltuer" {
            let dx = (x2 - x1).abs();
            let dy = (y2 - y1).abs();
            let reach = if oeffnung.typ == "doppeltuer" {
                dx.max(dy) / 2
            } else {
                dx.max(dy)
            };
            let sign: i64 = if oeffnung.oeffnungsseite.as_deref() == Some("negativ") {
                -1
            } else {
                1
            };
            if dx >= dy {
                bb.erweitern(x1, y1.saturating_add(reach.saturating_mul(sign)));
                bb.erweitern(x2, y2.saturating_add(reach.saturating_mul(sign)));
            } else {
                bb.erweitern(x1.saturating_add(reach.saturating_mul(sign)), y1);
                bb.erweitern(x2.saturating_add(reach.saturating_mul(sign)), y2);
            }
        }
    }

    for symbol in &plan.symbole {
        let sx = symbol.x_cm as i64;
        let sy = symbol.y_cm as i64;
        let bw = (symbol.breite_cm as i64).max(0);
        let th = (symbol.tiefe_cm as i64).max(0);
        let (eff_w, eff_h) = match symbol.rotation_grad {
            90 | 270 => (th, bw),
            _ => (bw, th),
        };
        let cx2 = sx.saturating_mul(2).saturating_add(bw);
        let cy2 = sy.saturating_mul(2).saturating_add(th);
        bb.erweitern((cx2.saturating_sub(eff_w)) / 2, (cy2.saturating_sub(eff_h)) / 2);
        bb.erweitern(
            (cx2.saturating_add(eff_w).saturating_add(1)) / 2,
            (cy2.saturating_add(eff_h).saturating_add(1)) / 2,
        );
    }

    if !bb.hat_punkte {
        (0, 0, 900, 650)
    } else {
        (bb.min_x, bb.min_y, bb.max_x, bb.max_y)
    }
}

struct Projektion {
    scale: f64,
    off_x: f64,
    off_y: f64,
}

impl Projektion {
    fn px(&self, x_cm: i64) -> f64 {
        (x_cm as f64) * self.scale + self.off_x
    }

    fn py(&self, y_cm: i64) -> f64 {
        (y_cm as f64) * self.scale + self.off_y
    }

    fn len(&self, l_cm: i64) -> f64 {
        (l_cm as f64) * self.scale
    }
}

// ============================================================================
// Architektur-Bausteine: Öffnungen & Symbole
// ============================================================================

fn rendere_oeffnung_svg(out: &mut String, o: &Oeffnung, proj: &Projektion, aussen_sw: f64) {
    let x1 = proj.px(o.x1_cm as i64);
    let y1 = proj.py(o.y1_cm as i64);
    let x2 = proj.px(o.x2_cm as i64);
    let y2 = proj.py(o.y2_cm as i64);

    let dx = x2 - x1;
    let dy = y2 - y1;
    let len = dx.hypot(dy);
    if len < 1.0 {
        return;
    }

    // Kanonische Endpunkte (links -> rechts bzw. oben -> unten) für deterministischen Anschlag
    let (ax, ay, bx, by) = if (dx.abs() >= dy.abs() && x1 <= x2) || (dy.abs() > dx.abs() && y1 <= y2) {
        (x1, y1, x2, y2)
    } else {
        (x2, y2, x1, y1)
    };
    let cdx = bx - ax;
    let cdy = by - ay;
    let ux = cdx / len;
    let uy = cdy / len;

    // Kanonische "positiv"-Normale (+y bei horizontaler Wand, +x bei vertikaler Wand)
    let mut nx = -uy;
    let mut ny = ux;
    if (cdx.abs() >= cdy.abs() && ny < 0.0) || (cdy.abs() > cdx.abs() && nx < 0.0) {
        nx = -nx;
        ny = -ny;
    }
    let seite_sign = if o.oeffnungsseite.as_deref() == Some("negativ") {
        -1.0
    } else {
        1.0
    };
    let sx = nx * seite_sign;
    let sy = ny * seite_sign;

    // Wandaussparung (saubere weiße Unterbrechung der Wandlinie)
    let cutout_w = aussen_sw + 2.6;
    let _ = writeln!(
        out,
        "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#FFFFFF\" stroke-width=\"{:.1}\" stroke-linecap=\"butt\"/>",
        ax, ay, bx, by, cutout_w
    );

    // Laibungs-Abschlussstriche an beiden Enden
    let jamb = aussen_sw * 0.55;
    for (px, py) in [(ax, ay), (bx, by)] {
        let _ = writeln!(
            out,
            "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"1.5\"/>",
            px - nx * jamb,
            py - ny * jamb,
            px + nx * jamb,
            py + ny * jamb
        );
    }

    match o.typ.as_str() {
        "tuer" => {
            let anschlag_rechts = o.anschlag.as_deref() == Some("rechts");
            let (hx, hy, jx, jy) = if anschlag_rechts {
                (bx, by, ax, ay)
            } else {
                (ax, ay, bx, by)
            };
            let tx = hx + sx * len;
            let ty = hy + sy * len;

            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"2.2\" stroke-linecap=\"round\"/>",
                hx, hy, tx, ty
            );

            // 90°-Anschlagbogen von (jx, jy) nach (tx, ty) mit Mittelpunkt (hx, hy)
            let cross = (jx - hx) * (ty - hy) - (jy - hy) * (tx - hx);
            let sweep = if cross >= 0.0 { 1 } else { 0 };
            let _ = writeln!(
                out,
                "<path d=\"M {:.1} {:.1} A {:.1} {:.1} 0 0 {} {:.1} {:.1}\" fill=\"none\" stroke=\"#6B685F\" stroke-width=\"1.1\" stroke-dasharray=\"3 2\"/>",
                jx, jy, len, len, sweep, tx, ty
            );
        }
        "doppeltuer" => {
            let halb = len * 0.5;
            let mx = (ax + bx) * 0.5;
            let my = (ay + by) * 0.5;

            for (hx, hy) in [(ax, ay), (bx, by)] {
                let tx = hx + sx * halb;
                let ty = hy + sy * halb;
                let _ = writeln!(
                    out,
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"2.0\" stroke-linecap=\"round\"/>",
                    hx, hy, tx, ty
                );
                let cross = (mx - hx) * (ty - hy) - (my - hy) * (tx - hx);
                let sweep = if cross >= 0.0 { 1 } else { 0 };
                let _ = writeln!(
                    out,
                    "<path d=\"M {:.1} {:.1} A {:.1} {:.1} 0 0 {} {:.1} {:.1}\" fill=\"none\" stroke=\"#6B685F\" stroke-width=\"1.1\" stroke-dasharray=\"3 2\"/>",
                    mx, my, halb, halb, sweep, tx, ty
                );
            }
        }
        "schiebetuer" => {
            let mx = (ax + bx) * 0.5;
            let my = (ay + by) * 0.5;
            let off = 2.4;
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#8A877D\" stroke-width=\"1.0\" stroke-dasharray=\"3 2\"/>",
                ax, ay, bx, by
            );
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"2.4\"/>",
                ax + nx * off,
                ay + ny * off,
                mx + ux * 3.0 + nx * off,
                my + uy * 3.0 + ny * off
            );
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"2.4\"/>",
                mx - ux * 3.0 - nx * off,
                my - uy * 3.0 - ny * off,
                bx - nx * off,
                by - ny * off
            );
        }
        "fenster" | "bodentiefes_fenster" => {
            let sep = (aussen_sw * 0.32).max(2.0);
            for sign in [-1.0_f64, 1.0_f64] {
                let _ = writeln!(
                    out,
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"1.4\"/>",
                    ax + nx * sep * sign,
                    ay + ny * sep * sign,
                    bx + nx * sep * sign,
                    by + ny * sep * sign
                );
            }
            // Mittlere Glaslinie
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#5C5A52\" stroke-width=\"1.0\"/>",
                ax, ay, bx, by
            );
            if o.typ == "bodentiefes_fenster" {
                let schwelle = sep + 2.6;
                let _ = writeln!(
                    out,
                    "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#4A524D\" stroke-width=\"1.0\" stroke-dasharray=\"4 2\"/>",
                    ax + sx * schwelle,
                    ay + sy * schwelle,
                    bx + sx * schwelle,
                    by + sy * schwelle
                );
            }
        }
        "durchgang" => {
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#9A968C\" stroke-width=\"1.1\" stroke-dasharray=\"4 4\"/>",
                ax, ay, bx, by
            );
        }
        _ => {}
    }
}

fn rendere_symbol_svg(out: &mut String, s: &Symbol, proj: &Projektion) {
    let w = proj.len(s.breite_cm as i64).max(8.0);
    let h = proj.len(s.tiefe_cm as i64).max(8.0);
    let cx = proj.px(s.x_cm as i64) + w * 0.5;
    let cy = proj.py(s.y_cm as i64) + h * 0.5;

    let _ = writeln!(
        out,
        "<g transform=\"translate({:.1} {:.1}) rotate({})\">",
        cx, cy, s.rotation_grad
    );

    let hw = w * 0.5;
    let hh = h * 0.5;

    match s.typ.as_str() {
        "wc" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"2\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.40 * w, -0.46 * h, 0.80 * w, 0.24 * h
            );
            let _ = writeln!(
                out,
                "<ellipse cx=\"0\" cy=\"{:.1}\" rx=\"{:.1}\" ry=\"{:.1}\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                0.14 * h, 0.34 * w, 0.32 * h
            );
            let _ = writeln!(
                out,
                "<ellipse cx=\"0\" cy=\"{:.1}\" rx=\"{:.1}\" ry=\"{:.1}\" fill=\"none\" stroke=\"#6B685F\" stroke-width=\"0.9\"/>",
                0.16 * h, 0.22 * w, 0.20 * h
            );
        }
        "waschbecken" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"3\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.46 * w, -0.44 * h, 0.92 * w, 0.88 * h
            );
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"3\" fill=\"none\" stroke=\"#6B685F\" stroke-width=\"0.9\"/>",
                -0.34 * w, -0.20 * h, 0.68 * w, 0.52 * h
            );
            let _ = writeln!(
                out,
                "<line x1=\"0\" y1=\"{:.1}\" x2=\"0\" y2=\"{:.1}\" stroke=\"#2B312D\" stroke-width=\"1.5\"/>",
                -0.44 * h, -0.24 * h
            );
            let _ = writeln!(
                out,
                "<circle cx=\"0\" cy=\"{:.1}\" r=\"1.8\" fill=\"#5C5A52\"/>",
                0.04 * h
            );
        }
        "dusche" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"2\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.47 * w, -0.47 * h, 0.94 * w, 0.94 * h
            );
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"1\" fill=\"none\" stroke=\"#7A766C\" stroke-width=\"0.9\"/>",
                -0.39 * w, -0.39 * h, 0.78 * w, 0.78 * h
            );
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#7A766C\" stroke-width=\"0.9\"/>",
                -0.36 * w, -0.36 * h, 0.36 * w, 0.36 * h
            );
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#7A766C\" stroke-width=\"0.9\"/>",
                0.36 * w, -0.36 * h, -0.36 * w, 0.36 * h
            );
            let _ = writeln!(
                out,
                "<circle cx=\"0\" cy=\"0\" r=\"2.3\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.1\"/>"
            );
        }
        "badewanne" => {
            let r_tub = (w.min(h) * 0.28).max(4.0);
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"2.5\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.48 * w, -0.46 * h, 0.96 * w, 0.92 * h
            );
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"{:.1}\" fill=\"none\" stroke=\"#4A524D\" stroke-width=\"1.0\"/>",
                -0.40 * w, -0.36 * h, 0.80 * w, 0.72 * h, r_tub
            );
            let (dx, dy) = if w >= h { (-0.25 * w, 0.0) } else { (0.0, -0.25 * h) };
            let _ = writeln!(
                out,
                "<circle cx=\"{:.1}\" cy=\"{:.1}\" r=\"2.2\" fill=\"none\" stroke=\"#2B312D\" stroke-width=\"1.0\"/>",
                dx, dy
            );
        }
        "herd" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"1.5\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.47 * w, -0.47 * h, 0.94 * w, 0.94 * h
            );
            let r = (w.min(h) * 0.14).max(2.2);
            for bx in [-0.22 * w, 0.22 * w] {
                for by in [-0.22 * h, 0.22 * h] {
                    let _ = writeln!(
                        out,
                        "<circle cx=\"{:.1}\" cy=\"{:.1}\" r=\"{:.1}\" fill=\"none\" stroke=\"#2B312D\" stroke-width=\"1.1\"/>",
                        bx, by, r
                    );
                }
            }
        }
        "spuele" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"1.5\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.48 * w, -0.46 * h, 0.96 * w, 0.92 * h
            );
            if w > h * 1.25 {
                let _ = writeln!(
                    out,
                    "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"2\" fill=\"none\" stroke=\"#5C5A52\" stroke-width=\"1.0\"/>",
                    -0.40 * w, -0.34 * h, 0.44 * w, 0.68 * h
                );
                for i in 0..4 {
                    let rx = 0.12 * w + (i as f64) * 0.08 * w;
                    let _ = writeln!(
                        out,
                        "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#7A766C\" stroke-width=\"0.9\"/>",
                        rx, -0.30 * h, rx, 0.30 * h
                    );
                }
                let _ = writeln!(
                    out,
                    "<circle cx=\"{:.1}\" cy=\"0\" r=\"1.8\" fill=\"#5C5A52\"/>",
                    -0.18 * w
                );
            } else {
                let _ = writeln!(
                    out,
                    "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"2\" fill=\"none\" stroke=\"#5C5A52\" stroke-width=\"1.0\"/>",
                    -0.34 * w, -0.30 * h, 0.68 * w, 0.60 * h
                );
                let _ = writeln!(
                    out,
                    "<circle cx=\"0\" cy=\"0\" r=\"1.8\" fill=\"#5C5A52\"/>"
                );
            }
        }
        "kuehlschrank" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"1.5\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.47 * w, -0.47 * h, 0.94 * w, 0.94 * h
            );
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#5C5A52\" stroke-width=\"1.0\"/>",
                -0.47 * w, 0.34 * h, 0.47 * w, 0.34 * h
            );
            let fs = (w.min(h) * 0.42).clamp(8.0, 14.0);
            let _ = writeln!(
                out,
                "<text x=\"0\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"'Plus Jakarta Sans', system-ui, sans-serif\" font-size=\"{:.1}\" font-weight=\"600\" fill=\"#4A524D\">K</text>",
                fs * 0.25,
                fs
            );
        }
        "waschmaschine" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"1.5\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.47 * w, -0.47 * h, 0.94 * w, 0.94 * h
            );
            let _ = writeln!(
                out,
                "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#5C5A52\" stroke-width=\"1.0\"/>",
                -0.47 * w, -0.28 * h, 0.47 * w, -0.28 * h
            );
            let r = (w.min(h) * 0.27).max(3.0);
            let _ = writeln!(
                out,
                "<circle cx=\"0\" cy=\"{:.1}\" r=\"{:.1}\" fill=\"none\" stroke=\"#2B312D\" stroke-width=\"1.1\"/>",
                0.08 * h, r
            );
        }
        "treppe" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.2\"/>",
                -0.48 * w, -0.48 * h, 0.96 * w, 0.96 * h
            );
            let stufen = 8;
            if h >= w {
                for i in 1..stufen {
                    let sy = -0.48 * h + (i as f64) * (0.96 * h / stufen as f64);
                    let _ = writeln!(
                        out,
                        "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#4A524D\" stroke-width=\"0.9\"/>",
                        -0.48 * w, sy, 0.48 * w, sy
                    );
                }
                let _ = writeln!(
                    out,
                    "<line x1=\"0\" y1=\"{:.1}\" x2=\"0\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"1.3\"/>",
                    0.38 * h, -0.34 * h
                );
                let _ = writeln!(
                    out,
                    "<polyline points=\"{:.1},{:.1} 0,{:.1} {:.1},{:.1}\" fill=\"none\" stroke=\"#1F2421\" stroke-width=\"1.3\"/>",
                    -0.16 * w, -0.20 * h, -0.36 * h, 0.16 * w, -0.20 * h
                );
                let _ = writeln!(
                    out,
                    "<circle cx=\"0\" cy=\"{:.1}\" r=\"2.0\" fill=\"#1F2421\"/>",
                    0.38 * h
                );
            } else {
                for i in 1..stufen {
                    let sx = -0.48 * w + (i as f64) * (0.96 * w / stufen as f64);
                    let _ = writeln!(
                        out,
                        "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#4A524D\" stroke-width=\"0.9\"/>",
                        sx, -0.48 * h, sx, 0.48 * h
                    );
                }
                let _ = writeln!(
                    out,
                    "<line x1=\"{:.1}\" y1=\"0\" x2=\"{:.1}\" y2=\"0\" stroke=\"#1F2421\" stroke-width=\"1.3\"/>",
                    -0.38 * w, 0.34 * w
                );
                let _ = writeln!(
                    out,
                    "<polyline points=\"{:.1},{:.1} {:.1},0 {:.1},{:.1}\" fill=\"none\" stroke=\"#1F2421\" stroke-width=\"1.3\"/>",
                    0.20 * w, -0.16 * h, 0.36 * w, 0.20 * w, 0.16 * h
                );
                let _ = writeln!(
                    out,
                    "<circle cx=\"{:.1}\" cy=\"0\" r=\"2.0\" fill=\"#1F2421\"/>",
                    -0.38 * w
                );
            }
        }
        "heizkoerper" => {
            let _ = writeln!(
                out,
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"1\" fill=\"#FFFFFF\" stroke=\"#2B312D\" stroke-width=\"1.1\"/>",
                -0.48 * w, -0.42 * h, 0.96 * w, 0.84 * h
            );
            if w >= h {
                let rippen = ((w / 4.5).round() as usize).clamp(4, 24);
                for i in 1..rippen {
                    let rx = -0.48 * w + (i as f64) * (0.96 * w / rippen as f64);
                    let _ = writeln!(
                        out,
                        "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#5C5A52\" stroke-width=\"0.9\"/>",
                        rx, -0.42 * h, rx, 0.42 * h
                    );
                }
                let _ = writeln!(
                    out,
                    "<line x1=\"{:.1}\" y1=\"0\" x2=\"{:.1}\" y2=\"0\" stroke=\"#2B312D\" stroke-width=\"0.9\"/>",
                    -hw * 0.96, hw * 0.96
                );
            } else {
                let rippen = ((h / 4.5).round() as usize).clamp(4, 24);
                for i in 1..rippen {
                    let ry = -0.42 * h + (i as f64) * (0.84 * h / rippen as f64);
                    let _ = writeln!(
                        out,
                        "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#5C5A52\" stroke-width=\"0.9\"/>",
                        -0.48 * w, ry, 0.48 * w, ry
                    );
                }
                let _ = writeln!(
                    out,
                    "<line x1=\"0\" y1=\"{:.1}\" x2=\"0\" y2=\"{:.1}\" stroke=\"#2B312D\" stroke-width=\"0.9\"/>",
                    -hh * 0.84, hh * 0.84
                );
            }
        }
        _ => {}
    }

    let _ = writeln!(out, "</g>");
}

// ============================================================================
// Haupt-SVG-Renderer
// ============================================================================

/// Nur freie Ecken rechteckiger Räume verwenden. Ohne Platz bleibt der Raum leer.
fn moebel_beispiel(svg: &mut String, raum: &Raum, plan: &GrundrissPlan, proj: &Projektion) {
    let (b, t, form) = match raum.kategorie.as_str() {
        "wohnen" => (
            190,
            85,
            r#"<rect width="190" height="85" rx="10"/><path d="M16 85V16H174V85M95 16V85"/>"#,
        ),
        "schlafen" => (
            90,
            200,
            r#"<rect width="90" height="200" rx="6"/><path d="M0 54H90M0 68H90"/><rect x="14" y="9" width="62" height="35" rx="7"/>"#,
        ),
        _ => return,
    };
    let p = &raum.polygon_cm;
    if p.len() != 4
        || p.iter().any(|&(x, y)| {
            x.unsigned_abs() > MAX_KOORDINATE_CM as u32
                || y.unsigned_abs() > MAX_KOORDINATE_CM as u32
        })
    {
        return;
    }
    let (mut l, mut r, mut o, mut u) = (p[0].0, p[0].0, p[0].1, p[0].1);
    for &(x, y) in p {
        l = l.min(x);
        r = r.max(x);
        o = o.min(y);
        u = u.max(y);
    }
    if ![(l, o), (r, o), (r, u), (l, u)]
        .iter()
        .all(|pt| p.contains(pt))
        || r - l < b + 40
        || u - o < t + 40
    {
        return;
    }
    let (lx, ly) = raum.label_pos_cm.unwrap_or(((r + l) / 2, (u + o) / 2));
    for (x, y) in [
        (l + 18, o + 18),
        (r - b - 18, o + 18),
        (l + 18, u - t - 18),
        (r - b - 18, u - t - 18),
    ] {
        let nah = |x1: i32, y1: i32, x2: i32, y2: i32, abstand: i32| {
            x1.min(x2) < x + b + abstand
                && x1.max(x2) > x - abstand
                && y1.min(y2) < y + t + abstand
                && y1.max(y2) > y - abstand
        };
        if nah(lx.saturating_sub(55), ly, lx.saturating_add(55), ly, 33)
            || plan
                .oeffnungen
                .iter()
                .any(|a| a.typ != "fenster" && nah(a.x1_cm, a.y1_cm, a.x2_cm, a.y2_cm, 70))
            || plan.symbole.iter().any(|s| {
                nah(
                    s.x_cm,
                    s.y_cm,
                    s.x_cm.saturating_add(s.breite_cm),
                    s.y_cm.saturating_add(s.tiefe_cm),
                    12,
                )
            })
        {
            continue;
        }
        let _ = writeln!(
            svg,
            r##"<g transform="translate({:.1} {:.1}) scale({:.4})" stroke="#859486" stroke-width="2" fill="#FCFBF7">{form}</g>"##,
            proj.px(x.into()),
            proj.py(y.into()),
            proj.scale
        );
        break;
    }
}

/// Rendert einen validierten `GrundrissPlan` deterministisch als sauberes SVG (`viewBox="0 0 1200 900"`).
pub fn rendere_grundriss_svg(plan: &GrundrissPlan) -> String {
    let (min_x, min_y, max_x, max_y) = berechne_bounding_box(plan);
    let span_x = max_x.saturating_sub(min_x).max(100) as f64;
    let span_y = max_y.saturating_sub(min_y).max(100) as f64;

    // Zeichenfläche innerhalb 1200x900: X [90..1110] = 1020 px, Y [115..795] = 680 px
    let scale = (1020.0_f64 / span_x).min(680.0_f64 / span_y);
    let off_x = (1200.0 - span_x * scale) / 2.0 - (min_x as f64) * scale;
    let off_y = 115.0 + (680.0 - span_y * scale) / 2.0 - (min_y as f64) * scale;

    let proj = Projektion { scale, off_x, off_y };

    let aussen_sw = (18.0 * scale).clamp(6.0, 10.5);
    let innen_sw = (10.0 * scale).clamp(3.5, 5.5);
    let bruestung_sw = (6.0 * scale).clamp(2.5, 4.0);

    let mut svg = String::with_capacity(16_384);
    let _ = writeln!(
        svg,
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1200 900\" width=\"1200\" height=\"900\">"
    );

    // Definitionen (Balkon-Schraffur)
    let _ = writeln!(
        svg,
        "<defs>\
<pattern id=\"balkon-schraffur\" width=\"10\" height=\"10\" patternUnits=\"userSpaceOnUse\" patternTransform=\"rotate(45)\">\
<rect width=\"10\" height=\"10\" fill=\"#E9F0EB\"/>\
<line x1=\"0\" y1=\"0\" x2=\"0\" y2=\"10\" stroke=\"#C3D1C6\" stroke-width=\"1.5\"/>\
</pattern>\
</defs>"
    );

    // Hintergrund
    let _ = writeln!(svg, "<rect width=\"1200\" height=\"900\" fill=\"#FFFFFF\"/>");

    // Titelkopf
    let font_sans = "'Plus Jakarta Sans', 'Segoe UI', system-ui, -apple-system, sans-serif";
    let _ = writeln!(
        svg,
        "<text x=\"64\" y=\"52\" font-family=\"{}\" font-size=\"23\" font-weight=\"700\" fill=\"#141413\">{}</text>",
        font_sans,
        escape_xml(plan.titel.trim())
    );

    let mut unterzeile_teile: Vec<String> = Vec::new();
    if let Some(ref ut) = plan.untertitel {
        let t = ut.trim();
        if !t.is_empty() {
            unterzeile_teile.push(t.to_string());
        }
    }
    if plan.stil == GrundrissStil::Moebliert {
        unterzeile_teile.push("Möblierungsbeispiel".to_string());
    }
    if let Some(gesamt) = plan.gesamtflaeche_hundertstel_qm.filter(|_| plan.massstab_bekannt) {
        unterzeile_teile.push(format!("Gesamtfläche ca. {}", format_flaeche_deutsch(gesamt)));
    }
    if !unterzeile_teile.is_empty() {
        let _ = writeln!(
            svg,
            "<text x=\"64\" y=\"78\" font-family=\"{}\" font-size=\"14\" fill=\"#5C5A52\">{}</text>",
            font_sans,
            escape_xml(&unterzeile_teile.join(" · "))
        );
    }

    // Optionaler Nordpfeil (oben rechts)
    if let Some(grad) = plan.nordpfeil_grad {
        let norm_grad = (grad as i64).rem_euclid(360);
        let _ = writeln!(
            svg,
            "<g transform=\"translate(1116 58) rotate({})\">\
<circle cx=\"0\" cy=\"0\" r=\"20\" fill=\"#F6F5F1\" stroke=\"#D1CCC0\" stroke-width=\"1\"/>\
<polygon points=\"0,-15 5,4 0,0 -5,4\" fill=\"#1A4D2E\"/>\
<polygon points=\"0,15 5,4 0,0 -5,4\" fill=\"#B8B3A6\"/>\
<text x=\"0\" y=\"13\" text-anchor=\"middle\" font-family=\"{}\" font-size=\"9\" font-weight=\"700\" fill=\"#1F2421\">N</text>\
</g>",
            norm_grad, font_sans
        );
    }

    // 1. Raum-Polygone
    for raum in &plan.raeume {
        if raum.polygon_cm.len() < 3 {
            continue;
        }
        let punkte = raum
            .polygon_cm
            .iter()
            .map(|&(x, y)| format!("{:.1},{:.1}", proj.px(x as i64), proj.py(y as i64)))
            .collect::<Vec<_>>()
            .join(" ");
        let _ = writeln!(
            svg,
            "<polygon points=\"{}\" fill=\"{}\" stroke=\"#D5D0C5\" stroke-width=\"1\"/>",
            punkte,
            if plan.stil == GrundrissStil::Klassisch { "#FFFFFF" } else { raum_fuellung(&raum.kategorie) }
        );
        if plan.stil == GrundrissStil::Moebliert {
            moebel_beispiel(&mut svg, raum, plan, &proj);
        }
    }

    // 2. Symbole (unterhalb der Wände, oberhalb der Raumflächen)
    for symbol in &plan.symbole {
        rendere_symbol_svg(&mut svg, symbol, &proj);
    }

    // 3. Wände (erst Innen-/Brüstungswände, dann Außenwände)
    for wand in plan.waende.iter().filter(|w| w.typ != "aussen") {
        let (sw, col, dash) = if wand.typ == "bruestung" {
            (bruestung_sw, "#4A524D", " stroke-dasharray=\"8 5\"")
        } else {
            (innen_sw, "#3D4440", "")
        };
        let _ = writeln!(
            svg,
            "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"{}\" stroke-width=\"{:.1}\" stroke-linecap=\"square\"{}/>",
            proj.px(wand.x1_cm as i64),
            proj.py(wand.y1_cm as i64),
            proj.px(wand.x2_cm as i64),
            proj.py(wand.y2_cm as i64),
            col,
            sw,
            dash
        );
    }
    for wand in plan.waende.iter().filter(|w| w.typ == "aussen") {
        let _ = writeln!(
            svg,
            "<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"{:.1}\" stroke-linecap=\"square\"/>",
            proj.px(wand.x1_cm as i64),
            proj.py(wand.y1_cm as i64),
            proj.px(wand.x2_cm as i64),
            proj.py(wand.y2_cm as i64),
            aussen_sw
        );
    }

    // 4. Öffnungen (Türen, Fenster, Durchgänge)
    for oeffnung in &plan.oeffnungen {
        rendere_oeffnung_svg(&mut svg, oeffnung, &proj, aussen_sw);
    }

    // 5. Raum-Beschriftungen (Name + automatisch/explizit formatierte m²)
    for raum in &plan.raeume {
        if raum.polygon_cm.len() < 3 {
            continue;
        }
        let (lx_cm, ly_cm) = raum
            .label_pos_cm
            .map(|(lx, ly)| (lx as i64, ly as i64))
            .unwrap_or_else(|| berechne_polygon_schwerpunkt_cm(&raum.polygon_cm));
        let lx = proj.px(lx_cm);
        let ly = proj.py(ly_cm);

        let _ = writeln!(
            svg,
            "<text x=\"{:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"{}\" font-size=\"15\" font-weight=\"600\" fill=\"#1F2421\">{}</text>",
            lx,
            ly - 3.0,
            font_sans,
            escape_xml(raum.name.trim())
        );
        if !plan.massstab_bekannt {
            continue;
        }
        let flaeche = raum.flaeche_hundertstel_qm
            .unwrap_or_else(|| berechne_polygon_flaeche_hundertstel_qm(&raum.polygon_cm));
        let _ = writeln!(
            svg,
            "<text x=\"{:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"{}\" font-size=\"12.5\" fill=\"#5C5A52\">{}</text>",
            lx,
            ly + 15.0,
            font_sans,
            escape_xml(&format_flaeche_deutsch(flaeche))
        );
    }

    // 6. Fußzeile: Exakter Maßstabsbalken (0 — 1 m — 2 m) & Hinweis
    if !plan.massstab_bekannt {
        let _ = writeln!(svg,
            "<text x=\"64\" y=\"868\" font-family=\"{}\" font-size=\"14\" fill=\"#5C5A52\">Schematische Darstellung · nicht maßstabsgetreu</text>\n</svg>",
            font_sans
        );
        return svg;
    }
    let ein_meter_px = 100.0 * scale;
    let zwei_meter_px = 200.0 * scale;
    let bar_x = 64.0;
    let bar_y = 846.0;
    let _ = writeln!(
        svg,
        "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"5\" fill=\"#1F2421\"/>\
<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"5\" fill=\"#FFFFFF\" stroke=\"#1F2421\" stroke-width=\"1\"/>\
<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"1.2\"/>\
<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"1.2\"/>\
<line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#1F2421\" stroke-width=\"1.2\"/>",
        bar_x,
        bar_y,
        ein_meter_px,
        bar_x + ein_meter_px,
        bar_y,
        ein_meter_px,
        bar_x,
        bar_y - 3.0,
        bar_x,
        bar_y + 7.0,
        bar_x + ein_meter_px,
        bar_y - 3.0,
        bar_x + ein_meter_px,
        bar_y + 7.0,
        bar_x + zwei_meter_px,
        bar_y - 3.0,
        bar_x + zwei_meter_px,
        bar_y + 7.0
    );
    let _ = writeln!(
        svg,
        "<text x=\"{:.1}\" y=\"868\" font-family=\"{}\" font-size=\"12\" fill=\"#5C5A52\">0 — 1 m — 2 m</text>",
        bar_x, font_sans
    );
    let _ = writeln!(
        svg,
        "<text x=\"1136\" y=\"868\" text-anchor=\"end\" font-family=\"{}\" font-size=\"12\" fill=\"#8A877D\">Schematische Darstellung – Maße und Flächen ca.-Angaben</text>",
        font_sans
    );

    let _ = writeln!(svg, "</svg>");
    svg
}

/// Das PNG bleibt kompatibel mit der Akte und dem Inserats-Export.
/// JSON ist die bearbeitbare Quelle. SVG wird ausschließlich lokal erzeugt.
#[derive(Deserialize)]
pub struct GrundrissEntwurfInput {
    pub objekt_id: i64,
    pub einheit_id: Option<i64>,
    pub titel: String,
    pub png_base64: String,
    pub plan: GrundrissPlan,
    #[serde(default)]
    pub fuer_inserat: bool,
}

const MAX_PLAN_BYTES: usize = 2 * 1024 * 1024;

pub(crate) fn entwurf_speichern_db(
    conn: &mut Connection,
    ordner: &Path,
    input: GrundrissEntwurfInput,
) -> AppResult<Medium> {
    validiere_grundriss_plan(&input.plan)?;
    let titel = input.titel.trim();
    if titel.is_empty() || titel.chars().count() > 120 {
        return Err(AppError::Validierung(
            "Bitte einen Titel mit 1 bis 120 Zeichen angeben.".into(),
        ));
    }
    let json = serde_json::to_vec(&input.plan)?;
    if json.len() > MAX_PLAN_BYTES {
        return Err(AppError::Validierung(
            "Der Bauplan überschreitet 2 MB.".into(),
        ));
    }
    let svg = rendere_grundriss_svg(&input.plan);
    let medium = MediumHinzufuegenInput {
        objekt_id: Some(input.objekt_id),
        einheit_id: input.einheit_id,
        vertrag_id: None,
        darlehen_id: None,
        kategorie: "grundriss_inserat".into(),
        titel: Some(titel.into()),
        fuer_inserat: Some(input.fuer_inserat),
        ist_titelbild: Some(false),
        gueltig_bis: None,
        quell_pfad: None,
        datei_base64: Some(input.png_base64),
        original_dateiname: format!("{}.png", normalisiere_ascii_slug(titel)),
        mime_type: Some("image/png".into()),
    };
    medium_mit_entwurf_db(conn, ordner, &medium, Some((&json, &svg)))
}

pub(crate) fn entwurf_laden_db(
    conn: &Connection,
    ordner: &Path,
    medium_id: i64,
) -> AppResult<Option<GrundrissRenderErgebnis>> {
    let medium = medium_lesen(conn, medium_id)?;
    if medium.mime_type != "image/png" || medium.kategorie != "grundriss_inserat" {
        return Ok(None);
    }
    let png = aufloesen_sicherer_medien_pfad(ordner, &medium.datei_relativ)?;
    let [datei, vektor] = entwurfsdateien(&png);
    if !datei.try_exists()? {
        if vektor.try_exists()? {
            return Err(AppError::NichtGefunden(
                "Die zugehörige Bauplan-Datei fehlt. Bitte die Sicherung prüfen.".into(),
            ));
        }
        return Ok(None); // bestehende reine Bilddateien
    }
    let meta = fs::symlink_metadata(&datei)?;
    if !meta.is_file()
        || meta.len() > MAX_PLAN_BYTES as u64
        || !datei.canonicalize()?.starts_with(ordner.canonicalize()?)
    {
        return Err(AppError::Validierung(
            "Keine gültige lokale Bauplan-Datei.".into(),
        ));
    }
    let plan: GrundrissPlan = serde_json::from_slice(&fs::read(datei)?)?;
    validiere_grundriss_plan(&plan)?;
    let svg = rendere_grundriss_svg(&plan);
    Ok(Some(GrundrissRenderErgebnis { plan, svg }))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn grundriss_entwurf_speichern(
    state: tauri::State<'_, AppState>,
    input: GrundrissEntwurfInput,
) -> AppResult<Medium> {
    let ordner = state.datenordner()?;
    state.with_conn_mut(|conn| entwurf_speichern_db(conn, &ordner, input))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn grundriss_entwurf_laden(
    state: tauri::State<'_, AppState>,
    medium_id: i64,
) -> AppResult<Option<GrundrissRenderErgebnis>> {
    let ordner = state.datenordner()?;
    state.with_conn(|conn| entwurf_laden_db(conn, &ordner, medium_id))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn grundriss_svg_exportieren(
    app: tauri::AppHandle,
    plan: GrundrissPlan,
) -> AppResult<Option<String>> {
    validiere_grundriss_plan(&plan)?;
    let name = format!("{}.svg", normalisiere_ascii_slug(&plan.titel));
    let Some(ziel) = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("SVG-Vektorgrafik", &["svg"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let pfad = ziel
        .as_path()
        .filter(|p| {
            p.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("svg"))
        })
        .ok_or_else(|| AppError::Validierung("Bitte als lokale .svg-Datei speichern.".into()))?;
    fs::write(pfad, rendere_grundriss_svg(&plan))?;
    Ok(Some(pfad.to_string_lossy().into_owned()))
}

// ============================================================================
// Unit-Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stilsichere_vorschau_und_masstabswarnung() {
        let mut plan: GrundrissPlan =
            serde_json::from_str(include_str!("../../src/lib/grundrissBeispiel.json")).unwrap();
        validiere_grundriss_plan(&plan).unwrap();
        let svg = rendere_grundriss_svg(&plan);
        assert!(svg.contains("nicht maßstabsgetreu"));
        assert!(!svg.contains("m²"));
        assert!(!svg.contains("0 — 1 m"));
        plan.stil = GrundrissStil::Klassisch;
        let klassisch = rendere_grundriss_svg(&plan);
        assert_ne!(svg, klassisch);
        assert!(!klassisch.contains("url(#balkon-schraffur)"));
        plan.stil = GrundrissStil::Moebliert;
        let moebliert = rendere_grundriss_svg(&plan);
        assert!(moebliert.contains("Möblierungsbeispiel"));
        assert!(moebliert.contains("M16 85V16H174V85"));
    }

    fn beispiel_plan() -> GrundrissPlan {
        GrundrissPlan {
            stil: GrundrissStil::Modern,
            massstab_bekannt: true,
            titel: "Wohnung EG links".into(),
            untertitel: Some("2 Zimmer · Balkon".into()),
            gesamtflaeche_hundertstel_qm: Some(6232),
            nordpfeil_grad: Some(45),
            raeume: vec![
                Raum {
                    name: "Wohnen".into(),
                    kategorie: "wohnen".into(),
                    polygon_cm: vec![(0, 0), (480, 0), (480, 460), (0, 460)],
                    flaeche_hundertstel_qm: None, // wird automatisch berechnet (22,08 m²)
                    label_pos_cm: None,
                },
                Raum {
                    name: "Balkon".into(),
                    kategorie: "balkon".into(),
                    polygon_cm: vec![(0, 460), (300, 460), (300, 620), (0, 620)],
                    flaeche_hundertstel_qm: Some(480),
                    label_pos_cm: Some((150, 540)),
                },
                Raum {
                    name: "Bad".into(),
                    kategorie: "bad".into(),
                    polygon_cm: vec![(480, 0), (800, 0), (800, 300), (480, 300)],
                    flaeche_hundertstel_qm: Some(960),
                    label_pos_cm: None,
                },
            ],
            waende: vec![
                Wand { x1_cm: 0, y1_cm: 0, x2_cm: 800, y2_cm: 0, typ: "aussen".into() },
                Wand { x1_cm: 800, y1_cm: 0, x2_cm: 800, y2_cm: 460, typ: "aussen".into() },
                Wand { x1_cm: 480, y1_cm: 0, x2_cm: 480, y2_cm: 460, typ: "innen".into() },
                Wand { x1_cm: 0, y1_cm: 620, x2_cm: 300, y2_cm: 620, typ: "bruestung".into() },
            ],
            oeffnungen: vec![
                Oeffnung {
                    typ: "tuer".into(),
                    x1_cm: 480,
                    y1_cm: 120,
                    x2_cm: 480,
                    y2_cm: 210,
                    anschlag: Some("links".into()),
                    oeffnungsseite: Some("positiv".into()),
                },
                Oeffnung {
                    typ: "doppeltuer".into(),
                    x1_cm: 80,
                    y1_cm: 460,
                    x2_cm: 240,
                    y2_cm: 460,
                    anschlag: None,
                    oeffnungsseite: Some("positiv".into()),
                },
                Oeffnung {
                    typ: "schiebetuer".into(),
                    x1_cm: 480,
                    y1_cm: 320,
                    x2_cm: 480,
                    y2_cm: 430,
                    anschlag: None,
                    oeffnungsseite: None,
                },
                Oeffnung {
                    typ: "fenster".into(),
                    x1_cm: 120,
                    y1_cm: 0,
                    x2_cm: 320,
                    y2_cm: 0,
                    anschlag: None,
                    oeffnungsseite: None,
                },
                Oeffnung {
                    typ: "bodentiefes_fenster".into(),
                    x1_cm: 300,
                    y1_cm: 460,
                    x2_cm: 440,
                    y2_cm: 460,
                    anschlag: None,
                    oeffnungsseite: Some("positiv".into()),
                },
                Oeffnung {
                    typ: "durchgang".into(),
                    x1_cm: 560,
                    y1_cm: 300,
                    x2_cm: 660,
                    y2_cm: 300,
                    anschlag: None,
                    oeffnungsseite: None,
                },
            ],
            symbole: vec![
                Symbol { typ: "wc".into(), x_cm: 500, y_cm: 20, breite_cm: 40, tiefe_cm: 60, rotation_grad: 0 },
                Symbol { typ: "waschbecken".into(), x_cm: 560, y_cm: 20, breite_cm: 60, tiefe_cm: 45, rotation_grad: 90 },
                Symbol { typ: "dusche".into(), x_cm: 690, y_cm: 20, breite_cm: 90, tiefe_cm: 90, rotation_grad: 180 },
                Symbol { typ: "badewanne".into(), x_cm: 620, y_cm: 190, breite_cm: 170, tiefe_cm: 75, rotation_grad: 270 },
                Symbol { typ: "herd".into(), x_cm: 20, y_cm: 20, breite_cm: 60, tiefe_cm: 60, rotation_grad: 0 },
                Symbol { typ: "spuele".into(), x_cm: 90, y_cm: 20, breite_cm: 100, tiefe_cm: 60, rotation_grad: 0 },
                Symbol { typ: "kuehlschrank".into(), x_cm: 200, y_cm: 20, breite_cm: 60, tiefe_cm: 60, rotation_grad: 0 },
                Symbol { typ: "waschmaschine".into(), x_cm: 500, y_cm: 220, breite_cm: 60, tiefe_cm: 60, rotation_grad: 0 },
                Symbol { typ: "treppe".into(), x_cm: 350, y_cm: 20, breite_cm: 100, tiefe_cm: 220, rotation_grad: 0 },
                Symbol { typ: "heizkoerper".into(), x_cm: 140, y_cm: 10, breite_cm: 120, tiefe_cm: 15, rotation_grad: 0 },
            ],
        }
    }

    #[test]
    fn polygon_flaeche_rechteck_lform_und_degeneriert() {
        assert_eq!(berechne_polygon_flaeche_hundertstel_qm(&[]), 0);
        assert_eq!(berechne_polygon_flaeche_hundertstel_qm(&[(0, 0), (100, 0)]), 0);

        // 4,80 m × 4,60 m = 22,08 m² = 2208 Hundertstel-m²
        let rechteck = vec![(0, 0), (480, 0), (480, 460), (0, 460)];
        assert_eq!(berechne_polygon_flaeche_hundertstel_qm(&rechteck), 2208);

        // L-Form: (6m × 4m) - (2m × 2m) = 20,00 m² = 2000 Hundertstel-m²
        // auch umgekehrte Umlaufrichtung (negativ orientiert) muss identisch sein
        let l_form = vec![
            (0, 0),
            (0, 400),
            (400, 400),
            (400, 200),
            (600, 200),
            (600, 0),
        ];
        assert_eq!(berechne_polygon_flaeche_hundertstel_qm(&l_form), 2000);
    }

    #[test]
    fn validierung_lehnt_ungueltige_plaene_ab() {
        let mut p = beispiel_plan();
        assert!(validiere_grundriss_plan(&p).is_ok());

        p.titel = "   ".into();
        assert!(validiere_grundriss_plan(&p).is_err());

        p = beispiel_plan();
        p.raeume.clear();
        assert!(validiere_grundriss_plan(&p).is_err());

        p = beispiel_plan();
        p.raeume[0].kategorie = "garage".into();
        assert!(validiere_grundriss_plan(&p).is_err());

        p = beispiel_plan();
        p.raeume[0].polygon_cm.pop();
        p.raeume[0].polygon_cm.pop();
        assert!(validiere_grundriss_plan(&p).is_err());

        p = beispiel_plan();
        p.symbole[0].rotation_grad = 45;
        assert!(validiere_grundriss_plan(&p).is_err());
    }

    #[test]
    fn zentrierung_skalierung_alle_bausteine_und_xml_escaping() {
        let mut plan = beispiel_plan();
        plan.titel = "EG <West> & \"Nord\"".into();
        plan.untertitel = Some("Prüfung <100%> & 'Test'".into());
        plan.raeume[0].name = "Wohnen & Essen <1>".into();

        let svg = rendere_grundriss_svg(&plan);
        assert!(svg.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1200 900\""));
        assert!(svg.trim_end().ends_with("</svg>"));

        // XML-Escaping muss Sonderzeichen maskieren
        assert!(svg.contains("EG &lt;West&gt; &amp; &quot;Nord&quot;"));
        assert!(svg.contains("Prüfung &lt;100%&gt; &amp; &apos;Test&apos;"));
        assert!(svg.contains("Wohnen &amp; Essen &lt;1&gt;"));
        assert!(!svg.contains("EG <West>"));

        // Automatische Flächenberechnung für Raum 0 (22,08 m²)
        assert!(svg.contains("22,08 m²"));
        assert!(svg.contains("62,32 m²"));

        // Balkon-Schraffur, Nordpfeil, Maßstabsbalken & Fußzeile
        assert!(svg.contains("id=\"balkon-schraffur\""));
        assert!(svg.contains("url(#balkon-schraffur)"));
        assert!(svg.contains("rotate(45)"));
        assert!(svg.contains("0 — 1 m — 2 m"));
        assert!(svg.contains("Schematische Darstellung – Maße und Flächen ca.-Angaben"));

        // Alle 10 Symbol-Gruppen + 1 Nordpfeil-Gruppe vorhanden
        assert_eq!(svg.matches("<g transform=\"translate(").count(), 11);
        assert!(svg.contains("rotate(0)"));
        assert!(svg.contains("rotate(90)"));
        assert!(svg.contains("rotate(180)"));
        assert!(svg.contains("rotate(270)"));

        // Zentrierungs-/Bounding-Box-Test bei verschobenen negativen Koordinaten
        let mut verschoben = beispiel_plan();
        for r in &mut verschoben.raeume {
            for pt in &mut r.polygon_cm {
                pt.0 -= 2000;
                pt.1 += 1500;
            }
            if let Some(lp) = &mut r.label_pos_cm {
                lp.0 -= 2000;
                lp.1 += 1500;
            }
        }
        for w in &mut verschoben.waende {
            w.x1_cm -= 2000;
            w.x2_cm -= 2000;
            w.y1_cm += 1500;
            w.y2_cm += 1500;
        }
        let svg_verschoben = rendere_grundriss_svg(&verschoben);
        assert!(svg_verschoben.contains("<polygon points="));
        assert!(!svg_verschoben.contains("NaN"));
    }

    #[test]
    fn koordinatengrenzen_und_ueberlaufschutz_bei_extremwerten() {
        let mut p = beispiel_plan();
        p.raeume[0].polygon_cm[0] = (100_001, 0);
        assert!(validiere_grundriss_plan(&p).is_err());

        p = beispiel_plan();
        p.waende[0].x1_cm = -100_001;
        assert!(validiere_grundriss_plan(&p).is_err());

        // Direkter Aufruf von rendere_grundriss_svg mit i32::MIN / i32::MAX darf niemals paniken!
        let extrem = GrundrissPlan {
            stil: GrundrissStil::Modern,
            massstab_bekannt: true,
            titel: "Extremtest".into(),
            untertitel: None,
            gesamtflaeche_hundertstel_qm: None,
            nordpfeil_grad: Some(i32::MIN),
            raeume: vec![Raum {
                name: "Riesig".into(),
                kategorie: "wohnen".into(),
                polygon_cm: vec![
                    (i32::MIN, i32::MIN),
                    (i32::MAX, i32::MIN),
                    (i32::MAX, i32::MAX),
                ],
                flaeche_hundertstel_qm: None,
                label_pos_cm: None,
            }],
            waende: vec![Wand {
                x1_cm: i32::MIN,
                y1_cm: i32::MIN,
                x2_cm: i32::MAX,
                y2_cm: i32::MAX,
                typ: "aussen".into(),
            }],
            oeffnungen: vec![Oeffnung {
                typ: "tuer".into(),
                x1_cm: i32::MIN,
                y1_cm: 0,
                x2_cm: i32::MAX,
                y2_cm: 0,
                anschlag: Some("links".into()),
                oeffnungsseite: Some("negativ".into()),
            }],
            symbole: vec![Symbol {
                typ: "wc".into(),
                x_cm: i32::MAX - 10,
                y_cm: i32::MIN + 10,
                breite_cm: i32::MAX,
                tiefe_cm: i32::MAX,
                rotation_grad: 90,
            }],
        };
        let svg = rendere_grundriss_svg(&extrem);
        assert!(svg.contains("<svg"));
        assert!(!svg.contains("NaN"));
    }
}
