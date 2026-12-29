import type { Vorschlag } from "../lib/tauri";
import { KiFormular } from "./KiFormular";
import { useFocusTarget } from "../hooks/useFocusTarget";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  Edit3,
  FolderOpen,
  Plus,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type {
  Einheit,
  EinheitInput,
  EinheitPerson,
  EnergieausweisTyp,
  Medium,
  Mietkondition,
  Nutzungsart,
  Objekt,
  ObjektInput,
  Vertrag,
} from "../types/domain";
import {
  formatCent,
  formatCentInput,
  formatDatum,
  formatWohnflaeche,
  formatZimmerzahl,
  getHeuteIso,
  getStandardStichtag,
  parseWohnflaecheToHundertstel,
  parseZimmerzahlToZehntel,
} from "../lib/format";
import {
  berechneBelegungsSegmente,
  diffDaysInclusive,
  getZeitraumFenster,
  type BelegungsSegment,
  type ZeitstrahlFenster,
  type ZeitstrahlPreset,
} from "../lib/belegung";
import { findeNachfolgeVertrag } from "../lib/vertragsStatus";
import {
  einheit_loeschen,
  einheit_person_loeschen,
  einheit_person_speichern,
  einheit_personen_liste,
  einheit_speichern,
  einheiten_liste,
  medien_auflisten,
  mietkonditionen_nach_vertrag,
  objekt_loeschen,
  objekt_speichern,
  objekte_liste,
  vertraege_liste,
} from "../lib/tauri";
import { ConfirmDialog } from "./ConfirmDialog";
import { InseratModal } from "./InseratModal";
import { MedienAkte } from "./MedienAkte";
import { useEscapeKey } from "../lib/useEscapeKey";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { SegmentedControl } from "./ui/ActionControls";
import { ListCardHeader } from "./ui/ListCardHeader";

export interface ObjekteViewProps {
  fokus?: string | null;
  neuesObjekt?: boolean;
  neueEinheit?: number;
  akte?: number;
  onHandled?: () => void;
  onOpenVertrag?: (vertragId: number) => void;
  onCreateVertragForEinheit?: (einheitId: number) => void;
}

type ObjekteTab = "belegung" | "verwalten";

const LEERSTAND_MUSTER_STYLE: React.CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(-45deg, var(--bg-surface), var(--bg-surface) 5px, var(--border-hairline) 5px, var(--border-hairline) 9px)",
};

const LETZTER_MONAT_SCHRAFFUR_STYLE: React.CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(-45deg, transparent 0px, transparent 5px, color-mix(in srgb, var(--accent-fg) 22%, transparent) 5px, color-mix(in srgb, var(--accent-fg) 22%, transparent) 9px)",
};

const VERWALTEN_GRID_COLS =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_6.5rem] @[72rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_6.5rem_13rem_22rem] items-center gap-x-3 gap-y-2";

const PRESET_OPTIONEN: { id: ZeitstrahlPreset; label: string }[] = [
  { id: "pm12", label: "± 12 Monate" },
  { id: "jahr", label: "Aktuelles Jahr" },
  { id: "3jahre", label: "3 Jahre" },
];

interface TooltipState {
  segment: BelegungsSegment;
  einheitBezeichnung: string;
  anchorX: number;
  rectTop: number;
  rectBottom: number;
}

function getAktiverVertrag(
  einheitId: number,
  vertraege: Vertrag[],
  heuteIso: string,
): Vertrag | null {
  return (
    vertraege.find(
      (v) =>
        v.einheit_id === einheitId &&
        v.vertragsbeginn <= heuteIso &&
        (!v.vertragsende || v.vertragsende >= heuteIso),
    ) ?? null
  );
}

function formatLueckenZeitraum(seg: BelegungsSegment): string {
  if (seg.echtStartIso && seg.echtEndeIso) {
    const tageLabel =
      seg.gesamtTage !== null
        ? ` (${seg.gesamtTage} ${seg.gesamtTage === 1 ? "Tag" : "Tage"})`
        : "";
    return `${formatDatum(seg.echtStartIso)} – ${formatDatum(seg.echtEndeIso)}${tageLabel}`;
  }
  if (seg.echtStartIso) {
    return `ab ${formatDatum(seg.echtStartIso)} (offen)`;
  }
  if (seg.echtEndeIso) {
    return `bis ${formatDatum(seg.echtEndeIso)}`;
  }
  return `${formatDatum(seg.sichtbarStartIso)} – ${formatDatum(seg.sichtbarEndeIso)}`;
}

function getSegmentStatusLabel(seg: BelegungsSegment): string {
  if (seg.typ === "gekuendigt") return "Vertragsende geplant";
  if (seg.typ === "vermietet") {
    if (seg.istHistorisch) return "Beendet";
    if (seg.istKuenftig) return "Künftiger Vertrag";
    return "Laufend vermietet";
  }
  if (seg.typ === "eigennutzung") return "Eigennutzung";
  return seg.echtStartIso && seg.echtEndeIso ? "Übergabepuffer" : "Leerstand";
}

