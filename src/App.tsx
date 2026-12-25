import { useEffect, useState } from "react";
import { FolderOpen, ShieldAlert } from "lucide-react";
import type {
  AbschlussTab,
  AppSeite,
  BelegeImportTab,
  DatenordnerStatus,
  Einstellungen,
} from "./types/domain";
import {
  bestand_neu_anlegen,
  datenordner_status,
  datenordner_waehlen_und_oeffnen,
  dialog_ordner_waehlen,
  einstellungen_laden,
  einstellungen_speichern,
} from "./lib/tauri";
import {
  type AppUpdateVerfuegbar,
  sucheNachUpdateLeise,
} from "./lib/updater";
import { syncAbsenderFromEinstellungen } from "./lib/absender";
import {
  istBeispielBestandPfad,
  setAktiverBestandPfad,
} from "./lib/bestandScope";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";
import { WindowTitlebar } from "./components/WindowTitlebar";
import { OnboardingWizard } from "./components/OnboardingWizard";
import { DashboardView } from "./components/DashboardView";
import { SettingsView } from "./components/SettingsView";
import { ObjekteView } from "./components/ObjekteView";
import { VertraegeView } from "./components/VertraegeView";
import { MietkontoView } from "./components/MietkontoView";
import { BelegeImportView } from "./components/BelegeImportView";
import { BuchungenView } from "./components/BuchungenView";
import { FinanzierungenView } from "./components/FinanzierungenView";
import { AbschlussView } from "./components/AbschlussView";

const SEITEN_TITEL: Record<AppSeite, string> = {
  dashboard: "Übersicht",
  objekte: "Objekte & Einheiten",
  vertraege: "Verträge",
  mietkonto: "Mietkonto",
  belege_import: "Belege & Import",
  buchungen: "Buchungen",
  finanzierungen: "Finanzierungen",
  abschluss: "Abschluss & Steuer",
  einstellungen: "Einstellungen",
};

