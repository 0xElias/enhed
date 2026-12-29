# Praxistest unter Windows

## Vor dem Rollout von 0.3.1

Verwenden Sie ein separates Windows-Testprofil mit erfundenen Daten. Schließen Sie eine laufende Enhed-Instanz vor dem Wechsel der Version. Lassen Sie den produktiven Bestandsordner unberührt.

1. **Erster Start** – Öffnen Sie **Beispiel ansehen**. Schließen Sie die App und starten Sie sie erneut. Auf der Beispielübersicht muss **Zur Einrichtung** erreichbar sein. Öffnen Sie das Beispiel zweimal. Dabei darf kein zusätzlicher Bestand entstehen.
2. **Eigene Daten** – Wählen Sie **Zur Einrichtung → Mit eigenem Bestand starten**. Prüfen Sie das Startdatum, lassen Sie die KI ausgeschaltet und wählen Sie **Enhed starten**. Der Bestand muss leer sein.
3. **Absender** – Hinterlegen Sie unter **Einstellungen → Vermieter & Bank** einen erfundenen Namen. Wechseln Sie unter **Konto & Datensicherung** ins Beispiel. Der Name darf dort weder im Formular noch in der Briefvorschau erscheinen. Speichern Sie einen anderen Testnamen im Beispiel. Wechseln Sie zurück und prüfen Sie, dass der erste Name erhalten blieb.
4. **Bedienung** – Stellen Sie die Textgröße auf **Groß** und verkleinern Sie das Fenster. Prüfen Sie die Schaltflächen zum Öffnen und Speichern, die Tabulatortaste und die Kapitelwahl im Erklärvideo.
5. **Update** – Legen Sie in 0.3.0 einen Testbestand mit einer Wohnung und einem Beleg an. Sichern Sie ihn und installieren Sie 0.3.1 darüber. Kontrollieren Sie die Versionsanzeige, öffnen Sie den Beleg und prüfen Sie die Sicherung wie unten beschrieben. Bereits angelegte Beispielordner können ältere Musteranschriften enthalten.

## Grundriss und Wohnungsanzeige prüfen

## Erster Durchlauf mit dem Beispielbestand

1. **Beispiel ansehen** öffnen. Unter **Objekte & Einheiten → Verwalten** in der Lindenstraße 14 die Wohnung **OG links** suchen.
2. **Akte → Grundriss bearbeiten** am gezeichneten Entwurf wählen. Zwischen **Klassisch** und **Möbliert** wechseln. Der Entwurf zeigt 65,50 m². Die Möbel sind Einrichtungsvorschläge.
3. Rechts nach unten scrollen, **Für Inserat freigeben** einschalten und **Für Inserat speichern** wählen. Das Original und die vorherige Fassung bleiben erhalten.
4. Akte schließen. Bei derselben Wohnung **Inserat vorbereiten → Exposé ansehen** öffnen. Nur die freigegebene Fassung darf im Exposé erscheinen.

Dieser Durchlauf ist ohne KI möglich.

## Erster eigener Plan

Unter **Einstellungen → KI verbinden** den Zugang wählen. In der Wohnungsakte das Original als Grundriss hochladen. **Grundriss erstellen** wählen und nur die benötigten Seiten auswählen. Vor der Weitergabe Namen, Unterschriften und sonstige persönliche Angaben prüfen. Zunächst **In Akte speichern** und den Entwurf mit dem Original vergleichen. Besonders auf Türanschläge, Fenster, Balkone, Beschriftungen und Maßstab achten.

Im separaten Codex-Test erkannte die KI auf der mitgelieferten Beispielgrafik Wohnen, Küche, Flur, Schlafen, Arbeiten, Bad und Balkon. Enhed erzeugte daraus ein SVG. Die Erkennung auf alten Scans und die Genauigkeit der Maße sind damit offen. Für Google und Claude wurden die Dialogabläufe mit simulierten Antworten geprüft. Die Einrichtung über n8n wurde nicht live ausgeführt.

## Sicherung prüfen

Das Komplett-Backup als ZIP außerhalb von **belege** und **medien** speichern. Zum Prüfen in einen neuen, leeren Ordner entpacken und den Ordner mit **datenbank.sqlite** als vorhandenen Bestand öffnen. Die Bestandsprüfung ausführen und einen Grundriss erneut zum Bearbeiten öffnen. Den ursprünglichen Bestand aufbewahren.

Die Rust-Tests prüfen die Wiederherstellung des Beispielbestands sowie den Erhalt der vorherigen ZIP-Datei bei einem Exportfehler. Der separate Live-Test `codex_beispielplan_live` bleibt im normalen Testlauf deaktiviert, weil er Kontingent verbraucht.
