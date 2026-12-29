# Enhed im Alltag

[Zurück zur Übersicht](../README.md)

## Formulare ausfüllen und diktieren

1. Öffnen Sie in einem Haus, einer Einheit, einem neuen Mietvertrag, einer Buchung oder einem Darlehen **Mit KI ausfüllen**. Sie können Text und bis zu drei Dateien kombinieren (PDF, JPG, PNG, WebP, zusammen bis 25 MB). Je PDF werden maximal drei Seiten als Bilder und sechs Seiten als Text vorbereitet. Die Eingabe dient der Erfassung und legt kein Dokument in der Akte ab.
2. Für ein neues Haus können Sie mehrere Wohnungen im selben Text nennen. Wählen Sie **Vorschlag erstellen**, prüfen Sie die Daten vor der Übermittlung und anschließend die Vorschau. Mit **Haus und … Einheiten prüfen** können Sie das Haus korrigieren und speichern. Danach prüfen Sie jede Wohnung einzeln. Bereits gespeicherte Einträge bleiben beim Abbrechen erhalten.
3. Für [Windows-Spracheingabe](https://support.microsoft.com/de-de/accessibility/windows/use-voice-typing-to-talk-instead-of-type-on-your-pc) klicken Sie ins Textfeld und drücken **Windows + H**. Die Online-Spracherkennung von Microsoft verarbeitet die Sprache schon beim Diktieren. Enhed fragt vor der separaten Übergabe an den KI-Anbieter nach. Für Aktionen öffnen Sie **Strg + K**, diktieren etwa „Einheit anlegen“ und bestätigen den passenden Treffer mit **Enter**.
4. Unter **Einstellungen → KI einrichten → Modell** bleibt das Feld standardmäßig leer. Optional tragen Sie die Modellkennung aus Codex, Claude Code oder Antigravity ein. Die Auswahl wird für jeden Anbieter getrennt gespeichert. Welche Modelle verfügbar sind, bestimmt Ihr Zugang. Bei manueller Übergabe wählen Sie das Modell im jeweiligen Chat.

## Grundrisse und Anzeigen

1. Öffnen Sie **Objekte & Einheiten → Verwalten → Akte** bei der Wohnung. Im Beispielbestand finden Sie in der Lindenstraße 14 bei **OG links** ein Original und einen bearbeitbaren Entwurf.
2. Wählen Sie **Grundriss (Original / Bestand)** und **Datei hinzufügen**. Öffnen Sie **Grundriss erstellen** und wählen Sie die passenden Seiten aus. Prüfen Sie vor der Übermittlung, ob die Seiten persönliche Angaben enthalten.
3. Vergleichen Sie Türen, Fenster, Räume und Maße mit der Vorlage. Unbestätigte Skizzen bleiben ohne Maßstabsbalken. Über **Grundriss bearbeiten** lassen sich Beschriftung und Stil ohne erneute KI-Anfrage ändern.
4. **In Akte speichern** legt eine neue Fassung mit bearbeitbarem Bauplan, SVG und PNG an. Das Original bleibt erhalten. Aktivieren Sie **Für Inserat freigeben** nur für geprüfte Fassungen.
5. Unter **Inserat vorbereiten** prüfen Sie Miete, Einzug, Text und Dateiauswahl. Änderungen am Angebot gelten nur für das aktuelle Inserat. Kontrollieren Sie unter **Exposé ansehen** die Druckansicht. Zusätzliche PDFs werden separat und vollständig exportiert.

## KI einrichten

In **Einstellungen → KI einrichten** wählen Sie Ihren Zugang und speichern die Auswahl. Ohne Auswahl bleibt die KI ausgeschaltet. Ein hinterlegter API-Schlüssel bleibt erhalten. Es gibt keinen automatischen Wechsel auf die API.

- ChatGPT verwendet Codex, Google AI Pro verwendet Antigravity. Enhed kann die Programme unter Windows per WinGet installieren. Melden Sie sich im jeweiligen Anbieterfenster an. Die Verbindungsprüfung sendet keinen Modellauftrag.
- Bei Claude öffnen Sie den vorbereiteten Auftrag in Claude Code und übernehmen die Antwort anschließend in Enhed. Andere KI-Chats können Sie über **Anderes KI-Abo** per Kopieren und Dateiübergabe nutzen.
- Für automatische Aufträge gelten die Tarifgrenzen des Anbieters. Die lokale Anwendung kann Daten an den jeweiligen Dienst übertragen. Prüfen Sie vorab die Kontoeinstellungen für kostenpflichtige Zusatznutzung. Enhed kontrolliert das Restkontingent nicht.
- Die [optionalen n8n-Vorlagen für Windows](n8n/README.md) unterstützen die Einrichtung auf demselben PC. Enhed funktioniert auch ohne n8n.
