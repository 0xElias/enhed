import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Minus,
  PanelLeft,
  Search,
  Square,
  X,
} from "lucide-react";
import { isTauriRuntime } from "../lib/tauri";

export interface WindowTitlebarProps {
  title?: string;
  showNavControls?: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onBack?: () => void;
  onForward?: () => void;
  onOpenSearch?: () => void;
  istBeispielBestand?: boolean;
  onZuEigenemBestandWechseln?: () => void;
  wechselLaedt?: boolean;
}

export function WindowTitlebar({
  title,
  showNavControls = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  canGoBack = false,
  canGoForward = false,
  onBack,
  onForward,
  onOpenSearch,
  istBeispielBestand = false,
  onZuEigenemBestandWechseln,
  wechselLaedt = false,
}: WindowTitlebarProps) {
  const inTauri = isTauriRuntime();
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!inTauri) return;
    let active = true;
    const win = getCurrentWindow();

    void win
      .isMaximized()
      .then((val) => {
        if (active) setIsMaximized(val);
      })
      .catch(() => {});

    const unlistenPromise = win.onResized(() => {
      void win
        .isMaximized()
        .then((val) => {
          if (active) setIsMaximized(val);
        })
        .catch(() => {});
    });

    return () => {
      active = false;
      void unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [inTauri]);

  function handleMinimize() {
    if (!inTauri) return;
    void getCurrentWindow().minimize().catch(() => {});
  }

  function handleToggleMaximize() {
    if (!inTauri) return;
    void getCurrentWindow().toggleMaximize().catch(() => {});
  }

  function handleClose() {
    if (!inTauri) return;
    void getCurrentWindow().close().catch(() => {});
  }

  return (
    <header className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] select-none">
      {/* Linke Steuerung (Seitenleiste & Verlauf) */}
      <div className="flex items-center gap-0.5 px-2 shrink-0">
        {showNavControls && (
          <>
            {onToggleSidebar && (
              <button
                type="button"
                onClick={onToggleSidebar}
                aria-label={
                  sidebarCollapsed
                    ? "Seitenleiste einblenden"
                    : "Seitenleiste ausblenden"
                }
                title={
                  sidebarCollapsed
                    ? "Seitenleiste einblenden (Strg+B)"
                    : "Seitenleiste ausblenden (Strg+B)"
                }
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            )}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                disabled={!canGoBack}
                aria-label="Zurück"
                title="Zurück (Alt+←)"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
            {onForward && (
              <button
                type="button"
                onClick={onForward}
                disabled={!canGoForward}
                aria-label="Vorwärts"
                title="Vorwärts (Alt+→)"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
          </>
        )}
      </div>

      {/* Mittlerer Ziehbereich + dezenter Kontext-Titel */}
      <div
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
        className="flex-1 h-full flex items-center justify-center px-3 min-w-0"
      >
        {title && (
          <span
            data-tauri-drag-region
            className="truncate text-xs font-medium text-[var(--text-muted)]"
          >
            {title}
          </span>
        )}
      </div>

      {/* Rechter Bereich: Schnellsuche, Beispielbestand-Hinweis & Fenstersteuerung */}
      <div className="flex h-full items-center shrink-0">
        {onOpenSearch && (
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Schnellsuche öffnen (Strg+K)"
            title="Schnellsuche & Aktionen (Strg+K)"
            className="mr-2 inline-flex h-7 items-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 px-2.5 text-xs text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] transition-colors"
          >
            <Search className="h-3 w-3 shrink-0" />
            <span>Suchen & Aktionen</span>
            <kbd className="hidden sm:inline-block rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1 font-mono text-xs leading-4 text-[var(--text-muted)]">
              Strg+K
            </kbd>
          </button>
        )}

        {istBeispielBestand && (
          <div className="flex items-center gap-2 pr-2.5 text-xs">
            <span className="hidden sm:inline text-[var(--text-muted)]">
              Beispielbestand
            </span>
            {onZuEigenemBestandWechseln && (
              <button
                type="button"
                onClick={onZuEigenemBestandWechseln}
                disabled={wechselLaedt}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors disabled:opacity-55"
              >
                {wechselLaedt ? "Wechselt …" : "In eigenen Bestand wechseln"}
              </button>
            )}
          </div>
        )}

        {inTauri && (
          <div className="flex h-full items-center">
            <button
              type="button"
              onClick={handleMinimize}
              aria-label="Minimieren"
              title="Minimieren"
              className="flex h-full w-11 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleMaximize}
              aria-label={isMaximized ? "Wiederherstellen" : "Maximieren"}
              title={isMaximized ? "Wiederherstellen" : "Maximieren"}
              className="flex h-full w-11 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
            >
              {isMaximized ? (
                <Copy className="h-3 w-3 -scale-x-100" />
              ) : (
                <Square className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Schließen"
              title="Schließen"
              className="flex h-full w-11 items-center justify-center text-[var(--text-secondary)] hover:bg-rose-600 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
