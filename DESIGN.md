# DESIGN.md — Verbindliches Design-System (Enhed)

Dieses Dokument beschreibt den verbindlichen UI- und Layout-Standard für alle Ansichten von **Enhed**. Es ergänzt die Grundregeln aus [AGENTS.md](AGENTS.md) und dient bei jeder Weiterentwicklung als Maßstab.

## 1. Referenz-Ansichten

- **`SettingsView.tsx` (Einstellungen):** Vorbild für Formulare, Konfigurationsbereiche und ruhige Informationsarchitektur — linke Unter-Navigation, freistehende Überschriften, Hairline-Trennlinien statt verschachtelter Kästen.
- **`BuchungenView.tsx` (Buchungen):** Vorbild für Listen- und Tabellenansichten — inline Summen-/Aktionsleiste direkt unter dem Seitenkopf, flache `.surface-panel`-Fläche, einzeilige `text-[11px]`-Spaltenköpfe mit integrierten Filter-Popovers.

## 2. Flächenhierarchie & Kasten-Disziplin

- **Grundfläche (`--bg-canvas`):** Seitenkopf, Abschnittsüberschriften (`.section-heading`), Objekt-/Gruppentitel sowie einzeilige Kennzahlen- oder Summenleisten stehen **frei** auf dem Canvas, getrennt durch dezente Hairline-Linien (`border-b border-[var(--border-hairline)]`).
- **Arbeitsflächen (`.surface-panel`):** Klar abgegrenzte 1-px-gerahmte Flächen (`var(--bg-surface)`, `border: 1px solid var(--border-hairline)`) werden gezielt eingesetzt für Datentabellen, den Belegungs-Zeitstrahl, Upload-Zonen, Master-Detail-Listen und kompakte Übersichts-Gruppen.
- **Keine Kasten-in-Kasten-Schachtelung:** Innerhalb einer `.surface-panel`-Fläche werden Abschnitte über `divide-y divide-[var(--border-hairline)]` oder horizontale Trennlinien gegliedert — keine weiteren gerahmten Unterkarten in einer Karte.
- **Modale (`.card`):** Dialoge und schwebende Popovers nutzen `.card` mit `max-h-[90vh]`, sauberer Kopfzeile (`px-6 py-4`) und `Escape`- sowie Backdrop-Schließbarkeit.

## 3. Einheitlicher Seitenkopf (Page Header)

Jede Hauptansicht beginnt mit demselben ruhigen Seitenkopf:

1. **Titelzeile (`flex flex-wrap items-center justify-between gap-4`):**
   - Links: `h1` in `text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]` + einzeiliger Untertitel in `mt-1 text-sm text-[var(--text-secondary)]`.
   - Rechts: die primäre Aktion (`.btn-primary`, z. B. `+ Neues Objekt`, `+ Neuer Mietvertrag`, `+ Neue Buchung`) oder das zentrale Ansichts-Steuerelement (z. B. Stichtag im Mietkonto).
2. **Optionale Sekundärleiste direkt darunter (`space-y-4` / `space-y-5`):**
   - Entweder flache Underline-Tabs (`border-b border-[var(--border-hairline)]`, aktiver Tab mit `border-b-2 border-[var(--accent)] text-[var(--accent-text)]`) oder eine inline Kennzahlen-/Filterzeile ohne schweren Rahmen.

## 4. Tabellen & Listen

- **Spaltenköpfe:** `border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]`.
- **Spaltenfilter:** Filter sitzen als ruhige Buttons direkt in den Spaltenköpfen und öffnen per Portal ein `fixed`-Popover; aktive Filter erscheinen als entfernbare Chips über der Tabelle.
- **Zahlen & Daten:** Sämtliche Geldbeträge, Wohnflächen, Datumsangaben und Zähler nutzen konsequent `tabular-nums`.

## 5. Farbdisziplin & Typografie

- **Schriftarten:** `Plus Jakarta Sans Variable` (`--font-sans`) für Oberfläche und Überschriften, `IBM Plex Mono` (`--font-mono`) für IBANs, Archivpfade und Prüfsummen.
- **Akzentfarbe:** Ausschließlich Waldgrün (`--accent` = `#1A4D2E` im Light Mode, `#2EB86A` im Dark Mode) für aktive Navigation, primäre Aktionen, positive Beträge und gültige Zustände.
- **Warn- und Fehlerfarben:** Amber und Rose werden streng nur für echten Handlungsbedarf (offene Rechnungen, Mietrückstände, fehlende Nachmieter, Fehlerhinweise) eingesetzt.
- **Verbotene Muster:** Keine `border-l-4` / `border-l-2`-Streifen auf Karten, keine dekorativen farbigen Icons neben Überschriften, keine `teal-*`- oder `slate-*`-Standardflächen, keine `window.confirm/alert/prompt`-Aufrufe.

## 6. Fensterrahmen & Naming

- **Nahtlose Titelleiste:** Eigene 36-px-Titelleiste (`decorations: false`) in `--bg-sidebar` mit Sidebar-Toggle, Zurück-/Vorwärts-Navigation, `data-tauri-drag-region` und eigenen Fenstersteuerungs-Buttons.
- **Produktname & Version:** Die Anwendung heißt schlicht **Enhed** — ohne Zusätze wie „Private Vermietungsverwaltung“ oder interne Entwicklungsstufen („Stufe 1“). Versionsangaben werden dynamisch über `getAppVersion()` bezogen.
