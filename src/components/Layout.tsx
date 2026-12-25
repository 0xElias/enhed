import { useState } from "react";
import {
  ArrowDownToLine,
  Building2,
  Calculator,
  FileCheck2,
  Landmark,
  LayoutDashboard,
  ListOrdered,
  Loader2,
  ReceiptText,
  Settings,
  Wallet,
} from "lucide-react";
import type { AppSeite, DatenordnerStatus } from "../types/domain";
import type { AppUpdateVerfuegbar } from "../lib/updater";
import { WindowTitlebar } from "./WindowTitlebar";

interface LayoutProps {
  aktiveSeite: AppSeite;
  seitenTitel: string;
  onNavigate: (seite: AppSeite) => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onBack?: () => void;
  onForward?: () => void;
  status: DatenordnerStatus;
  fullHeight?: boolean;
  istBeispielBestand?: boolean;
  onZuEigenemBestandWechseln?: () => void;
  wechselLaedt?: boolean;
  updateInfo?: AppUpdateVerfuegbar | null;
  updateBusy?: boolean;
  updateError?: string | null;
  onInstallUpdate?: () => void;
  children: React.ReactNode;
}

interface NavItem {
  id: AppSeite;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Übersicht", icon: LayoutDashboard },
  { id: "objekte", label: "Objekte & Einheiten", icon: Building2 },
  { id: "vertraege", label: "Verträge", icon: FileCheck2 },
  { id: "mietkonto", label: "Mietkonto", icon: Wallet },
  { id: "belege_import", label: "Belege & Import", icon: ReceiptText },
  { id: "buchungen", label: "Buchungen", icon: ListOrdered },
  { id: "finanzierungen", label: "Finanzierungen", icon: Landmark },
];

const ABSCHLUSS_NAV_ITEMS: NavItem[] = [
  { id: "abschluss", label: "Abschluss & Steuer", icon: Calculator },
];

export function Layout({
  aktiveSeite,
  seitenTitel,
  onNavigate,
  canGoBack = false,
  canGoForward = false,
  onBack,
  onForward,
  status,
  fullHeight = false,
  istBeispielBestand = false,
  onZuEigenemBestandWechseln,
  wechselLaedt = false,
  updateInfo,
  updateBusy = false,
  updateError,
  onInstallUpdate,
  children,
}: LayoutProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const settingsAktiv = aktiveSeite === "einstellungen";

  return (
    <div className="print-shell flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="print:hidden">
        <WindowTitlebar
          title={seitenTitel}
          showNavControls
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          onBack={onBack}
          onForward={onForward}
          istBeispielBestand={istBeispielBestand && !status.schreibgeschuetzt}
          onZuEigenemBestandWechseln={onZuEigenemBestandWechseln}
          wechselLaedt={wechselLaedt}
        />
      </div>

      <div className="print-shell flex flex-1 min-h-0 overflow-hidden">
        {!sidebarCollapsed && (
          <aside className="print:hidden flex w-56 shrink-0 flex-col overflow-x-hidden border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
            <div className="px-5 pt-4 pb-3">
              <div className="text-xl font-bold tracking-[-0.035em] text-[var(--text-primary)] leading-none">
                Enhed
              </div>
            </div>

            <nav
              className="flex-1 space-y-1 overflow-y-auto px-2.5 py-1"
              aria-label="Hauptnavigation"
            >
              {PRIMARY_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const aktiv = aktiveSeite === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
                      aktiv
                        ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                        : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        aktiv
                          ? "text-[var(--accent-text)]"
                          : "text-[var(--text-muted)]"
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}

              <div
                aria-hidden="true"
                className="my-2 border-t border-[var(--border-hairline)]"
              />

              {ABSCHLUSS_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const aktiv = aktiveSeite === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
                      aktiv
                        ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                        : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        aktiv
                          ? "text-[var(--accent-text)]"
                          : "text-[var(--text-muted)]"
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {updateInfo?.verfuegbar && (
              <div className="mx-2.5 mb-2.5 rounded-xl border border-[var(--accent)]/35 bg-[var(--accent-soft)] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--accent-text)]">
                  <span>Update v{updateInfo.version} verfügbar</span>
                </div>
                {updateError && (
                  <p className="text-xs text-rose-700 dark:text-rose-300 leading-snug">
                    {updateError}
                  </p>
                )}
                <button
                  type="button"
                  onClick={onInstallUpdate}
                  disabled={updateBusy}
                  className="btn-primary w-full py-1.5 px-2.5 text-xs"
                >
                  {updateBusy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Wird installiert …
                    </>
                  ) : (
                    <>
                      <ArrowDownToLine className="h-3.5 w-3.5" />
                      Update jetzt installieren
                    </>
                  )}
                </button>
              </div>
            )}

            <div className="border-t border-[var(--border-hairline)] px-2.5 py-2.5">
              <button
                type="button"
                onClick={() => onNavigate("einstellungen")}
                className={`flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
                  settingsAktiv
                    ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]"
                    : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Settings
                  className={`h-4 w-4 shrink-0 ${
                    settingsAktiv
                      ? "text-[var(--accent-text)]"
                      : "text-[var(--text-muted)]"
                  }`}
                />
                <span>Einstellungen</span>
              </button>
            </div>
          </aside>
        )}

        <main
          className={
            fullHeight
              ? "print-main flex-1 min-w-0 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden bg-[var(--bg-canvas)]"
              : "print-main flex-1 min-w-0 overflow-y-auto bg-[var(--bg-canvas)]"
          }
        >
          {status.schreibgeschuetzt && (
            <div className="border-b border-amber-300 bg-amber-50 px-7 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              <strong>Schreibgeschützter Modus:</strong>{" "}
              {status.fehler ??
                "Die Datenbank stammt aus einer neueren Enhed-Version. Bitte installieren Sie das aktuelle Update, bevor Sie Änderungen vornehmen."}
            </div>
          )}
          <div
            className={
              fullHeight
                ? "w-full flex-1 min-h-0 flex flex-col px-7 py-6"
                : "w-full px-7 py-6"
            }
          >
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
