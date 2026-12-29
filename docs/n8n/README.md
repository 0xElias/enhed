# KI-Zugang auf dem eigenen Windows-PC einrichten

Für den normalen Einstieg genügt Enhed. In den Einstellungen unter **KI einrichten** wählen Sie einen Anbieter. Enhed kann das benötigte Programm über den Windows-Paketmanager installieren und den Anmeldedialog öffnen. Die persönliche Anmeldung und gegebenenfalls die Windows-Bestätigung bleiben bei Ihnen.

## Optional mit n8n vorbereiten

Die drei Vorlagen richten jeweils genau ein Programm ein. Verwenden Sie sie nur, wenn n8n bereits in derselben interaktiven Windows-Sitzung läuft wie Enhed. Für n8n Cloud, Docker, entfernte Worker und Windows-Dienste sind die Vorlagen ungeeignet. Der [Execute-Command-Knoten](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.executecommand/) läuft auf dem jeweiligen n8n-Host und ist ab n8n 2.0 standardmäßig deaktiviert. Falls er fehlt, verwenden Sie die Einrichtung in Enhed.

| Zugang | Vorlage | Paket aus der WinGet-Quelle `winget` | Persönliche Anmeldung |
| --- | --- | --- | --- |
| [ChatGPT](https://developers.openai.com/codex/auth) | [codex.json](codex.json) | `OpenAI.Codex` | `codex login` |
| [Google AI Pro und Gemini](https://antigravity.google/docs/install/) | [antigravity.json](antigravity.json) | `Google.AntigravityCLI` | `agy login` |
| [Claude](https://code.claude.com/docs/en/authentication) | [claude.json](claude.json) | `Anthropic.ClaudeCode` | `claude auth login` |

1. Importieren Sie in n8n die passende JSON-Datei als Workflow. Prüfen Sie den hinterlegten Befehl und starten Sie den Workflow einmal von Hand. Eine Veröffentlichung ist unnötig.
2. Der Workflow sucht das Kommandozeilenprogramm in bekannten Installationsordnern und im Suchpfad. Findet er es dort nicht, fragt er [WinGet](https://learn.microsoft.com/en-us/windows/package-manager/winget/install) nach dem genauen Paket. Nur eine eindeutige Meldung, dass das Paket fehlt, erlaubt eine Installation. Bei einem unklaren Ergebnis oder einem vorhandenen Paket ohne auffindbares Programm stoppt die Einrichtung. Es gibt keine automatischen Upgrades oder automatische Zustimmung zu Lizenzbedingungen.
3. Melden Sie sich im Fenster des Anbieters mit Ihrem persönlichen Konto an. Geben Sie keine API-Schlüssel, Zugangsdaten oder Bestätigungscodes in n8n ein. Falls der Anbieter mehrere Möglichkeiten anbietet, wählen Sie das vorhandene Konto.
4. Wählen Sie anschließend den Anbieter in Enhed und prüfen Sie die Verbindung. Falls das Programm erst nach einem Windows-Pfadwechsel sichtbar ist, starten Sie Enhed neu.

Die Vorlagen besitzen keinen Webhook und übernehmen keine Eingaben von außen. Sie lesen keine Vermietungsdaten, senden keine KI-Anfrage und ändern keine Enhed-Einstellungen. Anmeldung, Kontingent und etwaige Zusatzkosten richten sich nach dem jeweiligen Konto. Die Statusprüfung in Enhed belegt keine bestimmte Tarifstufe.

Für private Google-Konten ersetzt Antigravity die [eingestellte Anmeldung der früheren Gemini CLI](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals). Die Arbeit mit Claude erfolgt über die offizielle interaktive Anwendung. Beachten Sie die [Vorgaben zu Claude Code](https://code.claude.com/docs/en/legal-and-compliance).
