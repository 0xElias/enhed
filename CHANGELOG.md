# Versionshinweise

## 0.3.2

- **Belege & Bankimport:** Verwaiste Bankumsätze werden beim Löschen oder Ändern einer Buchung automatisch wieder auf `offen` zurückgesetzt, verwaiste Belege samt Archivdatei sauber aufgeräumt. Der Kontoabgleich prüft nun auch die exakte Betragsübereinstimmung.
- **CSV-Import & Suche:** Unterstützung für UTF-16-CSV-Dateien, strengere Tausendertrennzeichen-Prüfung, verbesserte Duplikaterkennung bei fehlender IBAN sowie schnellere Suche und Filterung über alle Buchungen (inkl. Umlauten).
- **Sicherheit & Stabilität:** Striktere Pfad- und Größenprüfung (50 MB) beim Belegarchiv, geschützter Textdatei-Export außerhalb des Datenordners sowie durchgängige Fokus-Führung und Tastaturbedienung (`Tab`, `Shift+Tab`, `Escape`) in allen Dialogen.
- **Leistung & Oberfläche:** Schnellerer Programmstart durch gezielte Bundle-Aufteilung und Bedarfs-Laden der PDF-Vorschau, flüssigere Objektansicht ohne Einzelabfragen, einheitlicher Seitenkopf (`PageHeader`) über alle Hauptansichten hinweg sowie **Einstellungen** als Pop-up-Dialog mit vertikaler Kategorie-Navigation.

## 0.3.1

- Auf der Beispielübersicht führt **Zur Einrichtung** zurück zur Startauswahl. Beim Verlassen des Beispiels wird kein leerer Bestand mehr automatisch angelegt.
- Bereits bekannte Bestände lassen sich aus der Startauswahl öffnen. **Zurück zum Beispiel** setzt die Übung im selben Bestand fort.
- Das Erklärvideo ist beim Einstieg und unter **Einstellungen → Allgemein** erreichbar. Im Beispiel entfällt die Erinnerung an die Datensicherung.
- Fehlt beim Start oder beim Ordnerwechsel die Datei `datenbank.sqlite`, legt Enhed keine leere Ersatzdatenbank an. Die Einrichtung erklärt, wie Sie den richtigen Ordner finden.
- Unter **Einstellungen → Daten & Sicherung** sehen Sie die vollständigen Ordnerpfade und eine Anleitung zum Wiederherstellen. Unter **Vermieter & Bank** erkennen Sie ungespeicherte Eingaben.
- Unter **Belege & Import** finden Sie den Bankimport als **Kontoauszug (CSV)**. Unter **Abschluss & Steuer** heißen die Register **Nebenkostenabrechnung** und **Zählerstände**.
- Die Eingabefelder für Absender und Bank verwenden neutrale Hinweise. Neu erzeugte Beispiele enthalten eine fiktive Musteranschrift. Die Absenderdaten des Beispiels werden getrennt gespeichert.
- Bestehende Datenordner bleiben erhalten. Frühere Beispieldaten werden beim Update nicht nachträglich umgeschrieben.

## Frühere Versionen

[Veröffentlichungen und Downloads auf GitHub](https://github.com/0xElias/enhed/releases)
