import { KiAuswahl, konfiguration } from "./KiAuswahl";
import { istBeispielBestandPfad } from "../lib/bestandScope";
import { ErsteSchritte } from "./ErsteSchritte";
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
  beispielPfad?: string | null;
  onComplete: (status: DatenordnerStatus, einstellungen: Einstellungen) => void;
}

export function OnboardingWizard({
  initialEinstellungen,
  beispielPfad,
  onComplete,
}: OnboardingWizardProps) {
  const bekannte = initialEinstellungen.bekannte_bestaende ?? [];
  const eigene = beispielPfad ? bekannte.filter(b => !istBeispielBestandPfad(b.pfad, bekannte)) : [];
  const [ordnerPfad, setOrdnerPfad] = useState(
    beispielPfad ? "" : initialEinstellungen.datenordner ?? "",
  );
  const [ordnerOptionOffen, setOrdnerOptionOffen] = useState(
    Boolean(ordnerPfad),
  );
  const [start, setStart] = useState<{ status: DatenordnerStatus; einstellungen: Einstellungen }>();
  const [mitKi, setMitKi] = useState(false);
  const [stichtag, setStichtag] = useState("");
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(ordnerPfad
    ? "Der zuletzt verwendete Datenordner konnte nicht geöffnet werden. Prüfen Sie das Laufwerk oder wählen Sie den Ordner mit „datenbank.sqlite“."
    : null);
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

  async function starten(art: "neu" | "ordner" | "beispiel" | "bekannt", pfad = ordnerPfad.trim()) {
    if (laedt) return;
    setLaedt(true);
    setFehler(null);
    try {
      // Beim Zurückkehren dieselbe Übung öffnen, ohne sie erneut zu befüllen.
      let status: DatenordnerStatus;
      if (art === "neu") status = await bestand_neu_anlegen("Mein Bestand");
      else if (art === "beispiel") {
        status = beispielPfad
          ? await datenordner_waehlen_und_oeffnen(beispielPfad)
          : await beispielbestand_laden(null);
      } else status = await datenordner_waehlen_und_oeffnen(pfad);
      if (!status.verbunden && !status.schreibgeschuetzt) {
        setFehler(status.fehler ?? "Der Bestand konnte nicht geöffnet werden.");
        return;
      }
      const einstellungen = await einstellungen_laden();
      if (art === "beispiel" || art === "bekannt" || status.schreibgeschuetzt) return onComplete(status, einstellungen);
      setStichtag(einstellungen.stichtag_standard);
      setStart({ status, einstellungen });
    } catch (err) {
      setFehler(err instanceof Error ? err.message : typeof err === "string" ? err : "Der Datenordner konnte nicht geöffnet werden.");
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
      const ki_konfiguration = mitKi ? konfiguration(form, einstellungen) : einstellungen.ki_konfiguration;
      const gespeichert = await einstellungen_speichern({
        ...einstellungen,
        datenordner: status.datenordner,
        stichtag_standard: stichtag,
        ki_konfiguration,
      });
      if (mitKi && ki_konfiguration.anbieter === "api" && feld("schluessel")) {
        await ki_api_schluessel_speichern(feld("schluessel"));
        gespeichert.hat_api_schluessel = true;
      }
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
            {eigene.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-semibold">Mit Ihren Daten weiterarbeiten</h2>
                {eigene.map(b => (
                  <button type="button" key={b.pfad} disabled={laedt}
                    className="btn-secondary w-full flex-col items-start text-left"
                    onClick={() => starten("bekannt", b.pfad)}>
                    {b.name} öffnen
                    <span className="break-all text-xs font-normal">{b.pfad}</span>
                  </button>
                ))}
              </section>
            )}
            <section>
              <h2 className="text-lg font-semibold">{eigene.length ? "Weitere Vermietung einrichten" : "Ihre Vermietung einrichten"}</h2>
              <p className="mt-1 mb-4 text-sm text-[var(--text-secondary)]">
                {isTauriRuntime()
                  ? "Enhed legt für Ihre Wohnungen, Verträge und Belege einen eigenen Datenordner auf diesem Computer an. Sie können ohne KI beginnen."
                  : "Testen Sie Enhed mit leeren Formularen oder den Beispieldaten. Verwenden Sie für Ihre echten Daten die Desktop-App."}
              </p>
              <button type="button" className="btn-primary" disabled={laedt} onClick={() => starten("neu")}>
                {eigene.length ? "Neuen Bestand anlegen" : "Mit eigenem Bestand starten"} <ArrowRight className="size-4" />
              </button>
            </section>
            <section className="flex flex-wrap items-center justify-between gap-4 border-y border-[var(--border-hairline)] py-5">
              <div className="min-w-[14rem] flex-1">
                <h2 className="font-semibold">{beispielPfad ? "Weiter üben" : "Erst einmal ausprobieren"}</h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Üben Sie mit erfundenen Mietverträgen und Zahlungen. Ihre eigenen Daten bleiben getrennt.
                </p>
              </div>
              <button type="button" className="btn-secondary" disabled={laedt} onClick={() => starten("beispiel")}>
                {beispielPfad ? "Zurück zum Beispiel" : "Beispiel ansehen"}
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
                  <p className="text-sm text-[var(--text-secondary)]">
                    Wählen Sie den Ordner mit der Datei „datenbank.sqlite“. Entpacken Sie eine ZIP-Sicherung zuerst in einen neuen, leeren Ordner.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      aria-label="Datenordner"
                      value={ordnerPfad}
                      onChange={(e) => setOrdnerPfad(e.target.value)}
                      placeholder="Ordner wählen oder Pfad eingeben"
                      className="input-field min-w-[12rem] flex-1 font-mono text-xs"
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
            <ErsteSchritte />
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
                {mitKi ? "Ohne Änderungen an der KI fortfahren" : "KI einrichten (optional)"}
              </button>
              {mitKi ? (
                <KiAuswahl einstellungen={start.einstellungen} />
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
