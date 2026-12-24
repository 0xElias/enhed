import { useEffect, useRef, useState } from "react";
import {
  Archive,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  DatabaseBackup,
  FolderOpen,
  KeyRound,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
} from "lucide-react";
import type {
  BestandPruefErgebnis,
  DatenordnerStatus,
  Einstellungen,
  SicherungErgebnis,
  ZipExportErgebnis,
} from "../types/domain";
import {
  bestand_neu_anlegen,
  bestand_pruefen,
  bestand_zip_exportieren,
  datenordner_waehlen_und_oeffnen,
  dialog_datei_speichern,
  dialog_ordner_waehlen,
  einstellungen_laden,
  einstellungen_speichern,
  ki_api_schluessel_loeschen,
  ki_api_schluessel_speichern,
  sicherung_erstellen,
} from "../lib/tauri";
import {
  type ManuelleUpdatePruefung,
  sucheNachUpdateManuell,
} from "../lib/updater";
import { getHeuteIso } from "../lib/format";
import { type ThemeMode, useTheme } from "../lib/theme";
import { type FontSizeMode, useFontSize } from "../lib/fontSize";
import {
  type VermieterAbsender,
  hasAbsenderDetails,
  loadVermieterAbsender,
  saveVermieterAbsender,
  syncAbsenderFromEinstellungen,
} from "../lib/absender";

interface SettingsViewProps {
  status: DatenordnerStatus;
  onStatusChanged: (newStatus: DatenordnerStatus) => void;
}

const THEME_OPTIONS: {
  id: ThemeMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "system", label: "System", icon: Monitor },
  { id: "light", label: "Hell", icon: Sun },
  { id: "dark", label: "Dunkel", icon: Moon },
];

const FONT_SIZE_OPTIONS: {
  id: FontSizeMode;
  label: string;
}[] = [
  { id: "normal", label: "Standard" },
  { id: "large", label: "Groß (besser lesbar)" },
];

