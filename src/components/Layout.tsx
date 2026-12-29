import { useEffect, useState } from "react";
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
  onNavigate: (seite: AppSeite) => void;
  onPreload?: (seite: AppSeite) => void;
  onOpenSearch?: () => void;
  settingsOpen?: boolean;
  onOpenSettings?: () => void;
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

const NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Übersicht", icon: LayoutDashboard },
  { id: "objekte", label: "Objekte & Einheiten", icon: Building2 },
  { id: "vertraege", label: "Verträge", icon: FileCheck2 },
  { id: "mietkonto", label: "Mietkonto", icon: Wallet },
  { id: "belege_import", label: "Belege & Import", icon: ReceiptText },
  { id: "buchungen", label: "Buchungen", icon: ListOrdered },
  { id: "finanzierungen", label: "Finanzierungen", icon: Landmark },
  { id: "abschluss", label: "Abschluss & Steuer", icon: Calculator },
];

export function Layout({
  aktiveSeite,
  onNavigate,
  onPreload,
  onOpenSearch,
  settingsOpen = false,
  onOpenSettings,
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
  const settings: NavItem = { id: "einstellungen", label: "Einstellungen", icon: Settings };
  const seitenTitel = NAV_ITEMS.find(item => item.id === aktiveSeite)?.label ?? settings.label;

  function navButton({ id, label, icon: Icon }: NavItem) {
    return (
      <button
        key={id}
        type="button"
        aria-current={aktiveSeite === id ? "page" : undefined}
        onMouseEnter={() => onPreload?.(id)}
        onFocus={() => onPreload?.(id)}
        onClick={() => onNavigate(id)}
        className="nav-item"
      >
        <Icon className="h-[1.125rem] w-[1.125rem] shrink-0" />
        {label}
      </button>
    );
  }

  useEffect(() => {
    function handleGlobalNavShortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        if (e.key.toLowerCase() === "b") {
          e.preventDefault();
          setSidebarCollapsed((prev) => !prev);
          return;
        }
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const target = e.target as HTMLElement | null;
        const isEditable =
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement ||
          Boolean(target?.isContentEditable);
        if (isEditable) return;

        if (e.key === "ArrowLeft" && canGoBack && onBack) {
          e.preventDefault();
          onBack();
        } else if (e.key === "ArrowRight" && canGoForward && onForward) {
          e.preventDefault();
          onForward();
        }
      }
    }

    window.addEventListener("keydown", handleGlobalNavShortcuts);
    return () =>
      window.removeEventListener("keydown", handleGlobalNavShortcuts);
  }, [canGoBack, canGoForward, onBack, onForward]);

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
          onOpenSearch={onOpenSearch}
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
              {NAV_ITEMS.map(navButton)}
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
                aria-current={settingsOpen || aktiveSeite === "einstellungen" ? "page" : undefined}
                onMouseEnter={() => onPreload?.("einstellungen")}
                onFocus={() => onPreload?.("einstellungen")}
                onClick={() => (onOpenSettings ? onOpenSettings() : onNavigate("einstellungen"))}
                className="nav-item"
              >
                <settings.icon className="h-[1.125rem] w-[1.125rem] shrink-0" />
                {settings.label}
              </button>
            </div>
          </aside>
        )}

        <main
          key={aktiveSeite}
          aria-label={seitenTitel}
          className={
            fullHeight
              ? "print-main flex-1 min-w-0 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden [scrollbar-gutter:stable] bg-[var(--bg-canvas)]"
              : "print-main flex-1 min-w-0 overflow-y-auto [scrollbar-gutter:stable] bg-[var(--bg-canvas)]"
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
