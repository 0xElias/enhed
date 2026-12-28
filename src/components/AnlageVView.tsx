import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  Info,
  Printer,
  X,
} from "lucide-react";
import type {
  AnlageVAuswertung,
  AnlageVKofferErgebnis,
  AnlageVPosition,
  BelegDateiInhalt,
  Objekt,
} from "../types/domain";
import {
  formatCent,
  formatDateigroesse,
  formatDatum,
  getHeuteIso,
} from "../lib/format";
import { buildAnlageVCsv } from "../lib/anlageVExport";
import {
  anlage_v_berechnen,
  anlage_v_koffer_exportieren,
  beleg_datei_lesen,
  csv_datei_exportieren,
  objekte_liste,
} from "../lib/tauri";
import { PdfPreview } from "./PdfPreview";
import { ActionDropdown } from "./ui/ActionControls";
import { ListCardHeader } from "./ui/ListCardHeader";
import { useEscapeKey } from "../lib/useEscapeKey";
import { useDelayedLoading } from "../hooks/useDelayedLoading";

interface AnlageVViewProps {
  embedded?: boolean;
  onOpenBuchung?: (buchungId: number) => void;
  onOpenFinanzierungen?: () => void;
}

interface KostenSegment {
  schluessel: string;
  label: string;
  betragCent: number;
  farbe: string;
}

const KOSTEN_SEGMENT_META: ReadonlyArray<{
  schluessel: string;
  label: string;
  farbe: string;
}> = [
  { schluessel: "schuldzinsen", label: "Schuldzinsen", farbe: "var(--chart-owner)" },
  { schluessel: "erhaltungsaufwand", label: "Erhaltung", farbe: "var(--accent)" },
  { schluessel: "betriebskosten", label: "Betriebskosten", farbe: "var(--chart-expense)" },
  { schluessel: "verwaltung_sonstige", label: "Verwaltung", farbe: "#A8A293" },
  { schluessel: "ohne_kostenart", label: "Ohne Kostenart", farbe: "#D97706" },
];

