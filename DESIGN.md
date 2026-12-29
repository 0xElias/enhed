# DESIGN.md — Verbindliches Design-System (Enhed)

Dieses Dokument beschreibt den verbindlichen UI- und Layout-Standard für alle Ansichten von **Enhed**. Es ergänzt die Grundregeln aus [AGENTS.md](AGENTS.md) und dient bei jeder Weiterentwicklung als Maßstab.

## 1. Referenz-Ansichten

- **`SettingsView.tsx` (Einstellungen):** Öffnet als fokussiertes Modal-Overlay (`z-[70]`) über der aktuellen Ansicht mit linker vertikaler Kategorie-Navigation, freistehenden Überschriften und Hairline-Trennlinien statt verschachtelter Kästen.
- **`BuchungenView.tsx` (Buchungen):** Vorbild für Listen- und Tabellenansichten — inline Summen-/Aktionsleiste direkt unter dem Seitenkopf, flache `.surface-panel`-Fläche, einzeilige `text-[11px]`-Spaltenköpfe mit integrierten Filter-Popovers.

## 2. Flächenhierarchie & Kasten-Disziplin

- **Grundfläche (`--bg-canvas`):** Seitenkopf, Abschnittsüberschriften (`.section-heading`), Objekt-/Gruppentitel sowie einzeilige Kennzahlen- oder Summenleisten stehen **frei** auf dem Canvas, getrennt durch dezente Hairline-Linien (`border-b border-[var(--border-hairline)]`).
- **Arbeitsflächen (`.surface-panel`):** Klar abgegrenzte 1-px-gerahmte Flächen (`var(--bg-surface)`, `border: 1px solid var(--border-hairline)`) werden gezielt eingesetzt für Datentabellen, den Belegungs-Zeitstrahl, Upload-Zonen, Master-Detail-Listen und kompakte Übersichts-Gruppen.
- **Keine Kasten-in-Kasten-Schachtelung:** Innerhalb einer `.surface-panel`-Fläche werden Abschnitte über `divide-y divide-[var(--border-hairline)]` oder horizontale Trennlinien gegliedert — keine weiteren gerahmten Unterkarten in einer Karte.
- **Modale / Pop-ups (`.card`):** Alle Pop-ups und Arbeitsdialoge nutzen einheitlich:
  - Backdrop `fixed inset-0 bg-black/55 backdrop-blur-[2px] p-4` mit `role="dialog"`, `aria-modal="true"`, `onMouseDown`-Backdrop-Close (`e.target === e.currentTarget`), `Escape`-Unterstützung und Fokus-Falle (`useDialogFocus` / `useAutoDialogFocus`).
  - Karte `.card max-h-[90vh] shadow-2xl flex flex-col overflow-hidden`, Kopfzeile `px-6 py-4` mit `X`-Schließen-Button (`aria-label="Schließen"`).
  - Klare Z-Index-Leiter: `z-50` Arbeits-Modale → `z-[60]` Unter-Modale → `z-[70]` Einstellungen → `z-[80]` Bild-Zoom → `z-[85]` Notfallmappe → `z-[90]` Zahlungserinnerung → `z-[95]` Schnellsuche (`CommandPalette`) → `z-[100]` `ConfirmDialog`.
  - **Abgrenzung Seite vs. Pop-up:** Die 8 operativen Hauptansichten (`Übersicht` … `Abschluss & Steuer`) bleiben volle Seiten. Nur globale Konfiguration (`Einstellungen`) sowie fokussierte Einzelaktionen/Werkzeuge (`Beleg-/Vertrags-/Darlehens-/Buchungs-Formulare`, `MedienAkte`, `GiroCodeModal`, `ZahlungserinnerungModal`, `NotfallmappeModal`, `InseratModal`, `GrundrissOptimiererModal`, `CommandPalette`, `ConfirmDialog`) öffnen als Pop-up.

## 3. Einheitlicher Seitenkopf (`PageHeader`)

Jede Hauptansicht nutzt verbindlich die gemeinsame Komponente `src/components/ui/PageHeader.tsx` (kein eigener `h1`- oder `role="tablist"`-Nachbau):

1. **Titelzeile (`flex flex-wrap items-center justify-between gap-4 min-h-[3.5rem]`):**
   - Links: `h1` in `text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]` + einzeiliger Untertitel in `mt-1 text-sm text-[var(--text-secondary)]`.
   - Rechts: die primäre Aktion (`.btn-primary`, z. B. `+ Neues Objekt`, `+ Neuer Mietvertrag`, `+ Neue Buchung`) oder das zentrale Ansichts-Steuerelement (z. B. Stichtag im Mietkonto).
