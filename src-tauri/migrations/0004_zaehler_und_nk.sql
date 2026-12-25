-- Enhed Datenbank-Erweiterung Version 4:
-- Zähler & Verbräuche sowie Grundlagen für die Nebenkostenabrechnung
-- (Umlageschlüssel, Abrechnungen, Direktzuordnungen).
-- Rückwärtskompatibel für bestehende v1-, v2- und v3-Datenbanken.

CREATE TABLE zaehler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objekt_id INTEGER NOT NULL REFERENCES objekte(id) ON DELETE CASCADE,
    einheit_id INTEGER REFERENCES einheiten(id) ON DELETE SET NULL,
    art TEXT NOT NULL CHECK (art IN ('kaltwasser', 'warmwasser', 'heizung', 'strom_allgemein', 'gas', 'sonstiges')),
    zaehlernummer TEXT NOT NULL CHECK (length(trim(zaehlernummer)) > 0),
    bezeichnung TEXT NOT NULL CHECK (length(trim(bezeichnung)) > 0),
    einheit_label TEXT NOT NULL CHECK (einheit_label IN ('m³', 'kWh', 'Einheiten')),
    eichfrist_bis TEXT CHECK (eichfrist_bis IS NULL OR length(eichfrist_bis) = 10),
    aktiv INTEGER NOT NULL DEFAULT 1 CHECK (aktiv IN (0, 1)),
    ersetzt_durch_id INTEGER REFERENCES zaehler(id) ON DELETE SET NULL,
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_zaehler_objekt ON zaehler(objekt_id);
CREATE INDEX idx_zaehler_einheit ON zaehler(einheit_id);

CREATE TABLE zaehlerstaende (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    zaehler_id INTEGER NOT NULL REFERENCES zaehler(id) ON DELETE CASCADE,
    datum TEXT NOT NULL CHECK (length(datum) = 10),
    stand_tausendstel INTEGER NOT NULL CHECK (stand_tausendstel >= 0),
    anlass TEXT NOT NULL CHECK (anlass IN ('jahresablesung', 'einzug', 'auszug', 'zaehlerwechsel', 'zwischenstand')),
    notiz TEXT,
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_zaehlerstaende_zaehler_datum ON zaehlerstaende(zaehler_id, datum);

CREATE TABLE nk_umlageschluessel (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objekt_id INTEGER NOT NULL REFERENCES objekte(id) ON DELETE CASCADE,
    kostenart TEXT NOT NULL,
    schluessel TEXT NOT NULL CHECK (schluessel IN ('flaeche', 'personen_tage', 'einheiten', 'verbrauch_zaehler', 'direkt', 'nicht_umlagefaehig')),
    zaehler_art TEXT CHECK (zaehler_art IS NULL OR zaehler_art IN ('kaltwasser', 'warmwasser', 'heizung', 'strom_allgemein', 'gas', 'sonstiges')),
    UNIQUE(objekt_id, kostenart)
);

CREATE INDEX idx_nk_umlageschluessel_objekt ON nk_umlageschluessel(objekt_id);

CREATE TABLE nk_abrechnungen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objekt_id INTEGER NOT NULL REFERENCES objekte(id) ON DELETE CASCADE,
    jahr INTEGER NOT NULL,
    zeitraum_von TEXT NOT NULL CHECK (length(zeitraum_von) = 10),
    zeitraum_bis TEXT NOT NULL CHECK (length(zeitraum_bis) = 10),
    status TEXT NOT NULL DEFAULT 'entwurf' CHECK (status IN ('entwurf', 'abgeschlossen')),
    abgeschlossen_am TEXT,
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(objekt_id, zeitraum_von, zeitraum_bis)
);

CREATE INDEX idx_nk_abrechnungen_objekt ON nk_abrechnungen(objekt_id);

CREATE TABLE nk_direktzuordnungen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objekt_id INTEGER NOT NULL REFERENCES objekte(id) ON DELETE CASCADE,
    zeitraum_von TEXT NOT NULL CHECK (length(zeitraum_von) = 10),
    zeitraum_bis TEXT NOT NULL CHECK (length(zeitraum_bis) = 10),
    kostenart TEXT NOT NULL,
    einheit_id INTEGER NOT NULL REFERENCES einheiten(id) ON DELETE CASCADE,
    betrag_cent INTEGER NOT NULL CHECK (betrag_cent >= 0),
    notiz TEXT,
    UNIQUE(objekt_id, zeitraum_von, zeitraum_bis, kostenart, einheit_id)
);

CREATE INDEX idx_nk_direktzuordnungen_objekt_zeitraum ON nk_direktzuordnungen(objekt_id, zeitraum_von, zeitraum_bis);
