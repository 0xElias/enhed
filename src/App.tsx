import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowDownToLine,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import type {
  AbschlussTab,
  AppSeite,
  BelegeImportTab,
  DatenordnerStatus,
  Einstellungen,
} from "./types/domain";
import {
  datenordner_status,
  datenordner_waehlen_und_oeffnen,
  dialog_ordner_waehlen,
  einstellungen_laden,
  einstellungen_speichern,
} from "./lib/tauri";
import {
  type AppUpdateVerfuegbar,
  sucheNachUpdateLeise,
  sucheNachUpdateManuell,
  type UpdateFortschritt,
} from "./lib/updater";
import { syncAbsenderFromEinstellungen } from "./lib/absender";
import { useAutoDialogFocus } from "./hooks/useDialogFocus";
import {
  istBeispielBestandPfad,
  setAktiverBestandPfad,
} from "./lib/bestandScope";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";
import { WindowTitlebar } from "./components/WindowTitlebar";
import { DashboardView } from "./components/DashboardView";
import type { CommandPaletteAction } from "./components/CommandPalette";

function lazyView<K extends string, T extends React.ComponentType<any>>(
  name: K, load: () => Promise<Record<K, T>>,
) {
  const preload = () => load().then(module => ({ default: module[name] }));
  return Object.assign(lazy(preload), { preload });
}

const LazyOnboardingWizard = lazyView("OnboardingWizard", () => import("./components/OnboardingWizard"));
const LazyObjekteView = lazyView("ObjekteView", () => import("./components/ObjekteView"));
const LazyVertraegeView = lazyView("VertraegeView", () => import("./components/VertraegeView"));
const LazyMietkontoView = lazyView("MietkontoView", () => import("./components/MietkontoView"));
const LazyBelegeImportView = lazyView("BelegeImportView", () => import("./components/BelegeImportView"));
const LazyBuchungenView = lazyView("BuchungenView", () => import("./components/BuchungenView"));
const LazyFinanzierungenView = lazyView("FinanzierungenView", () => import("./components/FinanzierungenView"));
const LazyAbschlussView = lazyView("AbschlussView", () => import("./components/AbschlussView"));
const LazySettingsView = lazyView("SettingsView", () => import("./components/SettingsView"));
const LazyCommandPalette = lazyView("CommandPalette", () => import("./components/CommandPalette"));
const LazyNotfallmappeModal = lazyView("NotfallmappeModal", () => import("./components/NotfallmappeModal"));

const views = {
  objekte: LazyObjekteView,
  vertraege: LazyVertraegeView,
  mietkonto: LazyMietkontoView,
  belege_import: LazyBelegeImportView,
  buchungen: LazyBuchungenView,
  finanzierungen: LazyFinanzierungenView,
  abschluss: LazyAbschlussView,
  einstellungen: LazySettingsView,
};

function preloadSeite(seite: AppSeite) {
  if (seite !== "dashboard") void views[seite].preload().catch(() => {});
}

function preloadAllLazyViews() {
  for (const view of [...Object.values(views), LazyCommandPalette]) {
    void view.preload().catch(() => {});
  }
}

type Ziel = CommandPaletteAction | { kind: "bestand_waehlen" | "zip_sichern" }
  | { kind: "akte" | "vertrag_fuer_einheit"; einheitId: number };
const zielSeite = {
  neue_einheit: "objekte", akte: "objekte", zip_sichern: "einstellungen",
  neue_buchung: "buchungen", open_buchung: "buchungen",
  beleg_erfassen: "belege_import", bank_csv_import: "belege_import", open_beleg: "belege_import",
  neuer_vertrag: "vertraege", vertrag_fuer_einheit: "vertraege", open_vertrag: "vertraege",
  neues_objekt: "objekte", open_objekt: "objekte", open_einheit: "objekte",
  open_mietkonto: "mietkonto", open_darlehen: "finanzierungen",
  stapel_ablesung: "abschluss", steuer_anlage_v: "abschluss", nk_abrechnung: "abschluss", open_zaehler: "abschluss",
  bestand_waehlen: "einstellungen", datenbank_sichern: "einstellungen", einstellungen: "einstellungen",
} satisfies Record<Exclude<Ziel["kind"], "notfallmappe">, AppSeite>;

