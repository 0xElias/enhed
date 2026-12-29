# Enhed (Stufe 2)

**Enhed** ist eine schlanke, lokal laufende Open-Source-Desktop-Anwendung für private Kleinvermieter in Deutschland (1 bis ca. 15 Einheiten). Sie startet nur bei Bedarf direkt auf dem eigenen Rechner und speichert sämtliche Daten und Belege geschützt lokal unter `%LOCALAPPDATA%\Enhed\bestaende\` (inkl. Komplett-Backup als ZIP).

* **Anwendungskennung:** `app.enhed.desktop`
* **Zielplattform:** Windows 10/11 (64-Bit), macOS ab v1.0
* **Technikrahmen:** React, Vite, TypeScript, Tailwind CSS + Tauri 2 (Rust) + eingebettetes SQLite
* **Lizenz:** MIT ([LICENSE](LICENSE))

---

## Die ersten Minuten mit Enhed

1. **Zum Ausprobieren** wählen Sie beim ersten Start **Beispiel ansehen**. Auf der Übersicht sehen Sie unter **Als Nächstes**, welche Zahlungen noch zu prüfen sind. Wählen Sie einen Eintrag, um die Details zu öffnen.
2. **Für die eigene Vermietung** wählen Sie in der Desktop-App **Mit eigenem Bestand starten**, prüfen das Startdatum und klicken auf **Enhed starten**. Die KI ist optional. Aus dem Beispiel gelangen Sie über **In eigenen Bestand wechseln** zurück zu Ihren Daten. Bei mehreren Beständen wählen Sie in der Liste den gewünschten aus.
3. Wählen Sie **Erstes Objekt anlegen**. Legen Sie anschließend unter **Objekte & Einheiten → Verwalten** eine Einheit an und erfassen Sie unter **Verträge** den Mietvertrag.
4. Laden Sie Rechnungen oder Kontoauszüge im CSV-Format unter **Belege & Import**. Kontrollieren Sie die Zuordnung unter **Buchungen** und den Stand der Mietzahlungen unter **Mietkonto**.
5. Unter **Übersicht → Zahlungsverlauf** können Sie zwischen **12 Monate** und **Jahre** wechseln. Wählen Sie einen Monat oder ein Jahr aus, um Einnahmen, Ausgaben und Saldo in Euro zu lesen.

Für größere Schrift wählen Sie **Einstellungen → Allgemein → Textgröße → Groß**. Mit **Strg+K** suchen Sie nach Namen oder Adressen. **Esc** schließt die Suche.

**Datensicherung** finden Sie in der Desktop-App unter **Einstellungen → Konto & Datensicherung → Sichern & Prüfen**. Die Browser-Demo simuliert die Sicherung und verliert eingegebene Bestandsdaten beim Neuladen. Verwenden Sie dort ausschließlich Testdaten.

## Formulare ausfüllen und diktieren

1. Öffnen Sie in einem Haus, einer Einheit, einem neuen Mietvertrag, einer Buchung oder einem Darlehen **Mit KI ausfüllen**. Sie können Text und bis zu drei Dateien kombinieren (PDF, JPG, PNG, WebP, zusammen bis 25 MB). Je PDF werden maximal drei Seiten als Bilder und sechs Seiten als Text vorbereitet. Die Eingabe dient der Erfassung und legt kein Dokument in der Akte ab.
2. Für ein neues Haus können Sie mehrere Wohnungen im selben Text nennen. Wählen Sie **Vorschlag erstellen**, prüfen Sie die Daten vor der Übermittlung und anschließend die Vorschau. Mit **Haus und … Einheiten prüfen** können Sie das Haus korrigieren und speichern. Danach prüfen Sie jede Wohnung einzeln. Bereits gespeicherte Einträge bleiben beim Abbrechen erhalten.
3. Für [Windows-Spracheingabe](https://support.microsoft.com/de-de/accessibility/windows/use-voice-typing-to-talk-instead-of-type-on-your-pc) klicken Sie ins Textfeld und drücken **Windows + H**. Die Online-Spracherkennung von Microsoft verarbeitet die Sprache schon beim Diktieren. Enhed fragt vor der separaten Übergabe an den KI-Anbieter nach. Für Aktionen öffnen Sie **Strg + K**, diktieren etwa „Einheit anlegen“ und bestätigen den passenden Treffer mit **Enter**.
4. Unter **Einstellungen → KI verbinden → Modell** bleibt das Feld standardmäßig leer. Optional tragen Sie die Modellkennung aus Codex, Claude Code oder Antigravity ein. Die Auswahl wird für jeden Anbieter getrennt gespeichert. Welche Modelle verfügbar sind, bestimmt Ihr Zugang. Bei manueller Übergabe wählen Sie das Modell im jeweiligen Chat.

## Grundrisse und Anzeigen

1. Öffnen Sie **Objekte & Einheiten → Verwalten → Akte** bei der Wohnung. Im Beispielbestand finden Sie in der Lindenstraße 14 bei **OG links** ein Original und einen bearbeitbaren Entwurf.
2. Wählen Sie **Grundriss (Original / Bestand)** und **Datei hinzufügen**. Öffnen Sie **Grundriss erstellen** und wählen Sie die passenden Seiten aus. Prüfen Sie vor der Übermittlung, ob die Seiten persönliche Angaben enthalten.
3. Vergleichen Sie Türen, Fenster, Räume und Maße mit der Vorlage. Unbestätigte Skizzen bleiben ohne Maßstabsbalken. Über **Grundriss bearbeiten** lassen sich Beschriftung und Stil ohne erneute KI-Anfrage ändern.
4. **In Akte speichern** legt eine neue Fassung mit bearbeitbarem Bauplan, SVG und PNG an. Das Original bleibt erhalten. Aktivieren Sie **Für Inserat freigeben** nur für geprüfte Fassungen.
5. Unter **Inserat vorbereiten** prüfen Sie Miete, Einzug, Text und Dateiauswahl. Änderungen am Angebot gelten nur für das aktuelle Inserat. Kontrollieren Sie unter **Exposé ansehen** die Druckansicht. Zusätzliche PDFs werden separat und vollständig exportiert.

## KI verbinden

In **Einstellungen → KI verbinden** wählen Sie Ihren Zugang und speichern die Auswahl. Auch bestehende Installationen starten nach dem Wechsel auf diese Version ohne aktive KI, sofern noch kein Anbieter gewählt wurde. Ein hinterlegter API-Schlüssel bleibt erhalten. Es gibt keinen automatischen Wechsel auf die API.

- ChatGPT verwendet Codex, Google AI Pro verwendet Antigravity. Enhed kann die Programme unter Windows per WinGet installieren. Melden Sie sich im jeweiligen Anbieterfenster an. Die Verbindungsprüfung sendet keinen Modellauftrag.
- Bei Claude öffnen Sie den vorbereiteten Auftrag in Claude Code und übernehmen die Antwort anschließend in Enhed. Andere KI-Chats können Sie über **Anderes KI-Abo** per Kopieren und Dateiübergabe nutzen.
- Für automatische Aufträge gelten die Tarifgrenzen des Anbieters. Die lokale Anwendung kann Daten an den jeweiligen Dienst übertragen. Prüfen Sie vorab die Kontoeinstellungen für kostenpflichtige Zusatznutzung. Enhed kontrolliert das Restkontingent nicht.
- Die [optionalen n8n-Vorlagen für Windows](docs/n8n/README.md) unterstützen die Einrichtung auf demselben PC. Enhed funktioniert auch ohne n8n.

## Funktionsumfang im Überblick

* **Objekte & Einheiten:** Verwaltung von Gebäuden und Einheiten (Nutzungsart `vermietet`, `eigengenutzt` oder `leerstand`, Wohnfläche in Hundertstel m², historische Personenzahl mit `gueltig_ab`).
* **Mietverträge & Mietkonto:** Zeitlich versionierte Mietkonditionen (`kaltmiete_cent`, `nk_vorauszahlung_cent`), Stichtags-Einstieg (`mietkonto_ab`, `startsaldo_cent`, `kaution_erhalten_cent`), taggenaue Teilmonatsberechnung nach echten Monatstagen sowie strikte Trennung von laufendem Mietkonto, Kaution und Vorjahres-Abrechnungen (`nk_abrechnung_vorjahr`).
* **Beleg-Ablage & KI-Vorausfüllung:** Zweigeteilte Prüf- und Erfassungsoberfläche (links Originalbeleg, rechts Formular), KI-Vorausfüllung mit genau 10 flachen JSON-Feldern, Aussteller-Gedächtnis („Letztes Mal so verbucht“), Beleg-Aufteilung (mehrere Buchungszeilen pro `beleg_id`), ASCII-normalisierte Archivierung mit SHA-256-Prüfung am Zielort.
* **Bezahlstatus & lokaler GiroCode:** Verwaltung von `offen`/`bezahlt` (Steuerwirksamkeit nach Zu-/Abflussprinzip erst bei gesetztem `zahlungsdatum`), lokal erzeugter standardisierter GiroCode (EPC069-12 v002 als SVG).
* **CSV-Bankimport:** Tolerant gegenüber UTF-8 und Windows-1252 sowie CRLF und LF, gespeicherte Spaltenprofile, SHA-256-Duplikatprüfung inklusive Tageslaufnummer, automatischer Mieter-IBAN-Vorschlag und Abgleich offener Rechnungen.
* **Ein-Klick-Beispielbestand:** Integrierter Demo-Bestand zum gefahrlosen Ausprobieren.

---

## Grundprinzipien

* **Eigenbetrieb ohne Dauer-PC:** Normales Windows-Programm ohne zentralen Server, ohne Abo und ohne Benutzerkonten.
* **Eigener API-Schlüssel:** Belege (PDFs und Fotos) können über eine OpenAI-kompatible Schnittstelle mit eigenem API-Schlüssel vorbefüllt werden; der Schlüssel liegt ausschließlich im Windows-Schlüsselbund (`keyring`, Service `app.enhed.desktop`).
* **KI schlägt vor, Code rechnet:** Das Sprachmodell liefert lediglich strukturierte Formularvorschläge im JSON-Format. Alle Geldbeträge (ganze Cent), Flächenberechnungen (Hundertstel m²) und Mietkonten stammen aus deterministischem, automatisiert getestetem Programmcode.
* **Updates ohne Datenverlust:** Programmdateien und Nutzerdaten sind strikt getrennt. Vor jeder Schema-Migration (`migrations/00XX_name.sql`) erstellt Enhed automatisch eine Sicherung per `VACUUM INTO`, prüft diese mit `PRAGMA integrity_check` und migriert transaktional. Ist eine Datenbank neuer als die installierte App, bricht der Start schreibgeschützt ab.

### Bewusste Nicht-Ziele

* Keine WEG-Verwaltung (keine Eigentümerversammlungen, Hausgeldabrechnungen oder Rücklagenbuchhaltung).
* Kein zentraler Cloud-Betrieb und keine Auftragsverarbeitung für Dritte.
* Keine kostenpflichtigen Bank-Schnittstellen (FinTS/PSD2-Drittanbieter).
* Keine verbindliche Steuer- oder Rechtsberatung.

---

## Ausbaustufen & aktiver Stand (Stufe 2 aktiv)

Enhed wird schrittweise in Ausbaustufen entwickelt. Stufe 1 ist abgeschlossen; **Stufe 2 ist jetzt aktiv** (Beginn mit Scheibe 2A: Steuer-Auswertung / Anlage V):

* **Stufe 2 (aktiv):** Scheibe 2A — Steuer-Auswertung nach Anlage V (§ 11 EStG Zufluss-/Abflussprinzip, § 35a EStG Lohnanteile, Plausibilitätsprüfungen inkl. 10-Tage-Regel, CSV- und PDF-/Druck-Export).
* **Stufe 3 (gesperrt):** Zählerstände, Nebenkostenabrechnung (BetrKV, HeizkostenV, CO2-Aufteilung), Vorauszahlungs-Vorschläge, Abrechnungssperre/Stornokette, Vorgangsheft, Rauchmelder-Austauschfristen, feste Mieter-/Briefvorlagen (DIN 5008), AfA-Plan und Prüfung der 15-%-Grenze.
* **Stufe 4 (gesperrt):** Übergabeprotokolle, Mahnwesen, Mieterhöhungs-Assistent, macOS-Paket, ZUGFeRD-Parser.

In Scheibe 2A bleiben Buchungen normal bearbeitbar (keine Stornokette, kein Änderungsprotokoll) und es findet keine DB-Migration statt.

---

## Installation & Updates (für Endanwender unter Windows)

1. Die aktuelle Setup-Datei **`Enhed_<Version>_x64-setup.exe`** von den [GitHub Releases](https://github.com/0xElias/enhed/releases/latest) herunterladen.
2. Per Doppelklick ausführen und den normalen Windows-Assistenten (*Weiter → Installieren → Fertigstellen*) durchlaufen (funktioniert ohne Administratorrechte).
3. **Hinweis zu Windows SmartScreen:** Da das Setup aktuell nicht kostenpflichtig EV-signiert ist, kann Windows beim ersten Start *„Der Computer wurde durch Windows geschützt“* anzeigen. Dort einfach auf **„Weitere Informationen“ → „Trotzdem ausführen“** klicken.
4. **Automatische Updates:** Ab der Installation prüft Enhed beim Start still auf neue GitHub-Releases und zeigt nur bei verfügbarem Update einen Hinweis mit Button **„Update jetzt installieren“** an (zusätzlich gibt es unter *Einstellungen* einen Button **„Nach Updates suchen“**). Bestände und Belege unter `%LOCALAPPDATA%\Enhed\bestaende\` bleiben bei jedem Update vollständig erhalten.

---

## Entwicklung, Signierung & Release-Pipeline

### Voraussetzungen

* **Node.js** (getestet mit v24.x) und **npm**
  * *Hinweis zu Windows PowerShell:* Falls `npm.ps1` durch die PowerShell-ExecutionPolicy blockiert ist, stets `npm.cmd` (und `npx.cmd`) verwenden und in PowerShell 5.1 Befehle mit `;` statt `&&` verketten.
* **Microsoft Edge WebView2 Runtime** (auf Windows 10/11 vorhanden; im NSIS-Installer über den Bootstrapper hinterlegt)
* **Git** und **Rust-Toolchain** (inkl. C-Compiler für `rusqlite` mit `bundled`-Feature)

### 1. Lokale Entwicklung (Windows ohne Admin-Rechte mit `x86_64-pc-windows-gnu`)

Wenn lokal keine Administratorrechte für Visual Studio Build Tools / Windows SDK vorliegen, funktioniert die Entwicklung mit dem GNU-Target **`x86_64-pc-windows-gnu`** und portablem MinGW-w64 (MSVCRT):

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:LOCALAPPDATA\enhed-mingw\mingw64\bin;$env:PATH"
npm.cmd install
npx.cmd tsc --noEmit
npm.cmd test
npm.cmd run build
cargo test --manifest-path src-tauri/Cargo.toml
```

