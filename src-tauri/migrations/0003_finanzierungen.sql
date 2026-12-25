-- Enhed Datenbank-Erweiterung Version 3:
-- Finanzierungen & Darlehen (Stammdaten, m:n Objekt-Zuordnung, bestätigte Jahresstände)
-- sowie Verknüpfung von Medien/Dokumenten mit Darlehen.
-- Rückwärtskompatibel für bestehende v1- und v2-Datenbanken.

CREATE TABLE darlehen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bezeichnung TEXT NOT NULL CHECK (length(trim(bezeichnung)) > 0),
    bank TEXT NOT NULL CHECK (length(trim(bank)) > 0),
    darlehensnummer TEXT,
    typ TEXT NOT NULL CHECK (typ IN ('annuitaet', 'endfaellig', 'bauspar', 'privat')),
    ursprungsbetrag_cent INTEGER NOT NULL CHECK (ursprungsbetrag_cent > 0),
    zinssatz_bp INTEGER NOT NULL CHECK (zinssatz_bp >= 0),
    rate_cent INTEGER NOT NULL CHECK (rate_cent >= 0),
    zahlungsrhythmus TEXT NOT NULL DEFAULT 'monatlich' CHECK (zahlungsrhythmus IN ('monatlich', 'quartalsweise')),
    stichtag TEXT NOT NULL CHECK (length(stichtag) = 10),
    restschuld_stichtag_cent INTEGER NOT NULL CHECK (restschuld_stichtag_cent >= 0),
    zinsbindung_ende TEXT CHECK (zinsbindung_ende IS NULL OR length(zinsbindung_ende) = 10),
    sondertilgung_jahr_cent INTEGER NOT NULL DEFAULT 0 CHECK (sondertilgung_jahr_cent >= 0),
    verwendungszweck TEXT,
    status TEXT NOT NULL DEFAULT 'aktiv' CHECK (status IN ('aktiv', 'abgeloest')),
    notizen TEXT,
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE darlehen_objekte (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    darlehen_id INTEGER NOT NULL REFERENCES darlehen(id) ON DELETE CASCADE,
    objekt_id INTEGER NOT NULL REFERENCES objekte(id) ON DELETE CASCADE,
    anteil_prozent INTEGER NOT NULL CHECK (anteil_prozent >= 1 AND anteil_prozent <= 100),
    UNIQUE(darlehen_id, objekt_id)
);

CREATE INDEX idx_darlehen_objekte_darlehen ON darlehen_objekte(darlehen_id);
CREATE INDEX idx_darlehen_objekte_objekt ON darlehen_objekte(objekt_id);

CREATE TABLE darlehen_staende (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    darlehen_id INTEGER NOT NULL REFERENCES darlehen(id) ON DELETE CASCADE,
    stichtag TEXT NOT NULL CHECK (length(stichtag) = 10),
    restschuld_cent INTEGER NOT NULL CHECK (restschuld_cent >= 0),
    zinsen_jahr_cent INTEGER NOT NULL DEFAULT 0 CHECK (zinsen_jahr_cent >= 0),
    tilgung_jahr_cent INTEGER NOT NULL DEFAULT 0 CHECK (tilgung_jahr_cent >= 0),
    notiz TEXT,
    UNIQUE(darlehen_id, stichtag)
);

CREATE INDEX idx_darlehen_staende_darlehen_stichtag ON darlehen_staende(darlehen_id, stichtag);

ALTER TABLE medien ADD COLUMN darlehen_id INTEGER REFERENCES darlehen(id) ON DELETE CASCADE;
CREATE INDEX idx_medien_darlehen ON medien(darlehen_id);
