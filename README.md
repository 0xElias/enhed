# Enhed

**Mietverwaltung für private Vermieter unter Windows.** Enhed zeigt, welche Mieten eingegangen sind, welche Rechnungen noch offen sind und wo die Unterlagen einer Wohnung liegen. Sie arbeiten lokal auf Ihrem PC. Für die Verwaltung benötigen Sie weder ein Enhed-Konto noch einen eigenen Server.

[Windows-Installer herunterladen](https://github.com/0xElias/enhed/releases/latest) · [Was ist neu?](CHANGELOG.md) · [Anleitung](docs/ANLEITUNG.md) · [Entwicklung](docs/ENTWICKLUNG.md)

![Übersicht im Beispielbestand mit vier Häusern, acht Einheiten und offenen Aufgaben](docs/uebersicht.png)

## In fünf Minuten ausprobieren

1. **Installieren.** Öffnen Sie oben den Download und wählen Sie unter **Assets** die Datei mit der Endung `_x64-setup.exe`. Starten Sie den Installationsassistenten. Enhed ist für Windows 10 und 11 (64 Bit) ausgelegt.
2. **Beispiel ansehen.** Öffnen Sie den Beispielbestand. Unter **Mietkonto** sehen Sie für jeden Vertrag, was fällig war und was bezahlt wurde. Verwenden Sie zum Üben nur erfundene Daten.
3. **Zur Einrichtung zurückkehren.** Ab 0.3.1 führt **Übersicht → Zur Einrichtung** zurück zur Startauswahl. Sie können das Beispiel erneut öffnen oder mit Ihren eigenen Daten beginnen. Wenn Sie bereits einen Bestand haben, führt **In eigenen Bestand wechseln** oben im Fenster direkt dorthin oder zur Auswahl.

Das [Erklärvideo aus der App](public/Enhed-Erste-Schritte.mp4) dauert knapp dreieinhalb Minuten. Ab 0.3.1 finden Sie es auch unter **Einstellungen → Allgemein**. Dort können Sie die Schrift vergrößern.

## Die erste Wohnung einrichten

Ein **Bestand** ist der Ordner mit Ihrer Vermietung. Ein **Objekt** ist zum Beispiel ein Haus. Eine **Einheit** ist eine Wohnung oder ein Stellplatz darin.

1. Wählen Sie **Mit eigenem Bestand starten**. Das Startdatum legt fest, ab wann Enhed die Mieten erfassen soll. Sie können es später je Vertrag ändern. Klicken Sie auf **Enhed starten**.
2. Wählen Sie auf der Übersicht **Erstes Objekt anlegen**. Speichern Sie das Haus und wählen Sie **Einheit anlegen**.
3. Ist die Wohnung vermietet, wählen Sie **Mietvertrag eintragen**. Bei einer leeren Wohnung können Sie diesen Schritt überspringen.
4. Prüfen Sie unter **Mietkonto** den Anfangsstand und die erste Monatsmiete. Mit **Strg + K** suchen Sie nach Namen, Adressen oder Aktionen.

Sie haben bereits einen Enhed-Ordner? Wählen Sie **Vorhandenen Enhed-Ordner öffnen** und den Ordner mit der Datei `datenbank.sqlite`.

## Wo finde ich was?

| Aufgabe | Bereich |
| --- | --- |
| Wohnungsakte öffnen, Grundriss bearbeiten oder ein Exposé vorbereiten | Objekte & Einheiten |
| Miete ändern oder das Vertragsende prüfen | Verträge |
| Rückstände prüfen und eine Zahlungserinnerung erstellen | Mietkonto |
| Rechnungen ablegen oder Kontoauszüge als CSV einlesen | Belege & Import |
| Zahlungen zuordnen und Belege aufteilen | Buchungen |
| Darlehen, Restschuld und Zinsbindung prüfen | Finanzierungen |
| Anlage V vorbereiten, Nebenkosten abrechnen und Zählerstände erfassen | Abschluss & Steuer |
| Absender, Bankverbindung, Schriftgröße und Sicherungen verwalten | Einstellungen |

## Daten sichern und aktualisieren

Enhed speichert Bestände standardmäßig unter `%LOCALAPPDATA%\Enhed\bestaende`. **Sichern Sie vor jedem Update Ihre Daten** über **Einstellungen → Konto & Datensicherung → Sichern & Prüfen**. Legen Sie das vollständige ZIP auf einem zweiten Datenträger ab. Die [Anleitung zur Wiederherstellung](docs/PRAXISTEST.md#sicherung-prüfen) erklärt, wie Sie die Kopie in einem leeren Ordner prüfen.

Beim Start sucht Enhed nach Updates auf GitHub. Eine manuelle Prüfung finden Sie unter **Einstellungen → Updates & Info**. Geben Sie zum Installieren den Download-Link weiter. Ein Bestandsordner oder eine Sicherung kann vertrauliche Unterlagen enthalten.

## Datenschutz und optionale KI

Die Formulare lassen sich von Hand ausfüllen. Wenn Sie KI verwenden, können Texte, Bilder und Dokumente an externe Dienste übermittelt werden. Prüfen Sie vor der Freigabe den Inhalt und anschließend den Vorschlag. Die Windows-Spracheingabe verarbeitet Sprache online. [Mehr zu KI, Diktat und Grundrissen](docs/ANLEITUNG.md)

## Zum Projekt

Enhed ist freie Software unter der [MIT-Lizenz](LICENSE). Hinweise zum lokalen Start, zu Tests und zum Windows-Build stehen im [Entwicklerleitfaden](docs/ENTWICKLUNG.md). Bitte verwenden Sie in Fehlerberichten und Screenshots ausschließlich Beispieldaten.

Prüfen Sie Abrechnungen, steuerliche Angaben und Schreiben vor der Weitergabe. Enhed ersetzt keine Steuer- oder Rechtsberatung.
