-- Enhed Datenbank-Erweiterung Version 2:
-- Objekt- & Einheits-Akte (Medien, Grundrisse, Pflichtdokumente) sowie GEG- & Vermarktungs-Stammdaten.
-- Rückwärtskompatibel für bestehende v0.1.2-Datenbanken (Schema v1 -> v2).

CREATE TABLE medien (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objekt_id INTEGER REFERENCES objekte(id) ON DELETE CASCADE,
    einheit_id INTEGER REFERENCES einheiten(id) ON DELETE CASCADE,
    vertrag_id INTEGER REFERENCES vertraege(id) ON DELETE CASCADE,
    kategorie TEXT NOT NULL CHECK (kategorie IN (
        'grundriss_inserat',
        'grundriss_original',
        'foto',
        'energieausweis',
        'flaechenberechnung',
        'vertrag',
        'uebergabe',
        'sonstiges'
    )),
    titel TEXT NOT NULL CHECK (length(trim(titel)) > 0),
    fuer_inserat INTEGER NOT NULL DEFAULT 0 CHECK (fuer_inserat IN (0, 1)),
    ist_titelbild INTEGER NOT NULL DEFAULT 0 CHECK (ist_titelbild IN (0, 1)),
    sortierung INTEGER NOT NULL DEFAULT 0,
    gueltig_bis TEXT CHECK (gueltig_bis IS NULL OR length(gueltig_bis) = 10),
    datei_relativ TEXT NOT NULL UNIQUE CHECK (instr(datei_relativ, '\') = 0),
    original_dateiname TEXT NOT NULL CHECK (length(trim(original_dateiname)) > 0),
    mime_type TEXT NOT NULL,
    groesse_bytes INTEGER NOT NULL CHECK (groesse_bytes >= 0),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    erstellt_am TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_medien_objekt ON medien(objekt_id);
CREATE INDEX idx_medien_einheit ON medien(einheit_id);
CREATE INDEX idx_medien_vertrag ON medien(vertrag_id);

-- GEG- & Gebäude-Stammdaten an objekte
ALTER TABLE objekte ADD COLUMN baujahr INTEGER;
ALTER TABLE objekte ADD COLUMN heizungsart TEXT;
ALTER TABLE objekte ADD COLUMN energieausweis_typ TEXT CHECK (energieausweis_typ IS NULL OR energieausweis_typ IN ('bedarf', 'verbrauch', 'befreit'));
ALTER TABLE objekte ADD COLUMN energiekennwert INTEGER CHECK (energiekennwert IS NULL OR energiekennwert >= 0);
ALTER TABLE objekte ADD COLUMN energie_gueltig_bis TEXT CHECK (energie_gueltig_bis IS NULL OR length(energie_gueltig_bis) = 10);

-- Vermarktungs-Stammdaten an einheiten
ALTER TABLE einheiten ADD COLUMN zimmerzahl_zehntel INTEGER CHECK (zimmerzahl_zehntel IS NULL OR zimmerzahl_zehntel >= 0);
ALTER TABLE einheiten ADD COLUMN etage TEXT;
ALTER TABLE einheiten ADD COLUMN balkon_terrasse TEXT;
ALTER TABLE einheiten ADD COLUMN stellplatz TEXT;
ALTER TABLE einheiten ADD COLUMN ausstattung_kurz TEXT;