2. **Optionale Sekundärleiste direkt darunter (`space-y-4` über Titelzeile und `tabs`):**
   - Entweder die in `PageHeader` integrierten flachen Underline-Tabs (`border-b border-[var(--border-hairline)]`, aktiver Tab mit `border-b-2 border-[var(--accent)] text-[var(--accent-text)]`) oder eine eigene Toolbar-/Kennzahlenleiste unterhalb von `PageHeader`.

## 4. Tabellen & Listen

- **Spaltenköpfe:** `border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]`.
- **Spaltenfilter:** Filter sitzen als ruhige Buttons direkt in den Spaltenköpfen und öffnen per Portal ein `fixed`-Popover; aktive Filter werden über Zähler-Badges im Spaltenkopf sowie einen festen Reset-Slot in der dauerhaft reservierten Toolbar-Zeile angezeigt — ohne zusätzliche Chip-Zeile über der Tabelle.
- **Zahlen & Daten:** Sämtliche Geldbeträge, Wohnflächen, Datumsangaben und Zähler nutzen konsequent `tabular-nums`.

## 5. Farbdisziplin & Typografie

- **Schriftarten:** `Plus Jakarta Sans Variable` (`--font-sans`) für Oberfläche und Überschriften, `IBM Plex Mono` (`--font-mono`) für IBANs, Archivpfade und Prüfsummen.
- **Akzentfarbe:** Ausschließlich Waldgrün (`--accent` = `#1A4D2E` im Light Mode, `#2EB86A` im Dark Mode) für aktive Navigation, primäre Aktionen, positive Beträge und gültige Zustände.
- **Warn- und Fehlerfarben:** Amber und Rose werden streng nur für echten Handlungsbedarf (offene Rechnungen, Mietrückstände, fehlende Nachmieter, Fehlerhinweise) eingesetzt.
- **Verbotene Muster:** Keine `border-l-4` / `border-l-2`-Streifen auf Karten, keine dekorativen farbigen Icons neben Überschriften, keine `teal-*`- oder `slate-*`-Standardflächen, keine `window.confirm/alert/prompt`-Aufrufe.

## 6. Navigation, Underline-Tabs & Visualisierungen

- **Flache Seitenleiste ohne Gruppen-Überschriften:** Die Hauptnavigation listet oben die operativen Ansichten (`Übersicht`, `Objekte & Einheiten`, `Verträge`, `Mietkonto`, `Belege & Import`, `Buchungen`, `Finanzierungen`), getrennt durch einen dezenten Hairline-Trenner (`my-2 border-t border-[var(--border-hairline)]`) gefolgt von `Abschluss & Steuer`. Am unteren Rand sitzt fest `Einstellungen`.
- **Flache Underline-Tabs (`BelegeImportView`, `ObjekteView`, `AbschlussView`):** Unteransichten (z. B. `Steuer (Anlage V)` unter `Abschluss & Steuer`) werden über einheitliche Underline-Tabs direkt unter dem Seitenkopf umgeschaltet (`border-b border-[var(--border-hairline)]`, aktiver Tab mit `border-b-2 border-[var(--accent)] text-[var(--accent-text)]`). Eingebettete Teilansichten verzichten auf ein zweites `h1`.
- **Ruhige SVG/CSS-Visualisierungen (`DashboardView`, `AnlageVView`, `FinanzierungenView`):** Kennzahlen-Diagramme (Zahlungsfluss, Einnahmen/Werbungskosten-Vergleich, gestapelte Kostenverteilung, Restschuld-Verlauf) werden ohne externe Chart-Bibliotheken direkt in reinem SVG/CSS mit ganzzahligen Werten (`tabular-nums`) und der Marken-Palette (`--chart-income`, `--chart-expense`, `--chart-owner`, `--accent`) umgesetzt.

## 7. Fensterrahmen & Naming

- **Nahtlose Titelleiste:** Eigene 36-px-Titelleiste (`decorations: false`) in `--bg-sidebar` mit Sidebar-Toggle, Zurück-/Vorwärts-Navigation, `data-tauri-drag-region` und eigenen Fenstersteuerungs-Buttons.
- **Produktname & Version:** Die Anwendung heißt schlicht **Enhed** — ohne Zusätze wie „Private Vermietungsverwaltung“ oder interne Entwicklungsstufen („Stufe 1“). Versionsangaben werden dynamisch über `getAppVersion()` bezogen.

