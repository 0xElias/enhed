-- Enhed Datenbank-Grundstruktur Stufe 1 (Version 1)
-- Verbindlich: PRAGMA foreign_keys = ON und PRAGMA journal_mode = WAL werden bei jedem
-- Verbindungsaufbau in db.rs gesetzt.
-- Alle Geldbeträge sind ganze Cent (INTEGER), Wohnflächen ganze Hundertstel m² (INTEGER).
-- Exakt 8 Tabellen gemäß Konzept Abschnitt 9.

CREATE TABLE objekte (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bezeichnung TEXT NOT NULL CHECK (length(trim(bezeichnung)) > 0),
    strasse TEXT NOT NULL DEFAULT '',
    plz TEXT NOT NULL DEFAULT '',
    ort TEXT NOT NULL DEFAULT '',
    notizen TEXT,
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE einheiten (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objekt_id INTEGER NOT NULL REFERENCES objekte(id) ON DELETE CASCADE,
    bezeichnung TEXT NOT NULL CHECK (length(trim(bezeichnung)) > 0),
    nutzungsart TEXT NOT NULL CHECK (nutzungsart IN ('vermietet', 'eigengenutzt', 'leerstand')),
    wohnflaeche_hundertstel INTEGER NOT NULL CHECK (wohnflaeche_hundertstel >= 0),
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE einheit_personen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    einheit_id INTEGER NOT NULL REFERENCES einheiten(id) ON DELETE CASCADE,
    gueltig_ab TEXT NOT NULL CHECK (length(gueltig_ab) = 10),
    anzahl INTEGER NOT NULL CHECK (anzahl >= 0),
    UNIQUE (einheit_id, gueltig_ab)
);

CREATE TABLE vertraege (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    einheit_id INTEGER NOT NULL REFERENCES einheiten(id) ON DELETE CASCADE,
    mietername TEXT NOT NULL CHECK (length(trim(mietername)) > 0),
    mitmieter TEXT,
    kontaktdaten TEXT,
    mieter_iban TEXT,
    vertragsbeginn TEXT NOT NULL CHECK (length(vertragsbeginn) = 10),
    vertragsende TEXT CHECK (vertragsende IS NULL OR length(vertragsende) = 10),
    kaution_soll_cent INTEGER NOT NULL DEFAULT 0 CHECK (kaution_soll_cent >= 0),
    mietkonto_ab TEXT NOT NULL CHECK (length(mietkonto_ab) = 10),
    startsaldo_cent INTEGER NOT NULL DEFAULT 0,
    kaution_erhalten_cent INTEGER NOT NULL DEFAULT 0 CHECK (kaution_erhalten_cent >= 0),
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE mietkonditionen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vertrag_id INTEGER NOT NULL REFERENCES vertraege(id) ON DELETE CASCADE,
    gueltig_ab TEXT NOT NULL CHECK (length(gueltig_ab) = 10),
    kaltmiete_cent INTEGER NOT NULL CHECK (kaltmiete_cent >= 0),
    nk_vorauszahlung_cent INTEGER NOT NULL DEFAULT 0 CHECK (nk_vorauszahlung_cent >= 0),
    UNIQUE (vertrag_id, gueltig_ab)
);

CREATE TABLE belege (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    original_dateiname TEXT NOT NULL CHECK (length(trim(original_dateiname)) > 0),
    relativer_pfad TEXT NOT NULL UNIQUE CHECK (instr(relativer_pfad, '\') = 0),
    sha256 TEXT NOT NULL UNIQUE CHECK (length(sha256) = 64),
    mime_type TEXT NOT NULL,
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE bankumsaetze (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    buchungstag TEXT NOT NULL CHECK (length(buchungstag) = 10),
    betrag_cent INTEGER NOT NULL,
    gegenpartei TEXT,
    iban TEXT,
    verwendungszweck TEXT,
    duplikat_hash TEXT NOT NULL UNIQUE CHECK (length(duplikat_hash) = 64),
    status TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'zugeordnet', 'ignoriert')),
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE buchungen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objekt_id INTEGER NOT NULL REFERENCES objekte(id) ON DELETE CASCADE,
    einheit_id INTEGER REFERENCES einheiten(id) ON DELETE SET NULL,
    vertrag_id INTEGER REFERENCES vertraege(id) ON DELETE SET NULL,
    beleg_id INTEGER REFERENCES belege(id) ON DELETE SET NULL,
    bankumsatz_id INTEGER REFERENCES bankumsaetze(id) ON DELETE SET NULL,
    buchungsart TEXT NOT NULL CHECK (buchungsart IN (
        'miete_ist',
        'ausgabe',
        'gutschrift',
        'kaution',
        'nk_abrechnung_vorjahr'
    )),
    zahlungsstatus TEXT NOT NULL CHECK (zahlungsstatus IN ('offen', 'bezahlt')),
    kostenart TEXT CHECK (kostenart IS NULL OR kostenart IN (
        'grundsteuer',
        'wasser_abwasser',
        'heizung_warmwasser',
        'muell_strassenreinigung',
        'reinigung_garten',
        'allgemeinstrom',
        'schornsteinfeger',
        'versicherung',
        'sonstige_betriebskosten',
        'instandhaltung',
        'verwaltung',
        'schuldzinsen'
    )),
    aussteller TEXT,
    empfaenger_iban TEXT,
    verwendungszweck TEXT,
    beschreibung TEXT,
    zahlungsdatum TEXT CHECK (zahlungsdatum IS NULL OR length(zahlungsdatum) = 10),
    leistungszeitraum_von TEXT CHECK (leistungszeitraum_von IS NULL OR length(leistungszeitraum_von) = 10),
    leistungszeitraum_bis TEXT CHECK (leistungszeitraum_bis IS NULL OR length(leistungszeitraum_bis) = 10),
    betrag_brutto_cent INTEGER NOT NULL,
    lohnanteil_35a_cent INTEGER NOT NULL DEFAULT 0 CHECK (lohnanteil_35a_cent >= 0),
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (
        (zahlungsstatus = 'offen' AND zahlungsdatum IS NULL)
        OR (zahlungsstatus = 'bezahlt' AND zahlungsdatum IS NOT NULL)
    ),
    CHECK (
        (buchungsart != 'ausgabe' OR betrag_brutto_cent < 0)
        AND (buchungsart != 'gutschrift' OR betrag_brutto_cent > 0)
        AND (buchungsart != 'miete_ist' OR betrag_brutto_cent > 0)
    )
);

CREATE INDEX idx_einheiten_objekt ON einheiten(objekt_id);
CREATE INDEX idx_einheit_personen_einheit ON einheit_personen(einheit_id, gueltig_ab);
CREATE INDEX idx_vertraege_einheit ON vertraege(einheit_id);
CREATE INDEX idx_mietkonditionen_vertrag ON mietkonditionen(vertrag_id, gueltig_ab);
CREATE INDEX idx_bankumsaetze_status ON bankumsaetze(status, buchungstag);
CREATE INDEX idx_buchungen_objekt ON buchungen(objekt_id);
CREATE INDEX idx_buchungen_vertrag ON buchungen(vertrag_id);
CREATE INDEX idx_buchungen_beleg ON buchungen(beleg_id);
CREATE INDEX idx_buchungen_status ON buchungen(zahlungsstatus);
CREATE INDEX idx_buchungen_aussteller ON buchungen(aussteller);