export function App() {
  useAutoDialogFocus();
  const [history, setHistory] = useState<AppSeite[]>(["dashboard"]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const aktiveSeite = history[historyIdx] ?? "dashboard";
  const [belegeImportTab, setBelegeImportTab] =
    useState<BelegeImportTab>("belege");
  const [abschlussTab, setAbschlussTab] = useState<AbschlussTab>("steuer");

  // Genau ein noch nicht ausgeführter Auftrag, auch bei schnellen Seitenwechseln.
  const [ziel, setZiel] = useState<Ziel | null>(null);
  const erledigt = useCallback(() => setZiel(null), []);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [notfallmappeOpen, setNotfallmappeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsAuftrag, setSettingsAuftrag] = useState<
    "datenbank_sichern" | "bestand_waehlen" | "zip_sichern" | undefined
  >(undefined);

  const [status, setStatus] = useState<DatenordnerStatus | null>(null);
  const [einstellungen, setEinstellungen] = useState<Einstellungen | null>(
    null,
  );
  const [ladefehler, setLadefehler] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateVerfuegbar | null>(
    null,
  );
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateProgress, setUpdateProgress] =
    useState<UpdateFortschritt | null>(null);
  const [lockUpdateChecking, setLockUpdateChecking] = useState(false);
  const [lockUpdateStatus, setLockUpdateStatus] = useState<
    "idle" | "aktuell" | "fehler"
  >("idle");
  const [lockUpdateHinweis, setLockUpdateHinweis] = useState<string | null>(
    null,
  );
  const lockCheckSeqRef = useRef(0);
  const initBusyRef = useRef(false);
  const folderDialogBusyRef = useRef(false);
  const [einrichtungOffen, setEinrichtungOffen] = useState(false);
  const [wechselLaedt, setWechselLaedt] = useState(false);

  const pruefeUpdateImSperrbildschirm = useCallback(async () => {
    const seq = ++lockCheckSeqRef.current;
    setLockUpdateChecking(true);
    setLockUpdateHinweis(null);
    setLockUpdateStatus("idle");
    const res = await sucheNachUpdateManuell();
    if (seq !== lockCheckSeqRef.current) return;
    setLockUpdateChecking(false);
    if (res.status === "verfuegbar") {
      setUpdateInfo(res.update);
      setLockUpdateStatus("idle");
      setLockUpdateHinweis(null);
    } else if (res.status === "aktuell") {
      setLockUpdateStatus("aktuell");
      setLockUpdateHinweis(
        "Noch kein passendes Update veröffentlicht gefunden. Falls die Datenbank auf einem anderen Rechner aktualisiert wurde, bitte Release prüfen oder später erneut suchen.",
      );
    } else {
      setLockUpdateStatus("fehler");
      setLockUpdateHinweis(res.meldung);
    }
  }, []);

  useEffect(() => {
    void initialisieren();
  }, []);

  // Preload aller Lazy-View-Chunks direkt nach dem ersten Mount im Leerlauf
  useEffect(() => {
    if (!status?.verbunden || status.schreibgeschuetzt) return;
    const win = window as Window & {
      requestIdleCallback?: (
        cb: () => void,
        opts?: { timeout: number },
      ) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === "function") {
      const idleId = win.requestIdleCallback(() => preloadAllLazyViews(), {
        timeout: 400,
      });
      return () => win.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(() => preloadAllLazyViews(), 50);
    return () => window.clearTimeout(timer);
  }, [status?.verbunden, status?.schreibgeschuetzt]);

  // Globaler Ctrl+K / Cmd+K Shortcut für die Command Palette
  useEffect(() => {
    if (einrichtungOffen || !status?.verbunden || status.schreibgeschuetzt) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        if (!commandPaletteOpen && document.querySelector('[aria-modal="true"]')) return;
        setCommandPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [status?.verbunden, status?.schreibgeschuetzt, commandPaletteOpen, einrichtungOffen]);

  useEffect(() => {
    if (!status?.schreibgeschuetzt) {
      lockCheckSeqRef.current += 1;
      setLockUpdateChecking(false);
      return;
    }
    if (updateInfo?.verfuegbar) return;
    void pruefeUpdateImSperrbildschirm();
    return () => {
      lockCheckSeqRef.current += 1;
    };
  }, [
    status?.schreibgeschuetzt,
    updateInfo?.verfuegbar,
    pruefeUpdateImSperrbildschirm,
  ]);

  async function initialisieren() {
    if (initBusyRef.current) return;
    initBusyRef.current = true;
    try {
      const [s, e] = await Promise.all([
        datenordner_status(),
        einstellungen_laden(),
      ]);
      setAktiverBestandPfad(s.datenordner, e.bekannte_bestaende);
      setStatus(s);
      const synced = syncAbsenderFromEinstellungen(e);
      if (synced.needsUpload) {
        const migrated = await einstellungen_speichern({
          ...e,
          vermieter_absender: synced.absender,
        });
        setEinstellungen(migrated);
      } else {
        setEinstellungen(e);
      }
      // Still nach einem neuen GitHub Release suchen; bei Offline/Fehler bleibt Start ungestört
      void sucheNachUpdateLeise().then((info) => {
        if (info?.verfuegbar) {
          setUpdateInfo(info);
        }
      });
    } catch (err) {
      setLadefehler(
        err instanceof Error
          ? err.message
          : "Anwendungsstatus konnte nicht geladen werden.",
      );
    } finally {
      initBusyRef.current = false;
    }
  }

  async function handleInstallUpdate() {
    if (!updateInfo || updateBusy) return;
    setUpdateBusy(true);
    setUpdateError(null);
    setUpdateProgress({ phase: "laedt", prozent: null });
    try {
      await updateInfo.installieren((fortschritt) =>
        setUpdateProgress(fortschritt),
      );
    } catch (err) {
      setUpdateError(
        err instanceof Error
          ? err.message
          : "Update konnte nicht installiert werden.",
      );
      setUpdateBusy(false);
      setUpdateProgress(null);
    }
  }

  function setAktiveSeite(seite: AppSeite) {
    erledigt();
    if (aktiveSeite === seite) return;
    setHistory([...history.slice(0, historyIdx + 1), seite]);
    setHistoryIdx(historyIdx + 1);
  }

  function navigate(seite: AppSeite, tab?: BelegeImportTab) {
    if (seite === "belege_import" && tab) setBelegeImportTab(tab);
    setAktiveSeite(seite);
  }

  function handleCommandAction(action: Ziel) {
    const { kind } = action;
    if (kind === "notfallmappe") {
      setNotfallmappeOpen(true);
      return;
    }
    if (
      kind === "einstellungen" ||
      kind === "datenbank_sichern" ||
      kind === "bestand_waehlen" ||
      kind === "zip_sichern"
    ) {
      setSettingsAuftrag(kind === "einstellungen" ? undefined : kind);
      setSettingsOpen(true);
      return;
    }
    const seite = zielSeite[kind];
    if (seite === "belege_import") setBelegeImportTab(kind === "bank_csv_import" ? "bankimport" : "belege");
    if (seite === "abschluss") setAbschlussTab(kind === "steuer_anlage_v" ? "steuer" : kind === "nk_abrechnung" ? "nk" : "zaehler");
    setAktiveSeite(seite);
    setZiel(action);
  }

  const onOpenBuchung = (buchungId: number) => handleCommandAction({ kind: "open_buchung", buchungId });
  const onOpenVertrag = (vertragId: number) => handleCommandAction({ kind: "open_vertrag", vertragId });
  const onOpenMietkonto = (vertragId: number) => handleCommandAction({ kind: "open_mietkonto", vertragId });

  if (ladefehler) {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <WindowTitlebar title="Enhed" />
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="card max-w-lg p-6 space-y-3">
            <h1 className="text-lg font-semibold text-rose-700 dark:text-rose-400">
              Startfehler in Enhed
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">{ladefehler}</p>
            <button
              type="button"
              onClick={() => {
                setLadefehler(null);
                void initialisieren();
              }}
              className="btn-primary"
            >
              Erneut versuchen
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!status || !einstellungen) {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <WindowTitlebar title="Enhed" />
        <div className="flex flex-1 items-center justify-center text-sm text-[var(--text-muted)]">
          Enhed wird geladen…
        </div>
      </div>
    );
  }

  async function handleAnderenOrdnerWaehlen() {
    if (updateBusy || folderDialogBusyRef.current) return;
    folderDialogBusyRef.current = true;
    try {
      const pfad = await dialog_ordner_waehlen();
      if (!pfad) return;
      const neu = await datenordner_waehlen_und_oeffnen(pfad);
      const neueEinst = await einstellungen_laden();
      setAktiverBestandPfad(neu.datenordner, neueEinst.bekannte_bestaende);
      if (neu.verbunden) syncAbsenderFromEinstellungen(neueEinst);
      setStatus(neu);
      setEinstellungen(neueEinst);
      setAktiveSeite("dashboard");
    } catch (err) {
      setLadefehler(
        err instanceof Error
          ? err.message
          : "Datenordner konnte nicht geöffnet werden.",
      );
    } finally {
      folderDialogBusyRef.current = false;
    }
  }

  if (status.schreibgeschuetzt) {
    const updateButtonLabel = updateBusy
      ? updateProgress?.phase === "installiert"
        ? "Wird installiert …"
        : updateProgress?.prozent !== null &&
            updateProgress?.prozent !== undefined
          ? `Lädt herunter (${updateProgress.prozent} %) …`
          : "Lädt Update herunter …"
      : updateInfo?.verfuegbar
        ? `Auf v${updateInfo.version} aktualisieren`
        : "";

    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <WindowTitlebar title="Enhed" />
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          <div className="card w-full max-w-xl p-7 space-y-5 border-amber-300 dark:border-amber-800">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-semibold text-[var(--text-primary)]">
                  Schreibgeschützter Startabbruch
                </h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Die Datenbank im gewählten Datenordner wurde mit einer neueren
                  Enhed-Version erstellt (Schema v{status.schema_version}). Um
                  Datenverlust auszuschließen, wird sie nicht verändert.
                </p>
              </div>
            </div>

            {status.fehler && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200">
                {status.fehler}
              </div>
            )}

            {status.datenordner && (
              <div className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">
                  Datenordner:{" "}
                </span>
                <span className="font-mono break-all">
                  {status.datenordner}
                </span>
              </div>
            )}

            {/* Direkte Update-Funktion */}
            {updateInfo?.verfuegbar ? (
              <div className="rounded-xl border border-[var(--accent)]/35 bg-[var(--accent-soft)] p-4 space-y-3">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[var(--accent-text)] tabular-nums">
                    Update v{updateInfo.version} verfügbar
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Aktualisieren Sie Enhed direkt hier, um die Datenbank im
                    Schema v{status.schema_version} wieder normal zu öffnen.
                  </p>
                </div>

                {updateBusy && (
                  <div className="space-y-1.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                        style={{
                          width: `${updateProgress?.prozent ?? 35}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {updateError && (
                  <p className="text-xs text-rose-700 dark:text-rose-300 leading-snug">
                    {updateError}
                  </p>
                )}

                <div>
                  <button
                    type="button"
                    onClick={() => void handleInstallUpdate()}
                    disabled={updateBusy}
                    className="btn-primary tabular-nums"
                  >
                    {updateBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowDownToLine className="h-4 w-4" />
                    )}
                    {updateButtonLabel}
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                {lockUpdateChecking ? (
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-muted)] shrink-0" />
                    <span>
                      Suche im Hintergrund nach einer neueren Enhed-Version …
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="font-medium text-[var(--text-primary)]">
                      {lockUpdateStatus === "fehler"
                        ? "Update-Prüfung derzeit nicht möglich"
                        : "Kein neueres Update gefunden"}
                    </div>
                    {lockUpdateHinweis && (
                      <p className="leading-relaxed text-[var(--text-secondary)]">
                        {lockUpdateHinweis}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void handleAnderenOrdnerWaehlen()}
                disabled={updateBusy}
                className="btn-secondary"
              >
                <FolderOpen className="h-4 w-4" />
                Anderen Datenordner wählen
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {!updateInfo?.verfuegbar && (
                  <button
                    type="button"
                    onClick={() => void pruefeUpdateImSperrbildschirm()}
                    disabled={lockUpdateChecking || updateBusy}
                    className="btn-secondary"
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${
                        lockUpdateChecking ? "animate-spin" : ""
                      }`}
                    />
                    Nach Update suchen
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void initialisieren()}
                  disabled={updateBusy}
                  className={
                    updateInfo?.verfuegbar ? "btn-secondary" : "btn-primary"
                  }
                >
                  Status erneut prüfen
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function zeigeBestand(neu: DatenordnerStatus, einstellungen: Einstellungen) {
    erledigt();
    setEinrichtungOffen(false);
    setAktiverBestandPfad(neu.datenordner, einstellungen.bekannte_bestaende);
    if (neu.verbunden) syncAbsenderFromEinstellungen(einstellungen);
    setStatus(neu);
    setEinstellungen(einstellungen);
    setHistory(["dashboard"]);
    setHistoryIdx(0);
    setBelegeImportTab("belege");
    setAbschlussTab("steuer");
  }

  if (einrichtungOffen || !status.verbunden || !status.datenordner) {
    return (
      <Suspense fallback={null}>
        <LazyOnboardingWizard
          initialEinstellungen={einstellungen}
          beispielPfad={einrichtungOffen ? status.datenordner : null}
          onComplete={zeigeBestand}
        />
      </Suspense>
    );
  }

  async function handleZuEigenemBestandWechseln() {
    if (!einstellungen || wechselLaedt) return;
    setWechselLaedt(true);
    try {
      const bek = einstellungen.bekannte_bestaende ?? [];
      const eigene = bek.filter(b => !istBeispielBestandPfad(b.pfad, bek));
      if (eigene.length > 1) return handleCommandAction({ kind: "bestand_waehlen" });
      if (!eigene.length) return setEinrichtungOffen(true);
      const neu = await datenordner_waehlen_und_oeffnen(eigene[0].pfad);
      zeigeBestand(neu, await einstellungen_laden());
    } catch (err) {
      setLadefehler(err instanceof Error ? err.message : typeof err === "string"
        ? err : "Der Wechsel ist fehlgeschlagen. Prüfen Sie den Datenordner.");
    } finally {
      setWechselLaedt(false);
    }
  }

  return (
    <>
      <Layout
        aktiveSeite={aktiveSeite}
        onNavigate={navigate}
        onPreload={preloadSeite}
        onOpenSearch={() => setCommandPaletteOpen(true)}
        settingsOpen={settingsOpen}
        onOpenSettings={() => {
          setSettingsAuftrag(undefined);
          setSettingsOpen(true);
        }}
        canGoBack={historyIdx > 0}
        canGoForward={historyIdx < history.length - 1}
        onBack={() => { erledigt(); setHistoryIdx(historyIdx - 1); }}
        onForward={() => { erledigt(); setHistoryIdx(historyIdx + 1); }}
        status={status}
        fullHeight={aktiveSeite === "mietkonto"}
        istBeispielBestand={istBeispielBestandPfad(
          status.datenordner,
          einstellungen.bekannte_bestaende,
        )}
        onZuEigenemBestandWechseln={() => void handleZuEigenemBestandWechseln()}
        wechselLaedt={wechselLaedt}
        updateInfo={updateInfo}
        updateBusy={updateBusy}
        updateError={updateError}
        onInstallUpdate={() => void handleInstallUpdate()}
      >
        <ErrorBoundary
          key={status.datenordner}
          resetKey={`${aktiveSeite}:${status.datenordner ?? ""}`}
          quelle={aktiveSeite}
        >
          <Suspense fallback={null}>
            {aktiveSeite === "dashboard" && (
              <DashboardView
                onEinrichten={() => setEinrichtungOffen(true)}
                beispiel={istBeispielBestandPfad(status.datenordner, einstellungen.bekannte_bestaende)}
                onCreateEinheit={objektId => handleCommandAction({ kind: "neue_einheit", objektId })}
                onCreateVertrag={einheitId => handleCommandAction({ kind: "vertrag_fuer_einheit", einheitId })}
                onOpenAkte={einheitId => handleCommandAction({ kind: "akte", einheitId })}
                onBackup={() => handleCommandAction({ kind: "zip_sichern" })}
                onNavigate={navigate}
                onNavigateAbschluss={(tab) => {
                  setAbschlussTab(tab);
                  setAktiveSeite("abschluss");
                }}
                onOpenObjekt={(objektId) => handleCommandAction({ kind: "open_objekt", objektId })}
                onCreateObjekt={() => handleCommandAction({ kind: "neues_objekt" })}
                onOpenDarlehen={(darlehenId) => handleCommandAction({ kind: "open_darlehen", darlehenId })}
                onOpenBuchung={onOpenBuchung}
                onOpenMietkonto={onOpenMietkonto}
                onOpenVertrag={onOpenVertrag}
              />
            )}
            {aktiveSeite === "objekte" && (
              <LazyObjekteView
                neueEinheit={ziel?.kind === "neue_einheit" ? ziel.objektId : undefined}
                akte={ziel?.kind === "akte" ? ziel.einheitId : undefined}
                fokus={ziel?.kind === "open_objekt" ? "objekt-" + ziel.objektId :
                  ziel?.kind === "open_einheit" ? "einheit-" + ziel.einheitId : null}
                neuesObjekt={ziel?.kind === "neues_objekt"}
                onHandled={erledigt}
                onOpenVertrag={onOpenVertrag}
                onCreateVertragForEinheit={(einheitId) => handleCommandAction({ kind: "vertrag_fuer_einheit", einheitId })}
              />
            )}
            {aktiveSeite === "vertraege" && (
              <LazyVertraegeView
                focusVertragId={ziel?.kind === "open_vertrag" ? ziel.vertragId : null}
                onFocusVertragHandled={erledigt}
                prefillEinheitId={ziel?.kind === "vertrag_fuer_einheit" ? ziel.einheitId : null}
                onPrefillEinheitHandled={erledigt}
                openNewVertragRequest={ziel?.kind === "neuer_vertrag"}
                onOpenNewVertragHandled={erledigt}
                onOpenMietkonto={onOpenMietkonto}
              />
            )}
            {aktiveSeite === "mietkonto" && (
              <LazyMietkontoView
                initialVertragId={ziel?.kind === "open_mietkonto" ? ziel.vertragId : null}
                onInitialVertragHandled={erledigt}
                onOpenSettings={() => {
                  setSettingsAuftrag(undefined);
                  setSettingsOpen(true);
                }}
                onNavigateBankImport={() => navigate("belege_import", "bankimport")}
              />
            )}
            {aktiveSeite === "belege_import" && (
              <LazyBelegeImportView
                activeTab={belegeImportTab}
                onTabChange={(tab) => { erledigt(); setBelegeImportTab(tab); }}
                focusBelegId={ziel?.kind === "open_beleg" ? ziel.belegId : null}
                onFocusBelegHandled={erledigt}
              />
            )}
            {aktiveSeite === "buchungen" && (
              <LazyBuchungenView
                focusBuchungId={ziel?.kind === "open_buchung" ? ziel.buchungId : null}
                onFocusBuchungHandled={erledigt}
                openNewBuchungRequest={ziel?.kind === "neue_buchung"}
                onOpenNewBuchungHandled={erledigt}
              />
            )}
            {aktiveSeite === "finanzierungen" && (
              <LazyFinanzierungenView
                focusDarlehenId={ziel?.kind === "open_darlehen" ? ziel.darlehenId : null}
                onHandled={erledigt}
              />
            )}
            {aktiveSeite === "abschluss" && (
              <LazyAbschlussView
                activeTab={abschlussTab}
                onTabChange={(tab) => { erledigt(); setAbschlussTab(tab); }}
                focusZaehlerId={ziel?.kind === "open_zaehler" ? ziel.zaehlerId : null}
                openStapelRequest={ziel?.kind === "stapel_ablesung"}
                onHandled={erledigt}
                onOpenBuchung={onOpenBuchung}
                onOpenFinanzierungen={() => setAktiveSeite("finanzierungen")}
              />
            )}
          </Suspense>
        </ErrorBoundary>
      </Layout>

      {settingsOpen && (
        <Suspense fallback={null}>
          <LazySettingsView
            open
            onClose={() => {
              setSettingsOpen(false);
              setSettingsAuftrag(undefined);
            }}
            status={status}
            auftrag={settingsAuftrag}
            onHandled={() => setSettingsAuftrag(undefined)}
            onStatusUnknown={setLadefehler}
            onStatusChanged={async (neu) => {
              try {
                setSettingsOpen(false);
                setSettingsAuftrag(undefined);
                zeigeBestand(neu, await einstellungen_laden());
              } catch {
                setLadefehler("Der Bestand wurde geöffnet, aber die Einstellungen konnten nicht geladen werden.");
              }
            }}
          />
        </Suspense>
      )}

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <LazyCommandPalette
            open
            onClose={() => setCommandPaletteOpen(false)}
            onAction={handleCommandAction}
          />
        </Suspense>
      )}

      {notfallmappeOpen && (
        <Suspense fallback={null}>
          <LazyNotfallmappeModal
            open
            onClose={() => setNotfallmappeOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
