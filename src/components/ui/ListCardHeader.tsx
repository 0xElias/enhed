import type { ReactNode } from "react";

export type ListCardHeaderBreakpoint = "md" | "lg" | "xl" | "2xl" | "3xl";

export interface ListCardHeaderProps {
  /** Linke Spalte: Titel, Badges und Metadaten (bricht nur innerhalb von minmax(0,1fr) um). */
  children: ReactNode;
  /** Rechte Spalte: Aktions-Buttons oder Kennzahlen (fixiert auf gemeinsamer vertikaler Achse). */
  actions?: ReactNode;
  /**
   * Container-Breite, unterhalb der alle Geschwisterkarten einer Liste synchron
   * in eine dedizierte Action-Zeile wechseln. Standard: "2xl" (42rem).
   */
  stackBelow?: ListCardHeaderBreakpoint;
  /** Zusätzliche Klassen für das innere Grid-Element. */
  className?: string;
  /** Zusätzliche Klassen für die linke Inhaltsspalte. */
  contentClassName?: string;
  /** Zusätzliche Klassen für die rechte Action-Spalte. */
  actionsClassName?: string;
}

const GRID_BREAKPOINT_CLASS: Record<ListCardHeaderBreakpoint, string> = {
  md: "@md:grid-cols-[minmax(0,1fr)_auto]",
  lg: "@lg:grid-cols-[minmax(0,1fr)_auto]",
  xl: "@xl:grid-cols-[minmax(0,1fr)_auto]",
  "2xl": "@2xl:grid-cols-[minmax(0,1fr)_auto]",
  "3xl": "@3xl:grid-cols-[minmax(0,1fr)_auto]",
};

const ACTIONS_BREAKPOINT_CLASS: Record<ListCardHeaderBreakpoint, string> = {
  md: "@md:justify-self-end @md:flex-nowrap @md:whitespace-nowrap",
  lg: "@lg:justify-self-end @lg:flex-nowrap @lg:whitespace-nowrap",
  xl: "@xl:justify-self-end @xl:flex-nowrap @xl:whitespace-nowrap",
  "2xl": "@2xl:justify-self-end @2xl:flex-nowrap @2xl:whitespace-nowrap",
  "3xl": "@3xl:justify-self-end @3xl:flex-nowrap @3xl:whitespace-nowrap",
};

/**
 * Deterministischer 2-Spalten-Kopf für Listen-Karten.
 * Verhindert inhaltsabhängiges Springen der Action-Leiste zwischen Geschwisterkarten:
 * Die rechte Spalte bleibt auf derselben vertikalen Achse fixiert und wechselt über
 * CSS Container Queries (@container) für alle Karten synchron in eine eigene Action-Zeile.
 */
export function ListCardHeader({
  children,
  actions,
  stackBelow = "2xl",
  className = "",
  contentClassName = "",
  actionsClassName = "",
}: ListCardHeaderProps) {
  const hasActions =
    actions !== undefined && actions !== null && actions !== false;

  return (
    <div className="@container w-full">
      <div
        className={`grid grid-cols-1 items-start gap-x-4 gap-y-3 ${
          hasActions ? GRID_BREAKPOINT_CLASS[stackBelow] : ""
        } ${className}`.trim()}
      >
        <div className={`min-w-0 ${contentClassName}`.trim()}>{children}</div>

        {hasActions && (
          <div
            className={`flex flex-wrap items-center gap-1.5 shrink-0 justify-self-start ${ACTIONS_BREAKPOINT_CLASS[stackBelow]} ${actionsClassName}`.trim()}
          >
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