export function SettingsView({ status, onStatusChanged }: SettingsViewProps) {
  const { mode, resolved, setMode } = useTheme();
  const { fontSize, setFontSize } = useFontSize();
  const [absender, setAbsender] = useState<VermieterAbsender>(() =>
    loadVermieterAbsender(),
  );
  const [einstellungen, setEinstellungen] = useState<Einstellungen | null>(null);
  const [ordnerInput, setOrdnerInput] = useState("");
  const [apiSchluesselInput, setApiSchluesselInput] = useState("");
  const [speichert, setSpeichert] = useState(false);
  const [sicherungErgebnis, setSicherungErgebnis] =
    useState<SicherungErgebnis | null>(null);
  const [pruefErgebnis, setPruefErgebnis] =
    useState<BestandPruefErgebnis | null>(null);
  const [zipErgebnis, setZipErgebnis] = useState<ZipExportErgebnis | null>(
    null,
  );
  const [neuerBestandOffen, setNeuerBestandOffen] = useState(false);
  const [neuerBestandName, setNeuerBestandName] = useState("");
  const [updateCheckStatus, setUpdateCheckStatus] =
    useState<ManuelleUpdatePruefung | null>(null);
  const [updatePrueft, setUpdatePrueft] = useState(false);
  const [updateInstalliert, setUpdateInstalliert] = useState(false);
  const [savedBadge, setSavedBadge] = useState<Record<string, string>>({});
  const [sectionError, setSectionError] = useState<{
    section: string;
    text: string;
  } | null>(null);
  const timersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    void laden();
    return () => {
      for (const timer of Object.values(timersRef.current)) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  function markSaved(section: string, label = "Gespeichert") {
    setSectionError((prev) => (prev?.section === section ? null : prev));
    setSavedBadge((prev) => ({ ...prev, [section]: label }));
    if (timersRef.current[section]) {
      window.clearTimeout(timersRef.current[section]);
    }
    timersRef.current[section] = window.setTimeout(() => {
      setSavedBadge((prev) => {
        const next = { ...prev };
        delete next[section];
        return next;
      });
    }, 2600);
  }

  async function laden() {
    const res = await einstellungen_laden();
    const synced = syncAbsenderFromEinstellungen(res);
    setAbsender(synced.absender);
    if (synced.needsUpload) {
      const migrated = await einstellungen_speichern({
        ...res,
        vermieter_absender: synced.absender,
      });
      setEinstellungen(migrated);
    } else {
      setEinstellungen(res);
    }
    setOrdnerInput(res.datenordner ?? status.datenordner ?? "");
  }

  async function handleOrdnerDialog() {
    const pfad = await dialog_ordner_waehlen();
    if (pfad) {
      setOrdnerInput(pfad);
    }
  }

  async function handleBestandWechseln(zielPfad: string, feedbackText = "Bestand gewechselt") {
    if (!zielPfad.trim()) return;
    setSpeichert(true);
    setSectionError(null);
    setPruefErgebnis(null);
    setZipErgebnis(null);
    setSicherungErgebnis(null);
    try {
      const neu = await datenordner_waehlen_und_oeffnen(zielPfad.trim());
      onStatusChanged(neu);
      await laden();
      if (neu.verbunden) {
        markSaved("datenordner", feedbackText);
      } else {
        setSectionError({
          section: "datenordner",
          text: neu.fehler ?? "Datenordner konnte nicht geöffnet werden.",
        });
      }
    } catch (err) {
      setSectionError({
        section: "datenordner",
        text: err instanceof Error ? err.message : "Fehler beim Bestandwechsel",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleOrdnerWechseln() {
    await handleBestandWechseln(ordnerInput, "Ordner geöffnet");
  }

  async function handleNeuerBestandErstellen(e: React.FormEvent) {
    e.preventDefault();
    if (!neuerBestandName.trim()) return;
    setSpeichert(true);
    setSectionError(null);
    setPruefErgebnis(null);
    setZipErgebnis(null);
    setSicherungErgebnis(null);
    try {
      const neu = await bestand_neu_anlegen(neuerBestandName.trim());
      onStatusChanged(neu);
      await laden();
      setNeuerBestandName("");
      setNeuerBestandOffen(false);
      markSaved("datenordner", "Neuer Bestand angelegt");
    } catch (err) {
      setSectionError({
        section: "datenordner",
        text:
          err instanceof Error
            ? err.message
            : "Neuer Bestand konnte nicht angelegt werden.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleBestandPruefen() {
    setSpeichert(true);
    setSectionError(null);
    try {
      const res = await bestand_pruefen();
      setPruefErgebnis(res);
      if (res.alles_ok) {
        markSaved("datenordner", "Prüfung bestanden");
      }
    } catch (err) {
      setSectionError({
        section: "datenordner",
        text:
          err instanceof Error
            ? err.message
            : "Bestandsprüfung fehlgeschlagen.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleZipBackupExport() {
    setSpeichert(true);
    setSectionError(null);
    try {
      const standardName = `enhed-komplett-backup-${getHeuteIso()}.zip`;
      const ziel = await dialog_datei_speichern(standardName);
      if (!ziel) return;
      const res = await bestand_zip_exportieren(ziel);
      setZipErgebnis(res);
      markSaved("datenordner", "Komplett-Backup gespeichert");
    } catch (err) {
      setSectionError({
        section: "datenordner",
        text:
          err instanceof Error
            ? err.message
            : "Komplett-Backup (ZIP) fehlgeschlagen.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleSicherung() {
    setSpeichert(true);
    setSectionError(null);
    try {
      const res = await sicherung_erstellen();
      setSicherungErgebnis(res);
      if (res.integritaet_ok) {
        markSaved("datenordner", "Gesichert");
      } else {
        setSectionError({
          section: "datenordner",
          text: "Sicherung erstellt, Integritätsprüfung meldete Abweichungen.",
        });
      }
    } catch (err) {
      setSectionError({
        section: "datenordner",
        text:
          err instanceof Error
            ? err.message
            : "Datensicherung fehlgeschlagen",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleEinstellungenSpeichern(e: React.FormEvent) {
    e.preventDefault();
    if (!einstellungen) return;
    setSpeichert(true);
    setSectionError(null);
    try {
      const saved = await einstellungen_speichern(einstellungen);
      setEinstellungen(saved);
      markSaved("ki", "Konfiguration gespeichert");
    } catch (err) {
      setSectionError({
        section: "ki",
        text:
          err instanceof Error
            ? err.message
            : "Speichern der Einstellungen fehlgeschlagen.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleKeySpeichern() {
    if (!apiSchluesselInput.trim()) return;
    setSpeichert(true);
    setSectionError(null);
    try {
      await ki_api_schluessel_speichern(apiSchluesselInput.trim());
      setApiSchluesselInput("");
      await laden();
      markSaved("ki_key", "Im Schlüsselbund gesichert");
    } catch (err) {
      setSectionError({
        section: "ki",
        text:
          err instanceof Error
            ? err.message
            : "API-Schlüssel konnte nicht im Schlüsselbund gespeichert werden.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleKeyLoeschen() {
    setSpeichert(true);
    setSectionError(null);
    try {
      await ki_api_schluessel_loeschen();
      await laden();
      markSaved("ki_key", "Schlüssel entfernt");
    } catch (err) {
      setSectionError({
        section: "ki",
        text:
          err instanceof Error
            ? err.message
            : "API-Schlüssel konnte nicht entfernt werden.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleProfilLoeschen(profilId: string) {
    if (!einstellungen) return;
    const aktualisiert: Einstellungen = {
      ...einstellungen,
      csv_profile: einstellungen.csv_profile.filter((p) => p.id !== profilId),
    };
    const saved = await einstellungen_speichern(aktualisiert);
    setEinstellungen(saved);
  }

  async function handleAbsenderSpeichern(e: React.FormEvent) {
    e.preventDefault();
    if (!einstellungen) return;
    setSpeichert(true);
    setSectionError(null);
    try {
      const clean = saveVermieterAbsender(absender);
      const saved = await einstellungen_speichern({
        ...einstellungen,
        vermieter_absender: clean,
      });
      setAbsender(clean);
      setEinstellungen(saved);
      markSaved("absender", "Absender gespeichert");
    } catch (err) {
      setSectionError({
        section: "absender",
        text:
          err instanceof Error
            ? err.message
            : "Absenderdaten konnten nicht gespeichert werden.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleNachUpdatesSuchen() {
    setUpdatePrueft(true);
    setSectionError((prev) => (prev?.section === "updates" ? null : prev));
    try {
      const res = await sucheNachUpdateManuell();
      setUpdateCheckStatus(res);
    } finally {
      setUpdatePrueft(false);
    }
  }

  async function handleUpdateDirektInstallieren() {
    if (updateCheckStatus?.status !== "verfuegbar") return;
    setUpdateInstalliert(true);
    try {
      await updateCheckStatus.update.installieren();
    } catch (err) {
      setSectionError({
        section: "updates",
        text:
          err instanceof Error
            ? err.message
            : "Update konnte nicht installiert werden.",
      });
      setUpdateInstalliert(false);
    }
  }

  if (!einstellungen) {
    return (
      <div className="card max-w-4xl p-6 text-sm text-[var(--text-secondary)]">
        Lade Einstellungen…
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
          Einstellungen
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Erscheinungsbild, Datenordner, geprüfte Datensicherung, KI-Zugang im
          Schlüsselbund und gespeicherte Bank-CSV-Profile.
        </p>
      </div>

      {/* Erscheinungsbild (System / Hell / Dunkel + Textgröße) */}
      <section className="card p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Erscheinungsbild
            </h2>
            <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
              {mode === "system"
                ? `Folgt den Systemeinstellungen (aktuell ${
                    resolved === "dark" ? "Dunkel" : "Hell"
                  }).`
                : mode === "dark"
                  ? "Dunkles Design dauerhaft aktiv."
                  : "Helles Design dauerhaft aktiv."}
            </p>
          </div>

          <div
            className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
            role="radiogroup"
            aria-label="Erscheinungsbild wählen"
          >
            {THEME_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const aktiv = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={aktiv}
                  onClick={() => setMode(opt.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    aktiv
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-t border-[var(--border-hairline)] pt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Textgröße
            </h3>
            <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
              {fontSize === "large"
                ? "Vergrößerte Schrift in der gesamten Anwendung aktiv."
                : "Normale Desktop-Textgröße."}
            </p>
          </div>

          <div
            className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
            role="radiogroup"
            aria-label="Textgröße wählen"
          >
            {FONT_SIZE_OPTIONS.map((opt) => {
              const aktiv = fontSize === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={aktiv}
                  onClick={() => setFontSize(opt.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    aktiv
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Bestände (Profile), Integritätsprüfung & Komplett-Backup */}
      <section
        className={`card p-6 space-y-5 transition-[border-color,box-shadow] duration-300 ${
          savedBadge.datenordner
            ? "border-[var(--accent)]/50 ring-1 ring-[var(--accent)]/35"
            : ""
        }`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Bestände (Profile) &amp; Datensicherung
              </h2>
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                  status.schreibgeschuetzt
                    ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : status.verbunden
                      ? "border-[var(--border-hairline)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                {status.schreibgeschuetzt
                  ? "Schreibgeschützt"
                  : status.verbunden
                    ? `Verbunden · Schema v${status.schema_version}`
                    : "Getrennt"}
              </span>
              {savedBadge.datenordner && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                  <Check className="h-3.5 w-3.5 animate-save-pop" />
                  {savedBadge.datenordner}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Jeder Bestand liegt geschützt unter{" "}
              <code className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-xs">
                %LOCALAPPDATA%\Enhed\bestaende\
              </code>{" "}
              inkl. Schreibschutz auf archivierten Originalbelegen.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNeuerBestandOffen((prev) => !prev)}
            disabled={speichert}
            className="btn-secondary shrink-0"
          >
            <Plus className="h-4 w-4" />
            Neuer Bestand
          </button>
        </div>

        {neuerBestandOffen && (
          <form
            onSubmit={(e) => void handleNeuerBestandErstellen(e)}
            className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1">
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Name des neuen Bestands (z. B. Eigene Vermietung, Familie)
              </label>
              <input
                type="text"
                value={neuerBestandName}
                onChange={(e) => setNeuerBestandName(e.target.value)}
                placeholder="z. B. Privathaus 2027"
                className="input-field"
                autoFocus
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setNeuerBestandOffen(false);
                  setNeuerBestandName("");
                }}
                className="btn-secondary"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={speichert || !neuerBestandName.trim()}
                className="btn-primary"
              >
                Anlegen &amp; öffnen
              </button>
            </div>
          </form>
        )}

        {/* Bekannte Bestände / Profile */}
        {einstellungen.bekannte_bestaende &&
          einstellungen.bekannte_bestaende.length > 0 && (
            <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)]">
              {einstellungen.bekannte_bestaende.map((profil) => {
                const istAktiv =
                  (status.datenordner ?? "").trim().toLowerCase() ===
                  profil.pfad.trim().toLowerCase();
                return (
                  <div
                    key={profil.pfad}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {profil.name}
                        </span>
                        {istAktiv && (
                          <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                            Aktiv
                          </span>
                        )}
                      </div>
                      <div className="truncate font-mono text-xs text-[var(--text-muted)]">
                        {profil.pfad}
                      </div>
                    </div>
                    {!istAktiv && (
                      <button
                        type="button"
                        onClick={() => void handleBestandWechseln(profil.pfad)}
                        disabled={speichert}
                        className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
                      >
                        Wechseln
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

        {/* Sicherung, Komplett-Backup (ZIP) & Integritätsprüfung */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleZipBackupExport}
            disabled={speichert || !status.verbunden}
            className="btn-primary"
          >
            <Archive className="h-4 w-4" />
            Komplett-Backup als ZIP exportieren
          </button>
          <button
            type="button"
            onClick={handleBestandPruefen}
            disabled={speichert || !status.verbunden}
            className="btn-secondary"
          >
            <ShieldCheck className="h-4 w-4" />
            Bestand prüfen
          </button>
          <button
            type="button"
            onClick={handleSicherung}
            disabled={speichert || !status.verbunden}
            className="btn-secondary"
          >
            <DatabaseBackup className="h-4 w-4" />
            Datenbank sichern
          </button>
        </div>

        {/* Bestehenden Ordner direkt öffnen (sekundär) */}
        <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Aktiver Speicherort oder bestehenden Datenordner verbinden
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={ordnerInput}
              onChange={(e) => setOrdnerInput(e.target.value)}
              className="input-field font-mono text-xs"
            />
            <button
              type="button"
              onClick={handleOrdnerDialog}
              className="btn-secondary shrink-0"
            >
              <FolderOpen className="h-4 w-4" />
              Durchsuchen
            </button>
            <button
              type="button"
              onClick={handleOrdnerWechseln}
              disabled={speichert || !ordnerInput.trim()}
              className="btn-secondary shrink-0"
            >
              Ordner öffnen
            </button>
          </div>
        </div>

        {sectionError?.section === "datenordner" && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            {sectionError.text}
          </div>
        )}

        {pruefErgebnis && (
          <div
            className={`rounded-xl border p-4 text-xs space-y-1.5 ${
              pruefErgebnis.alles_ok
                ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200"
                : "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200"
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              {pruefErgebnis.alles_ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-rose-700 dark:text-rose-400" />
              )}
              {pruefErgebnis.alles_ok
                ? "Bestandsprüfung fehlerfrei abgeschlossen"
                : "Abweichungen bei der Bestandsprüfung gefunden"}
            </div>
            <div className="tabular-nums">
              Datenbank (<code>PRAGMA integrity_check</code>):{" "}
              <strong>{pruefErgebnis.db_meldung}</strong> · Verknüpfte Belege
              unverändert (SHA-256):{" "}
              <strong>
                {pruefErgebnis.belege_ok} / {pruefErgebnis.belege_gesamt}
              </strong>
            </div>
            {pruefErgebnis.fehlende_belege.length > 0 && (
              <div className="font-mono break-all">
                Fehlend: {pruefErgebnis.fehlende_belege.join(", ")}
              </div>
            )}
            {pruefErgebnis.geaenderte_belege.length > 0 && (
              <div className="font-mono break-all">
                Verändert: {pruefErgebnis.geaenderte_belege.join(", ")}
              </div>
            )}
          </div>
        )}

        {zipErgebnis && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900 space-y-1 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
            <div className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              Komplett-Backup (ZIP) erstellt ({zipErgebnis.anzahl_belege}{" "}
              {zipErgebnis.anzahl_belege === 1 ? "Beleg" : "Belege"})
            </div>
            <div className="font-mono break-all">{zipErgebnis.dateipfad}</div>
            <div className="tabular-nums">
              Größe:{" "}
              {Math.max(1, Math.round(zipErgebnis.groesse_bytes / 1024))} KB
            </div>
          </div>
        )}

        {sicherungErgebnis && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900 space-y-1 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
            <div className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              Datenbank-Sicherung erfolgreich (PRAGMA integrity_check:{" "}
              {sicherungErgebnis.integritaet_ok ? "ok" : "Fehler"})
            </div>
            <div className="font-mono break-all">
              {sicherungErgebnis.dateipfad}
            </div>
            <div className="tabular-nums">
              Größe:{" "}
              {Math.max(1, Math.round(sicherungErgebnis.groesse_bytes / 1024))}{" "}
              KB
            </div>
          </div>
        )}
      </section>

      {/* KI-Konfiguration & Schlüsselbund */}
      <form
        onSubmit={handleEinstellungenSpeichern}
        className={`card p-6 space-y-5 transition-[border-color,box-shadow] duration-300 ${
          savedBadge.ki || savedBadge.ki_key
            ? "border-[var(--accent)]/50 ring-1 ring-[var(--accent)]/35"
            : ""
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              KI-Belegauslesung &amp; Stichtag
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              OpenAI-kompatibler Endpunkt für optionale Beleg- und
              Mietvertrags-Vorausfüllung.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
              einstellungen.hat_api_schluessel
                ? "border-[var(--border-hairline)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {einstellungen.hat_api_schluessel
              ? "Gespeichert im Schlüsselbund"
              : "Kein API-Schlüssel hinterlegt"}
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
              API-Endpunkt (Base URL)
            </label>
            <input
              type="url"
              value={einstellungen.ki_konfiguration.base_url}
              onChange={(e) =>
                setEinstellungen({
                  ...einstellungen,
                  ki_konfiguration: {
                    ...einstellungen.ki_konfiguration,
                    base_url: e.target.value,
                  },
                })
              }
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
              Modell
            </label>
            <input
              type="text"
              value={einstellungen.ki_konfiguration.modell}
              onChange={(e) =>
                setEinstellungen({
                  ...einstellungen,
                  ki_konfiguration: {
                    ...einstellungen.ki_konfiguration,
                    modell: e.target.value,
                  },
                })
              }
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
              Standard-Stichtag
            </label>
            <input
              type="date"
              value={einstellungen.stichtag_standard}
              onChange={(e) =>
                setEinstellungen({
                  ...einstellungen,
                  stichtag_standard: e.target.value,
                })
              }
              className="input-field"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={speichert}
            className={`btn-secondary transition-colors ${
              savedBadge.ki
                ? "border-[var(--accent)]/60 bg-[var(--accent-soft)] text-[var(--accent-text)]"
                : ""
            }`}
          >
            {savedBadge.ki ? (
              <>
                <Check className="h-4 w-4 animate-save-pop" />
                <span>{savedBadge.ki}</span>
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                <span>Konfiguration speichern</span>
              </>
            )}
          </button>
        </div>

        {sectionError?.section === "ki" && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            {sectionError.text}
          </div>
        )}

        <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2">
          <label className="block text-sm font-medium text-[var(--text-primary)]">
            API-Schlüssel im Windows-Schlüsselbund hinterlegen / ersetzen
          </label>
          <p className="text-xs text-[var(--text-secondary)]">
            Aus Sicherheitsgründen wird ein gespeicherter Schlüssel niemals im
            Klartext angezeigt und nie in JSON oder SQLite abgelegt.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={apiSchluesselInput}
              onChange={(e) => setApiSchluesselInput(e.target.value)}
              placeholder="Neuen API-Schlüssel eingeben…"
              className="input-field"
            />
            <button
              type="button"
              onClick={handleKeySpeichern}
              disabled={speichert || !apiSchluesselInput.trim()}
              className="btn-primary shrink-0"
            >
              {savedBadge.ki_key ? (
                <>
                  <Check className="h-4 w-4 animate-save-pop" />
                  <span>{savedBadge.ki_key}</span>
                </>
              ) : (
                <>
                  <KeyRound className="h-4 w-4" />
                  <span>Im Schlüsselbund speichern</span>
                </>
              )}
            </button>
            {einstellungen.hat_api_schluessel && (
              <button
                type="button"
                onClick={handleKeyLoeschen}
                disabled={speichert}
                className="btn-secondary shrink-0 text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
              >
                <Trash2 className="h-4 w-4" />
                Entfernen
              </button>
            )}
          </div>
        </div>
      </form>

      {/* Gespeicherte CSV-Profile */}
      <section className="card p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Gespeicherte Bank-CSV-Profile
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Spaltenzuordnungen werden beim CSV-Import einmalig je Bankprofil
            gespeichert.
          </p>
        </div>

        {einstellungen.csv_profile.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">
            Noch keine CSV-Profile gespeichert. Sie können beim ersten
            Bankimport ein Profil anlegen.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)]">
            {einstellungen.csv_profile.map((profil) => (
              <div
                key={profil.id}
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)]">
                    {profil.name}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Trennzeichen:{" "}
                    <code>
                      {profil.trennzeichen === "\t" ? "\\t" : profil.trennzeichen}
                    </code>{" "}
                    · Encoding: {profil.encoding} · Datum:{" "}
                    {profil.spalte_buchungstag} · Betrag: {profil.spalte_betrag}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleProfilLoeschen(profil.id)}
                  className="btn-secondary shrink-0 px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                  title="Profil löschen"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Löschen
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Vermieter-Absenderdaten für Zahlungserinnerungen */}
      <form
        onSubmit={(e) => void handleAbsenderSpeichern(e)}
        className={`card p-6 space-y-4 transition-[border-color,box-shadow] duration-300 ${
          savedBadge.absender
            ? "border-[var(--accent)]/50 ring-1 ring-[var(--accent)]/35"
            : ""
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Vermieter-Absenderdaten
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Werden dauerhaft gespeichert und für Zahlungserinnerungen,
              E-Mail-Entwürfe sowie Briefe automatisch eingesetzt.
            </p>
          </div>
          {hasAbsenderDetails(absender) && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                savedBadge.absender
                  ? "border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
              }`}
            >
              <CheckCircle2
                className={`h-3.5 w-3.5 text-[var(--accent-text)] ${
                  savedBadge.absender ? "animate-save-pop" : ""
                }`}
              />
              <span>
                {savedBadge.absender
                  ? "Gespeichert"
                  : `Hinterlegt · ${absender.name || absender.iban}`}
              </span>
            </span>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
              Name / Vermieter
            </label>
            <input
              type="text"
              value={absender.name}
              onChange={(e) =>
                setAbsender({ ...absender, name: e.target.value })
              }
              placeholder="z. B. Maria Muster"
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
              Bankverbindung (IBAN)
            </label>
            <input
              type="text"
              value={absender.iban}
              onChange={(e) =>
                setAbsender({ ...absender, iban: e.target.value })
              }
              placeholder="DE..."
              className="input-field font-mono"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
              Straße &amp; Hausnummer
            </label>
            <input
              type="text"
              value={absender.strasse}
              onChange={(e) =>
                setAbsender({ ...absender, strasse: e.target.value })
              }
              placeholder="Musterweg 12"
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
              PLZ &amp; Ort
            </label>
            <input
              type="text"
              value={absender.plz_ort}
              onChange={(e) =>
                setAbsender({ ...absender, plz_ort: e.target.value })
              }
              placeholder="80331 München"
              className="input-field"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
              Telefon / E-Mail (optional für Rückfragen)
            </label>
            <input
              type="text"
              value={absender.kontakt}
              onChange={(e) =>
                setAbsender({ ...absender, kontakt: e.target.value })
              }
              placeholder="z. B. vermietung@beispiel.de · 0170 1234567"
              className="input-field"
            />
          </div>
        </div>

        {sectionError?.section === "absender" && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            {sectionError.text}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={speichert}
            className={`transition-colors ${
              savedBadge.absender
                ? "btn-primary"
                : "btn-secondary"
            }`}
          >
            {savedBadge.absender ? (
              <>
                <Check className="h-4 w-4 animate-save-pop" />
                <span>{savedBadge.absender}</span>
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                <span>Absenderdaten speichern</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Programm-Updates (ohne dauerhaften Status-Text) */}
      <section className="card p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Programm-Updates
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Enhed prüft beim Start still auf neue Versionen und zeigt nur bei
              verfügbarem Update einen Hinweis an.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleNachUpdatesSuchen()}
            disabled={updatePrueft || updateInstalliert}
            className="btn-secondary shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${updatePrueft ? "animate-spin" : ""}`}
            />
            Nach Updates suchen
          </button>
        </div>

        {updateCheckStatus?.status === "verfuegbar" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-4 py-3 text-sm">
            <span className="font-medium text-[var(--accent-text)]">
              Neue Version v{updateCheckStatus.update.version} verfügbar.
            </span>
            <button
              type="button"
              onClick={() => void handleUpdateDirektInstallieren()}
              disabled={updateInstalliert}
              className="btn-primary text-xs px-3 py-1.5"
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              {updateInstalliert
                ? "Wird installiert …"
                : "Update jetzt installieren"}
            </button>
          </div>
        )}

        {updateCheckStatus?.status === "aktuell" && (
          <div className="text-xs text-[var(--text-secondary)]">
            Aktuell keine neuere Version verfügbar.
          </div>
        )}

        {updateCheckStatus?.status === "fehler" && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200">
            Update-Prüfung nicht möglich ({updateCheckStatus.meldung}).
          </div>
        )}

        {sectionError?.section === "updates" && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            {sectionError.text}
          </div>
        )}
      </section>

      {/* Hinweis zur Weitergabe & Lizenz (Abschnitt 1) */}
      <section className="card bg-[var(--bg-subtle)] p-6 space-y-2">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
          Hinweis zur Weitergabe &amp; Lizenz (MIT)
        </h2>
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          Quelloffene Verwaltungssoftware für den privaten Eigenbetrieb
          (Anwendungskennung{" "}
          <code className="text-[var(--text-primary)]">app.enhed.desktop</code>,
          MIT-Lizenz). Die Bereitstellung erfolgt unentgeltlich und ohne
          Gewähr. Installation, Betrieb, Datensicherung sowie die steuerliche
          und mietrechtliche Prüfung aller Ergebnisse liegen vollständig beim
          jeweiligen Nutzer. Die Software ersetzt keine Steuer- oder
          Rechtsberatung.
        </p>
      </section>
    </div>
  );
}
