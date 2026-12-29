import { KiAuswahl, konfiguration } from "./KiAuswahl";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  ArrowDownToLine,
  Building2,
  Check,
  CheckCircle2,
  DatabaseBackup,
  FileText,
  FolderOpen,
  Info,
  Landmark,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  Wand2,
  X,
} from "lucide-react";
import type {
  BestandPruefErgebnis,
  DatenordnerStatus,
  Einheit,
  Einstellungen,
  Objekt,
  SicherungErgebnis,
  ZipExportErgebnis,
} from "../types/domain";
import {
  beispielbestand_laden,
  bestand_neu_anlegen,
  bestand_pruefen,
  bestand_zip_exportieren,
  datenordner_status,
  datenordner_waehlen_und_oeffnen,
  dialog_datei_speichern,
  dialog_ordner_waehlen,
  einheiten_liste,
  einstellungen_laden,
  einstellungen_speichern,
  ki_api_schluessel_loeschen,
  ki_api_schluessel_speichern,
  objekte_liste,
  sicherung_erstellen,
  isTauriRuntime,
} from "../lib/tauri";
import {
  formatCentInput,
  formatIbanInput,
  formatTelefonDeutsch,
  getHeuteIso,
  parseEuroToCent,
  pruefeIban,
} from "../lib/format";
import { type ThemeMode, useTheme } from "../lib/theme";
import { type FontSizeMode, useFontSize } from "../lib/fontSize";
import {
  type EmailClientModus,
  type VermieterAbsender,
  loadEmailClientModus,
  loadVermieterAbsender,
  migrateAbsender,
  saveEmailClientModus,
  saveVermieterAbsender,
  syncAbsenderFromEinstellungen,
} from "../lib/absender";
import {
  deleteProfilScope,
  formatScopeLabel,
  loadAllProfilScopes,
  type BankKontoScope,
} from "../lib/bankMatching";
import { istAktiverBestandBeispiel, istBeispielBestandPfad } from "../lib/bestandScope";
import { ErsteSchritte } from "./ErsteSchritte";
import { APP_FALLBACK_VERSION, getAppVersion } from "../lib/appVersion";
import {
  type ManuelleUpdatePruefung,
  sucheNachUpdateManuell,
} from "../lib/updater";
import { ConfirmDialog } from "./ConfirmDialog";
import { NotfallmappeModal } from "./NotfallmappeModal";
import { ActionDropdown, SegmentedControl, ToggleSwitch } from "./ui/ActionControls";
import { useAsyncState } from "../hooks/useAsyncState";
import { useEscapeKey } from "../lib/useEscapeKey";

interface SettingsViewProps {
  open: boolean;
  onClose: () => void;
  auftrag?: "datenbank_sichern" | "bestand_waehlen" | "zip_sichern";
  onHandled?: () => void;
  status: DatenordnerStatus;
  onStatusChanged: (newStatus: DatenordnerStatus) => Promise<void>;
  onStatusUnknown: (meldung: string) => void;
}

type SettingsKategorie =
  | "allgemein"
  | "vermieter"
  | "ki"
  | "csv"
  | "datensicherung"
  | "updates";

const KATEGORIEN: Array<{
  id: SettingsKategorie;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "allgemein", label: "Allgemein", icon: SlidersHorizontal },
  { id: "vermieter", label: "Vermieter & Bank", icon: UserCheck },
  { id: "ki", label: "KI einrichten", icon: Sparkles },
  { id: "csv", label: "Bank-Importprofile", icon: Landmark },
  { id: "datensicherung", label: "Daten & Sicherung", icon: Building2 },
  { id: "updates", label: "Updates & Info", icon: Info },
];

const THEME_OPTIONS: {
  id: ThemeMode;
  label: string;
}[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Hell" },
  { id: "dark", label: "Dunkel" },
];

const FONT_SIZE_OPTIONS: {
  id: FontSizeMode;
  label: string;
}[] = [
  { id: "small", label: "Klein" },
  { id: "normal", label: "Standard" },
  { id: "large", label: "Groß" },
];