export function App() {
  const [history, setHistory] = useState<AppSeite[]>(["dashboard"]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const aktiveSeite = history[historyIdx] ?? "dashboard";
  const [belegeImportTab, setBelegeImportTab] =
    useState<BelegeImportTab>("belege");
  const [abschlussTab, setAbschlussTab] = useState<AbschlussTab>("steuer");
  const [focusBuchungId, setFocusBuchungId] = useState<number | null>(null);
  const [focusVertragId, setFocusVertragId] = useState<number | null>(null);
  const [prefillVertragEinheitId, setPrefillVertragEinheitId] = useState<
    number | null
  >(null);
  const [focusMietkontoVertragId, setFocusMietkontoVertragId] = useState<
    number | null
  >(null);
  const [status, setStatus] = useState<DatenordnerStatus | null>(null);
  const [einstellungen, setEinstellungen] = useState<Einstellungen | null>(null);
  const [ladefehler, setLadefehler] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateVerfuegbar | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [wechselLaedt, setWechselLaedt] = useState(false);

  useEffect(() => {
    void initialisieren();
  }, []);

  async function initialisieren() {
    try {
      const [s, e] = await Promise.all([
        datenordner_status(),
        einstellungen_laden(),
      ]);
      setAktiverBestandPfad(s.datenordner);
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
    }
  }

  async function handleInstallUpdate() {
    if (!updateInfo) return;
    setUpdateBusy(true);
    setUpdateError(null);
    try {
      await updateInfo.installieren();
    } catch (err) {
      setUpdateError(
        err instanceof Error
          ? err.message
          : "Update konnte nicht installiert werden.",
      );
      setUpdateBusy(false);
    }
  }

  function setAktiveSeite(seite: AppSeite) {
    setHistory((prev) => {
      const current = prev[historyIdx];
      if (current === seite) return prev;
      const sliced = prev.slice(0, historyIdx + 1);
      const next = [...sliced, seite];
      setHistoryIdx(next.length - 1);
      return next;
    });
  }

  function navigate(seite: AppSeite, tab?: BelegeImportTab) {
    if (seite === "belege_import" && tab) {
      setBelegeImportTab(tab);
    }
    setAktiveSeite(seite);
  }

  function handleBack() {
    setHistoryIdx((idx) => Math.max(0, idx - 1));
  }

  function handleForward() {
    setHistoryIdx((idx) => Math.min(history.length - 1, idx + 1));
  }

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
    const pfad = await dialog_ordner_waehlen();
    if (!pfad) return;
    try {
      const neu = await datenordner_waehlen_und_oeffnen(pfad);
      const neueEinst = await einstellungen_laden();
      setAktiverBestandPfad(neu.datenordner);
      setStatus(neu);
      setEinstellungen(neueEinst);
      setAktiveSeite("dashboard");
    } catch (err) {
      setLadefehler(
        err instanceof Error
          ? err.message
          : "Datenordner konnte nicht geöffnet werden.",
      );
    }
  }

  if (status.schreibgeschuetzt) {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <WindowTitlebar title="Enhed" />
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          <div className="card max-w-xl p-7 space-y-5 border-amber-300 dark:border-amber-800">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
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
              <span className="font-mono break-all">{status.datenordner}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={handleAnderenOrdnerWaehlen}
              className="btn-secondary"
            >
              <FolderOpen className="h-4 w-4" />
              Anderen Datenordner wählen
            </button>
            <button
              type="button"
              onClick={() => void initialisieren()}
              className="btn-primary"
            >
              Status erneut prüfen
            </button>
          </div>
        </div>
      </div>
      </div>
    );
  }

  if (!status.verbunden || !status.datenordner) {
    return (
      <OnboardingWizard
        initialEinstellungen={einstellungen}
        onComplete={(neuerStatus, neueEinstellungen) => {
          setAktiverBestandPfad(neuerStatus.datenordner);
          setStatus(neuerStatus);
          setEinstellungen(neueEinstellungen);
          setAktiveSeite("dashboard");
        }}
      />
    );
  }

  async function handleZuEigenemBestandWechseln() {
    if (!einstellungen || wechselLaedt) return;
    setWechselLaedt(true);
    try {
      const bek = einstellungen.bekannte_bestaende ?? [];
      const vorhandenerEigener = bek.find(
        (b) => !istBeispielBestandPfad(b.pfad, bek),
      );
      const neu = vorhandenerEigener
        ? await datenordner_waehlen_und_oeffnen(vorhandenerEigener.pfad)
        : await bestand_neu_anlegen("Mein Bestand");
      const neueEinst = await einstellungen_laden();
      setAktiverBestandPfad(neu.datenordner);
      setStatus(neu);
      setEinstellungen(neueEinst);
      setAktiveSeite("dashboard");
    } catch (err) {
      setLadefehler(
        err instanceof Error
          ? err.message
          : "Wechsel in den eigenen Bestand fehlgeschlagen.",
      );
    } finally {
      setWechselLaedt(false);
    }
  }

  return (
    <Layout
      aktiveSeite={aktiveSeite}
      seitenTitel={SEITEN_TITEL[aktiveSeite]}
      onNavigate={(seite) => navigate(seite)}
      canGoBack={historyIdx > 0}
      canGoForward={historyIdx < history.length - 1}
      onBack={handleBack}
      onForward={handleForward}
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
        resetKey={`${aktiveSeite}:${status.datenordner ?? ""}`}
        quelle={aktiveSeite}
      >
        {aktiveSeite === "dashboard" && (
          <DashboardView
            onNavigate={navigate}
            onOpenMietkonto={(vertragId) => {
              setFocusMietkontoVertragId(vertragId);
              setAktiveSeite("mietkonto");
            }}
            onOpenVertrag={(vertragId) => {
              setFocusVertragId(vertragId);
              setAktiveSeite("vertraege");
            }}
          />
        )}
        {aktiveSeite === "objekte" && (
          <ObjekteView
            onOpenVertrag={(vertragId) => {
              setFocusVertragId(vertragId);
              setAktiveSeite("vertraege");
            }}
            onCreateVertragForEinheit={(einheitId) => {
              setPrefillVertragEinheitId(einheitId);
              setAktiveSeite("vertraege");
            }}
          />
        )}
        {aktiveSeite === "vertraege" && (
          <VertraegeView
            focusVertragId={focusVertragId}
            onFocusVertragHandled={() => setFocusVertragId(null)}
            prefillEinheitId={prefillVertragEinheitId}
            onPrefillEinheitHandled={() => setPrefillVertragEinheitId(null)}
            onOpenMietkonto={(vertragId) => {
              setFocusMietkontoVertragId(vertragId);
              setAktiveSeite("mietkonto");
            }}
          />
        )}
        {aktiveSeite === "mietkonto" && (
          <MietkontoView
            initialVertragId={focusMietkontoVertragId}
            onInitialVertragHandled={() => setFocusMietkontoVertragId(null)}
            onOpenSettings={() => setAktiveSeite("einstellungen")}
            onNavigateBankImport={() => navigate("belege_import", "bankimport")}
          />
        )}
        {aktiveSeite === "belege_import" && (
          <BelegeImportView
            activeTab={belegeImportTab}
            onTabChange={setBelegeImportTab}
          />
        )}
        {aktiveSeite === "buchungen" && (
          <BuchungenView
            focusBuchungId={focusBuchungId}
            onFocusBuchungHandled={() => setFocusBuchungId(null)}
          />
        )}
        {aktiveSeite === "finanzierungen" && <FinanzierungenView />}
        {aktiveSeite === "abschluss" && (
          <AbschlussView
            activeTab={abschlussTab}
            onTabChange={setAbschlussTab}
            onOpenBuchung={(id) => {
              setFocusBuchungId(id);
              setAktiveSeite("buchungen");
            }}
            onOpenFinanzierungen={() => setAktiveSeite("finanzierungen")}
          />
        )}
        {aktiveSeite === "einstellungen" && (
          <SettingsView
            status={status}
            onStatusChanged={(neuerStatus) => {
              setAktiverBestandPfad(neuerStatus.datenordner);
              setStatus(neuerStatus);
              void einstellungen_laden()
                .then((e) => setEinstellungen(e))
                .catch(() => {});
            }}
          />
        )}
      </ErrorBoundary>
    </Layout>
  );
}
