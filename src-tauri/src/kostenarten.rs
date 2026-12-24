use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct KostenartInfo {
    pub schluessel: &'static str,
    pub bezeichnung: &'static str,
    pub umlagefaehig: bool,
    pub betrkv_nr: Option<&'static str>,
    pub anlage_v_gruppe: &'static str,
}

/// Fester Kostenarten-Katalog (Stufe 1) gemäß Konzept Abschnitt 6.
pub const ALLE_KOSTENARTEN: &[KostenartInfo] = &[
    KostenartInfo {
        schluessel: "grundsteuer",
        bezeichnung: "Grundsteuer",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 1"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "wasser_abwasser",
        bezeichnung: "Wasser & Entwässerung",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 2–3"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "heizung_warmwasser",
        bezeichnung: "Heizung & Warmwasser",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 4–6"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "muell_strassenreinigung",
        bezeichnung: "Müll & Straßenreinigung",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 8"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "reinigung_garten",
        bezeichnung: "Gebäudereinigung & Garten",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 9–10"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "allgemeinstrom",
        bezeichnung: "Allgemeinstrom",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 11"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "schornsteinfeger",
        bezeichnung: "Schornsteinfeger",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 12"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "versicherung",
        bezeichnung: "Gebäude- & Haftpflichtversicherung",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 13"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "sonstige_betriebskosten",
        bezeichnung: "Sonstige umlagefähige Kosten",
        umlagefaehig: true,
        betrkv_nr: Some("Nr. 14–17"),
        anlage_v_gruppe: "Betriebskosten",
    },
    KostenartInfo {
        schluessel: "instandhaltung",
        bezeichnung: "Reparatur & Instandhaltung",
        umlagefaehig: false,
        betrkv_nr: None,
        anlage_v_gruppe: "Erhaltungsaufwand",
    },
    KostenartInfo {
        schluessel: "verwaltung",
        bezeichnung: "Verwaltung, Bank, Beratung",
        umlagefaehig: false,
        betrkv_nr: None,
        anlage_v_gruppe: "Verwaltungskosten",
    },
    KostenartInfo {
        schluessel: "schuldzinsen",
        bezeichnung: "Darlehenszinsen",
        umlagefaehig: false,
        betrkv_nr: None,
        anlage_v_gruppe: "Schuldzinsen",
    },
];

pub fn ist_gueltige_kostenart(schluessel: &str) -> bool {
    ALLE_KOSTENARTEN.iter().any(|k| k.schluessel == schluessel)
}

pub fn kostenart_finden(schluessel: &str) -> Option<&'static KostenartInfo> {
    ALLE_KOSTENARTEN.iter().find(|k| k.schluessel == schluessel)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn katalog_hat_exakt_12_kostenarten() {
        assert_eq!(ALLE_KOSTENARTEN.len(), 12);
        assert!(ist_gueltige_kostenart("grundsteuer"));
        assert!(ist_gueltige_kostenart("schuldzinsen"));
        assert!(!ist_gueltige_kostenart("unbekannt"));
        let umlagefaehig_anzahl = ALLE_KOSTENARTEN.iter().filter(|k| k.umlagefaehig).count();
        assert_eq!(umlagefaehig_anzahl, 9);
    }
}
