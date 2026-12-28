import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Eye,
  FolderOpen,
  X,
} from "lucide-react";
import type {
  Beleg,
  BelegDateiInhalt,
  Buchung,
  Einheit,
  Objekt,
} from "../types/domain";
import { formatCent, formatDatum } from "../lib/format";
import { useEscapeKey } from "../lib/useEscapeKey";
import { useAsyncState } from "../hooks/useAsyncState";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import {
  beleg_datei_lesen,
  belege_liste,
  buchungen_liste,
  einheiten_liste,
  objekte_liste,
} from "../lib/tauri";
import { BelegSplitPruefung, type GeladenerBeleg } from "./BelegSplitPruefung";
import { GiroCodeModal } from "./GiroCodeModal";
import { fileToBytesAndBase64, PdfPreview } from "./PdfPreview";
import {
  FilterColumn,
  PropertyFilter,
  ResetFilters,
  SearchFilter,
  YearFilter,
  useAmountFilter,
} from "./ui/TableFilters";
import { SegmentedControl } from "./ui/ActionControls";
import { ListCardHeader } from "./ui/ListCardHeader";

interface BelegeViewProps {
  embedded?: boolean;
  focusBelegId?: number | null;
  onFocusBelegHandled?: () => void;
}

interface BelegZeile {
  beleg: Beleg;
  linked: Buchung[];
  datumIso: string | null;
  jahr: number | null;
  ausstellerLabel: string;
  objektIds: number[];
  einheitIds: number[];
  objektLabel: string;
  einheitLabel: string;
  dateiTyp: "pdf" | "bild";
  status: "offen" | "bezahlt" | "unverknuepft";
  istSplit: boolean;
  summeCent: number;
}

function extrahiereBelegDatumAusPfad(relativerPfad: string): string | null {
  const match = /\/(\d{4}-\d{2}-\d{2})_/.exec(relativerPfad);
  if (match) return match[1];
  const jahrMatch = /^belege\/(\d{4})\//.exec(relativerPfad);
  return jahrMatch ? `${jahrMatch[1]}-01-01` : null;
}

interface BelegeSnapshot {
  belege: Beleg[];
  buchungen: Buchung[];
  objekte: Objekt[];
  einheiten: Einheit[];
}