### 2. GitHub Releases & Auto-Updater einmalig einrichten (Entwickler)

1. **Signatur-Schlüsselpaar einmalig erzeugen** (für signierte In-App-Updates):

```powershell
npx.cmd tauri signer generate -w "$env:USERPROFILE\.tauri\enhed.key"
```

2. Den ausgegebenen **Public Key** in [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json) unter `plugins.updater.pubkey` eintragen.
3. Im GitHub-Repository `0xElias/enhed` unter **Settings → Secrets and variables → Actions** folgende zwei Secrets anlegen:
   * `TAURI_SIGNING_PRIVATE_KEY`: Inhalt der erzeugten `.key`-Datei
   * `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: das bei der Erzeugung gewählte Passwort
4. **Neues Release auslösen** (baut per `.github/workflows/release.yml` unter `windows-latest` MSVC den NSIS-Installer, signiert die Update-Pakete und veröffentlicht `Enhed_<Version>_x64-setup.exe` + `latest.json` automatisch unter GitHub Releases):

```powershell
git tag v0.1.0
git push origin v0.1.0
```

---

## Hinweis zur Weitergabe und Haftungsausschluss

> Quelloffene Verwaltungssoftware für den privaten Eigenbetrieb. Die Bereitstellung erfolgt unentgeltlich und ohne Gewähr. Installation, Betrieb, Datensicherung sowie die steuerliche und mietrechtliche Prüfung aller Ergebnisse liegen vollständig beim jeweiligen Nutzer. Die Software ersetzt keine Steuer- oder Rechtsberatung.

Veröffentlicht unter den Bedingungen der [MIT-Lizenz](LICENSE).
