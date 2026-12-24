import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Eye,
  FolderOpen,
  Receipt,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import type {
  Beleg,
  BelegDateiInhalt,
  Buchung,
  Einheit,
  Objekt,
} from "../types/domain";
import { formatCent, formatDatum, parseEuroToCent } from "../lib/format";
import { useEscapeKey } from "../lib/useEscapeKey";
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

interface BelegeViewProps {
  embedded?: boolean;
}

type BelegPopoverKey =
  | "datum"
  | "aussteller"
  | "objekt_einheit"
  | "datei"
  | "status"
  | "summe";

interface PopoverCoords {
  top: number;
  left: number;
  maxHeight: number;
  width: number;
}

const POPOVER_WIDTH: Record<BelegPopoverKey, number> = {
  datum: 248,
  aussteller: 276,
  objekt_einheit: 296,
  datei: 296,
  status: 272,
  summe: 280,
};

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

export function BelegeView({ embedded = false }: BelegeViewProps) {
  const [belege, setBelege] = useState<Beleg[]>([]);
  const [buchungen, setBuchungen] = useState<Buchung[]>([]);
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
  const [filterSummeRichtung, setFilterSummeRichtung] = useState<
    "alle" | "ausgaben" | "einnahmen"
  >("alle");
  const [filterSummeMinText, setFilterSummeMinText] = useState("");
  const [filterSummeMaxText, setFilterSummeMaxText] = useState("");

  // Popover State & Refs
  const [openPopover, setOpenPopover] = useState<BelegPopoverKey | null>(null);
  const [popoverCoords, setPopoverCoords] = useState<PopoverCoords | null>(
    null,
  );
  const datumBtnRef = useRef<HTMLButtonElement | null>(null);
  const ausstellerBtnRef = useRef<HTMLButtonElement | null>(null);
  const objektBtnRef = useRef<HTMLButtonElement | null>(null);
  const dateiBtnRef = useRef<HTMLButtonElement | null>(null);
  const statusBtnRef = useRef<HTMLButtonElement | null>(null);
  const summeBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  // Vorschau-Modal für archivierte Belege
  const [previewBeleg, setPreviewBeleg] = useState<Beleg | null>(null);
  const [previewInhalt, setPreviewInhalt] = useState<BelegDateiInhalt | null>(
    null,
  );
  const [previewLoading, setPreviewLoading] = useState(false);

  // GiroCode-Modal direkt nach dem Speichern einer offenen Ausgabe
  const [giroBuchung, setGiroBuchung] = useState<Buchung | null>(null);
  const loadSeqRef = useRef(0);
  const previewSeqRef = useRef(0);

  const closeArchivedPreview = useCallback(() => {
    previewSeqRef.current += 1;
    setPreviewBeleg(null);
    setPreviewInhalt(null);
  }, []);

  useEscapeKey(previewBeleg !== null, closeArchivedPreview);

  const loadAll = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [belList, buchList, objList, einhList] = await Promise.all([
        belege_liste(),
        buchungen_liste(),
        objekte_liste(),
        einheiten_liste(),
      ]);
      if (seq !== loadSeqRef.current) return;
      setBelege(belList);
      setBuchungen(buchList);
      setObjekte(objList);
      setEinheiten(einhList);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Belegarchiv konnte nicht geladen werden.",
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

  const computePopoverCoords = useCallback(
    (key: BelegPopoverKey): PopoverCoords | null => {
      const btn =
        key === "datum"
          ? datumBtnRef.current
          : key === "aussteller"
            ? ausstellerBtnRef.current
            : key === "objekt_einheit"
              ? objektBtnRef.current
              : key === "datei"
                ? dateiBtnRef.current
                : key === "status"
                  ? statusBtnRef.current
                  : summeBtnRef.current;
      if (!btn) return null;
      const rect = btn.getBoundingClientRect();
      const width = POPOVER_WIDTH[key];
      const top = rect.bottom + 6;
      const rawLeft = key === "summe" ? rect.right - width : rect.left;
      const left = Math.max(
        12,
        Math.min(rawLeft, window.innerWidth - width - 12),
      );
      const maxHeight = Math.max(220, window.innerHeight - top - 16);
      return { top, left, maxHeight, width };
    },
    [],
  );

  const togglePopover = useCallback(
    (key: BelegPopoverKey) => {
      setOpenPopover((prev) => {
        if (prev === key) {
          setPopoverCoords(null);
          return null;
        }
        setPopoverCoords(computePopoverCoords(key));
        return key;
      });
    },
    [computePopoverCoords],
  );

  useEffect(() => {
    if (!openPopover) return;

    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (
        datumBtnRef.current?.contains(target) ||
        ausstellerBtnRef.current?.contains(target) ||
        objektBtnRef.current?.contains(target) ||
        dateiBtnRef.current?.contains(target) ||
        statusBtnRef.current?.contains(target) ||
        summeBtnRef.current?.contains(target)
      ) {
        return;
      }
      setOpenPopover(null);
      setPopoverCoords(null);
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpenPopover(null);
        setPopoverCoords(null);
      }
    }

    function handleReposition(e: Event) {
      if (
        e.type === "scroll" &&
        e.target instanceof Node &&
        popoverRef.current?.contains(e.target)
      ) {
        return;
      }
      if (openPopover) {
        setPopoverCoords(computePopoverCoords(openPopover));
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [openPopover, computePopoverCoords]);

  const handleFileSelect = useCallback(async (file: File) => {
    setError(null);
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
      setError(
        err instanceof Error
          ? err.message
          : "Datei konnte nicht eingelesen werden.",
      );
    }
  }, []);

  async function openArchivedPreview(beleg: Beleg) {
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
      setError(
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

  const zeilen = useMemo<BelegZeile[]>(() => {
    const objById = new Map(objekte.map((o) => [o.id, o.bezeichnung]));
    const einhById = new Map(einheiten.map((e) => [e.id, e.bezeichnung]));

    return belege.map((beleg) => {
      const linked = buchungen.filter((b) => b.beleg_id === beleg.id);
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

  const summeMinCent = useMemo(() => {
    const parsed = parseEuroToCent(filterSummeMinText);
    return parsed !== null && parsed > 0 ? Math.abs(parsed) : null;
  }, [filterSummeMinText]);

  const summeMaxCent = useMemo(() => {
    const parsed = parseEuroToCent(filterSummeMaxText);
    return parsed !== null && parsed > 0 ? Math.abs(parsed) : null;
  }, [filterSummeMaxText]);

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

      if (filterSummeRichtung === "ausgaben" && z.summeCent >= 0) {
        return false;
      }
      if (filterSummeRichtung === "einnahmen" && z.summeCent <= 0) {
        return false;
      }
      if (summeMinCent !== null && Math.abs(z.summeCent) < summeMinCent) {
        return false;
      }
      if (summeMaxCent !== null && Math.abs(z.summeCent) > summeMaxCent) {
        return false;
      }
      return true;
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
    filterSummeRichtung,
    summeMinCent,
    summeMaxCent,
  ]);

  const datumFilterCount = filterJahr !== "" ? 1 : 0;
  const ausstellerFilterCount = filterAussteller.trim() !== "" ? 1 : 0;
  const objektEinheitFilterCount =
    (filterObjektId !== "" ? 1 : 0) + (filterEinheitId !== "" ? 1 : 0);
  const dateiFilterCount =
    (filterDateiTyp !== "alle" ? 1 : 0) +
    (filterDateiText.trim() !== "" ? 1 : 0);
  const statusFilterCount =
    (filterStatus !== "alle" ? 1 : 0) + (filterSplit !== "alle" ? 1 : 0);
  const summeFilterCount =
    (filterSummeRichtung !== "alle" ? 1 : 0) +
    (summeMinCent !== null ? 1 : 0) +
    (summeMaxCent !== null ? 1 : 0);

  const hasAnyFilter =
    datumFilterCount > 0 ||
    ausstellerFilterCount > 0 ||
    objektEinheitFilterCount > 0 ||
    dateiFilterCount > 0 ||
    statusFilterCount > 0 ||
    summeFilterCount > 0;

  function resetAllFilters() {
    setFilterJahr("");
    setFilterAussteller("");
    setFilterObjektId("");
    setFilterEinheitId("");
    setFilterDateiTyp("alle");
    setFilterDateiText("");
    setFilterStatus("alle");
    setFilterSplit("alle");
    setFilterSummeRichtung("alle");
    setFilterSummeMinText("");
    setFilterSummeMaxText("");
    setOpenPopover(null);
    setPopoverCoords(null);
  }

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> =
      [];
    if (filterJahr !== "") {
      chips.push({
        key: "jahr",
        label: `Jahr: ${filterJahr}`,
        onRemove: () => setFilterJahr(""),
      });
    }
    if (filterAussteller.trim() !== "") {
      chips.push({
        key: "aussteller",
        label: `Aussteller: „${filterAussteller.trim()}“`,
        onRemove: () => setFilterAussteller(""),
      });
    }
    if (filterObjektId !== "") {
      const objName =
        objekte.find((o) => o.id === filterObjektId)?.bezeichnung ??
        `Objekt #${filterObjektId}`;
      chips.push({
        key: "objekt",
        label: `Objekt: ${objName}`,
        onRemove: () => setFilterObjektId(""),
      });
    }
    if (filterEinheitId !== "") {
      const einhName =
        einheiten.find((e) => e.id === filterEinheitId)?.bezeichnung ??
        `Einheit #${filterEinheitId}`;
      chips.push({
        key: "einheit",
        label: `Einheit: ${einhName}`,
        onRemove: () => setFilterEinheitId(""),
      });
    }
    if (filterDateiTyp !== "alle") {
      chips.push({
        key: "typ",
        label: `Typ: ${filterDateiTyp === "pdf" ? "PDF" : "Bild"}`,
        onRemove: () => setFilterDateiTyp("alle"),
      });
    }
    if (filterDateiText.trim() !== "") {
      chips.push({
        key: "datei",
        label: `Datei: „${filterDateiText.trim()}“`,
        onRemove: () => setFilterDateiText(""),
      });
    }
    if (filterStatus !== "alle") {
      const statusLabels = {
        offen: "Offen",
        bezahlt: "Bezahlt",
        unverknuepft: "Ohne Buchung",
      };
      chips.push({
        key: "status",
        label: `Status: ${statusLabels[filterStatus]}`,
        onRemove: () => setFilterStatus("alle"),
      });
    }
    if (filterSplit !== "alle") {
      chips.push({
        key: "split",
        label:
          filterSplit === "split"
            ? "Nur Split-Belege"
            : "Nur Einzelbuchungen",
        onRemove: () => setFilterSplit("alle"),
      });
    }
    if (filterSummeRichtung !== "alle") {
      chips.push({
        key: "summe-richtung",
        label:
          filterSummeRichtung === "ausgaben"
            ? "Nur Ausgaben (−)"
            : "Nur Einnahmen / Gutschriften (+)",
        onRemove: () => setFilterSummeRichtung("alle"),
      });
    }
    if (summeMinCent !== null) {
      chips.push({
        key: "summe-min",
        label: `Summe ≥ ${formatCent(summeMinCent)}`,
        onRemove: () => setFilterSummeMinText(""),
      });
    }
    if (summeMaxCent !== null) {
      chips.push({
        key: "summe-max",
        label: `Summe ≤ ${formatCent(summeMaxCent)}`,
        onRemove: () => setFilterSummeMaxText(""),
      });
    }
    return chips;
  }, [
    filterJahr,
    filterAussteller,
    filterObjektId,
    filterEinheitId,
    filterDateiTyp,
    filterDateiText,
    filterStatus,
    filterSplit,
    filterSummeRichtung,
    summeMinCent,
    summeMaxCent,
    objekte,
    einheiten,
  ]);

  useLayoutEffect(() => {
    if (!openPopover) return;
    setPopoverCoords(computePopoverCoords(openPopover));
  }, [
    openPopover,
    activeChips.length,
    gefilterteZeilen.length,
    computePopoverCoords,
  ]);

  if (aktiveDatei) {
    return (
      <>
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
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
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
          const file = e.dataTransfer.files?.[0];
          if (file) void handleFileSelect(file);
        }}
        className={`rounded-xl border border-dashed bg-[var(--bg-surface)] p-5 transition-colors ${
          dragOver
            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
            : "border-[var(--border-strong)] hover:border-[var(--accent)]"
        }`}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Neuen Beleg hochladen
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Rechnung (PDF, JPEG, PNG oder WebP) hierher ziehen oder Datei
              auswählen zum Einsortieren und Ablegen.
            </p>
            {objekte.length === 0 && (
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                Hinweis: Bitte legen Sie zuerst unter „Objekte &amp; Einheiten“
                mindestens ein Objekt an, um Belege verbuchen zu können.
              </p>
            )}
          </div>
          <label className="btn-primary cursor-pointer shrink-0">
            <FolderOpen className="h-4 w-4" />
            Belegdatei auswählen
            <input
              type="file"
              accept=".pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelect(file);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {/* Belegarchiv mit Spaltenfiltern */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <h2 className="section-heading">
              Abgelegte Originalbelege
            </h2>
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              {gefilterteZeilen.length} von {belege.length}
            </span>
          </div>

          {hasAnyFilter && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="btn-secondary text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Filter zurücksetzen
            </button>
          )}
        </div>

        {activeChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {activeChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-xs text-[var(--text-secondary)]"
              >
                <span>{chip.label}</span>
                <button
                  type="button"
                  onClick={chip.onRemove}
                  className="rounded-full p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-secondary)]"
                  aria-label={`${chip.label} entfernen`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="surface-panel overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
              Belege werden geladen …
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    <th className="py-2.5 px-4">
                      <button
                        ref={datumBtnRef}
                        type="button"
                        onClick={() => togglePopover("datum")}
                        aria-expanded={openPopover === "datum"}
                        aria-haspopup="dialog"
                        className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                          datumFilterCount > 0 || openPopover === "datum"
                            ? "text-[var(--accent-text)]"
                            : ""
                        }`}
                      >
                        <span>Datum</span>
                        {datumFilterCount > 0 && (
                          <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                            {datumFilterCount}
                          </span>
                        )}
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            openPopover === "datum" ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    </th>

                    <th className="py-2.5 px-3">
                      <button
                        ref={ausstellerBtnRef}
                        type="button"
                        onClick={() => togglePopover("aussteller")}
                        aria-expanded={openPopover === "aussteller"}
                        aria-haspopup="dialog"
                        className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                          ausstellerFilterCount > 0 ||
                          openPopover === "aussteller"
                            ? "text-[var(--accent-text)]"
                            : ""
                        }`}
                      >
                        <span>Aussteller</span>
                        {ausstellerFilterCount > 0 && (
                          <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                            {ausstellerFilterCount}
                          </span>
                        )}
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            openPopover === "aussteller" ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    </th>

                    <th className="py-2.5 px-3">
                      <button
                        ref={objektBtnRef}
                        type="button"
                        onClick={() => togglePopover("objekt_einheit")}
                        aria-expanded={openPopover === "objekt_einheit"}
                        aria-haspopup="dialog"
                        className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                          objektEinheitFilterCount > 0 ||
                          openPopover === "objekt_einheit"
                            ? "text-[var(--accent-text)]"
                            : ""
                        }`}
                      >
                        <span>Objekt / Einheit</span>
                        {objektEinheitFilterCount > 0 && (
                          <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                            {objektEinheitFilterCount}
                          </span>
                        )}
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            openPopover === "objekt_einheit" ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    </th>

                    <th className="py-2.5 px-3">
                      <button
                        ref={dateiBtnRef}
                        type="button"
                        onClick={() => togglePopover("datei")}
                        aria-expanded={openPopover === "datei"}
                        aria-haspopup="dialog"
                        className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                          dateiFilterCount > 0 || openPopover === "datei"
                            ? "text-[var(--accent-text)]"
                            : ""
                        }`}
                      >
                        <span>Datei / Typ</span>
                        {dateiFilterCount > 0 && (
                          <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                            {dateiFilterCount}
                          </span>
                        )}
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            openPopover === "datei" ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    </th>

                    <th className="py-2.5 px-3">
                      <button
                        ref={statusBtnRef}
                        type="button"
                        onClick={() => togglePopover("status")}
                        aria-expanded={openPopover === "status"}
                        aria-haspopup="dialog"
                        className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                          statusFilterCount > 0 || openPopover === "status"
                            ? "text-[var(--accent-text)]"
                            : ""
                        }`}
                      >
                        <span>Buchungen / Status</span>
                        {statusFilterCount > 0 && (
                          <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                            {statusFilterCount}
                          </span>
                        )}
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            openPopover === "status" ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    </th>

                    <th className="py-2.5 px-3 text-right">
                      <button
                        ref={summeBtnRef}
                        type="button"
                        onClick={() => togglePopover("summe")}
                        aria-expanded={openPopover === "summe"}
                        aria-haspopup="dialog"
                        className={`inline-flex items-center justify-end gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                          summeFilterCount > 0 || openPopover === "summe"
                            ? "text-[var(--accent-text)]"
                            : ""
                        }`}
                      >
                        <span>Summe</span>
                        {summeFilterCount > 0 && (
                          <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                            {summeFilterCount}
                          </span>
                        )}
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            openPopover === "summe" ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    </th>

                    <th className="py-2.5 px-4 text-right">Aktion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {gefilterteZeilen.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="p-10 text-center text-sm text-[var(--text-muted)]"
                      >
                        <Receipt className="h-8 w-8 text-[var(--text-muted)] mx-auto mb-2" />
                        <div>Keine abgelegten Belege gefunden.</div>
                        {hasAnyFilter && (
                          <button
                            type="button"
                            onClick={resetAllFilters}
                            className="mt-2 text-xs font-medium text-[var(--accent-text)] hover:underline"
                          >
                            Filter zurücksetzen
                          </button>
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
                            <div className="max-w-[220px] truncate" title={z.ausstellerLabel}>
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
                          <td className="py-3 px-3 min-w-[200px]">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-[var(--text-primary)] truncate max-w-[230px]" title={z.beleg.original_dateiname}>
                                {z.beleg.original_dateiname}
                              </span>
                              <span className="shrink-0 rounded bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--text-secondary)]">
                                {z.dateiTyp === "pdf" ? "PDF" : "Bild"}
                              </span>
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)] truncate max-w-[280px]" title={`${z.beleg.relativer_pfad} · SHA-256: ${z.beleg.sha256}`}>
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
                              className="btn-secondary text-xs px-2.5 py-1"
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
          )}
        </div>
      </section>

      {/* Spaltenkopf-Filter-Popover */}
      {openPopover &&
        popoverCoords &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Spaltenfilter Belege"
            style={{
              position: "fixed",
              top: popoverCoords.top,
              left: popoverCoords.left,
              width: popoverCoords.width,
              maxHeight: popoverCoords.maxHeight,
            }}
            className="z-50 flex flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-lg overflow-hidden text-sm text-[var(--text-secondary)]"
          >
            {openPopover === "datum" && (
              <div className="p-3.5 space-y-3 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Belegjahr
                  </span>
                  {filterJahr !== "" && (
                    <button
                      type="button"
                      onClick={() => setFilterJahr("")}
                      className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Alle
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFilterJahr("")}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      filterJahr === ""
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    Alle Jahre
                  </button>
                  {availableYears.map((y) => (
                    <button
                      key={y}
                      type="button"
                      onClick={() => setFilterJahr(y)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors ${
                        filterJahr === y
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      {y}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {openPopover === "aussteller" && (
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Aussteller &amp; Text
                  </span>
                  {filterAussteller !== "" && (
                    <button
                      type="button"
                      onClick={() => setFilterAussteller("")}
                      className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Leeren
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Search className="pointer-events-none h-3.5 w-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    autoFocus
                    placeholder="Aussteller, Beschreibung, Zweck …"
                    value={filterAussteller}
                    onChange={(e) => setFilterAussteller(e.target.value)}
                    className="input-field pl-8 text-xs"
                  />
                </div>
              </div>
            )}

            {openPopover === "objekt_einheit" && (
              <div className="p-3.5 space-y-3 overflow-y-auto">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Objekt
                    </span>
                    {filterObjektId !== "" && (
                      <button
                        type="button"
                        onClick={() => setFilterObjektId("")}
                        className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                      >
                        Alle
                      </button>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterObjektId("");
                        setFilterEinheitId("");
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs transition-colors ${
                        filterObjektId === "" && filterEinheitId === ""
                          ? "bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium"
                          : "hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <span>Alle Objekte &amp; Einheiten</span>
                      {filterObjektId === "" && filterEinheitId === "" && (
                        <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                      )}
                    </button>

                    {objekte.map((o) => {
                      const active = filterObjektId === o.id;
                      return (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => {
                            setFilterObjektId(o.id);
                            if (
                              filterEinheitId !== "" &&
                              einheiten.find((e) => e.id === filterEinheitId)
                                ?.objekt_id !== o.id
                            ) {
                              setFilterEinheitId("");
                            }
                          }}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs transition-colors ${
                            active
                              ? "bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium"
                              : "hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <span className="truncate">{o.bezeichnung}</span>
                          {active && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-2.5">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Einheit
                    </span>
                    {filterEinheitId !== "" && (
                      <button
                        type="button"
                        onClick={() => setFilterEinheitId("")}
                        className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                      >
                        Alle
                      </button>
                    )}
                  </div>
                  <div className="max-h-44 overflow-y-auto space-y-0.5 pr-1">
                    {einheiten
                      .filter(
                        (e) =>
                          filterObjektId === "" ||
                          e.objekt_id === filterObjektId,
                      )
                      .map((e) => {
                        const active = filterEinheitId === e.id;
                        const objName = objekte.find(
                          (o) => o.id === e.objekt_id,
                        )?.bezeichnung;
                        return (
                          <button
                            key={e.id}
                            type="button"
                            onClick={() => setFilterEinheitId(e.id)}
                            className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                              active
                                ? "bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium"
                                : "hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                            }`}
                          >
                            <span className="truncate">
                              {filterObjektId === "" && objName
                                ? `${objName} · ${e.bezeichnung}`
                                : e.bezeichnung}
                            </span>
                            {active && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                            )}
                          </button>
                        );
                      })}
                  </div>
                </div>
              </div>
            )}

            {openPopover === "datei" && (
              <div className="p-3.5 space-y-3.5 overflow-y-auto">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5">
                    Dateityp
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { value: "alle", label: "Alle" },
                        { value: "pdf", label: "PDF" },
                        { value: "bild", label: "Bild" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFilterDateiTyp(opt.value)}
                        className={`rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
                          filterDateiTyp === opt.value
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Dateiname / Pfad / Hash
                    </span>
                    {filterDateiText !== "" && (
                      <button
                        type="button"
                        onClick={() => setFilterDateiText("")}
                        className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                      >
                        Leeren
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none h-3.5 w-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoFocus
                      placeholder="Dateiname, Archivpfad, SHA-256 …"
                      value={filterDateiText}
                      onChange={(e) => setFilterDateiText(e.target.value)}
                      className="input-field pl-8 text-xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {openPopover === "status" && (
              <div className="p-3.5 space-y-3.5 overflow-y-auto">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5">
                    Zahlungsstatus
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { value: "alle", label: "Alle" },
                        { value: "offen", label: "Offen" },
                        { value: "bezahlt", label: "Bezahlt" },
                        { value: "unverknuepft", label: "Ohne Buchung" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFilterStatus(opt.value)}
                        className={`rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
                          filterStatus === opt.value
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5">
                    Aufteilung
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { value: "alle", label: "Alle" },
                        { value: "einzel", label: "Einzel" },
                        { value: "split", label: "Split" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFilterSplit(opt.value)}
                        className={`rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
                          filterSplit === opt.value
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {openPopover === "summe" && (
              <div className="p-3.5 space-y-3.5 overflow-y-auto">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5">
                    Richtung
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { value: "alle", label: "Alle" },
                        { value: "ausgaben", label: "Ausgaben" },
                        { value: "einnahmen", label: "Gutschriften" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFilterSummeRichtung(opt.value)}
                        className={`rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
                          filterSummeRichtung === opt.value
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5">
                    Schnellfilter Mindestbetrag
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: "Alle", min: "" },
                      { label: "≥ 100 €", min: "100" },
                      { label: "≥ 500 €", min: "500" },
                      { label: "≥ 1.000 €", min: "1000" },
                    ].map((preset) => {
                      const active =
                        (preset.min === "" && summeMinCent === null) ||
                        (preset.min !== "" &&
                          summeMinCent === Number(preset.min) * 100);
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setFilterSummeMinText(preset.min)}
                          className={`rounded-md border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors ${
                            active
                              ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-3 grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                      Mindestbetrag (€)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="z. B. 100"
                      value={filterSummeMinText}
                      onChange={(e) => setFilterSummeMinText(e.target.value)}
                      className="input-field py-1.5 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                      Höchstbetrag (€)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="z. B. 2500"
                      value={filterSummeMaxText}
                      onChange={(e) => setFilterSummeMaxText(e.target.value)}
                      className="input-field py-1.5 text-xs tabular-nums"
                    />
                  </div>
                </div>

                {summeFilterCount > 0 && (
                  <div className="border-t border-[var(--border-hairline)] pt-2.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterSummeRichtung("alle");
                        setFilterSummeMinText("");
                        setFilterSummeMaxText("");
                      }}
                      className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Spaltenfilter zurücksetzen
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>,
          document.body,
        )}

      {/* Modal: Archivierten Beleg ansehen */}
      {previewBeleg && (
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
                  Belegdatei wird geladen …
                </div>
              ) : previewInhalt ? (
                <PdfPreview
                  base64Daten={previewInhalt.base64_daten}
                  mimeType={previewInhalt.mime_type}
                  dateiname={previewInhalt.dateiname}
                  className="h-[620px]"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