export function SettingsView({ open, onClose, status, onStatusChanged, onStatusUnknown, auftrag, onHandled }: SettingsViewProps) {
  const { mode, resolved, setMode } = useTheme();
  const { fontSize, setFontSize } = useFontSize();
  const [aktiveKategorie, setAktiveKategorie] =
    useState<SettingsKategorie>("allgemein");

  const [emailClient, setEmailClient] = useState<EmailClientModus>(() =>
    loadEmailClientModus(),
  );
  const [absenderGeaendert, setAbsenderGeaendert] = useState(false);
  const [absender, setAbsender] = useState<VermieterAbsender>(() =>
    loadVermieterAbsender(),
  );
  const {
    data: einstellungen,
    error: loadError,
    hasLoaded,
    isLoading,
    showInitialLoading,
    run: runLoad,
    setData: setEinstellungen,
  } = useAsyncState<Einstellungen>();
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [profilScopes, setProfilScopes] = useState<
    Record<string, BankKontoScope>
  >(() => loadAllProfilScopes());
  const [ordnerInput, setOrdnerInput] = useState("");
  const [ruecklageSatzInput, setRuecklageSatzInput] = useState("10,00");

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
  const [notfallmappeOffen, setNotfallmappeOffen] = useState(false);
  const [updateCheckStatus, setUpdateCheckStatus] =
    useState<ManuelleUpdatePruefung | null>(null);
  const [updatePrueft, setUpdatePrueft] = useState(false);
  const [updateInstalliert, setUpdateInstalliert] = useState(false);
  const [appVersion, setAppVersion] = useState<string>(APP_FALLBACK_VERSION);
  const [savedBadge, setSavedBadge] = useState<Record<string, string>>({});
  const [sectionError, setSectionError] = useState<{
    section: string;
    text: string;
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "api-key" }
    | { kind: "csv-profil"; id: string; name: string }
    | null
  >(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const timersRef = useRef<Record<string, number>>({});

  useEscapeKey(open && !notfallmappeOffen && pendingDelete === null, onClose);

  useEffect(() => {
    if (!open) return;
    void laden();
    void getAppVersion().then((v) => setAppVersion(v));
  }, [open]);

  useEffect(() => {
    return () => {
      for (const timer of Object.values(timersRef.current)) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  useEffect(() => {
    if (!auftrag || !hasLoaded || speichert) return;
    setAktiveKategorie("datensicherung");
    onHandled?.();
    if (auftrag === "datenbank_sichern") void handleSicherung();
    else if (auftrag === "zip_sichern") void handleZipBackupExport();
    else requestAnimationFrame(() => document.getElementById("bestand-auswahl")?.focus());
  }, [auftrag, hasLoaded, speichert, onHandled]);

  useEffect(() => {
    if (sicherungErgebnis) document.getElementById("sicherung-ergebnis")?.scrollIntoView?.({ block: "nearest" });
  }, [sicherungErgebnis]);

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
    await runLoad(async () => {
      const [res, objs, einhs] = await Promise.all([
        einstellungen_laden(),
        objekte_liste().catch(() => [] as Objekt[]),
        einheiten_liste().catch(() => [] as Einheit[]),
      ]);
      setObjekte(objs);
      setEinheiten(einhs);
      setProfilScopes(loadAllProfilScopes());
      const synced = syncAbsenderFromEinstellungen(res);
      setAbsender(synced.absender);
      const finalEinstellungen = synced.needsUpload
        ? await einstellungen_speichern({
            ...res,
            vermieter_absender: synced.absender,
          })
        : res;
      setRuecklageSatzInput(
        formatCentInput(
          finalEinstellungen.instandhaltung_satz_cent_pro_qm ?? 1000,
        ),
      );
      setOrdnerInput(
        finalEinstellungen.datenordner ?? status.datenordner ?? "",
      );
      return finalEinstellungen;
    }, "Einstellungen konnten nicht geladen werden.");
  }

  async function handleOrdnerDialog() {
    try {
      const pfad = await dialog_ordner_waehlen();
      if (pfad) setOrdnerInput(pfad);
    } catch {
      setSectionError({ section: "datenordner", text: "Die Ordnerauswahl konnte nicht geöffnet werden. Geben Sie den Pfad direkt ein." });
    }
  }

  async function bestandOeffnen(oeffnen: () => Promise<DatenordnerStatus>) {
    if (speichert) return;
    setSpeichert(true);
    setSectionError(null);
    try {
      const neu = await oeffnen();
      if (!neu.verbunden && !neu.schreibgeschuetzt) {
        throw new Error(neu.fehler ?? "Der Datenordner konnte nicht geöffnet werden.");
      }
      await onStatusChanged(neu);
    } catch (err) {
      const text = err instanceof Error ? err.message : typeof err === "string" ? err : "Der Datenordner konnte nicht geöffnet werden.";
      // Das Anlegen kann bereits den aktiven Ordner wechseln, bevor die Beispieldaten geladen sind.
      const aktuell = await datenordner_status().catch(() => null);
      if (!aktuell?.verbunden || aktuell.datenordner !== status.datenordner) {
        onStatusUnknown(text + " Bitte prüfen Sie den aktiven Bestand vor der nächsten Eingabe.");
      } else {
        setSectionError({ section: "datenordner", text });
      }
    } finally {
      setSpeichert(false);
    }
  }

  function handleBestandWechseln(pfad: string) {
    if (pfad.trim()) void bestandOeffnen(() => datenordner_waehlen_und_oeffnen(pfad.trim()));
  }

  function handleBeispielbestandAnsehen() {
    const bekannte = einstellungen?.bekannte_bestaende ?? [];
    const beispiel = bekannte.find(b => istBeispielBestandPfad(b.pfad, bekannte));
    if (beispiel) return handleBestandWechseln(beispiel.pfad);
    void bestandOeffnen(() => beispielbestand_laden(null));
  }

  function handleNeuerBestandErstellen(e: React.FormEvent) {
    e.preventDefault();
    const name = neuerBestandName.trim();
    if (name) void bestandOeffnen(() => bestand_neu_anlegen(name));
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
      markSaved("datenordner", isTauriRuntime() ? "Sicherung gespeichert" : "Sicherung simuliert");
    } catch (err) {
      setSectionError({
        section: "datenordner",
        text:
          err instanceof Error
            ? err.message
            : "Vollständige Sicherung (ZIP) fehlgeschlagen.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleSicherung() {
    setSicherungErgebnis(null);
    setSpeichert(true);
    setSectionError(null);
    try {
      const res = await sicherung_erstellen();
      setSicherungErgebnis(res);
      if (res.integritaet_ok) {
        markSaved("datenordner", isTauriRuntime() ? "Gesichert" : "Sicherung simuliert");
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
          err instanceof Error ? err.message : "Datensicherung fehlgeschlagen",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleEinstellungenSpeichern(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!einstellungen || speichert) return;
    const formular = e.currentTarget;
    const form = new FormData(formular);
    setSpeichert(true);
    setSectionError(null);
    try {
      const ki_konfiguration = konfiguration(form, einstellungen);
      const key = String(form.get("schluessel") ?? "").trim();
      const saved = await einstellungen_speichern({
        ...einstellungen, ki_konfiguration, stichtag_standard: String(form.get("stichtag")),
      });
      if (key && ki_konfiguration.anbieter === "api") {
        await ki_api_schluessel_speichern(key);
        saved.hat_api_schluessel = true;
        const feld = formular.elements.namedItem("schluessel");
        if (feld instanceof HTMLInputElement) feld.value = "";
      }
      setEinstellungen(saved);
      markSaved("ki", "Auswahl gespeichert");
    } catch (err) {
      setSectionError({ section: "ki", text: err instanceof Error ? err.message : String(err) });
    } finally { setSpeichert(false); }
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
    deleteProfilScope(profilId);
    setProfilScopes(loadAllProfilScopes());
    setEinstellungen(saved);
  }

  async function executeDelete() {
    if (!pendingDelete || deleteBusy) return;
    setDeleteBusy(true);
    try {
      if (pendingDelete.kind === "api-key") {
        await handleKeyLoeschen();
      } else {
        await handleProfilLoeschen(pendingDelete.id);
      }
      setPendingDelete(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleAbsenderSpeichern(e: React.FormEvent) {
    e.preventDefault();
    if (!einstellungen || speichert) return;
    setSpeichert(true);
    setSectionError(null);
    try {
      const clean = migrateAbsender(absender);
      if (istAktiverBestandBeispiel()) {
        setAbsender(saveVermieterAbsender(clean));
        setAbsenderGeaendert(false);
        markSaved("absender", "Im Beispiel gespeichert");
        return;
      }
      const saved = await einstellungen_speichern({
        ...einstellungen,
        vermieter_absender: clean,
      });
      setAbsender(saveVermieterAbsender(clean));
      setEinstellungen(saved);
      setAbsenderGeaendert(false);
      markSaved("absender", "Gespeichert");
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

  async function handleRuecklageToggle(aktiv: boolean) {
    if (!einstellungen || speichert) return;
    setSpeichert(true);
    setSectionError((prev) => (prev?.section === "ruecklage" ? null : prev));
    try {
      const saved = await einstellungen_speichern({
        ...einstellungen,
        instandhaltung_ruecklage_aktiv: aktiv,
      });
      setEinstellungen(saved);
      markSaved("ruecklage", "Gespeichert");
    } catch (err) {
      setSectionError({
        section: "ruecklage",
        text:
          err instanceof Error
            ? err.message
            : "Rücklagen-Einstellung konnte nicht gespeichert werden.",
      });
    } finally {
      setSpeichert(false);
    }
  }

  async function handleRuecklageSatzSpeichern(e: React.FormEvent) {
    e.preventDefault();
    if (!einstellungen || speichert) return;
    const parsedCent = parseEuroToCent(ruecklageSatzInput);
    if (parsedCent === null || parsedCent < 0) {
      setSectionError({
        section: "ruecklage",
        text: "Bitte einen gültigen Betrag ab 0,00 €/m² eingeben (z. B. 10,00).",
      });
      return;
    }
    setSpeichert(true);
    setSectionError((prev) => (prev?.section === "ruecklage" ? null : prev));
    try {
      const saved = await einstellungen_speichern({
        ...einstellungen,
        instandhaltung_satz_cent_pro_qm: parsedCent,
      });
      setEinstellungen(saved);
      setRuecklageSatzInput(
        formatCentInput(saved.instandhaltung_satz_cent_pro_qm),
      );
      markSaved("ruecklage", "Gespeichert");
    } catch (err) {
      setSectionError({
        section: "ruecklage",
        text:
          err instanceof Error
            ? err.message
            : "Instandhaltungssatz konnte nicht gespeichert werden.",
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

  const ibanPruefung = pruefeIban(absender.iban);
  const aktuellerIstBeispiel = einstellungen
    ? istBeispielBestandPfad(
        status.datenordner,
        einstellungen.bekannte_bestaende,
      )
    : false;

  if (!open) return null;

  const modal = (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !notfallmappeOffen && pendingDelete === null) {
          onClose();
        }
      }}
    >
      <div className="card w-full max-w-5xl h-[min(86vh,52rem)] flex flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="settings-modal-title"
              className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]"
            >
              Einstellungen
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Darstellung, Vermieterdaten, KI-Zugang, Bankprofile und lokale Datensicherung.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-1 min-h-0 overflow-hidden">
          <nav
            aria-label="Einstellungskategorien"
            className="w-56 shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3 space-y-1 overflow-y-auto"
          >
            {KATEGORIEN.map((kat) => {
              const Icon = kat.icon;
              const aktiv = aktiveKategorie === kat.id;
              return (
                <button
                  key={kat.id}
                  type="button"
                  onClick={() => setAktiveKategorie(kat.id)}
                  aria-current={aktiv ? "page" : undefined}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm whitespace-nowrap transition-colors cursor-pointer ${
                    aktiv
                      ? "bg-[var(--bg-hover)] font-semibold text-[var(--text-primary)]"
                      : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      aktiv ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                    }`}
                  />
                  <span>{kat.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Fokussierter Inhaltsbereich (ruhige Struktur mit Trennlinien statt Kasten-in-Kasten) */}
          <div className="flex-1 min-w-0 overflow-y-auto [scrollbar-gutter:stable] p-6">
            <div className="@container w-full max-w-3xl">
          {!hasLoaded || !einstellungen ? (
            loadError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                {loadError}
              </div>
            ) : (
              <div
                className="py-6 text-sm text-[var(--text-secondary)]"
                aria-busy={isLoading}
              >
                {showInitialLoading ? "Lade Einstellungen…" : "\u00A0"}
              </div>
            )
          ) : (
            <>
          {aktiveKategorie === "allgemein" && (
            <section className="space-y-6">
              <div className="border-b border-[var(--border-hairline)] pb-3 min-h-[3.75rem] flex flex-col justify-center">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                  Allgemein
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Erscheinungsbild, Lesbarkeit, E-Mail und Hilfe.
                </p>
              </div>

              <ErsteSchritte />
              <div className="divide-y divide-[var(--border-hairline)]">
                <div className="pb-5 flex flex-col gap-3 @min-[32rem]:flex-row @min-[32rem]:items-center @min-[32rem]:justify-between">
                  <div>
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      Erscheinungsbild
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {mode === "system"
                        ? `Folgt den Windows-Systemeinstellungen (aktuell ${
                            resolved === "dark" ? "Dunkel" : "Hell"
                          }).`
                        : mode === "dark"
                          ? "Dunkles Design dauerhaft aktiv."
                          : "Helles Design dauerhaft aktiv."}
                    </p>
                  </div>
                  <SegmentedControl<ThemeMode>
                    ariaLabel="Erscheinungsbild wählen"
                    value={mode}
                    onChange={setMode}
                    options={THEME_OPTIONS.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                    }))}
                  />
                </div>

                <div className="py-5 flex flex-col gap-3 @min-[32rem]:flex-row @min-[32rem]:items-center @min-[32rem]:justify-between">
                  <div>
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      Textgröße
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {fontSize === "large"
                        ? "Vergrößerte Schrift in der gesamten Anwendung aktiv."
                        : fontSize === "small"
                          ? "Kompakte Schriftgröße für maximale Informationsdichte."
                          : "Normale Desktop-Textgröße."}
                    </p>
                  </div>
                  <SegmentedControl<FontSizeMode>
                    ariaLabel="Textgröße wählen"
                    value={fontSize}
                    onChange={setFontSize}
                    options={FONT_SIZE_OPTIONS.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                    }))}
                  />
                </div>

                <div className="pt-5 flex flex-col gap-3 @min-[32rem]:flex-row @min-[32rem]:items-center @min-[32rem]:justify-between">
                  <div>
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      E-Mail-Versand für Zahlungserinnerungen
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Standard-E-Mail-Programm unter Windows oder Webmail im
                      Browser wählen.
                    </p>
                  </div>
                  <select
                    aria-label="Standard-E-Mail-Versand"
                    value={emailClient}
                    onChange={(e) => {
                      const next = e.target.value as EmailClientModus;
                      setEmailClient(next);
                      saveEmailClientModus(next);
                    }}
                    className="input-field @min-[32rem]:w-52 text-xs shrink-0"
                  >
                    <option value="system">E-Mail-App (Windows)</option>
                    <option value="gmail">Google Mail (Browser)</option>
                    <option value="outlook_web">Outlook Web (Browser)</option>
                  </select>
                </div>
              </div>

              <div className="border-t border-[var(--border-hairline)] pt-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                  <div>
                    <h3 className="text-base font-semibold text-[var(--text-primary)]">
                      Kennzahlen &amp; Berechnung
                    </h3>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Kalkulatorische Instandhaltungsrücklage für die
                      Jahresauswertung auf der Übersicht.
                    </p>
                  </div>
                  {savedBadge.ruecklage && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                      <Check className="h-3.5 w-3.5 animate-save-pop" />
                      {savedBadge.ruecklage}
                    </span>
                  )}
                </div>

                <div className="divide-y divide-[var(--border-hairline)]">
                  <div className="pb-5">
                    <ToggleSwitch
                      checked={einstellungen.instandhaltung_ruecklage_aktiv}
                      disabled={speichert}
                      onChange={(checked) =>
                        void handleRuecklageToggle(checked)
                      }
                      label="Instandhaltungsrücklage im Netto-Überschuss berücksichtigen"
                      description="Zieht die kalkulatorische Jahresrücklage auf der Übersicht vom Netto-Überschuss ab."
                    />
                  </div>

                  <form
                    onSubmit={(e) => void handleRuecklageSatzSpeichern(e)}
                    className="pt-5 flex flex-col gap-3 @min-[32rem]:flex-row @min-[32rem]:items-center @min-[32rem]:justify-between"
                  >
                    <div>
                      <label
                        htmlFor="instandhaltung-satz-input"
                        className="block text-sm font-medium text-[var(--text-primary)]"
                      >
                        Instandhaltungssatz je Quadratmeter und Jahr
                      </label>
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        Wird auf die Gesamtwohnfläche aller Einheiten
                        hochgerechnet (Standard: 10,00 €/m²).
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="relative flex items-center">
                        <input
                          id="instandhaltung-satz-input"
                          type="text"
                          inputMode="decimal"
                          value={ruecklageSatzInput}
                          onChange={(e) =>
                            setRuecklageSatzInput(e.target.value)
                          }
                          placeholder="10,00"
                          className="input-field w-28 pr-12 text-right tabular-nums"
                        />
                        <span className="pointer-events-none absolute right-3 text-xs text-[var(--text-muted)]">
                          €/m²
                        </span>
                      </div>
                      <button
                        type="submit"
                        disabled={speichert}
                        className="btn-secondary shrink-0 text-xs"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>Übernehmen</span>
                      </button>
                    </div>
                  </form>
                </div>

                {sectionError?.section === "ruecklage" && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                    {sectionError.text}
                  </div>
                )}
              </div>
            </section>
          )}

          {aktiveKategorie === "vermieter" && (
            <form
              onChange={() => setAbsenderGeaendert(true)}
              onSubmit={(e) => void handleAbsenderSpeichern(e)}
              className="space-y-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3 min-h-[3.75rem]">
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                    Vermieter &amp; Bank
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    {istAktiverBestandBeispiel()
                      ? "Nur zum Üben. Ihre Angaben bleiben im Beispiel. Verwenden Sie erfundene Daten."
                      : "Diese Angaben erscheinen in Zahlungserinnerungen, E-Mail-Entwürfen und Briefen."}
                  </p>
                </div>
                <span role="status" className="text-sm font-medium text-[var(--accent-text)]">
                  {absenderGeaendert ? "Noch nicht gespeichert" : savedBadge.absender}
                </span>
              </div>

              <div className="space-y-5">
                <div className="grid gap-4 @min-[28rem]:grid-cols-2">
                  <div>
                    <label htmlFor="absender-vorname" className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Vorname
                    </label>
                    <input
                      id="absender-vorname"
                      type="text"
                      value={absender.vorname ?? ""}
                      onChange={(e) =>
                        setAbsender({ ...absender, vorname: e.target.value })
                      }
                      placeholder="Ihr Vorname"
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label htmlFor="absender-nachname" className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Nachname
                    </label>
                    <input
                      id="absender-nachname"
                      type="text"
                      value={absender.nachname ?? ""}
                      onChange={(e) =>
                        setAbsender({ ...absender, nachname: e.target.value })
                      }
                      placeholder="Ihr Nachname"
                      className="input-field"
                    />
                  </div>
                </div>

                <div className="grid gap-4 @min-[28rem]:grid-cols-2">
                  <div>
                    <label htmlFor="absender-strasse" className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Straße &amp; Hausnummer
                    </label>
                    <input
                      id="absender-strasse"
                      type="text"
                      value={absender.strasse}
                      onChange={(e) =>
                        setAbsender({ ...absender, strasse: e.target.value })
                      }
                      placeholder="Straße und Hausnummer"
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label htmlFor="absender-plz_ort" className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      PLZ &amp; Ort
                    </label>
                    <input
                      id="absender-plz_ort"
                      type="text"
                      value={absender.plz_ort}
                      onChange={(e) =>
                        setAbsender({ ...absender, plz_ort: e.target.value })
                      }
                      placeholder="Postleitzahl und Ort"
                      className="input-field"
                    />
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-5 space-y-4">
                  <div>
                    <label htmlFor="absender-email" className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      E-Mail (optional für Rückfragen)
                    </label>
                    <input
                      id="absender-email"
                      type="email"
                      value={absender.email ?? ""}
                      onChange={(e) =>
                        setAbsender({ ...absender, email: e.target.value })
                      }
                      placeholder="Ihre E-Mail-Adresse"
                      className="input-field"
                    />
                  </div>

                  <div className="grid gap-4 @min-[28rem]:grid-cols-2">
                    <div>
                      <label htmlFor="absender-telefon_festnetz" className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Festnetz
                      </label>
                      <input
                        id="absender-telefon_festnetz"
                        type="tel"
                        value={absender.telefon_festnetz ?? ""}
                        onChange={(e) =>
                          setAbsender({
                            ...absender,
                            telefon_festnetz: e.target.value,
                          })
                        }
                        onBlur={() =>
                          setAbsender((prev) => ({
                            ...prev,
                            telefon_festnetz: formatTelefonDeutsch(
                              prev.telefon_festnetz ?? "",
                              "festnetz",
                            ),
                          }))
                        }
                        placeholder="Festnetz mit Vorwahl"
                        className="input-field tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="absender-telefon_mobil" className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Mobil / Handy
                      </label>
                      <input
                        id="absender-telefon_mobil"
                        type="tel"
                        value={absender.telefon_mobil ?? ""}
                        onChange={(e) =>
                          setAbsender({
                            ...absender,
                            telefon_mobil: e.target.value,
                          })
                        }
                        onBlur={() =>
                          setAbsender((prev) => ({
                            ...prev,
                            telefon_mobil: formatTelefonDeutsch(
                              prev.telefon_mobil ?? "",
                              "mobil",
                            ),
                          }))
                        }
                        placeholder="Mobilnummer"
                        className="input-field tabular-nums"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Rufnummern werden beim Verlassen des Felds automatisch ins
                    deutsche Format gebracht.
                  </p>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-5 space-y-1.5">
                  <label htmlFor="absender-iban" className="block text-xs font-medium text-[var(--text-secondary)]">
                    Bankverbindung (IBAN)
                  </label>
                  <input
                    id="absender-iban"
                    type="text"
                    value={absender.iban}
                    onChange={(e) =>
                      setAbsender({
                        ...absender,
                        iban: formatIbanInput(e.target.value),
                      })
                    }
                    placeholder="Ihre IBAN"
                    className="input-field font-mono tabular-nums"
                  />
                  {ibanPruefung.meldung && (
                    <p
                      className={`text-xs ${
                        ibanPruefung.status === "gueltig"
                          ? "text-[var(--accent-text)]"
                          : ibanPruefung.status === "unvollstaendig"
                            ? "text-[var(--text-muted)]"
                            : "text-amber-700 dark:text-amber-300"
                      }`}
                    >
                      {ibanPruefung.meldung}
                    </p>
                  )}
                </div>
              </div>

              {sectionError?.section === "absender" && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                  {sectionError.text}
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={speichert}
                  className="btn-primary"
                >
                  <Save className="h-4 w-4" />
                  <span>{speichert ? "Speichert …" : istAktiverBestandBeispiel() ? "Im Beispiel speichern" : "Absenderdaten speichern"}</span>
                </button>
              </div>
            </form>
          )}

          {aktiveKategorie === "ki" && (
            <form onSubmit={handleEinstellungenSpeichern} className="space-y-5">
              <div className="border-b border-[var(--border-hairline)] pb-3">
                <h2 className="text-lg font-semibold">KI einrichten</h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Für Grundrisse, Anzeigen, Belege und Mietverträge. Sie geben jede Übermittlung einzeln frei.
                </p>
              </div>
              <fieldset disabled={speichert} className="min-w-0 space-y-5">
                <KiAuswahl einstellungen={einstellungen} entfernen={() => setPendingDelete({ kind: "api-key" })} />
                <div className="flex flex-wrap items-center gap-3">
                  <button type="submit" className="btn-primary">Auswahl speichern</button>
                  <span role="status" className="text-sm text-[var(--accent-text)]">{savedBadge.ki || savedBadge.ki_key}</span>
                </div>
                {sectionError?.section === "ki" && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{sectionError.text}</p>}
                <label className="block border-t border-[var(--border-hairline)] pt-4 text-sm">
                  Standard-Stichtag für neue Mietkonten
                  <input type="date" name="stichtag" required className="input-field mt-1 block max-w-56" defaultValue={einstellungen.stichtag_standard} />
                </label>
              </fieldset>
            </form>
          )}

          {aktiveKategorie === "csv" && (
            <section className="space-y-6">
              <div className="border-b border-[var(--border-hairline)] pb-3 min-h-[3.75rem] flex flex-col justify-center">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                  Bank-Importprofile
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Spaltenzuordnungen und Kontostrukturen werden beim CSV-Import
                  einmalig je Bankkonto gespeichert.
                </p>
              </div>

              {einstellungen.csv_profile.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">
                  Noch keine CSV-Profile gespeichert. Sie können beim ersten
                  Einlesen unter „Belege &amp; Import → Kontoauszug (CSV)“ ein Profil anlegen.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {einstellungen.csv_profile.map((profil) => {
                    const scopeLabel = formatScopeLabel(
                      profilScopes[profil.id],
                      objekte,
                      einheiten,
                    );
                    return (
                      <div
                        key={profil.id}
                        className="flex items-center justify-between gap-4 py-3.5 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-[var(--text-primary)]">
                              {profil.name}
                            </span>
                            <span className="rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                              {scopeLabel}
                            </span>
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                            Trennzeichen:{" "}
                            <code>
                              {profil.trennzeichen === "\t"
                                ? "\\t"
                                : profil.trennzeichen}
                            </code>{" "}
                            · Encoding: {profil.encoding} · Datum:{" "}
                            {profil.spalte_buchungstag} · Betrag:{" "}
                            {profil.spalte_betrag}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({
                              kind: "csv-profil",
                              id: profil.id,
                              name: profil.name,
                            })
                          }
                          className="btn-destructive-outline shrink-0 px-2.5 py-1.5 text-xs"
                          title="Profil löschen"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Löschen
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {aktiveKategorie === "datensicherung" && (
            <section className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3 min-h-[3.75rem]">
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                    Daten &amp; Sicherung
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Bestände verwalten, Beispielbestand ansehen und geprüfte
                    Sicherungen erstellen.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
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
                        ? "Datenordner geöffnet"
                        : "Getrennt"}
                  </span>
                  {savedBadge.datenordner && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                      <Check className="h-3.5 w-3.5 animate-save-pop" />
                      {savedBadge.datenordner}
                    </span>
                  )}
                </div>
              </div>

              {/* Bestände & Beispielbestand */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[var(--text-primary)]">
                    Lokale Bestände
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {!aktuellerIstBeispiel && (
                      <button
                        type="button"
                        onClick={() => void handleBeispielbestandAnsehen()}
                        disabled={speichert}
                        className="btn-secondary text-xs px-2.5 py-1.5"
                      >
                        <Wand2 className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                        Beispielbestand ansehen
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNeuerBestandOffen((prev) => !prev)}
                      disabled={speichert}
                      className="btn-secondary text-xs px-2.5 py-1.5"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Neuer Bestand
                    </button>
                  </div>
                </div>

                {neuerBestandOffen && (
                  <form
                    onSubmit={(e) => void handleNeuerBestandErstellen(e)}
                    className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 flex flex-col gap-3 @min-[32rem]:flex-row @min-[32rem]:items-end"
                  >
                    <div className="flex-1">
                      <label htmlFor="bestand-name" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                        Name des neuen Bestands
                      </label>
                      <input
                        id="bestand-name"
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
                        className="btn-secondary"
                      >
                        Anlegen &amp; öffnen
                      </button>
                    </div>
                  </form>
                )}

                {einstellungen.bekannte_bestaende &&
                  einstellungen.bekannte_bestaende.length > 0 && (
                    <div id="bestand-auswahl" tabIndex={-1} role="group" aria-label="Bestand auswählen"
                      className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                      {einstellungen.bekannte_bestaende.map((profil) => {
                        const istAktiv =
                          (status.datenordner ?? "").trim().toLowerCase() ===
                          profil.pfad.trim().toLowerCase();
                        return (
                          <div
                            key={profil.pfad}
                            className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                          >
                            <div className="min-w-0 flex-[1_1_16rem]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="break-all font-medium text-[var(--text-primary)]">
                                  {profil.name}
                                </span>
                                {istAktiv && (
                                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                                    Aktiv
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 break-all font-mono text-xs text-[var(--text-secondary)]">
                                {profil.pfad}
                              </div>
                            </div>
                            {!istAktiv && (
                              <button
                                type="button"
                                aria-label={"Wechseln zu " + profil.name}
                                onClick={() => handleBestandWechseln(profil.pfad)}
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
              </div>

              {/* Sicherungs-Aktionen */}
              <div className="border-t border-[var(--border-hairline)] pt-5 flex flex-col gap-3 @min-[32rem]:flex-row @min-[32rem]:items-center @min-[32rem]:justify-between">
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">
                    Daten sichern und prüfen
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Die vollständige Sicherung enthält auch Belege und Fotos. Zum Wiederherstellen entpacken Sie die ZIP-Datei in einen neuen, leeren Ordner. Öffnen Sie unten den Ordner mit „datenbank.sqlite“ und wählen Sie danach „Bestand prüfen“.
                  </p>
                </div>
                <ActionDropdown
                  variant="primary"
                  label="Sichern & Prüfen"
                  icon={<Archive className="h-4 w-4" />}
                  disabled={speichert || !status.verbunden}
                  items={[
                    {
                      id: "zip-backup",
                      label: "Vollständige Sicherung (ZIP)",
                      description:
                        "Datenbank mit Belegen, Fotos und Dokumenten sichern",
                      icon: <Archive className="h-4 w-4" />,
                      onSelect: () => void handleZipBackupExport(),
                    },
                    {
                      id: "db-sicherung",
                      label: "Datenbank sichern",
                      description:
                        "Nur die Datenbank kopieren und prüfen, ohne Belege und Fotos",
                      icon: <DatabaseBackup className="h-4 w-4" />,
                      onSelect: () => void handleSicherung(),
                    },
                    {
                      id: "bestand-pruefen",
                      label: "Bestand prüfen",
                      description:
                        "Datenbank und gespeicherte Dateien auf Fehler prüfen",
                      icon: <ShieldCheck className="h-4 w-4" />,
                      onSelect: () => void handleBestandPruefen(),
                    },
                  ]}
                />
              </div>

              {/* Notfallmappe (PDF) */}
              <div className="border-t border-[var(--border-hairline)] pt-5 flex flex-col gap-3 @min-[32rem]:flex-row @min-[32rem]:items-center @min-[32rem]:justify-between">
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">
                    Notfallmappe für Angehörige &amp; Verwalter
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Kompakte Bestandsübersicht mit Stammdaten, Objekten,
                    Mietverträgen, Darlehen und Zählern zum Ausdrucken oder als
                    PDF.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotfallmappeOffen(true)}
                  disabled={!status.verbunden}
                  className="btn-secondary shrink-0 text-xs"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Notfallmappe (PDF)
                </button>
              </div>

              {/* Bestehenden Ordner manuell öffnen */}
              <div className="border-t border-[var(--border-hairline)] pt-5 space-y-2">
                <label htmlFor="datenordner-pfad" className="block text-sm font-medium text-[var(--text-secondary)]">
                  Datenordner öffnen oder wechseln
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="datenordner-pfad"
                    type="text"
                    value={ordnerInput}
                    onChange={(e) => setOrdnerInput(e.target.value)}
                    className="input-field flex-1 min-w-[12rem] font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleOrdnerDialog}
                    className="btn-secondary shrink-0 text-xs"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Durchsuchen
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBestandWechseln(ordnerInput)}
                    disabled={speichert || !ordnerInput.trim()}
                    className="btn-secondary shrink-0 text-xs"
                  >
                    Öffnen
                  </button>
                </div>
              </div>

              {sectionError?.section === "datenordner" && (
                <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                  {sectionError.text}
                </div>
              )}

              {pruefErgebnis && (
                <div
                  className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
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
                    <strong>{pruefErgebnis.db_meldung}</strong> · Verknüpfte
                    Belege unverändert (SHA-256):{" "}
                    <strong>
                      {pruefErgebnis.belege_ok} / {pruefErgebnis.belege_gesamt}
                    </strong>
                    {typeof pruefErgebnis.medien_gesamt === "number" && (
                      <>
                        {" "}
                        · Akten-Medien:{" "}
                        <strong>
                          {pruefErgebnis.medien_ok ?? 0} /{" "}
                          {pruefErgebnis.medien_gesamt}
                        </strong>
                      </>
                    )}
                  </div>
                  {pruefErgebnis.fehlende_belege.length > 0 && (
                    <div className="font-mono break-all">
                      Fehlende Belege: {pruefErgebnis.fehlende_belege.join(", ")}
                    </div>
                  )}
                  {pruefErgebnis.geaenderte_belege.length > 0 && (
                    <div className="font-mono break-all">
                      Veränderte Belege:{" "}
                      {pruefErgebnis.geaenderte_belege.join(", ")}
                    </div>
                  )}
                  {(pruefErgebnis.fehlende_medien?.length ?? 0) > 0 && (
                    <div className="font-mono break-all">
                      Fehlende Medien:{" "}
                      {pruefErgebnis.fehlende_medien?.join(", ")}
                    </div>
                  )}
                  {(pruefErgebnis.geaenderte_medien?.length ?? 0) > 0 && (
                    <div className="font-mono break-all">
                      Veränderte Medien:{" "}
                      {pruefErgebnis.geaenderte_medien?.join(", ")}
                    </div>
                  )}
                </div>
              )}

              {zipErgebnis && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900 space-y-1 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                    {isTauriRuntime() ? "Vollständige Sicherung (ZIP) erstellt" : "Demo ohne gespeicherte ZIP-Datei"} ({zipErgebnis.anzahl_belege}{" "}
                    {zipErgebnis.anzahl_belege === 1 ? "Beleg" : "Belege"}
                    {typeof zipErgebnis.anzahl_medien === "number"
                      ? `, ${zipErgebnis.anzahl_medien} ${
                          zipErgebnis.anzahl_medien === 1 ? "Medium" : "Medien"
                        }`
                      : ""}
                    )
                  </div>
                  <div className="font-mono break-all">
                    {zipErgebnis.dateipfad}
                  </div>
                  <div className="tabular-nums">
                    Größe:{" "}
                    {Math.max(1, Math.round(zipErgebnis.groesse_bytes / 1024))}{" "}
                    KB
                  </div>
                </div>
              )}

              {sicherungErgebnis && (
                <div id="sicherung-ergebnis" role="status" className={sicherungErgebnis.integritaet_ok
                  ? "rounded-xl bg-[var(--accent-soft)] p-3.5 text-sm text-[var(--accent-text)]"
                  : "rounded-xl bg-amber-50 p-3.5 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"}>
                  <p className="font-semibold">
                    {sicherungErgebnis.integritaet_ok
                      ? isTauriRuntime() ? "Datenbank gesichert und geprüft." : "Die Browser-Demo hat die Sicherung nur simuliert. Es wurde keine Datei erstellt."
                      : "Prüfung fehlgeschlagen. Bitte die bisherige Sicherung aufbewahren."}
                  </p>
                  <div className="font-mono break-all">
                    {sicherungErgebnis.dateipfad}
                  </div>
                  <div className="tabular-nums">
                    Größe:{" "}
                    {Math.max(
                      1,
                      Math.round(sicherungErgebnis.groesse_bytes / 1024),
                    )}{" "}
                    KB
                  </div>
                </div>
              )}
            </section>
          )}

          {aktiveKategorie === "updates" && (
            <section className="space-y-6">
              <div className="border-b border-[var(--border-hairline)] pb-3 min-h-[3.75rem] flex flex-col justify-center">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                  Updates &amp; Info
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Versionsstand, Update-Prüfung und Lizenzhinweise.
                </p>
              </div>

              <div className="divide-y divide-[var(--border-hairline)]">
                <div className="pb-5 flex items-center justify-between gap-4 text-sm">
                  <span className="text-[var(--text-secondary)]">Version</span>
                  <span className="font-mono font-medium text-[var(--text-primary)]">
                    Enhed v{appVersion}
                  </span>
                </div>

                <div className="py-5 space-y-4">
                  <div className="flex flex-col gap-3 @min-[32rem]:flex-row @min-[32rem]:items-center @min-[32rem]:justify-between">
                    <div>
                      <div className="text-sm font-medium text-[var(--text-primary)]">
                        Automatische Update-Prüfung
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        Enhed prüft beim Start still auf neue Versionen und zeigt
                        nur bei verfügbarem Update einen Hinweis an.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleNachUpdatesSuchen()}
                      disabled={updatePrueft || updateInstalliert}
                      className="btn-secondary shrink-0 text-xs"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${updatePrueft ? "animate-spin" : ""}`}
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
                </div>

                <div className="pt-5 text-xs leading-relaxed text-[var(--text-muted)]">
                  Quelloffene Verwaltungssoftware für den privaten Eigenbetrieb (
                  <code className="text-[var(--text-secondary)]">
                    app.enhed.desktop
                  </code>
                  , MIT-Lizenz). Die Bereitstellung erfolgt unentgeltlich und
                  ohne Gewähr; steuerliche und mietrechtliche Prüfung liegt beim
                  Nutzer.
                </div>
              </div>
            </section>
          )}
            </>
          )}
            </div>
          </div>
        </div>
      </div>

      <NotfallmappeModal
        open={notfallmappeOffen}
        onClose={() => setNotfallmappeOffen(false)}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        title={
          pendingDelete?.kind === "api-key"
            ? "API-Schlüssel entfernen"
            : "Bank-Importprofil löschen"
        }
        message={
          pendingDelete?.kind === "api-key"
            ? "Hinterlegten API-Schlüssel wirklich aus dem Windows-Schlüsselbund entfernen?"
            : pendingDelete?.kind === "csv-profil"
              ? `Bank-Importprofil „${pendingDelete.name}“ wirklich löschen?`
              : ""
        }
        confirmLabel={
          pendingDelete?.kind === "api-key" ? "Entfernen" : "Löschen"
        }
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setPendingDelete(null);
        }}
        onConfirm={() => void executeDelete()}
      />
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}