export function AnlageVView({
  embedded = false,
  onOpenBuchung,
  onOpenFinanzierungen,
}: AnlageVViewProps = {}) {
  const aktuellesJahr = useMemo(() => new Date().getFullYear(), []);
  const [jahr, setJahr] = useState<number>(aktuellesJahr);
  const [objektId, setObjektId] = useState<number | null>(null);
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [auswertung, setAuswertung] = useState<AnlageVAuswertung | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportInfo, setExportInfo] = useState<string | null>(null);
  const [kofferErgebnis, setKofferErgebnis] =
    useState<AnlageVKofferErgebnis | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [expanded35a, setExpanded35a] = useState(false);

  // Beleg-Vorschau
  const [belegPreview, setBelegPreview] = useState<BelegDateiInhalt | null>(
    null,
  );
  const [belegPreviewLoading, setBelegPreviewLoading] = useState(false);
  const showInitialLoading = useDelayedLoading(loading && !hasLoaded, 150);
  const showBelegPreviewLoading = useDelayedLoading(belegPreviewLoading, 150);
  const loadSeqRef = useRef(0);
  const belegSeqRef = useRef(0);

  useEscapeKey(belegPreviewLoading || belegPreview !== null, () => {
    belegSeqRef.current += 1;
    setBelegPreviewLoading(false);
    setBelegPreview(null);
  });

  const ladeDaten = useCallback(
    async (zielJahr: number, zielObjektId: number | null) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const [objs, erg] = await Promise.all([
          objekte_liste(),
          anlage_v_berechnen(zielJahr, zielObjektId),
        ]);
        if (seq !== loadSeqRef.current) return;
        setObjekte(objs);
        setAuswertung(erg);
        setHasLoaded(true);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "Steuer-Auswertung konnte nicht berechnet werden.",
        );
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void ladeDaten(jahr, objektId);
  }, [jahr, objektId, ladeDaten]);

  const objektLabel = useMemo(() => {
    if (objektId === null) return "Alle Objekte";
    return (
      objekte.find((o) => o.id === objektId)?.bezeichnung ??
      `Objekt #${objektId}`
    );
  }, [objektId, objekte]);

  function togglePosition(key: string) {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function openOriginalBeleg(belegId: number) {
    const seq = ++belegSeqRef.current;
    setBelegPreviewLoading(true);
    setError(null);
    try {
      const inhalt = await beleg_datei_lesen(belegId);
      if (seq !== belegSeqRef.current) return;
      setBelegPreview(inhalt);
    } catch (err) {
      if (seq !== belegSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Originalbeleg konnte nicht geöffnet werden.",
      );
    } finally {
      if (seq === belegSeqRef.current) {
        setBelegPreviewLoading(false);
      }
    }
  }

  async function handleCsvExport() {
    if (!auswertung || exportBusy) return;
    setExportBusy(true);
    setError(null);
    setExportInfo(null);
    setKofferErgebnis(null);
    try {
      const csvInhalt = buildAnlageVCsv(auswertung, objektLabel);
      const objektSlug =
        objektId === null
          ? "alle-objekte"
          : objektLabel
              .toLowerCase()
              .replace(/[^a-z0-9äöüß]+/gi, "-")
              .replace(/^-+|-+$/g, "") || `objekt-${objektId}`;
      const standardName = `enhed-anlage-v-${auswertung.jahr}-${objektSlug}.csv`;
      const gespeichertPfad = await csv_datei_exportieren(
        standardName,
        csvInhalt,
      );
      if (gespeichertPfad) {
        setExportInfo(`CSV-Export gespeichert: ${gespeichertPfad}`);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "CSV-Export konnte nicht gespeichert werden.",
      );
    } finally {
      setExportBusy(false);
    }
  }

  async function handleSteuerberaterZip() {
    if (!auswertung || exportBusy) return;
    setExportBusy(true);
    setError(null);
    setExportInfo(null);
    setKofferErgebnis(null);
    try {
      const ergebnis = await anlage_v_koffer_exportieren(
        auswertung.jahr,
        objektId,
      );
      if (ergebnis) {
        setKofferErgebnis(ergebnis);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Steuerberater-ZIP konnte nicht erstellt werden.",
      );
    } finally {
      setExportBusy(false);
    }
  }

  function handlePrint() {
    window.print();
  }

  const verfuegbareJahre = auswertung?.verfuegbare_jahre ?? [aktuellesJahr];

  // Balkenwerte als reine Ganzzahlen (0..1000 SVG-Einheiten) ohne Float-Rundungsfehler
  const vergleichsBalken = useMemo(() => {
    if (!auswertung) {
      return { einnahmenEinheiten: 0, kostenEinheiten: 0 };
    }
    const einPos = Math.max(0, auswertung.summe_einnahmen_cent);
    const kosPos = Math.max(0, auswertung.summe_werbungskosten_cent);
    const maxWert = Math.max(einPos, kosPos);
    if (maxWert <= 0) {
      return { einnahmenEinheiten: 0, kostenEinheiten: 0 };
    }
    return {
      einnahmenEinheiten:
        einPos > 0 ? Math.max(12, Math.round((einPos * 1000) / maxWert)) : 0,
      kostenEinheiten:
        kosPos > 0 ? Math.max(12, Math.round((kosPos * 1000) / maxWert)) : 0,
    };
  }, [auswertung]);

  const kostenSegmente = useMemo<KostenSegment[]>(() => {
    if (!auswertung) return [];
    const byKey = new Map(
      auswertung.werbungskosten.map((p) => [p.schluessel, p.betrag_cent]),
    );
    return KOSTEN_SEGMENT_META.filter(
      (meta) =>
        meta.schluessel !== "ohne_kostenart" ||
        (byKey.get("ohne_kostenart") ?? 0) !== 0,
    ).map((meta) => ({
      schluessel: meta.schluessel,
      label: meta.label,
      betragCent: byKey.get(meta.schluessel) ?? 0,
      farbe: meta.farbe,
    }));
  }, [auswertung]);

  const gestapelteSegmente = useMemo(() => {
    const positive = kostenSegmente
      .map((s) => ({ ...s, posCent: Math.max(0, s.betragCent) }))
      .filter((s) => s.posCent > 0);
    const summePos = positive.reduce((acc, s) => acc + s.posCent, 0);
    if (summePos <= 0) return [];

    let cursor = 0;
    return positive.map((s, idx) => {
      const isLast = idx === positive.length - 1;
      const width = isLast
        ? Math.max(0, 1000 - cursor)
        : Math.max(8, Math.round((s.posCent * 1000) / summePos));
      const safeWidth = Math.min(width, 1000 - cursor);
      const x = cursor;
      cursor += safeWidth;
      return { ...s, x, width: safeWidth };
    });
  }, [kostenSegmente]);

  function renderPositionRows(
    bereich: "einnahmen" | "werbungskosten",
    position: AnlageVPosition,
  ) {
    const key = `${bereich}:${position.schluessel}`;
    const hasBuchungen = position.buchungen.length > 0;
    const isExpanded = Boolean(expandedKeys[key]) && hasBuchungen;

    return (
      <div key={key}>
        <button
          type="button"
          onClick={() => hasBuchungen && togglePosition(key)}
          disabled={!hasBuchungen}
          aria-expanded={hasBuchungen ? isExpanded : undefined}
          className={`flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition-colors ${
            hasBuchungen
              ? "hover:bg-[var(--bg-subtle)] cursor-pointer"
              : "cursor-default opacity-75"
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-muted)]">
              {hasBuchungen ? (
                isExpanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]" />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-[var(--text-primary)]">
                  {position.bezeichnung}
                </span>
                <span className="text-xs text-[var(--text-muted)] tabular-nums">
                  {position.anzahl_buchungen === 1
                    ? "1 Buchung"
                    : `${position.anzahl_buchungen} Buchungen`}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] truncate">
                {position.untertitel}
              </p>
            </div>
          </div>

          <div
            className={`shrink-0 text-sm font-semibold tabular-nums ${
              bereich === "einnahmen" && position.betrag_cent > 0
                ? "text-[var(--accent-text)]"
                : position.betrag_cent < 0
                  ? "text-rose-700 dark:text-rose-400"
                  : "text-[var(--text-primary)]"
            }`}
          >
            {formatCent(position.betrag_cent)}
          </div>
        </button>

        {isExpanded && (
          <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 px-5 py-2.5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    <th className="py-1.5 pr-3">Zahlung</th>
                    <th className="py-1.5 pr-3">Objekt / Einheit</th>
                    <th className="py-1.5 pr-3">Aussteller / Beschreibung</th>
                    <th className="py-1.5 pr-3">Kostenart</th>
                    <th className="py-1.5 text-right pr-3">Betrag</th>
                    <th className="py-1.5 text-right print:hidden">Beleg / Buchung</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {position.buchungen.map((b, idx) => (
                    <tr
                      key={`${key}:${b.buchung_id}:${idx}`}
                      className="text-[var(--text-secondary)]"
                    >
                      <td className="py-2 pr-3 whitespace-nowrap tabular-nums">
                        {formatDatum(b.zahlungsdatum)}
                      </td>
                      <td className="py-2 pr-3">
                        <span className="font-medium text-[var(--text-primary)]">
                          {b.objekt_bezeichnung}
                        </span>
                        {b.einheit_bezeichnung && (
                          <span className="text-[var(--text-muted)]">
                            {" "}
                            · {b.einheit_bezeichnung}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <span className="font-medium text-[var(--text-primary)]">
                          {b.aussteller ?? "—"}
                        </span>
                        {b.beschreibung && (
                          <span className="text-[var(--text-muted)]">
                            {" "}
                            — {b.beschreibung}
                          </span>
                        )}
                        {b.betrag_cent !== b.original_betrag_cent && (
                          <span className="ml-1.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                            (Anteil aus {formatCent(b.original_betrag_cent)})
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {b.kostenart_bezeichnung ?? "—"}
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap font-medium text-[var(--text-primary)] tabular-nums">
                        {formatCent(b.betrag_cent)}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap print:hidden">
                        <div className="inline-flex items-center justify-end gap-1">
                          {b.beleg_id ? (
                            <button
                              type="button"
                              onClick={() => void openOriginalBeleg(b.beleg_id!)}
                              className="btn-ghost py-1 px-2 text-xs"
                              title="Originalbeleg ansehen"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Beleg
                            </button>
                          ) : null}
                          {onOpenBuchung && (
                            <button
                              type="button"
                              onClick={() => onOpenBuchung(b.buchung_id)}
                              className="btn-ghost py-1 px-2 text-xs"
                              title="Zur Buchung springen"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                              Buchung
                            </button>
                          )}
                          {!b.beleg_id && !onOpenBuchung && (
                            <span className="text-[var(--text-muted)]">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  const filterUndAktionen = (
    <div className="flex flex-wrap items-center gap-2.5 print:hidden">
      <label className="sr-only" htmlFor="anlage-v-jahr">
        Steuerjahr
      </label>
      <select
        id="anlage-v-jahr"
        value={jahr}
        onChange={(e) => setJahr(Number(e.target.value))}
        className="input-field w-auto min-w-[7rem] tabular-nums"
      >
        {verfuegbareJahre.map((j) => (
          <option key={j} value={j}>
            Jahr {j}
          </option>
        ))}
      </select>

      <label className="sr-only" htmlFor="anlage-v-objekt">
        Objektfilter
      </label>
      <select
        id="anlage-v-objekt"
        value={objektId === null ? "" : String(objektId)}
        onChange={(e) =>
          setObjektId(e.target.value === "" ? null : Number(e.target.value))
        }
        className="input-field w-auto min-w-[12rem]"
      >
        <option value="">Alle Objekte</option>
        {objekte.map((o) => (
          <option key={o.id} value={o.id}>
            {o.bezeichnung}
          </option>
        ))}
      </select>
    </div>
  );

  const exportAktionen = (
    <div className="print:hidden">
      <ActionDropdown
        variant="primary"
        label="Exportieren"
        icon={<Download className="h-4 w-4" />}
        disabled={loading || !auswertung || exportBusy}
        items={[
          {
            id: "steuerberater-zip",
            label: "Komplettpaket für Steuerberater (ZIP)",
            description:
              "CSV-Tabelle, Zusammenfassung & alle Belege nummeriert",
            icon: <Archive className="h-4 w-4" />,
            disabled: loading || !auswertung || exportBusy,
            onSelect: () => void handleSteuerberaterZip(),
          },
          {
            id: "drucken-pdf",
            label: "Übersicht drucken / als PDF",
            description: "Für eigene ELSTER-Eingabe oder Papierordner",
            icon: <Printer className="h-4 w-4" />,
            disabled: loading || !auswertung,
            onSelect: handlePrint,
          },
          {
            id: "buchungsliste-csv",
            label: "Nur Buchungsliste (CSV)",
            description: "Reine Tabelle für Excel / DATEV ohne Belege",
            icon: <Download className="h-4 w-4" />,
            disabled: loading || !auswertung || exportBusy,
            onSelect: () => void handleCsvExport(),
          },
        ]}
      />
    </div>
  );

  const anzahl35a = auswertung?.paragraph_35a_eintraege.length ?? 0;

  return (
    <div className="w-full space-y-5">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.5rem] print:hidden">
          {filterUndAktionen}
          {exportAktionen}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 min-h-[3.5rem]">
          <div>
            <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
              Steuer (Anlage V)
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Einnahmen- und Werbungskosten-Auswertung nach dem strengen
              Zufluss-/Abflussprinzip (§ 11 EStG).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 print:hidden">
            {filterUndAktionen}
            {exportAktionen}
          </div>
        </div>
      )}

      {/* Druck-Kopfzeile für DIN A4 */}
      <div className="hidden print:block border-b border-[var(--border-hairline)] pb-3 text-xs text-[var(--text-secondary)]">
        Steuer (Anlage V) · Steuerjahr <strong>{jahr}</strong> · Auswahl:{" "}
        <strong>{objektLabel}</strong> · Stand:{" "}
        <span className="tabular-nums">{formatDatum(getHeuteIso())}</span>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200 print:hidden">
          {error}
        </div>
      )}

      {exportInfo && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs text-[var(--text-secondary)] print:hidden">
          <span>{exportInfo}</span>
          <button
            type="button"
            onClick={() => setExportInfo(null)}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            aria-label="Hinweis schließen"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {kofferErgebnis && (
        <div className="surface-panel px-4 py-3 text-xs space-y-1.5 print:hidden">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 font-medium text-[var(--accent-text)]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Steuerberater-ZIP erstellt (
                <span className="tabular-nums">
                  {kofferErgebnis.anzahl_belege}{" "}
                  {kofferErgebnis.anzahl_belege === 1 ? "Beleg" : "Belege"}
                </span>
                ,{" "}
                <span className="tabular-nums">
                  {formatDateigroesse(kofferErgebnis.groesse_bytes)}
                </span>
                )
              </span>
            </div>
            <button
              type="button"
              onClick={() => setKofferErgebnis(null)}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              aria-label="Erfolgsmeldung schließen"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="font-mono break-all text-[var(--text-secondary)]">
            {kofferErgebnis.ziel_pfad}
          </div>
          {kofferErgebnis.fehlende_belege.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200 space-y-0.5">
              <div className="font-semibold">
                Hinweis: {kofferErgebnis.fehlende_belege.length}{" "}
                {kofferErgebnis.fehlende_belege.length === 1
                  ? "verknüpfte Belegdatei fehlt"
                  : "verknüpfte Belegdateien fehlen"}{" "}
                im Datenordner
              </div>
              <div className="font-mono break-all text-[11px]">
                {kofferErgebnis.fehlende_belege.join(", ")}
              </div>
            </div>
          )}
        </div>
      )}

      {!hasLoaded ? (
        showInitialLoading ? (
          <div className="py-12 text-sm text-[var(--text-muted)]">
            Steuer-Auswertung wird berechnet …
          </div>
        ) : null
      ) : auswertung ? (
        <>
          {/* Ruhige Visualisierung: Einnahmen vs. Werbungskosten & Kostenverteilung */}
          <section className="surface-panel overflow-hidden grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
            {/* Links: Horizontaler Vergleichsbalken Einnahmen vs. Werbungskosten -> Überschuss / Verlust */}
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-[var(--text-secondary)]">
                    Überschuss / Verlust {auswertung.jahr} (vor AfA)
                  </div>
                  <div
                    className={`mt-1 text-2xl font-bold tracking-[-0.025em] tabular-nums ${
                      auswertung.ergebnis_cent < 0
                        ? "text-rose-700 dark:text-rose-400"
                        : "text-[var(--accent-text)]"
                    }`}
                  >
                    {formatCent(auswertung.ergebnis_cent)}
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-xs text-[var(--text-muted)]">
                    § 35a Lohnanteile
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                    {formatCent(auswertung.summe_lohnanteil_35a_cent)}
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: "var(--chart-income)" }}
                      />
                      Einnahmen
                    </span>
                    <span className="font-semibold text-[var(--accent-text)]">
                      {formatCent(auswertung.summe_einnahmen_cent)}
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 1000 10"
                    preserveAspectRatio="none"
                    className="h-2.5 w-full overflow-hidden rounded-full"
                    role="img"
                    aria-label={`Einnahmen ${formatCent(auswertung.summe_einnahmen_cent)}`}
                  >
                    <rect
                      x={0}
                      y={0}
                      width={1000}
                      height={10}
                      rx={5}
                      fill="var(--bg-subtle)"
                    />
                    {vergleichsBalken.einnahmenEinheiten > 0 && (
                      <rect
                        x={0}
                        y={0}
                        width={vergleichsBalken.einnahmenEinheiten}
                        height={10}
                        rx={5}
                        fill="var(--chart-income)"
                      />
                    )}
                  </svg>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: "var(--chart-expense)" }}
                      />
                      Werbungskosten
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {formatCent(auswertung.summe_werbungskosten_cent)}
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 1000 10"
                    preserveAspectRatio="none"
                    className="h-2.5 w-full overflow-hidden rounded-full"
                    role="img"
                    aria-label={`Werbungskosten ${formatCent(auswertung.summe_werbungskosten_cent)}`}
                  >
                    <rect
                      x={0}
                      y={0}
                      width={1000}
                      height={10}
                      rx={5}
                      fill="var(--bg-subtle)"
                    />
                    {vergleichsBalken.kostenEinheiten > 0 && (
                      <rect
                        x={0}
                        y={0}
                        width={vergleichsBalken.kostenEinheiten}
                        height={10}
                        rx={5}
                        fill="var(--chart-expense)"
                      />
                    )}
                  </svg>
                </div>
              </div>
            </div>

            {/* Rechts: Kostenverteilung als schlanker gestapelter Balken + kompakte Legende */}
            <div className="p-5 flex flex-col justify-between gap-4">
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-xs font-medium text-[var(--text-secondary)]">
                  Kostenverteilung ({auswertung.jahr})
                </div>
                <div className="text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatCent(auswertung.summe_werbungskosten_cent)}
                </div>
              </div>

              <svg
                viewBox="0 0 1000 14"
                preserveAspectRatio="none"
                className="h-3.5 w-full overflow-hidden rounded-full"
                role="img"
                aria-label="Verteilung der Werbungskosten"
              >
                <rect
                  x={0}
                  y={0}
                  width={1000}
                  height={14}
                  rx={7}
                  fill="var(--bg-subtle)"
                />
                {gestapelteSegmente.map((seg) => (
                  <rect
                    key={seg.schluessel}
                    x={seg.x}
                    y={0}
                    width={seg.width}
                    height={14}
                    fill={seg.farbe}
                  />
                ))}
              </svg>

              <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs tabular-nums">
                {kostenSegmente.map((seg) => (
                  <div
                    key={seg.schluessel}
                    className="flex items-baseline justify-between gap-2 min-w-0"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] truncate">
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: seg.farbe }}
                      />
                      <span className="truncate">{seg.label}</span>
                    </span>
                    <span className="font-medium text-[var(--text-primary)] shrink-0">
                      {formatCent(seg.betragCent)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Prüf-Fokus statt Beleg-Flut */}
          <section className="space-y-2.5">
            {auswertung.pruef_hinweise.length === 0 ? (
              <div className="surface-panel flex items-center gap-2.5 px-5 py-3 text-sm">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
                <span className="font-medium text-[var(--accent-text)]">
                  Keine offenen Prüfpunkte – bereit für den Export
                </span>
              </div>
            ) : (
              <>
                <h2 className="section-heading">
                  Offene Prüfpunkte ({auswertung.pruef_hinweise.length})
                </h2>
                <div className="surface-panel divide-y divide-[var(--border-hairline)]">
                  {auswertung.pruef_hinweise.map((h, idx) => {
                    const istWarnung = h.schweregrad === "warnung";
                    const istVorjahrHinweis =
                      h.kategorie === "vorjahr_fehlend" ||
                      h.kategorie === "vorjahr_unvollstaendig";
                    const zeigeBetrag =
                      !istVorjahrHinweis || h.betrag_cent !== 0;

                    return (
                      <div
                        key={`${h.kategorie}:${h.buchung_id}:${idx}`}
                        className="px-5 py-3"
                      >
                        <ListCardHeader
                          stackBelow="lg"
                          actions={
                            <>
                              {zeigeBetrag && (
                                <span className="text-xs font-semibold text-[var(--text-primary)] tabular-nums mr-1">
                                  {formatCent(h.betrag_cent)}
                                </span>
                              )}
                              {h.beleg_id && (
                                <button
                                  type="button"
                                  onClick={() => void openOriginalBeleg(h.beleg_id!)}
                                  className="btn-ghost py-1 px-2 text-xs print:hidden"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  Beleg
                                </button>
                              )}
                              {h.kategorie === "zinsabgleich" ? (
                                onOpenFinanzierungen && (
                                  <button
                                    type="button"
                                    onClick={onOpenFinanzierungen}
                                    className="btn-ghost py-1 px-2.5 text-xs print:hidden"
                                  >
                                    Zu Finanzierungen
                                    <ArrowUpRight className="h-3.5 w-3.5" />
                                  </button>
                                )
                              ) : (
                                h.buchung_id > 0 &&
                                onOpenBuchung && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenBuchung(h.buchung_id)}
                                    className="btn-ghost py-1 px-2.5 text-xs print:hidden"
                                  >
                                    Zur Buchung
                                    <ArrowUpRight className="h-3.5 w-3.5" />
                                  </button>
                                )
                              )}
                            </>
                          }
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            {istWarnung ? (
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                            ) : (
                              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                            )}
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                                <span>{h.titel}</span>
                                {istVorjahrHinweis && (
                                  <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                                    Vorjahresvergleich
                                  </span>
                                )}
                                {h.objekt_bezeichnung && (
                                  <span className="font-normal text-[var(--text-muted)]">
                                    · {h.objekt_bezeichnung}
                                  </span>
                                )}
                                {h.datum && (
                                  <span className="font-normal text-[var(--text-muted)] tabular-nums">
                                    · {formatDatum(h.datum)}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[var(--text-secondary)]">
                                {h.beschreibung}
                              </p>
                            </div>
                          </div>
                        </ListCardHeader>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          {/* Kompakte Summen-Aufstellung: Einnahmen -> Werbungskosten -> Ergebnis -> § 35a-Summe */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section-heading">
                Aufstellung Anlage V — {objektLabel} ({auswertung.jahr})
              </h2>
              <span className="text-xs text-[var(--text-muted)] print:hidden">
                Klick auf eine Position zeigt Einzelbuchungen
              </span>
            </div>

            <div className="surface-panel overflow-hidden divide-y divide-[var(--border-hairline)]">
              {/* Abschnitt: Einnahmen */}
              <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Einnahmen (§ 11 EStG — Zufluss {auswertung.jahr})
              </div>
              {auswertung.einnahmen.map((pos) =>
                renderPositionRows("einnahmen", pos),
              )}
              <div className="flex items-center justify-between bg-[var(--bg-subtle)]/50 px-5 py-3 text-sm font-semibold">
                <span className="text-[var(--text-primary)]">
                  Summe Einnahmen
                </span>
                <span className="text-[var(--accent-text)] tabular-nums">
                  {formatCent(auswertung.summe_einnahmen_cent)}
                </span>
              </div>

              {/* Abschnitt: Werbungskosten */}
              <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Werbungskosten (§ 11 EStG — Abfluss {auswertung.jahr})
              </div>
              {auswertung.werbungskosten.map((pos) =>
                renderPositionRows("werbungskosten", pos),
              )}
              <div className="flex items-center justify-between bg-[var(--bg-subtle)]/50 px-5 py-3 text-sm font-semibold">
                <span className="text-[var(--text-primary)]">
                  Summe Werbungskosten
                </span>
                <span className="text-[var(--text-primary)] tabular-nums">
                  {formatCent(auswertung.summe_werbungskosten_cent)}
                </span>
              </div>

              {/* Ergebniszeile */}
              <div className="flex items-center justify-between gap-4 bg-[var(--bg-subtle)] px-5 py-3.5">
                <div>
                  <div className="text-sm font-bold text-[var(--text-primary)]">
                    Ergebnis (Überschuss / Verlust vor AfA)
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {auswertung.afa_hinweis}
                  </p>
                </div>
                <span
                  className={`shrink-0 text-base font-bold tabular-nums ${
                    auswertung.ergebnis_cent < 0
                      ? "text-rose-700 dark:text-rose-400"
                      : "text-[var(--accent-text)]"
                  }`}
                >
                  {formatCent(auswertung.ergebnis_cent)}
                </span>
              </div>

              {/* Kompakte § 35a-Summenzeile (Einzeleinträge klappen erst bei Klick auf) */}
              <div>
                <button
                  type="button"
                  onClick={() => anzahl35a > 0 && setExpanded35a((prev) => !prev)}
                  disabled={anzahl35a === 0}
                  aria-expanded={anzahl35a > 0 ? expanded35a : undefined}
                  className={`flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition-colors ${
                    anzahl35a > 0
                      ? "hover:bg-[var(--bg-subtle)] cursor-pointer"
                      : "cursor-default opacity-75"
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-muted)]">
                      {anzahl35a > 0 ? (
                        expanded35a ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-[var(--text-primary)]">
                          Haushaltsnahe Dienstleistungen &amp; Handwerkerleistungen (§ 35a EStG)
                        </span>
                        <span className="text-xs text-[var(--text-muted)] tabular-nums">
                          {anzahl35a === 1 ? "1 Eintrag" : `${anzahl35a} Einträge`}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--text-muted)] truncate">
                        Ausgewiesene Lohnanteile aus bezahlten Buchungen ({auswertung.jahr})
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {formatCent(auswertung.summe_lohnanteil_35a_cent)}
                  </div>
                </button>

                {expanded35a && anzahl35a > 0 && (
                  <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 px-5 py-2.5">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            <th className="py-1.5 pr-3">Zahlung</th>
                            <th className="py-1.5 pr-3">Objekt / Einheit</th>
                            <th className="py-1.5 pr-3">Aussteller / Leistung</th>
                            <th className="py-1.5 pr-3">Kostenart</th>
                            <th className="py-1.5 text-right pr-3">Bruttobetrag</th>
                            <th className="py-1.5 text-right pr-3">Lohnanteil § 35a</th>
                            <th className="py-1.5 text-right print:hidden">Beleg / Buchung</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {auswertung.paragraph_35a_eintraege.map((e) => (
                            <tr
                              key={e.buchung_id}
                              className="text-[var(--text-secondary)]"
                            >
                              <td className="py-2 pr-3 whitespace-nowrap tabular-nums">
                                {formatDatum(e.zahlungsdatum)}
                              </td>
                              <td className="py-2 pr-3">
                                <span className="font-medium text-[var(--text-primary)]">
                                  {e.objekt_bezeichnung}
                                </span>
                                {e.einheit_bezeichnung && (
                                  <span className="text-[var(--text-muted)]">
                                    {" "}
                                    · {e.einheit_bezeichnung}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 pr-3">
                                <span className="font-medium text-[var(--text-primary)]">
                                  {e.aussteller ?? "—"}
                                </span>
                                {e.beschreibung && (
                                  <span className="text-[var(--text-muted)]">
                                    {" "}
                                    — {e.beschreibung}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 pr-3 whitespace-nowrap">
                                {e.kostenart_bezeichnung ?? "—"}
                              </td>
                              <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                                {formatCent(e.betrag_brutto_cent)}
                              </td>
                              <td className="py-2 pr-3 text-right whitespace-nowrap font-semibold text-[var(--text-primary)] tabular-nums">
                                {formatCent(e.lohnanteil_35a_cent)}
                              </td>
                              <td className="py-2 text-right whitespace-nowrap print:hidden">
                                <div className="inline-flex items-center justify-end gap-1">
                                  {e.beleg_id ? (
                                    <button
                                      type="button"
                                      onClick={() => void openOriginalBeleg(e.beleg_id!)}
                                      className="btn-ghost py-1 px-2 text-xs"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                      Beleg
                                    </button>
                                  ) : null}
                                  {onOpenBuchung && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenBuchung(e.buchung_id)}
                                      className="btn-ghost py-1 px-2 text-xs"
                                      title="Zur Buchung springen"
                                    >
                                      <ArrowUpRight className="h-3.5 w-3.5" />
                                      Buchung
                                    </button>
                                  )}
                                  {!e.beleg_id && !onOpenBuchung && (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Objekt-Aufschlüsselung bei "Alle Objekte" */}
          {objektId === null && auswertung.objekte.length > 1 && (
            <section className="space-y-2.5">
              <h2 className="section-heading">Ergebnis nach Objekten</h2>
              <div className="surface-panel overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      <th className="px-5 py-2.5">Objekt</th>
                      <th className="px-5 py-2.5 text-right">Einnahmen</th>
                      <th className="px-5 py-2.5 text-right">Werbungskosten</th>
                      <th className="px-5 py-2.5 text-right">
                        Überschuss / Verlust
                      </th>
                      <th className="px-5 py-2.5 text-right">
                        § 35a Lohnanteile
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {auswertung.objekte.map((o) => (
                      <tr
                        key={o.objekt_id}
                        onClick={() => setObjektId(o.objekt_id)}
                        className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                      >
                        <td className="px-5 py-2.5 font-medium text-[var(--text-primary)]">
                          {o.objekt_bezeichnung}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-[var(--accent-text)]">
                          {formatCent(o.summe_einnahmen_cent)}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-[var(--text-primary)]">
                          {formatCent(o.summe_werbungskosten_cent)}
                        </td>
                        <td
                          className={`px-5 py-2.5 text-right font-semibold tabular-nums ${
                            o.ergebnis_cent < 0
                              ? "text-rose-700 dark:text-rose-400"
                              : "text-[var(--accent-text)]"
                          }`}
                        >
                          {formatCent(o.ergebnis_cent)}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-[var(--text-secondary)]">
                          {formatCent(o.summe_lohnanteil_35a_cent)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      ) : null}

      {/* Modal: Originalbeleg ansehen */}
      {(belegPreviewLoading || belegPreview) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="anlage-v-beleg-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              belegSeqRef.current += 1;
              setBelegPreviewLoading(false);
              setBelegPreview(null);
            }
          }}
        >
          <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
              <h3
                id="anlage-v-beleg-title"
                className="text-base font-semibold text-[var(--text-primary)] truncate"
              >
                {belegPreview?.dateiname ?? "Originalbeleg"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  belegSeqRef.current += 1;
                  setBelegPreviewLoading(false);
                  setBelegPreview(null);
                }}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-auto">
              {belegPreviewLoading ? (
                <div className="h-[38rem] flex items-center justify-center text-sm text-[var(--text-muted)]">
                  {showBelegPreviewLoading ? "Beleg wird geladen …" : null}
                </div>
              ) : belegPreview ? (
                <PdfPreview
                  base64Daten={belegPreview.base64_daten}
                  mimeType={belegPreview.mime_type}
                  dateiname={belegPreview.dateiname}
                  className="h-[38rem]"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