export function BelegeView({ embedded = false, focusBelegId = null, onFocusBelegHandled }: BelegeViewProps) {
  const {
    data: snapshot,
    error: loadError,
    hasLoaded,
    isLoading: loading,
    showInitialLoading,
    run: runLoad,
  } = useAsyncState<BelegeSnapshot>();
  const belege = snapshot?.belege ?? [];
  const buchungen = snapshot?.buchungen ?? [];
  const objekte = snapshot?.objekte ?? [];
  const einheiten = snapshot?.einheiten ?? [];
  const [actionError, setActionError] = useState<string | null>(null);
  const error = actionError ?? loadError;

  const [aktiveDatei, setAktiveDatei] = useState<GeladenerBeleg | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // Spaltenfilter
  const [filterJahr, setFilterJahr] = useState<number | "">("");
  const [filterAussteller, setFilterAussteller] = useState("");
  const [filterObjektId, setFilterObjektId] = useState<number | "">("");
  const [filterEinheitId, setFilterEinheitId] = useState<number | "">("");
  const [filterDateiTyp, setFilterDateiTyp] = useState<"alle" | "pdf" | "bild">(
    "alle",
  );
  const [filterDateiText, setFilterDateiText] = useState("");
  const [filterStatus, setFilterStatus] = useState<
    "alle" | "offen" | "bezahlt" | "unverknuepft"
  >("alle");
  const [filterSplit, setFilterSplit] = useState<"alle" | "einzel" | "split">(
    "alle",
  );
  const { count: amountCount, matches: matchesAmount, controls: amountControls, reset: resetAmount } = useAmountFilter();
  // Vorschau-Modal für archivierte Belege
  const [previewBeleg, setPreviewBeleg] = useState<Beleg | null>(null);
  const [previewInhalt, setPreviewInhalt] = useState<BelegDateiInhalt | null>(
    null,
  );
  const [previewLoading, setPreviewLoading] = useState(false);
  const showPreviewLoading = useDelayedLoading(previewLoading, 150);

  // GiroCode-Modal direkt nach dem Speichern einer offenen Ausgabe
  const [giroBuchung, setGiroBuchung] = useState<Buchung | null>(null);
  const previewSeqRef = useRef(0);

  const closeArchivedPreview = useCallback(() => {
    previewSeqRef.current += 1;
    setPreviewBeleg(null);
    setPreviewLoading(false);
    setPreviewInhalt(null);
  }, []);

  useEscapeKey(previewBeleg !== null, closeArchivedPreview);

  const loadAll = useCallback(async () => {
    setActionError(null);
    await runLoad(async () => {
      const [belList, buchList, objList, einhList] = await Promise.all([
        belege_liste(),
        buchungen_liste(),
        objekte_liste(),
        einheiten_liste(),
      ]);
      return {
        belege: belList,
        buchungen: buchList,
        objekte: objList,
        einheiten: einhList,
      };
    }, "Belegarchiv konnte nicht geladen werden.");
  }, [runLoad]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleFileSelect = useCallback(async (file: File) => {
    setActionError(null);
    if (!file.type.startsWith("image/") && file.type !== "application/pdf" && !/\.(pdf|jpe?g|png|webp)$/i.test(file.name)) {
      setActionError("Bitte wählen Sie eine PDF-Datei oder ein Bild, zum Beispiel JPEG, PNG oder WebP.");
      return;
    }
    try {
      const { bytes, base64 } = await fileToBytesAndBase64(file);
      const mimeType =
        file.type ||
        (file.name.toLowerCase().endsWith(".pdf")
          ? "application/pdf"
          : "image/jpeg");
      setAktiveDatei({
        dateiname: file.name,
        mimeType,
        bytes,
        base64,
        quellPfad: null,
      });
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Datei konnte nicht eingelesen werden.",
      );
    }
  }, []);

  async function openArchivedPreview(beleg: Beleg) {
    setActionError(null);
    const seq = ++previewSeqRef.current;
    setPreviewBeleg(beleg);
    setPreviewInhalt(null);
    setPreviewLoading(true);
    try {
      const inhalt = await beleg_datei_lesen(beleg.id);
      if (seq !== previewSeqRef.current) return;
      setPreviewInhalt(inhalt);
    } catch (err) {
      if (seq !== previewSeqRef.current) return;
      setActionError(
        err instanceof Error
          ? err.message
          : "Belegdatei konnte nicht geladen werden.",
      );
      setPreviewBeleg(null);
    } finally {
      if (seq === previewSeqRef.current) {
        setPreviewLoading(false);
      }
    }
  }

  useEffect(() => {
    if (focusBelegId === null || !hasLoaded) return;
    const target = belege.find((beleg) => beleg.id === focusBelegId);
    if (target) void openArchivedPreview(target);
    else setActionError("Dieser Beleg ist im Archiv nicht mehr vorhanden.");
    onFocusBelegHandled?.();
  }, [focusBelegId, hasLoaded, belege, onFocusBelegHandled]);

  const zeilen = useMemo<BelegZeile[]>(() => {
    const objById = new Map(objekte.map((o) => [o.id, o.bezeichnung]));
    const einhById = new Map(einheiten.map((e) => [e.id, e.bezeichnung]));

    const byBeleg = new Map<number, Buchung[]>();
    for (const b of buchungen) {
      if (b.beleg_id === null) continue;
      const linked = byBeleg.get(b.beleg_id);
      if (linked) linked.push(b);
      else byBeleg.set(b.beleg_id, [b]);
    }

    return belege.map((beleg) => {
      const linked = byBeleg.get(beleg.id) ?? [];
      const datumIso =
        linked
          .map((b) => b.zahlungsdatum ?? b.leistungszeitraum_von)
          .find((d): d is string => Boolean(d && /^\d{4}-\d{2}-\d{2}/.test(d))) ??
        extrahiereBelegDatumAusPfad(beleg.relativer_pfad);
      const jahr = datumIso ? Number(datumIso.slice(0, 4)) : null;

      const ausstellerSet = Array.from(
        new Set(
          linked
            .map((b) => b.aussteller?.trim())
            .filter((v): v is string => Boolean(v)),
        ),
      );
      const ausstellerLabel =
        ausstellerSet.length > 0 ? ausstellerSet.join(", ") : "—";

      const objektIds = Array.from(new Set(linked.map((b) => b.objekt_id)));
      const einheitIds = Array.from(
        new Set(
          linked
            .map((b) => b.einheit_id)
            .filter((id): id is number => id !== null),
        ),
      );

      const objektLabel =
        objektIds.length > 0
          ? objektIds
              .map((id) => objById.get(id) ?? `Objekt #${id}`)
              .join(", ")
          : "—";
      const einheitLabel =
        einheitIds.length > 0
          ? einheitIds
              .map((id) => einhById.get(id) ?? `Einheit #${id}`)
              .join(", ")
          : linked.length > 0
            ? "Gesamtobjekt"
            : "Unverknüpft";

      const dateiTyp =
        beleg.mime_type === "application/pdf" ||
        beleg.original_dateiname.toLowerCase().endsWith(".pdf")
          ? "pdf"
          : "bild";

      const status: BelegZeile["status"] =
        linked.length === 0
          ? "unverknuepft"
          : linked.some((b) => b.zahlungsstatus === "offen")
            ? "offen"
            : "bezahlt";

      const summeCent = linked.reduce(
        (acc, b) => acc + b.betrag_brutto_cent,
        0,
      );

      return {
        beleg,
        linked,
        datumIso,
        jahr,
        ausstellerLabel,
        objektIds,
        einheitIds,
        objektLabel,
        einheitLabel,
        dateiTyp,
        status,
        istSplit: linked.length > 1,
        summeCent,
      };
    });
  }, [belege, buchungen, objekte, einheiten]);

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    for (const z of zeilen) {
      if (z.jahr) years.add(z.jahr);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [zeilen]);

  const gefilterteZeilen = useMemo(() => {
    const qAussteller = filterAussteller.trim().toLowerCase();
    const qDatei = filterDateiText.trim().toLowerCase();

    return zeilen.filter((z) => {
      if (filterJahr !== "" && z.jahr !== filterJahr) return false;

      if (qAussteller) {
        const hay = [
          z.ausstellerLabel,
          ...z.linked.map((b) => b.beschreibung ?? ""),
          ...z.linked.map((b) => b.verwendungszweck ?? ""),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(qAussteller)) return false;
      }

      if (filterObjektId !== "" && !z.objektIds.includes(filterObjektId)) {
        return false;
      }
      if (filterEinheitId !== "" && !z.einheitIds.includes(filterEinheitId)) {
        return false;
      }
      if (filterDateiTyp !== "alle" && z.dateiTyp !== filterDateiTyp) {
        return false;
      }
      if (qDatei) {
        const hay = `${z.beleg.original_dateiname} ${z.beleg.relativer_pfad} ${z.beleg.sha256}`.toLowerCase();
        if (!hay.includes(qDatei)) return false;
      }
      if (filterStatus !== "alle" && z.status !== filterStatus) {
        return false;
      }
      if (filterSplit === "einzel" && z.linked.length !== 1) return false;
      if (filterSplit === "split" && !z.istSplit) return false;

      return matchesAmount(z.summeCent);
    });
  }, [
    zeilen,
    filterJahr,
    filterAussteller,
    filterObjektId,
    filterEinheitId,
    filterDateiTyp,
    filterDateiText,
    filterStatus,
    filterSplit,
    matchesAmount,
  ]);

  const ausstellerFilterCount = filterAussteller.trim() !== "" ? 1 : 0;
  const objektEinheitFilterCount =
    (filterObjektId !== "" ? 1 : 0) + (filterEinheitId !== "" ? 1 : 0);
  const dateiFilterCount =
    (filterDateiTyp !== "alle" ? 1 : 0) +
    (filterDateiText.trim() !== "" ? 1 : 0);
  const statusFilterCount =
    (filterStatus !== "alle" ? 1 : 0) + (filterSplit !== "alle" ? 1 : 0);
  const activeColumnFilterCount =
    ausstellerFilterCount +
    objektEinheitFilterCount +
    dateiFilterCount +
    statusFilterCount +
    amountCount;

  function resetColumnFilters() {
    setFilterAussteller("");
    setFilterObjektId("");
    setFilterEinheitId("");
    setFilterDateiTyp("alle");
    setFilterDateiText("");
    setFilterStatus("alle");
    setFilterSplit("alle");
    resetAmount();
  }

  const filterProps = { results: hasLoaded ? gefilterteZeilen.length : null };

  const preview = previewBeleg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="beleg-preview-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeArchivedPreview();
          }}
        >
          <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
              <div className="min-w-0">
                <h3
                  id="beleg-preview-title"
                  className="text-base font-semibold text-[var(--text-primary)] truncate"
                >
                  {previewBeleg.original_dateiname}
                </h3>
                <p className="font-mono text-xs text-[var(--text-secondary)] truncate">
                  {previewBeleg.relativer_pfad} · SHA-256:{" "}
                  {previewBeleg.sha256}
                </p>
              </div>
              <button
                type="button"
                onClick={closeArchivedPreview}
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-auto">
              {previewLoading ? (
                <div className="py-16 text-center text-sm text-[var(--text-secondary)]">
                  {showPreviewLoading ? "Belegdatei wird geladen …" : "\u00A0"}
                </div>
              ) : previewInhalt ? (
                <PdfPreview
                  base64Daten={previewInhalt.base64_daten}
                  mimeType={previewInhalt.mime_type}
                  dateiname={previewInhalt.dateiname}
                  className="h-[38rem]"
                />
              ) : null}
            </div>
          </div>
        </div>
      );

  if (aktiveDatei) {
    return (
      <>
        {preview}
        {error && <p role="alert">{error}</p>}
        <BelegSplitPruefung
          datei={aktiveDatei}
          objekte={objekte}
          einheiten={einheiten}
          onAbbrechen={() => setAktiveDatei(null)}
          onGespeichert={() => {
            void loadAll();
          }}
          onOpenGiroCode={(b) => setGiroBuchung(b)}
        />
        {giroBuchung && (
          <GiroCodeModal
            buchung={giroBuchung}
            onClose={() => setGiroBuchung(null)}
            onBezahlt={() => {
              void loadAll();
            }}
          />
        )}
      </>
    );
  }

  return (
    <div className="w-full space-y-6">
      {!embedded && (
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Belege
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            PDFs oder Handyfotos hochladen, optional per KI vorausfüllen,
            aufteilen und SHA-256-geprüft ablegen.
          </p>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Upload / Drag & Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files.length > 1) {
            setActionError("Bitte ziehen Sie immer nur einen Beleg auf einmal hierher.");
            return;
          }
          const file = e.dataTransfer.files?.[0];
          if (file) void handleFileSelect(file);
        }}
        className={`rounded-xl border border-dashed bg-[var(--bg-surface)] p-5 transition-colors ${
          dragOver
            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
            : "border-[var(--border-strong)] hover:border-[var(--accent)]"
        }`}
      >
        <ListCardHeader
          stackBelow="md"
          className="items-center"
          actions={
            <label className="btn-primary cursor-pointer shrink-0 focus-within:ring-2 focus-within:ring-[var(--accent-ring)]">
              <FolderOpen className="h-4 w-4" />
              Belegdatei auswählen
              <input
                type="file"
                accept=".pdf,image/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileSelect(file);
                  e.target.value = "";
                }}
              />
            </label>
          }
        >
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Neuen Beleg hochladen
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Ziehen Sie eine Rechnung (PDF, JPEG, PNG oder WebP) hierher. Im nächsten Schritt prüfen Sie die Angaben.
            </p>
            {hasLoaded && objekte.length === 0 && (
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                Hinweis: Bitte legen Sie zuerst unter „Objekte &amp; Einheiten“
                mindestens ein Objekt an, um Belege verbuchen zu können.
              </p>
            )}
          </div>
        </ListCardHeader>
      </div>

      {/* Belegarchiv mit fester Toolbar und Spaltenfiltern */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.5rem]">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="section-heading">Abgelegte Originalbelege</h2>
            <YearFilter years={availableYears} value={filterJahr} onChange={setFilterJahr} />
            <span
              className="min-w-[4.5rem] text-xs text-[var(--text-muted)] tabular-nums"
              aria-hidden={!hasLoaded}
            >
              {hasLoaded
                ? `${gefilterteZeilen.length} von ${belege.length}`
                : "\u00A0"}
            </span>
          </div>

          <ResetFilters count={activeColumnFilterCount} reset={resetColumnFilters} />
        </div>

        <div className="surface-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    <th className="py-2.5 px-4">Datum</th>

                    <FilterColumn {...filterProps} label="Aussteller" count={ausstellerFilterCount} reset={() => setFilterAussteller("")}>
                      <SearchFilter label="Aussteller, Beschreibung oder Zweck" value={filterAussteller} onChange={setFilterAussteller} />
                    </FilterColumn>
                    <FilterColumn {...filterProps} label="Objekt / Einheit" count={objektEinheitFilterCount}
                      reset={() => { setFilterObjektId(""); setFilterEinheitId(""); }}>
                      <PropertyFilter objekte={objekte} einheiten={einheiten}
                        objektId={filterObjektId} einheitId={filterEinheitId}
                        onObjekt={setFilterObjektId} onEinheit={setFilterEinheitId} />
                    </FilterColumn>
                    <FilterColumn {...filterProps} label="Datei / Typ" count={dateiFilterCount}
                      reset={() => { setFilterDateiTyp("alle"); setFilterDateiText(""); }}>
                      <SearchFilter label="Dateiname, Archivpfad oder Prüfsumme" value={filterDateiText} onChange={setFilterDateiText} />
                      <SegmentedControl ariaLabel="Dateityp" value={filterDateiTyp} onChange={setFilterDateiTyp}
                        options={[
                          { value: "alle", label: "Alle" },
                          { value: "pdf", label: "PDF" },
                          { value: "bild", label: "Bild" },
                        ]} />
                    </FilterColumn>
                    <FilterColumn {...filterProps} label="Buchungen / Status" count={statusFilterCount}
                      reset={() => { setFilterStatus("alle"); setFilterSplit("alle"); }}>
                      <SegmentedControl size="sm" ariaLabel="Zahlungsstatus" value={filterStatus} onChange={setFilterStatus}
                        options={[
                          { value: "alle", label: "Alle" },
                          { value: "offen", label: "Offen" },
                          { value: "bezahlt", label: "Bezahlt" },
                          { value: "unverknuepft", label: "Ohne Buchung" },
                        ]} />
                      <SegmentedControl size="sm" ariaLabel="Aufteilung" value={filterSplit} onChange={setFilterSplit}
                        options={[
                          { value: "alle", label: "Alle" },
                          { value: "einzel", label: "Einzelbuchung" },
                          { value: "split", label: "Aufgeteilt" },
                        ]} />
                    </FilterColumn>
                    <FilterColumn {...filterProps} label="Summe" count={amountCount} reset={resetAmount} right>
                      {amountControls}
                    </FilterColumn>
                    <th className="py-2.5 px-4 text-right">Aktion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {!hasLoaded ? (
                    <tr aria-busy={loading}>
                      <td
                        colSpan={7}
                        className="p-10 text-center text-sm text-[var(--text-secondary)]"
                      >
                        {showInitialLoading ? "Belege werden geladen …" : "\u00A0"}
                      </td>
                    </tr>
                  ) : gefilterteZeilen.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="p-10 text-center text-sm text-[var(--text-muted)]"
                      >
                        <div>{belege.length
                          ? "Keine Belege für diese Auswahl gefunden."
                          : "Hier erscheinen Ihre Belege, sobald Sie die erste Rechnung abgelegt haben."}</div>
                        {(activeColumnFilterCount > 0 || filterJahr !== "") && (
                          <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
                            {activeColumnFilterCount > 0 && (
                              <button
                                type="button"
                                onClick={resetColumnFilters}
                                className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                              >
                                Spaltenfilter zurücksetzen
                              </button>
                            )}
                            {filterJahr !== "" && (
                              <button
                                type="button"
                                onClick={() => setFilterJahr("")}
                                className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                              >
                                Alle Jahre anzeigen
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : (
                    gefilterteZeilen.map((z) => {
                      const statusPill =
                        z.status === "offen"
                          ? {
                              label: "Offen",
                              cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300",
                            }
                          : z.status === "bezahlt"
                            ? {
                                label: "Bezahlt",
                                cls: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300",
                              }
                            : {
                                label: "Ohne Buchung",
                                cls: "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]",
                              };
                      return (
                        <tr
                          key={z.beleg.id}
                          className="hover:bg-[var(--bg-subtle)]"
                        >
                          <td className="py-3 px-4 whitespace-nowrap text-xs font-medium tabular-nums text-[var(--text-primary)]">
                            {formatDatum(z.datumIso)}
                          </td>
                          <td className="py-3 px-3 text-sm font-medium text-[var(--text-primary)]">
                            <div className="max-w-[14rem] truncate" title={z.ausstellerLabel}>
                              {z.ausstellerLabel}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-xs text-[var(--text-secondary)]">
                            <div className="font-medium text-[var(--text-primary)]">
                              {z.objektLabel}
                            </div>
                            <div className="text-[var(--text-muted)]">
                              {z.einheitLabel}
                            </div>
                          </td>
                          <td className="py-3 px-3 min-w-[12.5rem]">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-[var(--text-primary)] truncate max-w-[15rem]" title={z.beleg.original_dateiname}>
                                {z.beleg.original_dateiname}
                              </span>
                              <span className="shrink-0 rounded bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--text-secondary)]">
                                {z.dateiTyp === "pdf" ? "PDF" : "Bild"}
                              </span>
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)] truncate max-w-[18rem]" title={`${z.beleg.relativer_pfad} · SHA-256: ${z.beleg.sha256}`}>
                              {z.beleg.relativer_pfad} · {z.beleg.sha256.slice(0, 8)}…
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${statusPill.cls}`}
                              >
                                {statusPill.label}
                              </span>
                              {z.linked.length > 0 && (
                                <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                                  {z.linked.length}{" "}
                                  {z.linked.length === 1 ? "Buchung" : "Buchungen"}
                                </span>
                              )}
                            </div>
                          </td>
                          <td
                            className={`py-3 px-3 text-right font-semibold tabular-nums whitespace-nowrap ${
                              z.linked.length === 0
                                ? "text-[var(--text-muted)]"
                                : z.summeCent >= 0
                                  ? "text-[var(--accent-text)]"
                                  : "text-[var(--text-primary)]"
                            }`}
                          >
                            {z.linked.length > 0 ? formatCent(z.summeCent) : "—"}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void openArchivedPreview(z.beleg)}
                              className="btn-ghost text-xs"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Ansehen
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
        </div>
      </section>

      {preview}
    </div>
  );
}