## 8. Skalierung, proportionale Breiten & Scroll-Disziplin

- **Root-Schriftgrößen-Skalierung:** Die Textgrößen *Klein / Standard / Groß* skalieren zentral über `html[data-font-size="..."]` (`14.5px` / `16px` / `18px`), sodass sämtliche Tailwind-`rem`-Klassen (Schriften, Paddings, Gaps, Spaltenbreiten, Icons) harmonisch mitwachsen. Navigationen und Fließtexte verwenden keine starren `px`-Schriftgrößen.
- **Proportionale Breiten:** Seitenleisten, Unter-Navigationen, Formular-Labels, Filter-Inputs und Modal-Breiten nutzen ausschließlich **`rem`-basierte Breiten** (Tailwind-Skala, `w-max min-w-[13rem]` oder `minmax(…rem, max-content)`), niemals starre `px`-Werte wie `w-[224px]` oder `grid-cols-[204px_1fr]`.
- **Scroll-Verbot auf Navigationen:** `overflow-x-auto` ist ausschließlich für explizit breite Datentabellen (`Buchungen`, `Belege`, `BankImport`, `AnlageV`-Details, `Tilgungsplan`, `Mietkonto`-Monatstabelle, `NkAbrechnung`-Tabellen, `Zaehler`-Historie) und die Belegungs-Zeitleiste erlaubt — **niemals** für Sidebars, Sub-Navs, Seitenköpfe oder Formulare.
- **Kein Layout-Überlauf:** Alle Content-Spalten nutzen `min-w-0` bzw. `minmax(0, 1fr)`; Button-, Tab-, Filter- und Badge-Leisten nutzen `flex-wrap`, damit bei großer Schrift und `minWidth: 1024` nichts abgeschnitten wird.

## 9. Interaktion & Knopf-Typologie

1. **Primär-Aktion:** Max. **1× pro Ansicht/Modal** (Waldgrün gefüllt, `.btn-primary`) für die zentrale Hauptaktion.
2. **Sekundär-Aktion:** Neutraler Rahmen auf `.surface-panel` (`.btn-secondary`) für normale Nebenaktionen.
3. **Sammel-/Export-Dropdown (`Aktion ▾`):** Sobald in einer Kopfzeile ≥ 2 verwandte Export-, Druck- oder Erstellungs-Aktionen stehen, werden sie zwingend in **einem** `ActionDropdown`-Menü (`.surface-panel`, schließt bei Klick außerhalb & `Escape`) mit kurzer 1-Zeilen-Erklärung pro Eintrag gebündelt.
4. **Modus-Umschalter (`SegmentedControl`):** Umschalten zwischen 2–3 Ansichten/Filtern (z. B. *Jahre | 12 Monate*, *Alle | Offen*) nutzt immer eine einheitliche, geschlossene Segment-Leiste mit gemeinsamem Rahmen — nie lose Einzelknöpfe.
5. **An/Aus-Schalter (`ToggleSwitch`):** Echte Boolean-Zustände (z. B. *Rücklage 10 €/m²*, *Für Inserat*) nutzen immer einen einheitlichen Kippschalter (Track + Knopf) mit `role="switch"` und `aria-checked`, klar unterscheidbar von Aktions-Buttons.
6. **Zeilen-Aktionen (Ghost):** Rahmenlos bis Hover (`.btn-ghost`) für Aktionen innerhalb von Tabellen und Listen.
7. **Destruktive Aktionen:** Gedämpftes Rot (Rahmen/Text via `.btn-destructive-outline`), erst im Bestätigungs-Dialog (`ConfirmDialog`) gefüllt (`.btn-danger`).

## 10. Layout-Stabilität & Zero Layout Shift

