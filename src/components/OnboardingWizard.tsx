import { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  KeyRound,
  Sparkles,
  Wand2,
} from "lucide-react";
import type { DatenordnerStatus, Einstellungen } from "../types/domain";
import {
  beispielbestand_laden,
  bestand_neu_anlegen,
  datenordner_waehlen_und_oeffnen,
  dialog_ordner_waehlen,
  einstellungen_laden,
  einstellungen_speichern,
  ki_api_schluessel_speichern,
} from "../lib/tauri";
import { formatDatum } from "../lib/format";

interface OnboardingWizardProps {
  initialEinstellungen: Einstellungen;
  onComplete: (status: DatenordnerStatus, einstellungen: Einstellungen) => void;
}

export function OnboardingWizard({
  initialEinstellungen,
  onComplete,
}: OnboardingWizardProps) {
  const [schritt, setSchritt] = useState<1 | 2 | 3>(1);
  const [aktuelleEinstellungen, setAktuelleEinstellungen] = useState<Einstellungen>(
    initialEinstellungen,
  );
  const [bestandName, setBestandName] = useState("Mein Bestand");
  const [ordnerPfad, setOrdnerPfad] = useState(
    initialEinstellungen.datenordner ?? "",
  );
  const [ordnerOptionOffen, setOrdnerOptionOffen] = useState(
    Boolean(initialEinstellungen.datenordner),
  );
  const [status, setStatus] = useState<DatenordnerStatus | null>(null);
  const [baseUrl, setBaseUrl] = useState(
    initialEinstellungen.ki_konfiguration.base_url || "https://api.openai.com/v1",
  );
  const [modell, setModell] = useState(
    initialEinstellungen.ki_konfiguration.modell || "gpt-4o-mini",
  );
  const [apiKey, setApiKey] = useState("");
  const [hatApiKey, setHatApiKey] = useState(
    initialEinstellungen.hat_api_schluessel,
  );
  const [stichtag, setStichtag] = useState(
    initialEinstellungen.stichtag_standard,
  );
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function handleOrdnerDialog() {
    setFehler(null);
    const pfad = await dialog_ordner_waehlen();
    if (pfad) {
      setOrdnerPfad(pfad);
    }
  }

  async function syncEinstellungenNachSchritt1() {
    const geladen = await einstellungen_laden();
    setAktuelleEinstellungen(geladen);
    setBaseUrl(geladen.ki_konfiguration.base_url || "https://api.openai.com/v1");
    setModell(geladen.ki_konfiguration.modell || "gpt-4o-mini");
    setHatApiKey(geladen.hat_api_schluessel);
    setStichtag(geladen.stichtag_standard);
  }

  async function handleNeuenBestandAnlegen() {
    const zielName = bestandName.trim();
    if (!zielName) {
      setFehler("Bitte einen Namen für Ihren Bestand eingeben.");
      return;
    }
    setLaedt(true);
    setFehler(null);
    try {
      const res = await bestand_neu_anlegen(zielName);
      if (!res.verbunden) {
        setFehler(res.fehler ?? "Bestand konnte nicht angelegt werden.");
        return;
      }
      if (res.datenordner) {
        setOrdnerPfad(res.datenordner);
      }
      setStatus(res);
      await syncEinstellungenNachSchritt1();
      setSchritt(2);
    } catch (err) {
      setFehler(
        err instanceof Error
          ? err.message
          : "Fehler beim Anlegen des Bestands.",
      );
    } finally {
      setLaedt(false);
    }
  }

  async function handleOrdnerVerbinden() {
    const ziel = ordnerPfad.trim();
    if (!ziel) {
      setFehler("Bitte wählen oder erfassen Sie zuerst einen Datenordner.");
      return;
    }
    setLaedt(true);
    setFehler(null);
    try {
      const res = await datenordner_waehlen_und_oeffnen(ziel);
      if (!res.verbunden) {
        setFehler(res.fehler ?? "Datenordner konnte nicht geöffnet werden.");
        return;
      }
      setStatus(res);
      await syncEinstellungenNachSchritt1();
      setSchritt(2);
    } catch (err) {
      setFehler(
        err instanceof Error ? err.message : "Fehler beim Öffnen des Ordners.",
      );
    } finally {
      setLaedt(false);
    }
  }

  async function handleBeispielbestand() {
    setLaedt(true);
    setFehler(null);
    try {
      const res = await beispielbestand_laden(ordnerPfad.trim() || null);
      if (!res.verbunden) {
        setFehler(res.fehler ?? "Beispielbestand konnte nicht geladen werden.");
        return;
      }
      if (res.datenordner) {
        setOrdnerPfad(res.datenordner);
      }
      setStatus(res);
      await syncEinstellungenNachSchritt1();
      setSchritt(2);
    } catch (err) {
      setFehler(
        err instanceof Error
          ? err.message
          : "Fehler beim Laden des Beispielbestands.",
      );
    } finally {
      setLaedt(false);
    }
  }

  async function handleKiSchrittWeiter(mitSpeichern: boolean) {
    setLaedt(true);
    setFehler(null);
    try {
      if (mitSpeichern && apiKey.trim()) {
        await ki_api_schluessel_speichern(apiKey.trim());
        setHatApiKey(true);
        setApiKey("");
      }
      const gespeichert = await einstellungen_speichern({
        ...aktuelleEinstellungen,
        datenordner: status?.datenordner ?? ordnerPfad.trim(),
        ki_konfiguration: {
          base_url: baseUrl.trim() || "https://api.openai.com/v1",
          modell: modell.trim() || "gpt-4o-mini",
        },
        stichtag_standard: stichtag,
      });
      setAktuelleEinstellungen(gespeichert);
      setSchritt(3);
    } catch (err) {
      setFehler(
        err instanceof Error
          ? err.message
          : "KI-Konfiguration konnte nicht gespeichert werden.",
      );
    } finally {
      setLaedt(false);
    }
  }

  async function handleAbschluss() {
    setLaedt(true);
    setFehler(null);
    try {
      const gespeichert = await einstellungen_speichern({
        ...aktuelleEinstellungen,
        datenordner: status?.datenordner ?? ordnerPfad.trim(),
        ki_konfiguration: {
          base_url: baseUrl.trim() || "https://api.openai.com/v1",
          modell: modell.trim() || "gpt-4o-mini",
        },
        stichtag_standard: stichtag,
      });
      const finalStatus: DatenordnerStatus = status ?? {
        datenordner: gespeichert.datenordner,
        verbunden: true,
        schema_version: 1,
        schreibgeschuetzt: false,
        fehler: null,
      };
      onComplete(finalStatus, gespeichert);
    } catch (err) {
      setFehler(
        err instanceof Error ? err.message : "Start fehlgeschlagen.",
      );
    } finally {
      setLaedt(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6">
      <div className="card w-full max-w-2xl p-8">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-5">
          <div>
            <h1 className="text-xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
              Enhed einrichten
            </h1>
            <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
              Lokale Vermietungsverwaltung
            </p>
          </div>
          <div className="text-xs font-medium text-[var(--text-muted)]">
            Schritt {schritt} von 3
          </div>
        </div>

        <div className="mt-4 flex gap-2">
          {[1, 2, 3].map((step) => (
            <div
              key={step}
              className={`h-1.5 flex-1 rounded-full ${
                step <= schritt ? "bg-[var(--accent)]" : "bg-[var(--bg-hover)]"
              }`}
            />
          ))}
        </div>

        {fehler && (
          <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            {fehler}
          </div>
        )}

        {schritt === 1 && (
          <div className="mt-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                1. Bestand anlegen oder auswählen
              </h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Alle Datenbankdateien, Originalbelege und Sicherungen werden
                lokal und geschützt in Ihrem Benutzer-App-Ordner (
                <code className="text-xs">%LOCALAPPDATA%\Enhed\bestaende</code>
                ) abgelegt – strikt getrennt von den Programmdateien.
              </p>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 space-y-3">
              <label className="block text-sm font-medium text-[var(--text-primary)]">
                Neuen Bestand anlegen
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={bestandName}
                  onChange={(e) => setBestandName(e.target.value)}
                  placeholder="z. B. Mein Bestand"
                  className="input-field"
                />
                <button
                  type="button"
                  onClick={handleNeuenBestandAnlegen}
                  disabled={laedt || !bestandName.trim()}
                  className="btn-primary shrink-0"
                >
                  Neuen Bestand anlegen
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--accent-soft)] p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--accent-text)]">
                    <Wand2 className="h-4 w-4" />
                    Erst einmal gefahrlos ausprobieren?
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Lädt ein realistisches Beispielobjekt mit Mietverträgen,
                    Belegen, GiroCode und Bankumsätzen.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleBeispielbestand}
                  disabled={laedt}
                  className="btn-secondary shrink-0"
                >
                  Beispielbestand laden
                </button>
              </div>
            </div>

            <div className="border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => setOrdnerOptionOffen((prev) => !prev)}
                className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {ordnerOptionOffen
                  ? "Bestehenden Datenordner ausblenden"
                  : "Oder bestehenden Datenordner verbinden …"}
              </button>

              {ordnerOptionOffen && (
                <div className="mt-3 space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={ordnerPfad}
                      onChange={(e) => setOrdnerPfad(e.target.value)}
                      placeholder="z. B. C:\Users\Name\AppData\Local\Enhed\bestaende\mein-bestand"
                      className="input-field font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleOrdnerDialog}
                      className="btn-secondary shrink-0"
                    >
                      <FolderOpen className="h-4 w-4" />
                      Ordner wählen
                    </button>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleOrdnerVerbinden}
                      disabled={laedt || !ordnerPfad.trim()}
                      className="btn-secondary"
                    >
                      Bestehenden Ordner öffnen &amp; weiter
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {schritt === 2 && (
          <div className="mt-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                2. Optional: KI-Belegauslesung einrichten
              </h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Mit einem eigenen API-Schlüssel kann Enhed Belege (PDF/Foto)
                und Mietverträge vorbefüllen. Der Schlüssel wird ausschließlich
                im Windows-Schlüsselbund gespeichert. Sie können diesen Schritt
                auch überspringen und alles manuell erfassen.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
                  API-Endpunkt (OpenAI-kompatibel)
                </label>
                <input
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="input-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
                  Modellname
                </label>
                <input
                  type="text"
                  value={modell}
                  onChange={(e) => setModell(e.target.value)}
                  className="input-field"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
                Eigener API-Schlüssel (optional)
              </label>
              <div className="relative">
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    hatApiKey
                      ? "Bereits im Schlüsselbund gespeichert"
                      : "sk-..."
                  }
                  className="input-field pr-10"
                />
                <KeyRound className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => handleKiSchrittWeiter(false)}
                disabled={laedt}
                className="btn-secondary"
              >
                Ohne KI-Schlüssel fortfahren
              </button>
              <button
                type="button"
                onClick={() => handleKiSchrittWeiter(true)}
                disabled={laedt}
                className="btn-primary"
              >
                <Sparkles className="h-4 w-4" />
                Speichern &amp; weiter
              </button>
            </div>
          </div>
        )}

        {schritt === 3 && (
          <div className="mt-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                3. Stichtags-Prinzip &amp; Start
              </h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Sie müssen keine vergangenen Jahre abtippen. Alle laufenden
                Mietkonten und Buchungen beginnen ab Ihrem gewählten Stichtag –
                ältere Bestände starten mit einem einfachen Startsaldo.
              </p>
            </div>

            <div className="grid gap-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Standard-Stichtag für neue Verträge
                </label>
                <input
                  type="date"
                  value={stichtag}
                  onChange={(e) => setStichtag(e.target.value)}
                  className="input-field"
                />
              </div>
              <div className="text-xs text-[var(--text-secondary)] space-y-1.5">
                <div className="font-semibold text-[var(--text-primary)]">
                  Bereits eingerichtet:
                </div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  Ordner: <span className="font-mono truncate">{ordnerPfad}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  Stichtag: {formatDatum(stichtag)}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">Hinweis zur Nutzung:</strong>{" "}
              Quelloffene Verwaltungssoftware (MIT-Lizenz) für den privaten
              Eigenbetrieb. Die Bereitstellung erfolgt unentgeltlich und ohne
              Gewähr; steuerliche und mietrechtliche Prüfungen verbleiben beim
              Nutzer.
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={handleAbschluss}
                disabled={laedt}
                className="btn-primary"
              >
                Enhed jetzt starten
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
