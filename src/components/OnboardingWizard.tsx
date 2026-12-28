import { useRef, useState } from "react";
import { ArrowRight, FolderOpen } from "lucide-react";
import type { DatenordnerStatus, Einstellungen } from "../types/domain";
import {
  beispielbestand_laden,
  bestand_neu_anlegen,
  datenordner_waehlen_und_oeffnen,
  dialog_ordner_waehlen,
  einstellungen_laden,
  einstellungen_speichern,
  ki_api_schluessel_speichern,
  isTauriRuntime,
} from "../lib/tauri";
import { WindowTitlebar } from "./WindowTitlebar";

interface OnboardingWizardProps {
  initialEinstellungen: Einstellungen;
  onComplete: (status: DatenordnerStatus, einstellungen: Einstellungen) => void;
}

export function OnboardingWizard({
  initialEinstellungen,
  onComplete,
}: OnboardingWizardProps) {
  const [ordnerPfad, setOrdnerPfad] = useState(
    initialEinstellungen.datenordner ?? "",
  );
  const [ordnerOptionOffen, setOrdnerOptionOffen] = useState(
    Boolean(initialEinstellungen.datenordner),
  );
  const [start, setStart] = useState<{ status: DatenordnerStatus; einstellungen: Einstellungen }>();
  const [mitKi, setMitKi] = useState(false);
  const [stichtag, setStichtag] = useState("");
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const dialogBusyRef = useRef(false);

  async function handleOrdnerDialog() {
    if (laedt || dialogBusyRef.current) return;
    dialogBusyRef.current = true;
    setFehler(null);
    try {
      const pfad = await dialog_ordner_waehlen();
      if (pfad) {
        setOrdnerPfad(pfad);
      }
    } catch {
      setFehler("Der Ordnerdialog konnte nicht geöffnet werden. Geben Sie den Pfad direkt ein.");
    } finally {
      dialogBusyRef.current = false;
    }
  }

  async function starten(art: "neu" | "ordner" | "beispiel") {
    if (laedt) return;
    setLaedt(true);
    setFehler(null);
    try {
      const status = await (art === "beispiel" ? beispielbestand_laden(null)
        : art === "neu" ? bestand_neu_anlegen("Mein Bestand")
        : datenordner_waehlen_und_oeffnen(ordnerPfad.trim()));
      if (!status.verbunden && !status.schreibgeschuetzt) {
        setFehler(status.fehler ?? "Der Bestand konnte nicht geöffnet werden.");
        return;
      }
      const einstellungen = await einstellungen_laden();
      if (art === "beispiel" || status.schreibgeschuetzt) return onComplete(status, einstellungen);
      setStichtag(einstellungen.stichtag_standard);
      setStart({ status, einstellungen });
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Der Bestand konnte nicht geöffnet werden.");
    } finally {
      setLaedt(false);
    }
  }

  async function abschliessen(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (laedt || !start) return;
    setLaedt(true);
    setFehler(null);
    try {
      const { status, einstellungen } = start;
      const form = new FormData(event.currentTarget);
      const feld = (name: string) => String(form.get(name) ?? "").trim();
      if (mitKi && feld("schluessel")) await ki_api_schluessel_speichern(feld("schluessel"));
      const gespeichert = await einstellungen_speichern({
        ...einstellungen,
        datenordner: status.datenordner,
        stichtag_standard: stichtag,
        ki_konfiguration: mitKi
          ? { base_url: feld("endpunkt"), modell: feld("modell") }
          : einstellungen.ki_konfiguration,
      });
      onComplete(status, gespeichert);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Einstellungen konnten nicht gespeichert werden.");
    } finally {
      setLaedt(false);
    }
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <WindowTitlebar title="Enhed einrichten" />
      <div className="flex min-h-0 flex-1 overflow-y-auto p-6">
        <div className="card m-auto w-full max-w-2xl p-7">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-5">
          <div>
            <h1 className="text-xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
              Enhed einrichten
            </h1>
            <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
              {isTauriRuntime() ? "Lokale Vermietungsverwaltung" : "Browser-Demo · Änderungen gehen beim Neuladen verloren"}
            </p>
          </div>
          <div className="text-xs font-medium text-[var(--text-muted)]">
            Schritt {start ? 2 : 1} von 2
          </div>
        </div>

        {fehler && (
          <div role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            {fehler}
          </div>
        )}

        {!start ? (
          <div className="mt-6 space-y-6">
            <section>
              <h2 className="text-lg font-semibold">Ihre Vermietung einrichten</h2>
              <p className="mt-1 mb-4 text-sm text-[var(--text-secondary)]">
                {isTauriRuntime()
                  ? "Enhed speichert Ihre Wohnungen, Verträge und Belege auf diesem Computer. Den Ordner legt Enhed für Sie an."
                  : "Testen Sie Enhed mit leeren Formularen oder den Beispieldaten. Verwenden Sie für Ihre echten Daten die Desktop-App."}
              </p>
              <button type="button" className="btn-primary" disabled={laedt} onClick={() => starten("neu")}>
                Mit eigenem Bestand starten <ArrowRight className="size-4" />
              </button>
            </section>
            <section className="flex flex-wrap items-center justify-between gap-4 border-y border-[var(--border-hairline)] py-5">
              <div className="min-w-[14rem] flex-1">
                <h2 className="font-semibold">Erst einmal ausprobieren</h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Üben Sie mit erfundenen Mietverträgen und Zahlungen. Ihre eigenen Daten bleiben getrennt.
                </p>
              </div>
              <button type="button" className="btn-secondary" disabled={laedt} onClick={() => starten("beispiel")}>
                Beispiel ansehen
              </button>
            </section>
            <div>
              <button type="button" aria-expanded={ordnerOptionOffen}
                onClick={() => setOrdnerOptionOffen(prev => !prev)}
                className="flex items-center gap-2 text-sm font-semibold text-[var(--accent-text)] hover:underline">
                <FolderOpen className="size-4" />
                {ordnerOptionOffen ? "Ordnerauswahl schließen" : "Vorhandenen Enhed-Ordner öffnen"}
              </button>

              {ordnerOptionOffen && (
                <div className="mt-3 space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      aria-label="Datenordner"
                      value={ordnerPfad}
                      onChange={(e) => setOrdnerPfad(e.target.value)}
                      placeholder="z. B. C:\Users\Name\AppData\Local\Enhed\bestaende\mein-bestand"
                      className="input-field font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleOrdnerDialog()}
                      disabled={laedt}
                      className="btn-secondary shrink-0"
                    >
                      <FolderOpen className="h-4 w-4" />
                      Ordner wählen
                    </button>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => starten("ordner")}
                      disabled={laedt || !ordnerPfad.trim()}
                      className="btn-secondary"
                    >
                      Ordner öffnen
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={abschliessen} className="mt-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold">Ab wann möchten Sie Mieten erfassen?</h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Dieses Datum schlägt Enhed für neue Mietkonten vor. Sie können es für jeden Vertrag ändern.
                Frühere Rückstände oder Guthaben tragen Sie als Anfangsstand ein.
              </p>
            </div>
            <label className="block text-sm font-medium">
              Startdatum
              <input type="date" required min="1900-01-01" max="2200-12-31" value={stichtag}
                onChange={event => setStichtag(event.target.value)} className="input-field mt-1 block max-w-56 tabular-nums" />
            </label>
            <p className="text-sm text-[var(--text-secondary)]">
              Speicherort <span className="block break-all font-mono text-xs">{start.status.datenordner}</span>
            </p>
            <div className="space-y-3 border-y border-[var(--border-hairline)] py-4 text-sm">
              <button type="button" className="font-semibold text-[var(--accent-text)] hover:underline"
                aria-expanded={mitKi} onClick={() => setMitKi(!mitKi)}>
                {mitKi ? "Ohne Änderungen an der KI fortfahren" : "Belege mit KI auslesen (optional)"}
              </button>
              {mitKi ? (
                <>
                  <p>{isTauriRuntime()
                    ? "Beim Auslesen sendet Enhed das Dokument an den eingestellten Anbieter. Den Schlüssel speichert Enhed im Windows-Schlüsselbund."
                    : "Die Browser-Demo simuliert das Auslesen. Bitte keinen echten Schlüssel eingeben."}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label>API-Endpunkt (OpenAI-kompatibel)
                      <input className="input-field" type="url" required name="endpunkt"
                        defaultValue={start.einstellungen.ki_konfiguration.base_url || "https://api.openai.com/v1"} />
                    </label>
                    <label>Modell
                      <input className="input-field" required name="modell"
                        defaultValue={start.einstellungen.ki_konfiguration.modell || "gpt-4o-mini"} />
                    </label>
                  </div>
                  <label className="block">API-Schlüssel
                    <input className="input-field" type="password" autoComplete="off" name="schluessel"
                      placeholder={start.einstellungen.hat_api_schluessel ? "Bereits gespeichert" : "Optional"} />
                  </label>
                </>
              ) : <p className="text-[var(--text-secondary)]">Sie können Belege von Hand erfassen und die KI später in den Einstellungen einrichten.</p>}
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Enhed ist freie Software unter der MIT-Lizenz, ohne Gewähr. Bitte prüfen Sie steuerliche und mietrechtliche Angaben selbst.
            </p>
            <button type="submit" className="btn-primary" disabled={laedt}>
              {laedt ? "Speichert …" : "Enhed starten"} <ArrowRight className="size-4" />
            </button>
          </form>
        )}
        </div>
      </div>
    </div>
  );
}
