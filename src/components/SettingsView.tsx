import { useEffect, useRef, useState } from "react";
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
  KeyRound,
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
  getAbsenderVollerName,
  hasAbsenderDetails,
  loadEmailClientModus,
  loadVermieterAbsender,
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
import { istBeispielBestandPfad } from "../lib/bestandScope";
import { APP_FALLBACK_VERSION, getAppVersion } from "../lib/appVersion";
import {
  type ManuelleUpdatePruefung,
  sucheNachUpdateManuell,
} from "../lib/updater";
import { ConfirmDialog } from "./ConfirmDialog";
import { NotfallmappeModal } from "./NotfallmappeModal";
import { ActionDropdown, SegmentedControl, ToggleSwitch } from "./ui/ActionControls";
import { useAsyncState } from "../hooks/useAsyncState";

interface SettingsViewProps {
  auftrag?: "datenbank_sichern" | "bestand_waehlen";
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
  { id: "ki", label: "KI & Belege", icon: Sparkles },
  { id: "csv", label: "Bank-Importprofile", icon: Landmark },
  { id: "datensicherung", label: "Konto & Datensicherung", icon: Building2 },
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

export function SettingsView({ status, onStatusChanged, onStatusUnknown, auftrag, onHandled }: SettingsViewProps) {
  const { mode, resolved, setMode } = useTheme();
  const { fontSize, setFontSize } = useFontSize();
  const [aktiveKategorie, setAktiveKategorie] =
    useState<SettingsKategorie>("allgemein");

  const [emailClient, setEmailClient] = useState<EmailClientModus>(() =>
    loadEmailClientModus(),
  );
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

  useEffect(() => {
    void laden();
    void getAppVersion().then((v) => setAppVersion(v));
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
    const pfad = await dialog_ordner_waehlen();
    if (pfad) {
      setOrdnerInput(pfad);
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
      const text = err instanceof Error ? err.message : "Der Bestand konnte nicht geöffnet werden.";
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
    void bestandOeffnen(async () => {
      const leer = await bestand_neu_anlegen("Beispielbestand");
      return beispielbestand_laden(leer.datenordner);
    });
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
      markSaved("datenordner", isTauriRuntime() ? "Komplett-Backup gespeichert" : "Backup simuliert");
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

  return (
    <div className="w-full max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
          Einstellungen
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Darstellung, Vermieterdaten, KI-Zugang, Bankprofile und lokale
          Datensicherung.
        </p>
      </div>

      <div className="flex flex-col md:flex-row gap-6 lg:gap-10 items-start">
        {/* Linke Unter-Navigation */}
        <nav
          aria-label="Einstellungskategorien"
          className="w-full md:w-max md:min-w-[13rem] shrink-0 md:sticky md:top-6 flex flex-wrap md:flex-col gap-1 overflow-x-visible"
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
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm whitespace-nowrap transition-colors cursor-pointer ${
                  aktiv
                    ? "bg-[var(--bg-hover)] font-semibold text-[var(--text-primary)]"
                    : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    aktiv
                      ? "text-[var(--text-primary)]"
                      : "text-[var(--text-muted)]"
                  }`}
                />
                <span>{kat.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Rechter fokussierter Inhaltsbereich (ruhige Struktur mit Trennlinien statt Kasten-in-Kasten) */}
        <div className="@container flex-1 min-w-0 max-w-2xl w-full">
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
                  Erscheinungsbild, Lesbarkeit und bevorzugtes E-Mail-Programm.
                </p>
              </div>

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
              onSubmit={(e) => void handleAbsenderSpeichern(e)}
              className="space-y-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3 min-h-[3.75rem]">
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                    Vermieter &amp; Bank
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Werden für Zahlungserinnerungen, E-Mail-Entwürfe und DIN-5008-Briefe
                    verwendet.
                  </p>
                </div>
                {hasAbsenderDetails(absender) && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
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
                        : `Hinterlegt · ${getAbsenderVollerName(absender) || absender.iban}`}
                    </span>
                  </span>
                )}
              </div>

              <div className="space-y-5">
                <div className="grid gap-4 @min-[28rem]:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Vorname
                    </label>
                    <input
                      type="text"
                      value={absender.vorname ?? ""}
                      onChange={(e) =>
                        setAbsender({ ...absender, vorname: e.target.value })
                      }
                      placeholder="z. B. Elias"
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Nachname
                    </label>
                    <input
                      type="text"
                      value={absender.nachname ?? ""}
                      onChange={(e) =>
                        setAbsender({ ...absender, nachname: e.target.value })
                      }
                      placeholder="z. B. Zeiler"
                      className="input-field"
                    />
                  </div>
                </div>

                <div className="grid gap-4 @min-[28rem]:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Straße &amp; Hausnummer
                    </label>
                    <input
                      type="text"
                      value={absender.strasse}
                      onChange={(e) =>
                        setAbsender({ ...absender, strasse: e.target.value })
                      }
                      placeholder="Alpenweg 9"
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      PLZ &amp; Ort
                    </label>
                    <input
                      type="text"
                      value={absender.plz_ort}
                      onChange={(e) =>
                        setAbsender({ ...absender, plz_ort: e.target.value })
                      }
                      placeholder="87656 Germaringen"
                      className="input-field"
                    />
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-5 space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      E-Mail (optional für Rückfragen)
                    </label>
                    <input
                      type="email"
                      value={absender.email ?? ""}
                      onChange={(e) =>
                        setAbsender({ ...absender, email: e.target.value })
                      }
                      placeholder="z. B. vermietung@beispiel.de"
                      className="input-field"
                    />
                  </div>

                  <div className="grid gap-4 @min-[28rem]:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Festnetz
                      </label>
                      <input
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
                        placeholder="z. B. 08341 948210"
                        className="input-field tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                        Mobil / Handy
                      </label>
                      <input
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
                        placeholder="z. B. 0170 1234567"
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
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    Bankverbindung (IBAN)
                  </label>
                  <input
                    type="text"
                    value={absender.iban}
                    onChange={(e) =>
                      setAbsender({
                        ...absender,
                        iban: formatIbanInput(e.target.value),
                      })
                    }
                    placeholder="DE89 3704 0044 0532 0130 00"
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
          )}

          {aktiveKategorie === "ki" && (
            <form
              onSubmit={handleEinstellungenSpeichern}
              className="space-y-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3 min-h-[3.75rem]">
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                    KI &amp; Belege
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    OpenAI-kompatibler Endpunkt für optionale Beleg- und
                    Mietvertrags-Vorausfüllung.
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    einstellungen.hat_api_schluessel
                      ? "border-[var(--border-hairline)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {einstellungen.hat_api_schluessel
                    ? "Schlüssel im Schlüsselbund"
                    : "Kein API-Schlüssel"}
                </span>
              </div>

              <div className="grid gap-4 @min-[28rem]:grid-cols-2">
                <div className="@min-[28rem]:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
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
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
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
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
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
                    className="input-field tabular-nums"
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

              <div className="border-t border-[var(--border-hairline)] pt-5 space-y-2.5">
                <label className="block text-sm font-medium text-[var(--text-primary)]">
                  API-Schlüssel im Windows-Schlüsselbund hinterlegen / ersetzen
                </label>
                <p className="text-xs text-[var(--text-secondary)]">
                  Wird niemals im Klartext angezeigt und nie in JSON oder SQLite
                  abgelegt.
                </p>
                <div className="flex flex-col gap-2 @min-[32rem]:flex-row">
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
                    className="btn-primary shrink-0 text-xs"
                  >
                    {savedBadge.ki_key ? (
                      <>
                        <Check className="h-3.5 w-3.5 animate-save-pop" />
                        <span>{savedBadge.ki_key}</span>
                      </>
                    ) : (
                      <>
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>Im Schlüsselbund speichern</span>
                      </>
                    )}
                  </button>
                  {einstellungen.hat_api_schluessel && (
                    <button
                      type="button"
                      onClick={() => setPendingDelete({ kind: "api-key" })}
                      disabled={speichert}
                      className="btn-destructive-outline shrink-0 text-xs"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Entfernen
                    </button>
                  )}
                </div>
              </div>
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
                  Bankimport unter „Belege &amp; Import“ ein Profil anlegen.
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
                    Konto &amp; Datensicherung
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Bestände verwalten, Beispielbestand ansehen und geprüfte
                    Backups erstellen.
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
                      <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                        Name des neuen Bestands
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
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-[var(--text-primary)]">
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
                    Backup &amp; Integritätsprüfung
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Für einen Umzug auf einen anderen Computer wählen Sie das komplette ZIP-Archiv. Es enthält auch Belege und Fotos.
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
                      label: "Komplett-Backup als ZIP",
                      description:
                        "Datenbank inkl. aller verknüpften Belege & Akten-Medien exportieren",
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
                        "Datenbank und SHA-256-Prüfsummen aller Dateien verifizieren",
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
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Aktiver Speicherort oder bestehenden Datenordner verbinden
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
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
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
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
                    {isTauriRuntime() ? "Komplett-Backup (ZIP) erstellt" : "Demo ohne gespeicherte ZIP-Datei"} ({zipErgebnis.anzahl_belege}{" "}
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
}
