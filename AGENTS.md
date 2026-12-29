# AGENTS.md — Projektkontext & UI-Richtlinien (Enhed)

## Projektkontext

- **Anwendung:** Enhed (Stufe 2) — schlanke Open-Source-Desktop-Anwendung für private Kleinvermieter.
- **Tech-Stack:** Tauri 2 (Rust-Backend in `src-tauri/` mit SQLite) + React 19 / TypeScript / Vite / Tailwind CSS v4 (`src/`).
- **Stufe-2-Status:** Stufe 2 aktiv (Schema-Migrationen ab `0002_*.sql` sind freigegeben, rückwärtskompatibel für bestehende `v0.1.2`-Datenbanken, stets mit `VACUUM INTO`-Vorab-Backup und Upgrade-Test). Keine Stufe-3-Features (z. B. NK-Abrechnung, Zählerstände, CO2-Aufteilung, Abrechnungssperre) vorziehen.
- **Beispielbestand-Pflicht:** Jedes neue Feature, Modul oder jede neue Tabelle muss im selben Zuge mit realistischen, prüfbaren Beispieldaten sowohl im Rust-Seed (`Enhed-Beispiel`) als auch im Frontend-Demo-Store (`src/lib/tauri.ts`) befüllt werden – inklusive typischer Grenz- und Warnfälle (z. B. Fristen, fehlende Posten), damit jede neue Ansicht ohne manuelles Eintippen sofort testbar ist.
- **Windows-Umgebung (PowerShell):** Immer `npm.cmd` / `npx.cmd` verwenden und Befehle mit `;` statt `&&` verketten.

## UI- & Designregeln (Anti-KI-Schablonen & Markencharakter)

> Verbindlicher Detailstandard: siehe [DESIGN.md](DESIGN.md) (`SettingsView.tsx` und `BuchungenView.tsx` als Referenz-Ansichten).

- **Eigene Marke statt Standard-Schablonen:**
  - **Typografie:** `Plus Jakarta Sans Variable` (`--font-sans`) + `IBM Plex Mono` (`--font-mono`), offline/CSP-konform über `@fontsource` gebündelt.
  - **Farbpalette:** Warm Alabaster (`#F6F5F1`) & Nordic Stone (`#EFECE6`) im Light Mode, Obsidian (`#0E0F0E` / `#181A18`) im Dark Mode, mit architektonischem Waldgrün (`#1A4D2E` / `#2EB86A` im Dark Mode) als einziger Marken-Akzentfarbe. **Keine** generischen `teal-*`- oder `slate-*`-Standardflächen.
  - **Erscheinungsbild:** Standardmäßig `system` (folgt Windows-Hell/Dunkel), umschaltbar in **Einstellungen** (`System` / `Hell` / `Dunkel`).
- **Kein toter Raum:** Inhaltsseiten nutzen die volle verfügbare Fensterbreite (`w-full`, sinnvolles Padding `px-7 py-6`). Kein unnötiges `max-w-5xl mx-auto` auf Tabellen-, Übersichts- oder Objektseiten. Nur schmale Formularseiten (z. B. Einstellungen) dürfen sinnvoll begrenzt sein (`max-w-4xl`, linksbündig, nicht verloren zentriert).
- **Keine typischen KI-Artefakte:**
  - Keine dicken farbigen Seitenstreifen (`border-l-4` / `border-l-2`) auf abgerundeten Karten.
  - Keine farbigen Zier-Icons neben jeder Überschrift.
  - Keine aufgeblähten KPI-Karten und keine durch Striche getrennten 4-Felder-Kennzahlen-Streifen für banale Einzelwerte.
  - Keine überladenen Seitenleisten-Logos (`[E]`-Kästchen, „Stufe 1“-Untertitel) oder Datenbank-Widgets in der Seitenleiste (gehört nach **Einstellungen**).
- **Ruhige, dichte Arbeitsfläche:** Klare 1-px-Rahmen (`var(--border-hairline)`), dezente Hintergrundabstufung, tabellarische Ziffern (`tabular-nums`) für alle Geldbeträge und Daten.
- **Eine Funktion = ein klarer Einstieg:** Keine doppelten Knöpfe (Belege hochladen und Bank-CSVs einlesen gehören ausschließlich unter **Belege & Import**, nicht auf die **Übersicht**).
- **Gemeinsame UI-Bausteine statt Duplikate:** Hauptansichten nutzen zwingend `PageHeader` (`src/components/ui/PageHeader.tsx`) für Seitenkopf & horizontale Tabs sowie `ListCardHeader`, `ActionControls` und `ConfirmDialog` — niemals eigene `<h1>`- oder `role="tablist"`-Köpfe nachbauen.
- **Sichere Lösch-Dialoge:** Niemals `window.confirm()`, `window.alert()` oder `window.prompt()` verwenden (in Tauri/WebView2 fehleranfällig); immer die eigene `ConfirmDialog`-Komponente nutzen.
