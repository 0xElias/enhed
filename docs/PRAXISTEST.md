# Grundriss und Wohnungsanzeige prüfen

## Erster Durchlauf mit dem Beispielbestand

1. **Beispiel ansehen** öffnen. Unter **Objekte & Einheiten → Verwalten** in der Lindenstraße 14 die Wohnung **OG links** suchen.
2. **Akte → Grundriss bearbeiten** am gezeichneten Entwurf wählen. Zwischen **Klassisch** und **Möbliert** wechseln. Der Entwurf zeigt 65,50 m². Die Möbel sind Einrichtungsvorschläge.
3. Rechts nach unten scrollen, **Für Inserat freigeben** einschalten und **Für Inserat speichern** wählen. Das Original und die vorherige Fassung bleiben erhalten.
4. Akte schließen. Bei derselben Wohnung **Inserat vorbereiten → Exposé ansehen** öffnen. Nur die freigegebene Fassung darf im Exposé erscheinen.

Dieser Ablauf wurde mit einer isolierten Windows-Testinstallation geprüft. Er funktioniert ohne KI. Die Testinstallation wurde wieder deinstalliert.

## Erster eigener Plan

Unter **Einstellungen → KI verbinden** den Zugang wählen. In der Wohnungsakte das Original als Grundriss hochladen. **Grundriss erstellen** wählen und nur die benötigten Seiten auswählen. Vor der Weitergabe Namen, Unterschriften und sonstige persönliche Angaben prüfen. Zunächst **In Akte speichern** und den Entwurf mit dem Original vergleichen. Besonders auf Türanschläge, Fenster, Balkone, Beschriftungen und Maßstab achten.

Im separaten Codex-Test erkannte die KI auf der mitgelieferten Beispielgrafik Wohnen, Küche, Flur, Schlafen, Arbeiten, Bad und Balkon. Enhed erzeugte daraus ein SVG. Die Erkennung auf alten Scans und die Genauigkeit der Maße sind damit offen. Für Google und Claude wurden die Dialogabläufe mit simulierten Antworten geprüft. Die Einrichtung über n8n wurde nicht live ausgeführt.

## Sicherung prüfen

Das Komplett-Backup als ZIP außerhalb von **belege** und **medien** speichern. Zum Prüfen in einen neuen, leeren Ordner entpacken und den Ordner mit **datenbank.sqlite** als vorhandenen Bestand öffnen. Die Bestandsprüfung ausführen und einen Grundriss erneut zum Bearbeiten öffnen. Den ursprünglichen Bestand aufbewahren.

Die Rust-Tests prüfen die Wiederherstellung des Beispielbestands sowie den Erhalt der vorherigen ZIP-Datei bei einem Exportfehler. Der separate Live-Test `codex_beispielplan_live` bleibt im normalen Testlauf deaktiviert, weil er Kontingent verbraucht.