function BelegungsTooltip({
  state,
  heuteIso,
  hatKlickAktion,
  alleVertraege,
}: {
  state: TooltipState;
  heuteIso: string;
  hatKlickAktion: boolean;
  alleVertraege: Vertrag[];
}) {
  const { segment, einheitBezeichnung, anchorX, rectTop, rectBottom } = state;
  const nachfolger =
    segment.typ === "gekuendigt" && segment.vertrag
      ? findeNachfolgeVertrag(segment.vertrag, alleVertraege)
      : null;
  const tooltipWidth = 296;
  const padding = 12;
  const viewportWidth =
    typeof window !== "undefined" ? window.innerWidth : 1280;
  const clampedLeft = Math.max(
    padding,
    Math.min(anchorX - tooltipWidth / 2, viewportWidth - tooltipWidth - padding),
  );
  const zeigeUnten = rectTop < 185;
  const top = zeigeUnten ? rectBottom + 10 : rectTop - 10;

  const restTageBisEnde =
    segment.typ === "gekuendigt" && segment.vertrag?.vertragsende
      ? diffDaysInclusive(heuteIso, segment.vertrag.vertragsende) - 1
      : null;

  const hatGeplanteNachfolge = segment.typ === "gekuendigt" && nachfolger !== null;
  const badgeClass = hatGeplanteNachfolge
    ? "bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent)]/30"
    : segment.typ === "gekuendigt"
      ? "bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/75 dark:text-amber-200 dark:border-amber-700/70"
      : segment.typ === "vermietet"
        ? segment.istHistorisch
          ? "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-strong)]"
          : "bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent)]/30"
        : segment.typ === "eigennutzung"
          ? "bg-sky-50 text-sky-900 border-sky-200 dark:bg-sky-950/70 dark:text-sky-200 dark:border-sky-800/70"
          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-strong)]";

  const content = (
    <div
      role="tooltip"
      className="fixed z-50 pointer-events-none rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 shadow-lg text-xs text-[var(--text-secondary)]"
      style={{
        width: `${tooltipWidth}px`,
        left: `${clampedLeft}px`,
        top: `${top}px`,
        transform: zeigeUnten ? undefined : "translateY(-100%)",
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-[var(--text-primary)] text-[13px] leading-snug truncate">
            {segment.vertrag
              ? segment.vertrag.mietername
              : segment.typ === "eigennutzung"
                ? "Eigennutzung"
                : "Leerstand / Puffer"}
          </div>
          <div className="text-xs text-[var(--text-muted)] truncate">
            {einheitBezeichnung}
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${badgeClass}`}
        >
          {hatGeplanteNachfolge
            ? "Übergang geplant"
            : getSegmentStatusLabel(segment)}
        </span>
      </div>

      <div className="mt-2 pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[var(--text-muted)]">Zeitraum</span>
          <span className="font-medium text-[var(--text-primary)] tabular-nums text-right">
            {segment.vertrag
              ? `${formatDatum(segment.vertrag.vertragsbeginn)} – ${
                  segment.vertrag.vertragsende
                    ? formatDatum(segment.vertrag.vertragsende)
                    : "unbefristet"
                }`
              : formatLueckenZeitraum(segment)}
          </span>
        </div>

        {restTageBisEnde !== null && (
          <div
            className={`flex items-baseline justify-between gap-2 ${
              hatGeplanteNachfolge
                ? "text-[var(--text-secondary)]"
                : "text-amber-900 dark:text-amber-200"
            }`}
          >
            <span>Verbleibend</span>
            <span
              className={`font-semibold tabular-nums ${
                hatGeplanteNachfolge ? "text-[var(--text-primary)]" : ""
              }`}
            >
              {restTageBisEnde === 0
                ? "Endet heute"
                : restTageBisEnde === 1
                  ? "noch 1 Tag"
                  : `noch ${restTageBisEnde} Tage`}
            </span>
          </div>
        )}

        {segment.typ === "gekuendigt" && segment.vertrag && (
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[var(--text-muted)]">Nachfolge</span>
            {nachfolger ? (
              <span className="font-medium text-[var(--accent-text)] text-right tabular-nums">
                Hinterlegt ({nachfolger.mietername}, ab{" "}
                {formatDatum(nachfolger.vertragsbeginn)})
              </span>
            ) : (
              <span className="font-semibold text-amber-800 dark:text-amber-200">
                Nachmieter gesucht
              </span>
            )}
          </div>
        )}

        {segment.vertrag ? (
          segment.kondition && segment.warmmieteCent !== null ? (
            <div className="pt-1 border-t border-[var(--border-hairline)] space-y-0.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[var(--text-muted)]">Warmmiete</span>
                <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatCent(segment.warmmieteCent)} / Monat
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 text-xs text-[var(--text-muted)] tabular-nums">
                <span>
                  Kalt {formatCent(segment.kondition.kaltmiete_cent)} + NK{" "}
                  {formatCent(segment.kondition.nk_vorauszahlung_cent)}
                </span>
                <span>ab {formatDatum(segment.kondition.gueltig_ab)}</span>
              </div>
            </div>
          ) : (
            <div className="pt-1 border-t border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
              Keine Mietkondition hinterlegt
            </div>
          )
        ) : (
          <div className="text-xs text-[var(--text-muted)]">
            {segment.typ === "eigennutzung"
              ? "Ohne laufenden Mietvertrag (selbst genutzt)."
              : segment.echtStartIso && segment.echtEndeIso
                ? "Übergabe- oder Sanierungsfenster zwischen zwei Verträgen."
                : "Kein aktiver Mietvertrag in diesem Abschnitt."}
          </div>
        )}
      </div>

      {segment.vertrag && hatKlickAktion ? (
        <div className="mt-2 pt-1.5 border-t border-[var(--border-hairline)] text-xs font-medium text-[var(--accent-text)]">
          Klicken zum Öffnen des Vertrags
        </div>
      ) : segment.typ === "leerstand" && (
        <div className="mt-2 pt-1.5 border-t border-[var(--border-hairline)] text-xs font-medium text-[var(--accent-text)]">
          Klicken, um direkt einen Vertrag anzulegen
        </div>
      )}
    </div>
  );

  if (typeof document === "undefined") return content;
  return createPortal(content, document.body);
}

interface BelegungsZeitstrahlProps {
  einheiten: Einheit[];
  vertraege: Vertrag[];
  konditionenByVertrag: Record<number, Mietkondition[]>;
  fenster: ZeitstrahlFenster;
  heuteIso: string;
  onOpenVertrag?: (vertragId: number) => void;
  onCreateVertragForEinheit?: (einheitId: number) => void;
  onHoverSegment: (tooltip: TooltipState | null) => void;
}

function BelegungsZeitstrahl({
  einheiten,
  vertraege,
  konditionenByVertrag,
  fenster,
  heuteIso,
  onOpenVertrag,
  onCreateVertragForEinheit,
  onHoverSegment,
}: BelegungsZeitstrahlProps) {
  const zeilen = useMemo(
    () =>
      einheiten.map((einheit) => ({
        einheit,
        segmente: berechneBelegungsSegmente(
          einheit,
          vertraege,
          konditionenByVertrag,
          fenster,
          heuteIso,
        ),
      })),
    [einheiten, vertraege, konditionenByVertrag, fenster, heuteIso],
  );

  // Auf schmalen Skalen nur Quartalsanfänge beschriften, alle Monatsgrenzen bleiben erhalten.
  const zwischenMonate = fenster.preset === "jahr" ? ""
    : fenster.preset === "pm12" ? "hidden @[52rem]:block" : "hidden @[76rem]:block";

  function openTooltipFromEvent(
    seg: BelegungsSegment,
    einheitBezeichnung: string,
    target: HTMLElement,
    clientX?: number,
  ) {
    const rect = target.getBoundingClientRect();
    const visibleLeft = Math.max(rect.left, 16);
    const visibleRight = Math.min(rect.right, window.innerWidth - 16);
    const fallbackCenter = (visibleLeft + visibleRight) / 2;
    const anchorX =
      clientX !== undefined && clientX >= rect.left && clientX <= rect.right
        ? clientX
        : fallbackCenter;
    onHoverSegment({
      segment: seg,
      einheitBezeichnung,
      anchorX,
      rectTop: rect.top,
      rectBottom: rect.bottom,
    });
  }

  return (
    <div className="bg-[var(--bg-surface)]">
      {/* Zeitstrahl-Raster über volle Breite */}
      <div className="overflow-x-auto">
        <div className="@container min-w-[35rem] w-full">
          {/* Skalen-Kopf */}
          <div className="flex border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
            <div className="w-40 @[44rem]:w-60 shrink-0 border-r border-[var(--border-hairline)] px-4 py-2 flex flex-col justify-end">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Einheit
              </span>
            </div>

            <div className="relative flex-1">
              {/* Jahreszeile */}
              <div className="relative h-6 border-b border-[var(--border-hairline)]">
                {fenster.jahre.map((j, idx) => (
                    <div
                      key={j.jahr}
                      title={String(j.jahr)}
                      className="@container absolute inset-y-0 flex items-center"
                      style={{
                        left: `${j.leftPercent}%`,
                        width: `${j.widthPercent}%`,
                      }}
                    >
                      {idx > 0 && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-0 bottom-0 w-px bg-[var(--bg-hover)]"
                        />
                      )}
                      <span className="hidden @[2.5rem]:block px-1 text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                        {j.jahr}
                      </span>
                    </div>
                ))}
              </div>

              {/* Monatszeile */}
              <div className="@container relative h-6 bg-[var(--bg-surface)]">
                {fenster.monate.map((m, idx) => (
                    <div
                      key={m.key}
                      title={`${m.kurzLabel} ${m.jahr}`}
                      className={`absolute inset-y-0 flex items-center justify-center first:justify-start last-of-type:justify-end ${
                        m.istAktuellerMonat ? "bg-[var(--bg-hover)]" : ""
                      }`}
                      style={{
                        left: `${m.leftPercent}%`,
                        width: `${m.widthPercent}%`,
                      }}
                    >
                      {idx > 0 && (
                        <span
                          aria-hidden="true"
                          className={`absolute left-0 top-0 bottom-0 w-px ${
                            m.monat === 1 ? "bg-[var(--bg-hover)]" : "bg-[var(--bg-subtle)]"
                          }`}
                        />
                      )}
                      <span
                        className={`relative z-10 shrink-0 text-xs select-none ${m.monat % 3 === 1 ? "" : zwischenMonate} ${
                          m.istAktuellerMonat
                            ? "font-semibold text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {m.kurzLabel}
                      </span>
                    </div>
                ))}

                {/* Heute-Marker-Punkt am unteren Rand der Monatsskala */}
                {fenster.heutePercent !== null && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 z-20"
                    style={{ left: `${fenster.heutePercent}%` }}
                  >
                    <span className="absolute left-0 bottom-0 h-2 w-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-[var(--text-primary)] ring-2 ring-[var(--bg-surface)]" />
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Zeilen pro Einheit */}
          <div className="divide-y divide-[var(--border-hairline)]">
            {zeilen.map(({ einheit, segmente }) => (
              <div key={einheit.id} className="flex items-stretch hover:bg-[var(--bg-subtle)]/40">
                {/* Einheitsinfo links */}
                <div className="w-40 @[44rem]:w-60 shrink-0 border-r border-[var(--border-hairline)] px-4 py-2.5 flex flex-col justify-center min-w-0">
                  <div
                    className="text-[13px] font-medium text-[var(--text-primary)] truncate"
                    title={einheit.bezeichnung}
                  >
                    {einheit.bezeichnung}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] tabular-nums">
                    {formatWohnflaeche(einheit.wohnflaeche_hundertstel)}
                  </div>
                </div>

                {/* Horizontaler Zeitstrahl rechts */}
                <div className="relative flex-1 h-12">
                  {/* Dezente Monats-/Jahrestrenner im Hintergrund */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                  >
                    {fenster.monate.map((m, idx) =>
                      idx > 0 ? (
                        <span
                          key={m.key}
                          className={`absolute top-0 bottom-0 w-px ${
                            m.monat === 1
                              ? "bg-[var(--bg-hover)]"
                              : "bg-[var(--bg-subtle)]"
                          }`}
                          style={{ left: `${m.leftPercent}%` }}
                        />
                      ) : null,
                    )}
                  </div>

                  {/* Belegungssegmente */}
                  {segmente.map((seg) => {
                    const radiusClass = `${
                      seg.fortgesetztLinks ? "rounded-l-none" : "rounded-l-md"
                    } ${
                      seg.fortgesetztRechts ? "rounded-r-none" : "rounded-r-md"
                    }`;

                    const isVertrag = seg.vertrag !== null;
                    const isLeerstandKlickbar =
                      seg.typ === "leerstand" && Boolean(onCreateVertragForEinheit);

                    let barClass = "";
                    let barStyle: React.CSSProperties | undefined;
                    let textLabel = "";
                    let schraffurBreiteProzent: number | null = null;

                    if (seg.typ === "gekuendigt" && seg.vertrag) {
                      const nachfolger = findeNachfolgeVertrag(
                        seg.vertrag,
                        vertraege,
                      );
                      textLabel = `${seg.vertrag.mietername} · bis ${formatDatum(seg.vertrag.vertragsende)}`;
                      if (nachfolger) {
                        barClass =
                          "relative bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] border border-black/10 dark:border-white/15";
                        const endeIso = seg.vertrag.vertragsende;
                        if (endeIso && seg.sichtbareTage > 0) {
                          const letzterMonatStartIso = `${endeIso.slice(0, 7)}-01`;
                          const von =
                            letzterMonatStartIso > seg.sichtbarStartIso
                              ? letzterMonatStartIso
                              : seg.sichtbarStartIso;
                          const bis =
                            endeIso < seg.sichtbarEndeIso
                              ? endeIso
                              : seg.sichtbarEndeIso;
                          if (von <= bis) {
                            const tage = diffDaysInclusive(von, bis);
                            schraffurBreiteProzent = Math.min(
                              100,
                              Math.max(4, (tage / seg.sichtbareTage) * 100),
                            );
                          }
                        }
                      } else {
                        barClass =
                          "bg-amber-100 hover:bg-amber-200/75 text-amber-950 border border-amber-400 dark:bg-amber-950/65 dark:hover:bg-amber-900/70 dark:text-amber-200 dark:border-amber-700/80";
                      }
                    } else if (seg.typ === "vermietet" && seg.vertrag) {
                      barClass = seg.istHistorisch
                        ? "bg-[var(--accent-soft)] hover:opacity-90 text-[var(--accent-text)] border border-[var(--accent)]/30"
                        : "bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] border border-black/10 dark:border-white/15";
                      textLabel = seg.vertrag.mietername;
                    } else if (seg.typ === "eigennutzung") {
                      barClass =
                        "bg-sky-50 hover:bg-sky-100/80 text-sky-900 border border-sky-200 dark:bg-sky-950/55 dark:hover:bg-sky-900/60 dark:text-sky-200 dark:border-sky-800/70";
                      textLabel = seg.widthPercent >= 10 ? "Eigennutzung" : "";
                    } else {
                      barClass =
                        "text-[var(--text-secondary)] border border-[var(--border-strong)] hover:border-[var(--accent)]";
                      barStyle = LEERSTAND_MUSTER_STYLE;
                      if (seg.widthPercent >= 10) {
                        textLabel =
                          seg.echtStartIso &&
                          seg.echtEndeIso &&
                          seg.gesamtTage !== null
                            ? `Puffer (${seg.gesamtTage} T.)`
                            : "Leerstand";
                      }
                    }

                    const showText =
                      textLabel.length > 0 &&
                      (isVertrag ? seg.widthPercent >= 5.5 : true);

                    const commonClasses = `h-full w-full flex items-center px-2 text-xs font-medium overflow-hidden transition-colors ${radiusClass} ${barClass}`;

                    return (
                      <div
                        key={seg.id}
                        className="absolute top-1.5 bottom-1.5 px-[1px] z-10"
                        style={{
                          left: `${seg.leftPercent}%`,
                          width: `${seg.widthPercent}%`,
                        }}
                      >
                        {isVertrag && seg.vertrag ? (
                          <button
                            type="button"
                            onClick={() => {
                              onHoverSegment(null);
                              onOpenVertrag?.(seg.vertrag!.id);
                            }}
                            onMouseEnter={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                                e.clientX,
                              )
                            }
                            onMouseMove={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                                e.clientX,
                              )
                            }
                            onMouseLeave={() => onHoverSegment(null)}
                            onFocus={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                              )
                            }
                            onBlur={() => onHoverSegment(null)}
                            className={`${commonClasses} cursor-pointer text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1`}
                            aria-label={`${einheit.bezeichnung}: ${seg.vertrag.mietername}, ${formatDatum(seg.vertrag.vertragsbeginn)} bis ${seg.vertrag.vertragsende ? formatDatum(seg.vertrag.vertragsende) : "unbefristet"}`}
                          >
                            {schraffurBreiteProzent !== null && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-0 bottom-0 right-0 border-l border-[var(--accent-fg)]/20"
                                style={{
                                  ...LETZTER_MONAT_SCHRAFFUR_STYLE,
                                  width: `${schraffurBreiteProzent}%`,
                                }}
                              />
                            )}
                            {showText && (
                              <span className="relative z-10 truncate tabular-nums">
                                {textLabel}
                              </span>
                            )}
                          </button>
                        ) : isLeerstandKlickbar ? (
                          <button
                            type="button"
                            onClick={() => {
                              onHoverSegment(null);
                              onCreateVertragForEinheit?.(einheit.id);
                            }}
                            onMouseEnter={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                                e.clientX,
                              )
                            }
                            onMouseMove={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                                e.clientX,
                              )
                            }
                            onMouseLeave={() => onHoverSegment(null)}
                            onFocus={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                              )
                            }
                            onBlur={() => onHoverSegment(null)}
                            style={barStyle}
                            className={`${commonClasses} cursor-pointer text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1`}
                            aria-label={`${einheit.bezeichnung}: ${getSegmentStatusLabel(seg)} (${formatLueckenZeitraum(seg)}) – Vertrag anlegen`}
                          >
                            {showText && (
                              <span className="truncate tabular-nums">
                                {textLabel}
                              </span>
                            )}
                          </button>
                        ) : (
                          <div
                            tabIndex={0}
                            role="region"
                            aria-label={`${einheit.bezeichnung}: ${getSegmentStatusLabel(seg)} (${formatLueckenZeitraum(seg)})`}
                            onMouseEnter={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                                e.clientX,
                              )
                            }
                            onMouseMove={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                                e.clientX,
                              )
                            }
                            onMouseLeave={() => onHoverSegment(null)}
                            onFocus={(e) =>
                              openTooltipFromEvent(
                                seg,
                                einheit.bezeichnung,
                                e.currentTarget,
                              )
                            }
                            onBlur={() => onHoverSegment(null)}
                            style={barStyle}
                            className={`${commonClasses} focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] focus-visible:ring-offset-1`}
                          >
                            {showText && (
                              <span className="truncate tabular-nums">
                                {textLabel}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Vertikale Heute-Linie */}
                  {fenster.heutePercent !== null && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-0 bottom-0 z-20 w-[1.5px] -translate-x-1/2 bg-[var(--text-primary)]/75"
                      style={{ left: `${fenster.heutePercent}%` }}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ObjekteView({
  fokus = null, neuesObjekt, neueEinheit, akte, onHandled,
  onOpenVertrag,
  onCreateVertragForEinheit,
}: ObjekteViewProps = {}) {
  const [activeTab, setActiveTab] = useState<ObjekteTab>("belegung");
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [gespeichert, setGespeichert] = useState("");
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [vertraege, setVertraege] = useState<Vertrag[]>([]);
  const [konditionenByVertrag, setKonditionenByVertrag] = useState<
    Record<number, Mietkondition[]>
  >({});
  const [personenByEinheit, setPersonenByEinheit] = useState<
    Record<number, EinheitPerson[]>
  >({});
  const [alleMedien, setAlleMedien] = useState<Medium[]>([]);
  const [akteTarget, setAkteTarget] = useState<{
    objekt: Objekt;
    einheit?: Einheit | null;
  } | null>(null);
  const [inseratTarget, setInseratTarget] = useState<{
    objekt: Objekt;
    einheit: Einheit;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showInitialLoading = useDelayedLoading(loading && !hasLoaded, 150);

  // Zeitstrahl-Steuerung & Tooltip
  const heuteIso = useMemo(() => getHeuteIso(), []);
  const [preset, setPreset] = useState<ZeitstrahlPreset>("pm12");
  const [offsetSteps, setOffsetSteps] = useState(0);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const zeitstrahlFenster = useMemo(
    () => getZeitraumFenster(preset, heuteIso, offsetSteps),
    [preset, heuteIso, offsetSteps],
  );

  // Objekt-Formular Modal
  const [objektModalOpen, setObjektModalOpen] = useState(false);
  const [editingObjekt, setEditingObjekt] = useState<Objekt | null>(null);
  const [objForm, setObjForm] = useState<ObjektInput>({
    bezeichnung: "",
    strasse: "",
    plz: "",
    ort: "",
    notizen: "",
  });
  const [objBaujahrText, setObjBaujahrText] = useState("");
  const [objHeizungsart, setObjHeizungsart] = useState("");
  const [objEnergieTyp, setObjEnergieTyp] = useState<EnergieausweisTyp | "">("");
  const [objEnergieKennwertText, setObjEnergieKennwertText] = useState("");
  const [objEnergieGueltigBis, setObjEnergieGueltigBis] = useState("");

  // Einheit-Formular Modal
  const [zumHaus, setZumHaus] = useState<Vorschlag[]>([]);
  const [weitere, setWeitere] = useState<Vorschlag[]>([]);
  const [einheitModalOpen, setEinheitModalOpen] = useState(false);
  const [editingEinheit, setEditingEinheit] = useState<Einheit | null>(null);
  const [einhObjektId, setEinhObjektId] = useState<number>(0);
  const [einhBezeichnung, setEinhBezeichnung] = useState("");
  const [einhNutzung, setEinhNutzung] = useState<Nutzungsart>("vermietet");
  const [einhFlaecheText, setEinhFlaecheText] = useState("");
  const [einhZimmerText, setEinhZimmerText] = useState("");
  const [einhEtage, setEinhEtage] = useState("");
  const [einhBalkon, setEinhBalkon] = useState("");
  const [einhStellplatz, setEinhStellplatz] = useState("");
  const [einhAusstattung, setEinhAusstattung] = useState("");

  // Personenzahl-Verlauf Modal
  const [personenEinheit, setPersonenEinheit] = useState<Einheit | null>(null);
  const [personGueltigAb, setPersonGueltigAb] = useState(getStandardStichtag());
  const [personAnzahl, setPersonAnzahl] = useState("1");

  // Bestätigungsdialog für Löschvorgänge (kein window.confirm)
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "objekt"; objekt: Objekt }
    | { kind: "einheit"; einheit: Einheit }
    | null
  >(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [savingObjekt, setSavingObjekt] = useState(false);
  const [savingEinheit, setSavingEinheit] = useState(false);
  const [savingPerson, setSavingPerson] = useState(false);
  const loadSeqRef = useRef(0);

  useEscapeKey(objektModalOpen && !savingObjekt, () =>
    setObjektModalOpen(false),
  );
  useEscapeKey(einheitModalOpen && !savingEinheit, () =>
    setEinheitModalOpen(false),
  );
  useEscapeKey(personenEinheit !== null && !savingPerson, () =>
    setPersonenEinheit(null),
  );

  const loadAll = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [objs, einhs, vertr, med, konditionenMap] = await Promise.all([
        objekte_liste(),
        einheiten_liste(),
        vertraege_liste(),
        medien_auflisten().catch(() => [] as Medium[]),
        mietkonditionen_nach_vertrag(),
      ]);
      if (seq !== loadSeqRef.current) return;

      const personenEntries = await Promise.all(
        einhs.map(async e => [e.id, await einheit_personen_liste(e.id)] as const),
      );
      if (seq !== loadSeqRef.current) return;

      setObjekte(objs);
      setEinheiten(einhs);
      setVertraege(vertr);
      setAlleMedien(med);
      setPersonenByEinheit(Object.fromEntries(personenEntries));
      setKonditionenByVertrag(konditionenMap);
      setHasLoaded(true);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Objekte konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!tooltip) return;
    const hide = () => setTooltip(null);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [tooltip]);

  useEffect(() => {
    if (fokus || neuesObjekt) setActiveTab("verwalten");
    if (neuesObjekt) {
      openNewObjekt();
      onHandled?.();
    }
  }, [fokus, neuesObjekt, onHandled]);
  useFocusTarget(hasLoaded ? fokus : null, onHandled);
  useEffect(() => {
    if (!hasLoaded || (neueEinheit == null && akte == null)) return;
    setActiveTab("verwalten");
    const einheit = einheiten.find(e => e.id === akte);
    const objekt = objekte.find(o => o.id === (neueEinheit ?? einheit?.objekt_id));
    if (objekt && neueEinheit != null) openNewEinheit(objekt.id);
    else if (objekt && einheit) setAkteTarget({ objekt, einheit });
    else setError("Der Eintrag ist nicht mehr vorhanden. Bitte öffnen Sie die Übersicht erneut.");
    onHandled?.();
  }, [hasLoaded, neueEinheit, akte, objekte, einheiten, onHandled]);

  function handlePresetChange(nextPreset: ZeitstrahlPreset) {
    setPreset(nextPreset);
    setOffsetSteps(0);
    setTooltip(null);
  }

  function handleShiftOffset(delta: number) {
    setOffsetSteps((prev) => prev + delta);
    setTooltip(null);
  }

  function handleResetHeute() {
    setOffsetSteps(0);
    setTooltip(null);
  }

  function openNewObjekt() {
    setZumHaus([]);
    setError(null);
    setGespeichert("");
    setEditingObjekt(null);
    setObjForm({
      bezeichnung: "",
      strasse: "",
      plz: "",
      ort: "",
      notizen: "",
    });
    setObjBaujahrText("");
    setObjHeizungsart("");
    setObjEnergieTyp("");
    setObjEnergieKennwertText("");
    setObjEnergieGueltigBis("");
    setObjektModalOpen(true);
  }

  function openEditObjekt(obj: Objekt) {
    setZumHaus([]);
    setError(null);
    setGespeichert("");
    setEditingObjekt(obj);
    setObjForm({
      bezeichnung: obj.bezeichnung,
      strasse: obj.strasse,
      plz: obj.plz,
      ort: obj.ort,
      notizen: obj.notizen ?? "",
    });
    setObjBaujahrText(obj.baujahr !== null && obj.baujahr !== undefined ? String(obj.baujahr) : "");
    setObjHeizungsart(obj.heizungsart ?? "");
    setObjEnergieTyp(obj.energieausweis_typ ?? "");
    setObjEnergieKennwertText(
      obj.energiekennwert !== null && obj.energiekennwert !== undefined
        ? String(obj.energiekennwert)
        : "",
    );
    setObjEnergieGueltigBis(obj.energie_gueltig_bis ?? "");
    setObjektModalOpen(true);
  }

  async function saveObjekt(e: React.FormEvent) {
    e.preventDefault();
    if (savingObjekt) return;
    setError(null);
    if (!objForm.bezeichnung.trim()) {
      setError("Bitte eine Bezeichnung für das Objekt eingeben.");
      return;
    }
    const baujahrTrim = objBaujahrText.trim();
    const baujahr = baujahrTrim ? Number.parseInt(baujahrTrim, 10) : null;
    if (baujahrTrim && (Number.isNaN(baujahr!) || !/^\d{4}$/.test(baujahrTrim))) {
      setError("Bitte ein gültiges 4-stelliges Baujahr eingeben.");
      return;
    }
    const kennwertTrim = objEnergieKennwertText.trim();
    const energiekennwert = kennwertTrim
      ? Number.parseInt(kennwertTrim, 10)
      : null;
    if (
      kennwertTrim &&
      (Number.isNaN(energiekennwert!) || !/^\d+$/.test(kennwertTrim))
    ) {
      setError("Bitte einen ganzzahligen Energiekennwert (kWh/(m²·a)) eingeben.");
      return;
    }

    setSavingObjekt(true);
    try {
      const haus = await objekt_speichern(editingObjekt?.id ?? null, {
        ...objForm,
        bezeichnung: objForm.bezeichnung.trim(),
        strasse: objForm.strasse.trim(),
        plz: objForm.plz.trim(),
        ort: objForm.ort.trim(),
        notizen: objForm.notizen?.trim() ? objForm.notizen.trim() : null,
        baujahr,
        heizungsart: objHeizungsart.trim() || null,
        energieausweis_typ: objEnergieTyp || null,
        energiekennwert,
        energie_gueltig_bis: objEnergieGueltigBis.trim() || null,
      });
      setObjektModalOpen(false);
      setGespeichert(objForm.bezeichnung.trim());
      if (!editingObjekt && zumHaus.length) {
        openNewEinheit(haus.id);
        einheitAusfuellen(zumHaus[0], zumHaus.slice(1));
        setZumHaus([]);
      }
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Objekt konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingObjekt(false);
    }
  }

  function deleteObjekt(obj: Objekt) {
    setPendingDelete({ kind: "objekt", objekt: obj });
  }

  function einheitAusfuellen(v: Vorschlag, rest: Vorschlag[]) {
    setWeitere(rest);
    if (v.bezeichnung) setEinhBezeichnung(v.bezeichnung);
    if (v.wohnflaeche) setEinhFlaecheText(v.wohnflaeche);
    if (v.zimmer) setEinhZimmerText(v.zimmer);
    if (v.etage) setEinhEtage(v.etage);
    if (v.balkon) setEinhBalkon(v.balkon);
    if (v.stellplatz) setEinhStellplatz(v.stellplatz);
    if (v.ausstattung) setEinhAusstattung(v.ausstattung);
    if (v.nutzung && (!editingEinheit || !einheitModalOpen)) setEinhNutzung(v.nutzung === "eigengenutzt" ? "eigengenutzt" : "leerstand");
  }

  function openNewEinheit(objektId: number) {
    setWeitere([]);
    setError(null);
    setGespeichert("");
    setEditingEinheit(null);
    setEinhObjektId(objektId);
    setEinhBezeichnung("");
    setEinhNutzung("leerstand");
    setEinhFlaecheText("");
    setEinhZimmerText("");
    setEinhEtage("");
    setEinhBalkon("");
    setEinhStellplatz("");
    setEinhAusstattung("");
    setEinheitModalOpen(true);
  }

  function openEditEinheit(einheit: Einheit) {
    setWeitere([]);
    setError(null);
    setGespeichert("");
    setEditingEinheit(einheit);
    setEinhObjektId(einheit.objekt_id);
    setEinhBezeichnung(einheit.bezeichnung);
    setEinhNutzung(einheit.nutzungsart);
    setEinhFlaecheText(formatCentInput(einheit.wohnflaeche_hundertstel));
    setEinhZimmerText(formatZimmerzahl(einheit.zimmerzahl_zehntel));
    setEinhEtage(einheit.etage ?? "");
    setEinhBalkon(einheit.balkon_terrasse ?? "");
    setEinhStellplatz(einheit.stellplatz ?? "");
    setEinhAusstattung(einheit.ausstattung_kurz ?? "");
    setEinheitModalOpen(true);
  }

  async function saveEinheit(e: React.FormEvent) {
    e.preventDefault();
    if (savingEinheit) return;
    setError(null);
    const flaeche = parseWohnflaecheToHundertstel(einhFlaecheText);
    if (!einhBezeichnung.trim()) {
      setError("Bitte eine Bezeichnung für die Einheit eingeben.");
      return;
    }
    if (flaeche === null || flaeche <= 0) {
      setError("Bitte eine gültige Wohnfläche in m² eingeben (z. B. 65,50).");
      return;
    }
    const zimmerTrim = einhZimmerText.trim();
    const zimmerZehntel = zimmerTrim
      ? parseZimmerzahlToZehntel(zimmerTrim)
      : null;
    if (zimmerTrim && zimmerZehntel === null) {
      setError("Bitte eine gültige Zimmerzahl eingeben (z. B. 2,5 oder 3).");
      return;
    }

    // Status für Mieteinheiten automatisch anhand laufender Verträge ableiten
    const effektiveNutzung: Nutzungsart =
      einhNutzung === "eigengenutzt"
        ? "eigengenutzt"
        : editingEinheit &&
            getAktiverVertrag(editingEinheit.id, vertraege, heuteIso)
          ? "vermietet"
          : "leerstand";

    const input: EinheitInput = {
      objekt_id: einhObjektId,
      bezeichnung: einhBezeichnung.trim(),
      nutzungsart: effektiveNutzung,
      wohnflaeche_hundertstel: flaeche,
      zimmerzahl_zehntel: zimmerZehntel,
      etage: einhEtage.trim() || null,
      balkon_terrasse: einhBalkon.trim() || null,
      stellplatz: einhStellplatz.trim() || null,
      ausstattung_kurz: einhAusstattung.trim() || null,
    };

    setSavingEinheit(true);
    try {
      await einheit_speichern(editingEinheit?.id ?? null, input);
      setGespeichert(input.bezeichnung);
      if (weitere.length) {
        openNewEinheit(einhObjektId);
        einheitAusfuellen(weitere[0], weitere.slice(1));
      } else setEinheitModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Einheit konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingEinheit(false);
    }
  }

  function deleteEinheit(einheit: Einheit) {
    setPendingDelete({ kind: "einheit", einheit });
  }

  async function executePendingDelete() {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    setError(null);
    try {
      if (pendingDelete.kind === "objekt") {
        await objekt_loeschen(pendingDelete.objekt.id);
      } else {
        await einheit_loeschen(pendingDelete.einheit.id);
      }
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : pendingDelete.kind === "objekt"
            ? "Objekt konnte nicht gelöscht werden."
            : "Einheit konnte nicht gelöscht werden.",
      );
      setPendingDelete(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  async function addPersonenEintrag(e: React.FormEvent) {
    e.preventDefault();
    if (!personenEinheit || savingPerson) return;
    const count = Number.parseInt(personAnzahl, 10);
    if (!personGueltigAb || Number.isNaN(count) || count < 0) {
      setError("Bitte gültiges Datum und nicht-negative Personenzahl angeben.");
      return;
    }
    setSavingPerson(true);
    setError(null);
    try {
      await einheit_person_speichern({
        einheit_id: personenEinheit.id,
        gueltig_ab: personGueltigAb,
        anzahl: count,
      });
      const updated = await einheit_personen_liste(personenEinheit.id);
      setPersonenByEinheit((prev) => ({
        ...prev,
        [personenEinheit.id]: updated,
      }));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Personenzahl konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingPerson(false);
    }
  }

  async function removePersonenEintrag(einheitId: number, personId: number) {
    if (savingPerson) return;
    setSavingPerson(true);
    setError(null);
    try {
      await einheit_person_loeschen(personId);
      const updated = await einheit_personen_liste(einheitId);
      setPersonenByEinheit((prev) => ({ ...prev, [einheitId]: updated }));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Eintrag konnte nicht gelöscht werden.",
      );
    } finally {
      setSavingPerson(false);
    }
  }

  function getAktuellePersonen(einheitId: number): EinheitPerson | null {
    const list = personenByEinheit[einheitId] ?? [];
    if (list.length === 0) return null;
    const sorted = [...list].sort((a, b) =>
      b.gueltig_ab.localeCompare(a.gueltig_ab),
    );
    return sorted[0];
  }

  const gesamtBestandFlaeche = useMemo(
    () => einheiten.reduce((acc, e) => acc + e.wohnflaeche_hundertstel, 0),
    [einheiten],
  );

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 min-h-[3.5rem]">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Objekte &amp; Einheiten
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            {gespeichert ? <span role="status">„{gespeichert}“ gespeichert. Unter „Übersicht“ sehen Sie die nächsten Schritte.</span>
              : "Hier verwalten Sie Häuser und Wohnungen und sehen, welche Einheiten vermietet sind."}
          </p>
        </div>
        {hasLoaded && activeTab === "verwalten" && objekte.length > 0 && (
          <button type="button" onClick={openNewObjekt} className="btn-primary">
            <Plus className="h-4 w-4" />
            Neues Objekt
          </button>
        )}
      </div>

      {/* Entkoppelte Underline-Tab-Leiste: feste Höhe, ausschließlich Tabs */}
      <div
        className="flex flex-wrap items-end gap-x-6 gap-y-1 border-b border-[var(--border-hairline)] min-h-[2.75rem]"
        role="tablist"
        aria-label="Ansicht wählen"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "belegung"}
          onClick={() => setActiveTab("belegung")}
          className={`-mb-px border-b-2 pb-2.5 text-sm font-medium transition-colors cursor-pointer ${
            activeTab === "belegung"
              ? "border-[var(--accent)] text-[var(--accent-text)]"
              : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Belegung
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "verwalten"}
          onClick={() => setActiveTab("verwalten")}
          className={`-mb-px border-b-2 pb-2.5 text-sm font-medium transition-colors cursor-pointer ${
            activeTab === "verwalten"
              ? "border-[var(--accent)] text-[var(--accent-text)]"
              : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Verwalten
        </button>
      </div>

      {/* Dedizierte Toolbar unterhalb der Tab-Trennlinie mit fester Mindesthöhe */}
      {(!hasLoaded || objekte.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.5rem]">
          {hasLoaded && objekte.length > 0 ? (
            activeTab === "belegung" ? (
              <>
                <span className="text-xs text-[var(--text-muted)] tabular-nums">
                  {zeitstrahlFenster.zeitraumLabel}
                </span>

                <div className="flex flex-wrap items-center gap-2.5">
                  <SegmentedControl
                    size="sm"
                    ariaLabel="Zeitraum wählen"
                    options={PRESET_OPTIONEN.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                    }))}
                    value={preset}
                    onChange={handlePresetChange}
                  />

                  <div className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                    <button
                      type="button"
                      onClick={() => handleShiftOffset(-1)}
                      className="px-2 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] rounded-l-lg transition-colors"
                      title="Zeitraum zurück"
                      aria-label="Zeitraum zurück"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleResetHeute}
                      disabled={offsetSteps === 0}
                      className="px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:text-[var(--text-muted)] disabled:hover:bg-[var(--bg-surface)] border-x border-[var(--border-hairline)] transition-colors"
                    >
                      Heute
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShiftOffset(1)}
                      className="px-2 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] rounded-r-lg transition-colors"
                      title="Zeitraum vor"
                      aria-label="Zeitraum vor"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <span className="text-xs text-[var(--text-muted)] tabular-nums">
                {objekte.length} {objekte.length === 1 ? "Objekt" : "Objekte"} ·{" "}
                {einheiten.length}{" "}
                {einheiten.length === 1 ? "Einheit" : "Einheiten"} ·{" "}
                {formatWohnflaeche(gesamtBestandFlaeche)}
              </span>
            )
          ) : null}
        </div>
      )}

      {error && !objektModalOpen && !einheitModalOpen && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {!hasLoaded ? (
        showInitialLoading ? (
          <div className="surface-panel p-8 text-sm text-[var(--text-muted)]">
            Objekte und Einheiten werden geladen …
          </div>
        ) : null
      ) : objekte.length === 0 ? (
        <div className="surface-panel p-8 space-y-3">
          <div className="text-base font-semibold text-[var(--text-primary)]">
            Noch keine Objekte angelegt
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            Legen Sie Ihr erstes Haus oder Ihre Eigentumswohnung an und fügen
            Sie anschließend die zugehörigen Einheiten hinzu.
          </p>
          <div>
            <button
              type="button"
              onClick={openNewObjekt}
              className="btn-primary"
            >
              <Plus className="h-4 w-4" />
              Erstes Objekt anlegen
            </button>
          </div>
        </div>
      ) : activeTab === "belegung" ? (
        <div className="space-y-5">
          {objekte.map((obj) => {
            const objEinheiten = einheiten.filter(
              (e) => e.objekt_id === obj.id,
            );
            const gesamtFlaeche = objEinheiten.reduce(
              (acc, e) => acc + e.wohnflaeche_hundertstel,
              0,
            );
            const auslaufendeImFenster = vertraege.filter(
              (v) =>
                objEinheiten.some((e) => e.id === v.einheit_id) &&
                Boolean(v.vertragsende) &&
                v.vertragsende! >= zeitstrahlFenster.startIso &&
                v.vertragsbeginn <= zeitstrahlFenster.endIso &&
                v.vertragsende! >= heuteIso,
            );
            const ohneNachfolgeAnzahl = auslaufendeImFenster.filter(
              (v) => !findeNachfolgeVertrag(v, vertraege),
            ).length;
            const mitNachfolgeAnzahl =
              auslaufendeImFenster.length - ohneNachfolgeAnzahl;

            return (
              <section key={obj.id} className="space-y-2.5">
                <ListCardHeader
                  stackBelow="md"
                  className="items-baseline"
                  actions={
                    <div className="text-xs text-[var(--text-muted)] tabular-nums">
                      {objEinheiten.length}{" "}
                      {objEinheiten.length === 1 ? "Einheit" : "Einheiten"} ·{" "}
                      {formatWohnflaeche(gesamtFlaeche)}
                    </div>
                  }
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="section-heading">{obj.bezeichnung}</h2>
                      {ohneNachfolgeAnzahl > 0 && (
                        <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 dark:border-amber-700/70 dark:bg-amber-950/75 px-2.5 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200 tabular-nums">
                          {ohneNachfolgeAnzahl} Nachmieter gesucht
                        </span>
                      )}
                      {mitNachfolgeAnzahl > 0 && (
                        <span className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)] tabular-nums">
                          {mitNachfolgeAnzahl} Übergang geplant
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      {[obj.strasse, `${obj.plz} ${obj.ort}`.trim()]
                        .filter(Boolean)
                        .join(" · ") || "Keine Adresse hinterlegt"}
                    </p>
                  </div>
                </ListCardHeader>

                <div className="surface-panel overflow-hidden">
                  {objEinheiten.length === 0 ? (
                    <div className="p-5">
                      <ListCardHeader
                        stackBelow="md"
                        className="items-center"
                        actions={
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab("verwalten");
                              openNewEinheit(obj.id);
                            }}
                            className="btn-secondary text-xs px-3 py-1.5"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Einheit anlegen
                          </button>
                        }
                      >
                        <span className="text-sm text-[var(--text-muted)]">
                          Noch keine Einheiten in diesem Objekt angelegt.
                        </span>
                      </ListCardHeader>
                    </div>
                  ) : (
                    <BelegungsZeitstrahl
                      einheiten={objEinheiten}
                      vertraege={vertraege}
                      konditionenByVertrag={konditionenByVertrag}
                      fenster={zeitstrahlFenster}
                      heuteIso={heuteIso}
                      onOpenVertrag={onOpenVertrag}
                      onCreateVertragForEinheit={onCreateVertragForEinheit}
                      onHoverSegment={setTooltip}
                    />
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="space-y-5">
          {objekte.map((obj) => {
            const objEinheiten = einheiten.filter(
              (e) => e.objekt_id === obj.id,
            );
            const gesamtFlaeche = objEinheiten.reduce(
              (acc, e) => acc + e.wohnflaeche_hundertstel,
              0,
            );

            return (
              <section key={obj.id} id={"objekt-" + obj.id} tabIndex={-1} className="search-target space-y-2.5">
                <ListCardHeader
                  stackBelow="2xl"
                  className="items-center"
                  actions={
                    <>
                      <button
                        type="button"
                        onClick={() => setAkteTarget({ objekt: obj, einheit: null })}
                        className="btn-secondary text-xs px-2.5 py-1 tabular-nums"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Akte &amp; Medien (
                        {
                          alleMedien.filter(
                            (m) => m.objekt_id === obj.id && m.einheit_id === null,
                          ).length
                        }
                        )
                      </button>
                      <button
                        type="button"
                        onClick={() => openNewEinheit(obj.id)}
                        className="btn-secondary text-xs px-2.5 py-1"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Einheit
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditObjekt(obj)}
                        className="btn-secondary text-xs px-2.5 py-1"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Bearbeiten
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteObjekt(obj)}
                        className="btn-destructive-outline text-xs px-2 py-1"
                        title="Objekt löschen"
                        aria-label={`Objekt ${obj.bezeichnung} löschen`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  }
                >
                  <div>
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <h2 className="section-heading">{obj.bezeichnung}</h2>
                      <span className="text-xs text-[var(--text-muted)] tabular-nums">
                        {objEinheiten.length}{" "}
                        {objEinheiten.length === 1 ? "Einheit" : "Einheiten"} ·{" "}
                        {formatWohnflaeche(gesamtFlaeche)}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      {[
                        obj.strasse,
                        `${obj.plz} ${obj.ort}`.trim(),
                        obj.baujahr ? `Bj. ${obj.baujahr}` : "",
                        obj.heizungsart ?? "",
                        obj.energiekennwert !== null &&
                        obj.energiekennwert !== undefined
                          ? `${obj.energiekennwert} kWh/(m²·a)`
                          : "",
                        obj.notizen ?? "",
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Keine Adresse hinterlegt"}
                    </p>
                  </div>
                </ListCardHeader>

                <div className="surface-panel overflow-hidden">
                {/* Einheiten-Raster: einheitliche Spaltenbreiten über alle Objekte */}
                {objEinheiten.length === 0 ? (
                  <div className="p-5 text-sm text-[var(--text-muted)]">
                    Noch keine Einheiten in diesem Objekt. Klicken Sie oben
                    auf „+ Einheit“.
                  </div>
                ) : (
                    <div className="@container">
                      <div
                        className={`${VERWALTEN_GRID_COLS} border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]`}
                      >
                        <div>Einheit</div>
                        <div>Aktueller Status</div>
                        <div className="text-right">Wohnfläche</div>
                        <div className="hidden @[72rem]:block">Personenzahl</div>
                        <div className="hidden @[72rem]:block text-right">Aktionen</div>
                      </div>
                      <div className="divide-y divide-[var(--border-hairline)]">
                        {objEinheiten.map((einh) => {
                          const aktiverVertrag = getAktiverVertrag(
                            einh.id,
                            vertraege,
                            heuteIso,
                          );
                          const nachfolger = aktiverVertrag?.vertragsende
                            ? findeNachfolgeVertrag(aktiverVertrag, vertraege)
                            : null;
                          const aktPers = getAktuellePersonen(einh.id);
                          const histCount =
                            (personenByEinheit[einh.id] ?? []).length;
                          const einheitMedienCount = alleMedien.filter(
                            (m) => m.einheit_id === einh.id,
                          ).length;
                          const vermarktungsKurz = [
                            einh.zimmerzahl_zehntel !== null &&
                            einh.zimmerzahl_zehntel !== undefined
                              ? `${formatZimmerzahl(einh.zimmerzahl_zehntel)} Zi.`
                              : "",
                            einh.etage ?? "",
                            einh.balkon_terrasse &&
                            einh.balkon_terrasse !== "Kein"
                              ? einh.balkon_terrasse
                              : "",
                            einh.stellplatz && einh.stellplatz !== "Kein"
                              ? einh.stellplatz
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ");

                          return (
                            <div
                              key={einh.id}
                              id={"einheit-" + einh.id}
                              tabIndex={-1}
                              className={`${VERWALTEN_GRID_COLS} search-target px-4 py-2.5 text-sm [overflow-wrap:anywhere] hover:bg-[var(--bg-subtle)]/40`}
                            >
                              <div className="min-w-0">
                                <div
                                  className="font-semibold text-[var(--text-primary)]"
                                  title={einh.bezeichnung}
                                >
                                  {einh.bezeichnung}
                                </div>
                                {vermarktungsKurz && (
                                  <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                                    {vermarktungsKurz}
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0">
                                {aktiverVertrag ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenVertrag?.(aktiverVertrag.id)
                                      }
                                      className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)] hover:opacity-85"
                                      title="Mietvertrag öffnen"
                                    >
                                      Vermietet · {aktiverVertrag.mietername}
                                    </button>
                                    {aktiverVertrag.vertragsende &&
                                      (nachfolger ? (
                                        <span className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent-text)] tabular-nums">
                                          Nachfolger: {nachfolger.mietername} (ab{" "}
                                          {formatDatum(nachfolger.vertragsbeginn)}
                                          )
                                        </span>
                                      ) : (
                                        <span className="inline-flex flex-wrap items-center gap-1.5">
                                          <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/75 dark:text-amber-200">
                                            Nachmieter gesucht
                                          </span>
                                          {onCreateVertragForEinheit && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onCreateVertragForEinheit(
                                                  einh.id,
                                                )
                                              }
                                              className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                                            >
                                              + Folgevertrag
                                            </button>
                                          )}
                                        </span>
                                      ))}
                                  </div>
                                ) : einh.nutzungsart === "eigengenutzt" ? (
                                  <span className="inline-flex items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-primary)]">
                                    Eigennutzung
                                  </span>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                                      Leerstand / frei
                                    </span>
                                    {onCreateVertragForEinheit && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onCreateVertragForEinheit(einh.id)
                                        }
                                        className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                                      >
                                        + Vertrag
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="text-right tabular-nums font-medium text-[var(--text-primary)] whitespace-nowrap">
                                {formatWohnflaeche(
                                  einh.wohnflaeche_hundertstel,
                                )}
                              </div>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPersonenEinheit(einh);
                                    setPersonGueltigAb(getStandardStichtag());
                                    setPersonAnzahl(
                                      aktPers ? String(aktPers.anzahl) : "1",
                                    );
                                  }}
                                  className="btn-ghost max-w-full px-0 text-left text-xs"
                                  title="Verlauf der Personenzahl öffnen"
                                >
                                  <Users className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                                  {aktPers ? (
                                    <span className="tabular-nums">
                                      {aktPers.anzahl}{" "}
                                      {aktPers.anzahl === 1
                                        ? "Person"
                                        : "Personen"}{" "}
                                      <span className="block font-normal text-[var(--text-secondary)]">
                                        seit {formatDatum(aktPers.gueltig_ab)} · {histCount} {histCount === 1 ? "Eintrag" : "Einträge"}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="text-[var(--text-secondary)]">
                                      Personenzahl hinterlegen
                                    </span>
                                  )}
                                </button>
                              </div>
                              <div className="col-span-2 @[72rem]:col-span-1 flex flex-wrap items-center justify-end gap-1 [&_button]:px-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInseratTarget({ objekt: obj, einheit: einh })
                                  }
                                  className="btn-ghost text-xs text-[var(--accent-text)]"
                                >
                                  Inserat vorbereiten
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAkteTarget({ objekt: obj, einheit: einh })
                                  }
                                  className="btn-ghost text-xs tabular-nums"
                                >
                                  Akte ({einheitMedienCount})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditEinheit(einh)}
                                  className="btn-ghost text-xs"
                                >
                                  Bearbeiten
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteEinheit(einh)}
                                  className="btn-destructive-outline text-xs px-2 py-1"
                                  title="Einheit löschen"
                                  aria-label={`Einheit ${einh.bezeichnung} löschen`}
                                >
                                  <Trash2 className="h-3.5 w-3.5 inline" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Portal-Tooltip (wird nie durch Overflow abgeschnitten) */}
      {tooltip && (
        <BelegungsTooltip
          state={tooltip}
          heuteIso={heuteIso}
          hatKlickAktion={Boolean(onOpenVertrag)}
          alleVertraege={vertraege}
        />
      )}

      {/* Modal: Objekt anlegen/bearbeiten */}
      {objektModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="objekt-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingObjekt) {
              setObjektModalOpen(false);
            }
          }}
        >
          <div className="card w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4 shrink-0">
              <h3
                id="objekt-modal-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                {editingObjekt ? "Objekt bearbeiten" : "Neues Objekt anlegen"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (!savingObjekt) setObjektModalOpen(false);
                }}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={(e) => void saveObjekt(e)}
              className="p-5 space-y-4 overflow-y-auto"
            >
              <KiFormular art="objekt" serie={!editingObjekt} uebernehmen={(v, einheiten) => {
                setZumHaus(einheiten);
                setObjForm(f => ({ ...f, bezeichnung: v.bezeichnung ?? f.bezeichnung,
                  strasse: v.strasse ?? f.strasse, plz: v.plz ?? f.plz, ort: v.ort ?? f.ort,
                  notizen: v.notizen ?? f.notizen }));
                if (v.baujahr) setObjBaujahrText(v.baujahr);
                if (v.heizungsart) setObjHeizungsart(v.heizungsart);
                const typ = v.energieausweis_typ;
                if (typ === "bedarf" || typ === "verbrauch" || typ === "befreit") setObjEnergieTyp(typ);
                if (v.energiekennwert) setObjEnergieKennwertText(v.energiekennwert);
                if (v.gueltig_bis) setObjEnergieGueltigBis(v.gueltig_bis);
              }} />
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Bezeichnung *
                </label>
                <input
                  type="text"
                  required
                  placeholder="z. B. Lindenstraße 14"
                  value={objForm.bezeichnung}
                  onChange={(e) =>
                    setObjForm((f) => ({ ...f, bezeichnung: e.target.value }))
                  }
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Straße &amp; Hausnummer
                </label>
                <input
                  type="text"
                  placeholder="Lindenstraße 14"
                  value={objForm.strasse}
                  onChange={(e) =>
                    setObjForm((f) => ({ ...f, strasse: e.target.value }))
                  }
                  className="input-field"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    PLZ
                  </label>
                  <input
                    type="text"
                    value={objForm.plz}
                    onChange={(e) =>
                      setObjForm((f) => ({ ...f, plz: e.target.value }))
                    }
                    className="input-field tabular-nums"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Ort
                  </label>
                  <input
                    type="text"
                    value={objForm.ort}
                    onChange={(e) =>
                      setObjForm((f) => ({ ...f, ort: e.target.value }))
                    }
                    className="input-field"
                  />
                </div>
              </div>

              {/* Gebäude & Energieausweis (GEG) */}
              <div className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Gebäude &amp; Energieausweis (GEG)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Baujahr
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="z. B. 1998"
                      value={objBaujahrText}
                      onChange={(e) => setObjBaujahrText(e.target.value)}
                      className="input-field tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Heizungsart
                    </label>
                    <input
                      type="text"
                      placeholder="z. B. Gas, Wärmepumpe, Fernwärme"
                      value={objHeizungsart}
                      onChange={(e) => setObjHeizungsart(e.target.value)}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Energieausweis-Typ
                    </label>
                    <select
                      value={objEnergieTyp}
                      onChange={(e) =>
                        setObjEnergieTyp(
                          e.target.value as EnergieausweisTyp | "",
                        )
                      }
                      className="input-field"
                    >
                      <option value="">Keine Angabe</option>
                      <option value="bedarf">Bedarfsausweis</option>
                      <option value="verbrauch">Verbrauchsausweis</option>
                      <option value="befreit">Befreit (z. B. Denkmalschutz)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Kennwert (kWh/(m²·a))
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="z. B. 112"
                      value={objEnergieKennwertText}
                      onChange={(e) =>
                        setObjEnergieKennwertText(e.target.value)
                      }
                      className="input-field tabular-nums"
                    />
                  </div>
                </div>
                <div className="sm:w-1/2">
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Energieausweis gültig bis
                  </label>
                  <input
                    type="date"
                    value={objEnergieGueltigBis}
                    onChange={(e) => setObjEnergieGueltigBis(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Notizen (optional)
                </label>
                <textarea
                  rows={2}
                  value={objForm.notizen ?? ""}
                  onChange={(e) =>
                    setObjForm((f) => ({ ...f, notizen: e.target.value }))
                  }
                  className="input-field"
                  placeholder="Hinweise zum Gebäude …"
                />
              </div>
              {error && <p role="alert" className="text-sm font-semibold text-rose-700 dark:text-rose-300">{error}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingObjekt}
                  onClick={() => setObjektModalOpen(false)}
                  className="btn-secondary"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={savingObjekt}
                  className="btn-primary"
                >
                  {savingObjekt ? "Speichert …" : zumHaus.length ? "Haus speichern und weiter" : "Speichern"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Einheit anlegen/bearbeiten */}
      {einheitModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="einheit-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingEinheit) {
              setEinheitModalOpen(false);
            }
          }}
        >
          <div className="card w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4 shrink-0">
              <h3
                id="einheit-modal-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                {editingEinheit ? "Einheit bearbeiten" : "Neue Einheit anlegen"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (!savingEinheit) setEinheitModalOpen(false);
                }}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              key={weitere.length}
              onSubmit={(e) => void saveEinheit(e)}
              className="p-5 space-y-4 overflow-y-auto"
            >
              <p className="text-sm font-semibold">Haus · {objekte.find(o => o.id === einhObjektId)?.bezeichnung}</p>
              {weitere.length > 0 ? <div className="space-y-2 text-sm">
                <p>Nach dieser Einheit folgen noch {weitere.length}. Bitte die Zuordnung zum Haus prüfen.</p>
                <button type="button" className="btn-secondary" disabled={savingEinheit} onClick={() => {
                  openNewEinheit(einhObjektId);
                  einheitAusfuellen(weitere[0], weitere.slice(1));
                }}>Diese Einheit überspringen</button>
              </div> : <KiFormular art="einheit" serie={!editingEinheit} uebernehmen={einheitAusfuellen} />}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Bezeichnung *
                </label>
                <input
                  type="text"
                  required
                  placeholder="z. B. EG links (3-Zimmer)"
                  value={einhBezeichnung}
                  onChange={(e) => setEinhBezeichnung(e.target.value)}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Art der Einheit *
                </label>
                <select
                  value={einhNutzung === "eigengenutzt" ? "eigengenutzt" : "miet"}
                  onChange={(e) =>
                    setEinhNutzung(
                      e.target.value === "eigengenutzt"
                        ? "eigengenutzt"
                        : "leerstand",
                    )
                  }
                  className="input-field"
                >
                  <option value="miet">
                    Mieteinheit (Status automatisch über Mietvertrag)
                  </option>
                  <option value="eigengenutzt">
                    Eigennutzung (selbst bewohnt)
                  </option>
                </select>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  „Vermietet“ oder „Leerstand“ wird automatisch über aktive
                  Mietverträge unter <strong>Verträge</strong> ermittelt. Nur
                  selbst genutzte Einheiten hier auf Eigennutzung stellen.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Wohnfläche (m²) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="z. B. 74,50"
                  value={einhFlaecheText}
                  onChange={(e) => setEinhFlaecheText(e.target.value)}
                  className="input-field tabular-nums"
                />
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Wird exakt in Hundertstel-Quadratmetern gespeichert.
                </p>
              </div>

              {/* Vermarktungsdaten */}
              <div className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Vermarktungsdaten
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Zimmerzahl
                    </label>
                    <input
                      type="text"
                      placeholder="z. B. 2,5 oder 3"
                      value={einhZimmerText}
                      onChange={(e) => setEinhZimmerText(e.target.value)}
                      className="input-field tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Etage
                    </label>
                    <input
                      type="text"
                      placeholder="z. B. EG, 1. OG, DG"
                      value={einhEtage}
                      onChange={(e) => setEinhEtage(e.target.value)}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Balkon / Terrasse
                    </label>
                    <input
                      type="text"
                      placeholder="z. B. Balkon, Terrasse, Garten, Kein"
                      value={einhBalkon}
                      onChange={(e) => setEinhBalkon(e.target.value)}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Stellplatz
                    </label>
                    <input
                      type="text"
                      placeholder="z. B. Tiefgarage, Außenstellplatz, Kein"
                      value={einhStellplatz}
                      onChange={(e) => setEinhStellplatz(e.target.value)}
                      className="input-field"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Ausstattung (kurz)
                  </label>
                  <input
                    type="text"
                    placeholder="z. B. EBK, Fußbodenheizung, Kellerabteil"
                    value={einhAusstattung}
                    onChange={(e) => setEinhAusstattung(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>

              {error && <p role="alert" className="text-sm font-semibold text-rose-700 dark:text-rose-300">{error}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingEinheit}
                  onClick={() => setEinheitModalOpen(false)}
                  className="btn-secondary"
                >
                  {weitere.length ? "Verbleibende Vorschläge verwerfen" : "Abbrechen"}
                </button>
                <button
                  type="submit"
                  disabled={savingEinheit}
                  className="btn-primary"
                >
                  {savingEinheit ? "Speichert …" : weitere.length ? "Speichern und weiter" : "Speichern"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Historische Personenzahl */}
      {personenEinheit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="personen-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingPerson) {
              setPersonenEinheit(null);
            }
          }}
        >
          <div className="card w-full max-w-lg">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h3
                  id="personen-modal-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  Personenzahl-Verlauf: {personenEinheit.bezeichnung}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Gilt für vermietete und eigengenutzte Einheiten – Änderungen
                  werden ab Gültigkeitsdatum dokumentiert.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!savingPerson) setPersonenEinheit(null);
                }}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <form
                onSubmit={(e) => void addPersonenEintrag(e)}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Gültig ab
                  </label>
                  <input
                    type="date"
                    required
                    value={personGueltigAb}
                    onChange={(e) => setPersonGueltigAb(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Anzahl Personen
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    required
                    value={personAnzahl}
                    onChange={(e) => setPersonAnzahl(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingPerson}
                  className="btn-primary"
                >
                  <Plus className="h-4 w-4" />
                  {savingPerson ? "Speichert …" : "Hinzufügen"}
                </button>
              </form>

              <div className="space-y-2 max-h-64 overflow-y-auto">
                {(personenByEinheit[personenEinheit.id] ?? []).length === 0 ? (
                  <p className="text-sm text-[var(--text-muted)] text-center py-4">
                    Noch keine Personenzahlen hinterlegt.
                  </p>
                ) : (
                  [...(personenByEinheit[personenEinheit.id] ?? [])]
                    .sort((a, b) => b.gueltig_ab.localeCompare(a.gueltig_ab))
                    .map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] px-3.5 py-2.5 text-sm"
                      >
                        <div className="tabular-nums">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {p.anzahl}{" "}
                            {p.anzahl === 1 ? "Person" : "Personen"}
                          </span>
                          <span className="ml-2 text-xs text-[var(--text-muted)]">
                            ab {formatDatum(p.gueltig_ab)}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={savingPerson}
                          onClick={() =>
                            void removePersonenEintrag(personenEinheit.id, p.id)
                          }
                          className="btn-destructive-outline text-xs px-2 py-1"
                          title="Eintrag löschen"
                          aria-label="Personenzahl-Eintrag löschen"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingPerson}
                  onClick={() => setPersonenEinheit(null)}
                  className="btn-secondary"
                >
                  Schließen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {akteTarget && (
        <MedienAkte
          open
          objekt={akteTarget.objekt}
          einheit={akteTarget.einheit ?? null}
          onClose={() => setAkteTarget(null)}
          onChanged={() => void loadAll()}
        />
      )}

      {inseratTarget && (
        <InseratModal
          open
          objekt={inseratTarget.objekt}
          einheit={inseratTarget.einheit}
          onClose={() => setInseratTarget(null)}
        />
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={
          pendingDelete?.kind === "objekt"
            ? "Objekt löschen"
            : "Einheit löschen"
        }
        message={
          pendingDelete?.kind === "objekt"
            ? `Objekt „${pendingDelete.objekt.bezeichnung}“ wirklich löschen? Zugehörige Einheiten müssen zuvor entfernt sein.`
            : pendingDelete?.kind === "einheit"
              ? `Einheit „${pendingDelete.einheit.bezeichnung}“ wirklich löschen?`
              : ""
        }
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setPendingDelete(null);
        }}
        onConfirm={() => void executePendingDelete()}
      />
    </div>
  );
}