1. **Zero Layout Shift auf Navigation & Tabellen:** Beim Wechseln von Tabs, Filtern oder Sortierungen dürfen sich die Y-Position der Tab-Trennlinie, der Kopfzeile und des Tabellenkopfs **nicht** verändern.
2. **Strikte Trennung von Tab-Leiste und Toolbar:** Eine Tab-Leiste (`Belegung | Verwalten`, `Steuer | NK-Abrechnung | Zähler`, `Belege | Bank-CSV`) hat immer eine feste Mindesthöhe (`min-h-[2.75rem]`, `flex items-end`) und enthält **ausschließlich** die Tabs — keine view-spezifischen Buttons, Segmented Controls oder Datums-Steuerungen auf derselben Zeile. View-spezifische Steuerungen sitzen in einer eigenen Toolbar-Zeile (`min-h-[2.5rem]`) *unterhalb* der Tab-Trennlinie.
3. **Keine bedingt eingeschobenen Filter-Chip-Zeilen über Tabellen:** Aktive Filter dürfen niemals eine zusätzliche vertikale Zeile über einer Tabelle aufklappen und diese nach unten drücken. Filter-Zustände und *„Filter zurücksetzen“* sitzen immer in einer **festen, dauerhaft reservierten Toolbar-Zeile** (oder inline im Spaltenkopf/Header-Slot mit stabiler Höhe).
4. **Saubere Filter-Semantik:** Ein „Alle“-Zustand (z. B. *Alle Jahre*, *Alle Objekte*, *Alle Status*) ist der ungefilterte Zustand und wird **niemals** als aktiver Filter-Chip angezeigt. Startet eine Ansicht sinnvoll mit einem Standard-Zeitraum (z. B. aktuelles Jahr), wird dieser direkt über ein festes, immer sichtbares Auswahl-Control (Dropdown oder `SegmentedControl`) in der Toolbar gesteuert — nicht über einen aufploppenden Chip.
5. **Kontextbezogene Primär-Aktionen (Scoped Actions):** Erstellungs-Buttons (z. B. *„+ Neues Objekt“*) erscheinen nur in dem Tab/Kontext, in dem sie fachlich hingehören (z. B. *Verwalten*), nicht in reinen Lese-/Auswertungs-Tabs (z. B. *Belegung*). Damit der Kopfbereich dabei nicht springt, bleibt die Höhe der Kopfzeile fest reserviert (`min-h-[3.5rem]`).
6. **Async-States & Anti-FOEC (keine Leer-/Zähler-/Lade-Flashes):**
   - *Unloaded vs. Ready & Empty:* Leerzustände, Voraussetzungs-Hinweise (z. B. *„Zuerst Einheit anlegen“* / *„Bitte zuerst Objekt anlegen“*) und Zähler (`X von Y`, `0 Einträge`) werden strikt erst nach `hasLoaded` (`status === "ready"` bzw. erstem erfolgreichem Load) gerendert; Toolbar- und Zählerzeilen reservieren vorab stabile Höhen (`min-h-[2.5rem]` / `\u00A0`).
   - *150 ms Grace-Period (`useDelayedLoading`):* Ladeindikatoren (`… wird geladen`) blenden erst nach `150 ms` ein, sodass schnelle lokale IPC-Abfragen flackerfrei ohne Spinner bleiben.
   - *Stale-While-Revalidate (`useAsyncState` / `useAsyncData`):* Re-Fetches nach Mutationen oder Filterwechseln setzen bestehende Daten niemals auf `null` oder `[]` zurück und verwerfen überholte Antworten über Request-Sequenzen.

## 11. Responsive SVG-Charts & Deterministische Action-Slots

- **Responsive SVG-Charts (`ResponsiveChart.tsx`):** Daten-Diagramme messen ihren Container über `ResizeObserver` (mit synchroner Erstmessung und Fallback-Dimensionen) und rendern in reinem **1:1-CSS-Pixel-Koordinatenmapping** (`width={width} height={height}` ohne statisches `viewBox`-Scaling). Dadurch nutzen Charts die volle Container-Breite ohne seitlichen Weißraum, behalten konstante Schrift- und Strichstärken und dünnen Achsen-Ticks sowie Marker bei schmalen Viewports dynamisch und kollisionsfrei aus.
- **Deterministische Action-Slots (`ListCardHeader.tsx`):** Listen-Kartenköpfe verwenden ein festes 2-Spalten-CSS-Grid (`grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4`) mit `shrink-0 whitespace-nowrap justify-self-end` für die Action-Spalte statt inhaltsabhängigem `flex-wrap`. Über CSS Container Queries (`@container`) wechseln bei zu schmalem Container **alle** Geschwisterkarten einer Liste **synchron** in eine dedizierte Action-Zeile — identische Buttons springen niemals einzeln zwischen Karten.
