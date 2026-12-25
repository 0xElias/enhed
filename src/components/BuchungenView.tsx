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
  Edit3,
  Eye,
  Plus,
  QrCode,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type {
  BelegDateiInhalt,
  Buchung,
  BuchungInput,
  Buchungsart,
  Einheit,
  KostenartSchluessel,
  Objekt,
  Vertrag,
  Zahlungsstatus,
} from "../types/domain";
import {
  formatCent,
  formatCentInput,
  formatDatum,
  getHeuteIso,
  normalizeIban,
  parseEuroToCent,
} from "../lib/format";
import {
  getKostenartInfo,
  getKostenartLabel,
  KOSTENARTEN_KATALOG,
} from "../lib/kostenarten";
import {
  beleg_datei_lesen,
  buchung_als_bezahlt_markieren,
  buchung_loeschen,
  buchung_speichern,
  buchungen_liste,
  einheiten_liste,
  objekte_liste,
  vertraege_liste,
} from "../lib/tauri";
import { GiroCodeModal } from "./GiroCodeModal";
import { PdfPreview } from "./PdfPreview";
import { ConfirmDialog } from "./ConfirmDialog";
import { useEscapeKey } from "../lib/useEscapeKey";

const BUCHUNGSART_META: Record<
  Buchungsart,
  { label: string; badgeClass: string }
> = {
  miete_ist: {
    label: "Miete (Ist)",
    badgeClass: "bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent)]/30",
  },
  ausgabe: {
    label: "Ausgabe",
    badgeClass: "bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-strong)]",
  },
  gutschrift: {
    label: "Gutschrift",
    badgeClass: "bg-emerald-50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900/60",
  },
  kaution: {
    label: "Kaution",
    badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-900/60",
  },
  nk_abrechnung_vorjahr: {
    label: "NK Vorjahr",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900/60",
  },
};

const BUCHUNGSART_ORDER: readonly Buchungsart[] = [
  "miete_ist",
  "ausgabe",
  "gutschrift",
  "kaution",
  "nk_abrechnung_vorjahr",
];

type FilterPopoverKey =
  | "datum_status"
  | "art_kostenart"
  | "suche"
  | "objekt_einheit"
  | "betrag"
  | "aktion";

interface PopoverCoords {
  top: number;
  left: number;
  maxHeight: number;
  width: number;
}

const POPOVER_WIDTH: Record<FilterPopoverKey, number> = {
  datum_status: 264,
  art_kostenart: 320,
  suche: 288,
  objekt_einheit: 296,
  betrag: 280,
  aktion: 264,
};

function istAktionErforderlich(b: Buchung): boolean {
  return (
    b.zahlungsstatus === "offen" ||
    (b.buchungsart === "ausgabe" && b.kostenart === null) ||
    (b.buchungsart === "miete_ist" && b.vertrag_id === null)
  );
}

function toggleArrayItem<T>(list: T[], item: T): T[] {
  return list.includes(item)
    ? list.filter((entry) => entry !== item)
    : [...list, item];
}

interface BuchungenViewProps {
  focusBuchungId?: number | null;
  onFocusBuchungHandled?: () => void;
}

export function BuchungenView({
  focusBuchungId = null,
  onFocusBuchungHandled,
}: BuchungenViewProps = {}) {
  const [allBuchungen, setAllBuchungen] = useState<Buchung[]>([]);
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [vertraege, setVertraege] = useState<Vertrag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const aktuellesJahr = useMemo(() => new Date().getFullYear(), []);
  const initialYearCheckedRef = useRef(false);

  // Filter (alle über Spaltenköpfe steuerbar; Standard: aktuelles Jahr, alle Beträge)
  const [filterObjektId, setFilterObjektId] = useState<number | "">("");
  const [filterEinheitId, setFilterEinheitId] = useState<number | "">("");
  const [filterJahr, setFilterJahr] = useState<number | "">(aktuellesJahr);
  const [filterBetragRichtung, setFilterBetragRichtung] = useState<
    "alle" | "einnahmen" | "ausgaben"
  >("alle");
  const [filterBetragMinText, setFilterBetragMinText] = useState("");
  const [filterBetragMaxText, setFilterBetragMaxText] = useState("");
  const [filterArten, setFilterArten] = useState<Buchungsart[]>([]);
  const [filterStatus, setFilterStatus] = useState<Zahlungsstatus | "">("");
  const [filterKostenarten, setFilterKostenarten] = useState<
    KostenartSchluessel[]
  >([]);
  const [filterText, setFilterText] = useState("");
  const [filterAktion, setFilterAktion] = useState<
    "alle" | "erforderlich" | "erledigt"
  >("alle");

  // Popover state & refs (fixed positioning against overflow-x-auto clipping)
  const [openPopover, setOpenPopover] = useState<FilterPopoverKey | null>(null);
  const [popoverCoords, setPopoverCoords] = useState<PopoverCoords | null>(
    null,
  );
  const datumBtnRef = useRef<HTMLButtonElement | null>(null);
  const artBtnRef = useRef<HTMLButtonElement | null>(null);
  const sucheBtnRef = useRef<HTMLButtonElement | null>(null);
  const objektBtnRef = useRef<HTMLButtonElement | null>(null);
  const betragBtnRef = useRef<HTMLButtonElement | null>(null);
  const aktionBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  // Modals
  const [giroBuchung, setGiroBuchung] = useState<Buchung | null>(null);
  const [bezahltModalBuchung, setBezahltModalBuchung] =
    useState<Buchung | null>(null);
  const [bezahltDatum, setBezahltDatum] = useState(getHeuteIso());

  const [belegPreview, setBelegPreview] = useState<BelegDateiInhalt | null>(
    null,
  );
  const [belegPreviewLoading, setBelegPreviewLoading] = useState(false);

  // Bestätigungsdialog für Buchungslöschung
  const [pendingDeleteBuchung, setPendingDeleteBuchung] =
    useState<Buchung | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Neue/Bearbeiten Buchung Modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingBuchung, setEditingBuchung] = useState<Buchung | null>(null);
  const [formObjektId, setFormObjektId] = useState<number>(0);
  const [formEinheitId, setFormEinheitId] = useState<number | null>(null);
  const [formVertragId, setFormVertragId] = useState<number | null>(null);
  const [formArt, setFormArt] = useState<Buchungsart>("ausgabe");
  const [formStatus, setFormStatus] = useState<Zahlungsstatus>("bezahlt");
  const [formKostenart, setFormKostenart] = useState<KostenartSchluessel | "">(
    "instandhaltung",
  );
  const [formAussteller, setFormAussteller] = useState("");
  const [formIban, setFormIban] = useState("");
  const [formZweck, setFormZweck] = useState("");
  const [formBeschreibung, setFormBeschreibung] = useState("");
  const [formZahlungsdatum, setFormZahlungsdatum] = useState(getHeuteIso());
  const [formLeistungVon, setFormLeistungVon] = useState("");
  const [formLeistungBis, setFormLeistungBis] = useState("");
  const [formBetragText, setFormBetragText] = useState("");
  const [formLohn35aText, setFormLohn35aText] = useState("0,00");
  const [saving, setSaving] = useState(false);
  const [savingBezahlt, setSavingBezahlt] = useState(false);
  const loadSeqRef = useRef(0);
  const belegSeqRef = useRef(0);
  const [highlightedBuchungId, setHighlightedBuchungId] = useState<
    number | null
  >(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});

  useEscapeKey(bezahltModalBuchung !== null && !savingBezahlt, () =>
    setBezahltModalBuchung(null),
  );
  useEscapeKey(belegPreviewLoading || belegPreview !== null, () => {
    belegSeqRef.current += 1;
    setBelegPreviewLoading(false);
    setBelegPreview(null);
  });
  useEscapeKey(editModalOpen && !saving, () => setEditModalOpen(false));

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [objs, einhs, verts, list] = await Promise.all([
        objekte_liste(),
        einheiten_liste(),
        vertraege_liste(),
        buchungen_liste(),
      ]);
      if (seq !== loadSeqRef.current) return;
      setObjekte(objs);
      setEinheiten(einhs);
      setVertraege(verts);
      setAllBuchungen(list);

      if (!initialYearCheckedRef.current && list.length > 0) {
        initialYearCheckedRef.current = true;
        const years = list
          .map((b) => b.zahlungsdatum ?? b.leistungszeitraum_von)
          .filter((d): d is string => Boolean(d && /^\d{4}/.test(d)))
          .map((d) => Number(d.slice(0, 4)));
        if (years.length > 0 && !years.includes(aktuellesJahr)) {
          setFilterJahr(Math.max(...years));
        }
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Buchungen konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [aktuellesJahr]);

  const reloadBuchungen = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setError(null);
    try {
      const list = await buchungen_liste();
      if (seq !== loadSeqRef.current) return;
      setAllBuchungen(list);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Buchungen konnten nicht geladen werden.",
      );
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (highlightedBuchungId === null) return;
    const scrollTimer = window.setTimeout(() => {
      const el = rowRefs.current[highlightedBuchungId];
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 60);
    const clearTimer = window.setTimeout(() => setHighlightedBuchungId(null), 2600);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [highlightedBuchungId]);

  const computePopoverCoords = useCallback(
    (key: FilterPopoverKey): PopoverCoords | null => {
      const btn =
        key === "datum_status"
          ? datumBtnRef.current
          : key === "art_kostenart"
            ? artBtnRef.current
            : key === "suche"
              ? sucheBtnRef.current
              : key === "betrag"
                ? betragBtnRef.current
                : key === "aktion"
                  ? aktionBtnRef.current
                  : objektBtnRef.current;
      if (!btn) return null;
      const rect = btn.getBoundingClientRect();
      const width = POPOVER_WIDTH[key];
      const top = rect.bottom + 6;
      const rawLeft =
        key === "betrag" || key === "aktion" ? rect.right - width : rect.left;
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
    (key: FilterPopoverKey) => {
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
        artBtnRef.current?.contains(target) ||
        sucheBtnRef.current?.contains(target) ||
        objektBtnRef.current?.contains(target) ||
        betragBtnRef.current?.contains(target) ||
        aktionBtnRef.current?.contains(target)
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

  const availableYears = useMemo(() => {
    const yearSet = new Set<number>();
    for (const b of allBuchungen) {
      const refDatum = b.zahlungsdatum ?? b.leistungszeitraum_von;
      if (refDatum && /^\d{4}/.test(refDatum)) {
        yearSet.add(Number(refDatum.slice(0, 4)));
      }
    }
    if (filterJahr !== "") {
      yearSet.add(filterJahr);
    }
    return Array.from(yearSet).sort((a, b) => b - a);
  }, [allBuchungen, filterJahr]);

  const betragMinCent = useMemo(() => {
    const parsed = parseEuroToCent(filterBetragMinText);
    return parsed !== null && parsed > 0 ? Math.abs(parsed) : null;
  }, [filterBetragMinText]);

  const betragMaxCent = useMemo(() => {
    const parsed = parseEuroToCent(filterBetragMaxText);
    return parsed !== null && parsed > 0 ? Math.abs(parsed) : null;
  }, [filterBetragMaxText]);

  const filteredBuchungen = useMemo(() => {
    const query = filterText.trim().toLowerCase();
    return allBuchungen.filter((b) => {
      if (filterObjektId !== "" && b.objekt_id !== filterObjektId) {
        return false;
      }
      if (filterEinheitId !== "" && b.einheit_id !== filterEinheitId) {
        return false;
      }
      if (filterBetragRichtung === "einnahmen" && b.betrag_brutto_cent <= 0) {
        return false;
      }
      if (filterBetragRichtung === "ausgaben" && b.betrag_brutto_cent >= 0) {
        return false;
      }
      if (
        betragMinCent !== null &&
        Math.abs(b.betrag_brutto_cent) < betragMinCent
      ) {
        return false;
      }
      if (
        betragMaxCent !== null &&
        Math.abs(b.betrag_brutto_cent) > betragMaxCent
      ) {
        return false;
      }
      if (filterJahr !== "") {
        const refDatum = b.zahlungsdatum ?? b.leistungszeitraum_von;
        if (!refDatum || !refDatum.startsWith(String(filterJahr))) {
          return false;
        }
      }
      if (filterStatus !== "" && b.zahlungsstatus !== filterStatus) {
        return false;
      }
      if (filterArten.length > 0 && !filterArten.includes(b.buchungsart)) {
        return false;
      }
      if (
        filterKostenarten.length > 0 &&
        (!b.kostenart || !filterKostenarten.includes(b.kostenart))
      ) {
        return false;
      }
      if (filterAktion === "erforderlich" && !istAktionErforderlich(b)) {
        return false;
      }
      if (filterAktion === "erledigt" && istAktionErforderlich(b)) {
        return false;
      }
      if (query) {
        const haystack = [
          b.aussteller,
          b.beschreibung,
          b.verwendungszweck,
          b.empfaenger_iban,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }
      return true;
    });
  }, [
    allBuchungen,
    filterObjektId,
    filterEinheitId,
    filterJahr,
    filterBetragRichtung,
    betragMinCent,
    betragMaxCent,
    filterStatus,
    filterArten,
    filterKostenarten,
    filterAktion,
    filterText,
  ]);

  const datumStatusFilterCount =
    (filterJahr !== "" ? 1 : 0) + (filterStatus !== "" ? 1 : 0);
  const artKostenartFilterCount =
    filterArten.length + filterKostenarten.length;
  const sucheFilterCount = filterText.trim() !== "" ? 1 : 0;
  const objektEinheitFilterCount =
    (filterObjektId !== "" ? 1 : 0) + (filterEinheitId !== "" ? 1 : 0);
  const betragFilterCount =
    (filterBetragRichtung !== "alle" ? 1 : 0) +
    (betragMinCent !== null ? 1 : 0) +
    (betragMaxCent !== null ? 1 : 0);
  const aktionFilterCount = filterAktion !== "alle" ? 1 : 0;

  const hasAnyFilterOrSearch =
    filterStatus !== "" ||
    artKostenartFilterCount > 0 ||
    sucheFilterCount > 0 ||
    objektEinheitFilterCount > 0 ||
    betragFilterCount > 0 ||
    aktionFilterCount > 0 ||
    filterJahr !== aktuellesJahr;

  function resetAllFilters() {
    setFilterObjektId("");
    setFilterEinheitId("");
    setFilterJahr(aktuellesJahr);
    setFilterBetragRichtung("alle");
    setFilterBetragMinText("");
    setFilterBetragMaxText("");
    setFilterArten([]);
    setFilterStatus("");
    setFilterKostenarten([]);
    setFilterText("");
    setFilterAktion("alle");
    setOpenPopover(null);
    setPopoverCoords(null);
  }

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> =
      [];
    if (filterJahr !== aktuellesJahr) {
      chips.push({
        key: "jahr",
        label: filterJahr === "" ? "Zeitraum: Alle Jahre" : `Jahr: ${filterJahr}`,
        onRemove: () => setFilterJahr(aktuellesJahr),
      });
    }
    if (filterStatus !== "") {
      chips.push({
        key: "status",
        label: `Status: ${filterStatus === "offen" ? "Offen" : "Bezahlt"}`,
        onRemove: () => setFilterStatus(""),
      });
    }
    for (const art of filterArten) {
      chips.push({
        key: `art-${art}`,
        label: `Art: ${BUCHUNGSART_META[art].label}`,
        onRemove: () =>
          setFilterArten((prev) => prev.filter((item) => item !== art)),
      });
    }
    for (const ka of filterKostenarten) {
      chips.push({
        key: `ka-${ka}`,
        label: `Kostenart: ${getKostenartLabel(ka)}`,
        onRemove: () =>
          setFilterKostenarten((prev) => prev.filter((item) => item !== ka)),
      });
    }
    if (filterText.trim() !== "") {
      chips.push({
        key: "suche",
        label: `Suche: „${filterText.trim()}“`,
        onRemove: () => setFilterText(""),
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
    if (filterBetragRichtung !== "alle") {
      chips.push({
        key: "betrag-richtung",
        label:
          filterBetragRichtung === "einnahmen"
            ? "Nur Einnahmen (+)"
            : "Nur Ausgaben (−)",
        onRemove: () => setFilterBetragRichtung("alle"),
      });
    }
    if (betragMinCent !== null) {
      chips.push({
        key: "betrag-min",
        label: `Betrag ≥ ${formatCent(betragMinCent)}`,
        onRemove: () => setFilterBetragMinText(""),
      });
    }
    if (betragMaxCent !== null) {
      chips.push({
        key: "betrag-max",
        label: `Betrag ≤ ${formatCent(betragMaxCent)}`,
        onRemove: () => setFilterBetragMaxText(""),
      });
    }
    if (filterAktion !== "alle") {
      chips.push({
        key: "aktion",
        label:
          filterAktion === "erforderlich"
            ? "Aktion erforderlich"
            : "Keine Aktion / Erledigt",
        onRemove: () => setFilterAktion("alle"),
      });
    }
    return chips;
  }, [
    aktuellesJahr,
    filterJahr,
    filterStatus,
    filterArten,
    filterKostenarten,
    filterText,
    filterObjektId,
    filterEinheitId,
    filterBetragRichtung,
    betragMinCent,
    betragMaxCent,
    filterAktion,
    objekte,
    einheiten,
  ]);

  useLayoutEffect(() => {
    if (!openPopover) return;
    setPopoverCoords(computePopoverCoords(openPopover));
  }, [
    openPopover,
    activeChips.length,
    filterText,
    filteredBuchungen.length,
    computePopoverCoords,
  ]);

  function openNewBuchung() {
    setEditingBuchung(null);
    setFormObjektId(objekte[0]?.id ?? 0);
    setFormEinheitId(null);
    setFormVertragId(null);
    setFormArt("ausgabe");
    setFormStatus("bezahlt");
    setFormKostenart("instandhaltung");
    setFormAussteller("");
    setFormIban("");
    setFormZweck("");
    setFormBeschreibung("");
    setFormZahlungsdatum(getHeuteIso());
    setFormLeistungVon(getHeuteIso());
    setFormLeistungBis(getHeuteIso());
    setFormBetragText("");
    setFormLohn35aText("0,00");
    setEditModalOpen(true);
  }

  function openEditBuchung(b: Buchung) {
    setEditingBuchung(b);
    setFormObjektId(b.objekt_id);
    setFormEinheitId(b.einheit_id);
    setFormVertragId(b.vertrag_id);
    setFormArt(b.buchungsart);
    setFormStatus(b.zahlungsstatus);
    setFormKostenart(b.kostenart ?? "");
    setFormAussteller(b.aussteller ?? "");
    setFormIban(b.empfaenger_iban ?? "");
    setFormZweck(b.verwendungszweck ?? "");
    setFormBeschreibung(b.beschreibung ?? "");
    setFormZahlungsdatum(b.zahlungsdatum ?? getHeuteIso());
    setFormLeistungVon(b.leistungszeitraum_von ?? "");
    setFormLeistungBis(b.leistungszeitraum_bis ?? "");
    setFormBetragText(
      b.buchungsart === "nk_abrechnung_vorjahr"
        ? formatCentInput(b.betrag_brutto_cent)
        : formatCentInput(Math.abs(b.betrag_brutto_cent)),
    );
    setFormLohn35aText(formatCentInput(b.lohnanteil_35a_cent));
    setEditModalOpen(true);
  }

  useEffect(() => {
    if (focusBuchungId === null || loading) return;
    const target = allBuchungen.find((b) => b.id === focusBuchungId);
    if (!target) {
      onFocusBuchungHandled?.();
      return;
    }

    initialYearCheckedRef.current = true;
    const refDatum = target.zahlungsdatum ?? target.leistungszeitraum_von;
    const targetJahr =
      refDatum && /^\d{4}/.test(refDatum) ? Number(refDatum.slice(0, 4)) : "";

    setFilterObjektId("");
    setFilterEinheitId("");
    setFilterJahr(targetJahr);
    setFilterBetragRichtung("alle");
    setFilterBetragMinText("");
    setFilterBetragMaxText("");
    setFilterArten([]);
    setFilterStatus("");
    setFilterKostenarten([]);
    setFilterText("");
    setFilterAktion("alle");
    setOpenPopover(null);
    setPopoverCoords(null);

    setHighlightedBuchungId(target.id);
    openEditBuchung(target);
    onFocusBuchungHandled?.();
  }, [focusBuchungId, loading, allBuchungen, onFocusBuchungHandled]);

  async function saveBuchung(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);

    if (!formObjektId) {
      setError("Bitte ein Objekt auswählen.");
      return;
    }
    const rawBetrag = parseEuroToCent(formBetragText);
    if (rawBetrag === null || rawBetrag === 0) {
      setError("Bitte einen gültigen Betrag ungleich 0,00 € eingeben.");
      return;
    }
    if (formStatus === "bezahlt" && !formZahlungsdatum) {
      setError("Bei Status „bezahlt“ ist ein Zahlungsdatum erforderlich.");
      return;
    }
    const lohn35a = parseEuroToCent(formLohn35aText) ?? 0;

    let signedCent = rawBetrag;
    if (formArt === "ausgabe") {
      signedCent = -Math.abs(rawBetrag);
    } else if (
      formArt === "miete_ist" ||
      formArt === "gutschrift" ||
      formArt === "kaution"
    ) {
      signedCent = Math.abs(rawBetrag);
    }

    const input: BuchungInput = {
      objekt_id: formObjektId,
      einheit_id: formEinheitId,
      vertrag_id: formVertragId,
      beleg_id: editingBuchung?.beleg_id ?? null,
      bankumsatz_id: editingBuchung?.bankumsatz_id ?? null,
      buchungsart: formArt,
      zahlungsstatus: formStatus,
      kostenart: formKostenart === "" ? null : formKostenart,
      aussteller: formAussteller.trim() || null,
      empfaenger_iban: normalizeIban(formIban) || null,
      verwendungszweck: formZweck.trim() || null,
      beschreibung: formBeschreibung.trim() || null,
      zahlungsdatum: formStatus === "bezahlt" ? formZahlungsdatum : null,
      leistungszeitraum_von: formLeistungVon.trim() || null,
      leistungszeitraum_bis: formLeistungBis.trim() || null,
      betrag_brutto_cent: signedCent,
      lohnanteil_35a_cent: Math.max(0, lohn35a),
    };

    setSaving(true);
    try {
      await buchung_speichern(editingBuchung?.id ?? null, input);
      setEditModalOpen(false);
      await reloadBuchungen();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Buchung konnte nicht gespeichert werden.",
      );
    } finally {
      setSaving(false);
    }
  }

  function deleteBuchung(b: Buchung) {
    setPendingDeleteBuchung(b);
  }

  async function executeDeleteBuchung() {
    if (!pendingDeleteBuchung) return;
    setDeleteBusy(true);
    setError(null);
    try {
      await buchung_loeschen(pendingDeleteBuchung.id);
      setPendingDeleteBuchung(null);
      await reloadBuchungen();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Buchung konnte nicht gelöscht werden.",
      );
      setPendingDeleteBuchung(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  async function confirmBezahlt(e: React.FormEvent) {
    e.preventDefault();
    if (!bezahltModalBuchung || !bezahltDatum || savingBezahlt) return;
    setSavingBezahlt(true);
    setError(null);
    try {
      await buchung_als_bezahlt_markieren(bezahltModalBuchung.id, bezahltDatum);
      setBezahltModalBuchung(null);
      await reloadBuchungen();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Status konnte nicht aktualisiert werden.",
      );
    } finally {
      setSavingBezahlt(false);
    }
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

  const formEinheiten = einheiten.filter((e) => e.objekt_id === formObjektId);

  const summeEinnahmen = filteredBuchungen
    .filter((b) => b.betrag_brutto_cent > 0 && b.zahlungsstatus === "bezahlt")
    .reduce((acc, b) => acc + b.betrag_brutto_cent, 0);
  const summeAusgabenBezahlt = filteredBuchungen
    .filter((b) => b.betrag_brutto_cent < 0 && b.zahlungsstatus === "bezahlt")
    .reduce((acc, b) => acc + b.betrag_brutto_cent, 0);
  const summeOffen = filteredBuchungen
    .filter((b) => b.zahlungsstatus === "offen")
    .reduce((acc, b) => acc + b.betrag_brutto_cent, 0);

  const summeSaldo = summeEinnahmen + summeAusgabenBezahlt;
  const zeitraumLabel =
    filterJahr === "" ? "Alle Jahre" : String(filterJahr);

  return (
    <div className="w-full space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
          Buchungen
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Alle Einnahmen, Ausgaben, Kautionen und Vorjahres-Abrechnungen – jederzeit bearbeitbar.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Ruhige Summen- & Aktionsleiste (Filter sitzen komplett in der Tabellen-Kopfzeile) */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm tabular-nums">
          <div className="flex items-baseline gap-1.5">
            <span className="text-xs text-[var(--text-muted)]">
              Einnahmen {zeitraumLabel}
            </span>
            <span className="font-semibold text-[var(--accent-text)]">
              {formatCent(summeEinnahmen)}
            </span>
          </div>
          <span className="hidden sm:inline h-4 w-px bg-[var(--border-hairline)]" />
          <div className="flex items-baseline gap-1.5">
            <span className="text-xs text-[var(--text-muted)]">Ausgaben</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {formatCent(Math.abs(summeAusgabenBezahlt))}
            </span>
          </div>
          <span className="hidden sm:inline h-4 w-px bg-[var(--border-hairline)]" />
          <div className="flex items-baseline gap-1.5">
            <span className="text-xs text-[var(--text-muted)]">Saldo</span>
            <span
              className={`font-semibold ${
                summeSaldo < 0
                  ? "text-rose-700 dark:text-rose-400"
                  : "text-[var(--text-primary)]"
              }`}
            >
              {formatCent(summeSaldo)}
            </span>
          </div>
          <span className="hidden sm:inline h-4 w-px bg-[var(--border-hairline)]" />
          <div className="flex items-baseline gap-1.5">
            <span className="text-xs text-[var(--text-muted)]">Offen</span>
            <span className="font-semibold text-amber-700 dark:text-amber-300">
              {formatCent(Math.abs(summeOffen))}
            </span>
          </div>
          <span className="text-xs text-[var(--text-muted)]">
            ({filteredBuchungen.length}{" "}
            {filteredBuchungen.length === 1 ? "Eintrag" : "Einträge"})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasAnyFilterOrSearch && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="btn-secondary text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Filter zurücksetzen
            </button>
          )}

          <button
            type="button"
            onClick={openNewBuchung}
            disabled={objekte.length === 0}
            className="btn-primary"
          >
            <Plus className="h-4 w-4" />
            Neue Buchung
          </button>
        </div>
      </div>

      {/* Entfernbare Filter-Chips (nur sichtbar, wenn Spaltenfilter aktiv sind) */}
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

      {/* Buchungsliste */}
      <div className="surface-panel overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-[var(--text-muted)]">
            Buchungen werden geladen …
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
                      onClick={() => togglePopover("datum_status")}
                      aria-expanded={openPopover === "datum_status"}
                      aria-haspopup="dialog"
                      className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                        datumStatusFilterCount > 0 ||
                        openPopover === "datum_status"
                          ? "text-[var(--accent-text)]"
                          : ""
                      }`}
                    >
                      <span>Datum / Status</span>
                      {datumStatusFilterCount > 0 && (
                        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                          {datumStatusFilterCount}
                        </span>
                      )}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          openPopover === "datum_status" ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </th>

                  <th className="py-2.5 px-3">
                    <button
                      ref={artBtnRef}
                      type="button"
                      onClick={() => togglePopover("art_kostenart")}
                      aria-expanded={openPopover === "art_kostenart"}
                      aria-haspopup="dialog"
                      className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                        artKostenartFilterCount > 0 ||
                        openPopover === "art_kostenart"
                          ? "text-[var(--accent-text)]"
                          : ""
                      }`}
                    >
                      <span>Art &amp; Kostenart</span>
                      {artKostenartFilterCount > 0 && (
                        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                          {artKostenartFilterCount}
                        </span>
                      )}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          openPopover === "art_kostenart" ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </th>

                  <th className="py-2.5 px-3">
                    <button
                      ref={sucheBtnRef}
                      type="button"
                      onClick={() => togglePopover("suche")}
                      aria-expanded={openPopover === "suche"}
                      aria-haspopup="dialog"
                      className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                        sucheFilterCount > 0 || openPopover === "suche"
                          ? "text-[var(--accent-text)]"
                          : ""
                      }`}
                    >
                      <span>Aussteller &amp; Beschreibung</span>
                      {sucheFilterCount > 0 && (
                        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                          {sucheFilterCount}
                        </span>
                      )}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          openPopover === "suche" ? "rotate-180" : ""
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
                      className={`inline-flex items-center gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                        objektEinheitFilterCount > 0 ||
                        openPopover === "objekt_einheit"
                          ? "text-[var(--accent-text)]"
                          : ""
                      }`}
                    >
                      <span>Objekt / Einheit</span>
                      {objektEinheitFilterCount > 0 && (
                        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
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

                  <th className="py-2.5 px-3 text-right">
                    <button
                      ref={betragBtnRef}
                      type="button"
                      onClick={() => togglePopover("betrag")}
                      aria-expanded={openPopover === "betrag"}
                      aria-haspopup="dialog"
                      className={`inline-flex items-center justify-end gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                        betragFilterCount > 0 || openPopover === "betrag"
                          ? "text-[var(--accent-text)]"
                          : ""
                      }`}
                    >
                      <span>Betrag</span>
                      {betragFilterCount > 0 && (
                        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                          {betragFilterCount}
                        </span>
                      )}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          openPopover === "betrag" ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      ref={aktionBtnRef}
                      type="button"
                      onClick={() => togglePopover("aktion")}
                      aria-expanded={openPopover === "aktion"}
                      aria-haspopup="dialog"
                      className={`inline-flex items-center justify-end gap-1.5 rounded px-1.5 py-1 -mx-1.5 -my-1 uppercase tracking-wide transition-colors hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)] ${
                        aktionFilterCount > 0 || openPopover === "aktion"
                          ? "text-[var(--accent-text)]"
                          : ""
                      }`}
                    >
                      <span>Aktionen</span>
                      {aktionFilterCount > 0 && (
                        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-white tabular-nums">
                          {aktionFilterCount}
                        </span>
                      )}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          openPopover === "aktion" ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredBuchungen.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="p-10 text-center text-sm text-[var(--text-muted)]"
                    >
                      <Receipt className="h-8 w-8 text-[var(--text-muted)] mx-auto mb-2" />
                      <div>
                        Keine Buchungen für diese Filterkriterien gefunden.
                      </div>
                      {hasAnyFilterOrSearch && (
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
                  filteredBuchungen.map((b) => {
                    const artMeta = BUCHUNGSART_META[b.buchungsart];
                    const kInfo = getKostenartInfo(b.kostenart);
                    const objName =
                      objekte.find((o) => o.id === b.objekt_id)?.bezeichnung ??
                      `Objekt #${b.objekt_id}`;
                    const einhName = b.einheit_id
                      ? einheiten.find((e) => e.id === b.einheit_id)
                          ?.bezeichnung
                      : null;

                    return (
                      <tr
                        key={b.id}
                        ref={(el) => {
                          rowRefs.current[b.id] = el;
                        }}
                        className={`align-top transition-colors ${
                          highlightedBuchungId === b.id
                            ? "bg-[var(--accent-soft)]/65"
                            : "hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          {b.zahlungsstatus === "offen" ? (
                            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 dark:border-amber-900/70 dark:bg-amber-950/50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                              Offen
                            </span>
                          ) : (
                            <div>
                              <div className="font-medium text-[var(--text-primary)] tabular-nums">
                                {formatDatum(b.zahlungsdatum)}
                              </div>
                              <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 mt-0.5">
                                Bezahlt
                              </span>
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${artMeta.badgeClass}`}
                          >
                            {artMeta.label}
                          </span>
                          {kInfo && (
                            <div className="mt-1 text-xs text-[var(--text-secondary)] font-medium">
                              {kInfo.bezeichnung}
                            </div>
                          )}
                          {b.leistungszeitraum_von && (
                            <div className="mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                              Leistung: {formatDatum(b.leistungszeitraum_von)}
                              {b.leistungszeitraum_bis &&
                              b.leistungszeitraum_bis !== b.leistungszeitraum_von
                                ? ` – ${formatDatum(b.leistungszeitraum_bis)}`
                                : ""}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 max-w-xs">
                          <div className="font-medium text-[var(--text-primary)]">
                            {b.aussteller ?? "—"}
                          </div>
                          {b.beschreibung && (
                            <div className="text-xs text-[var(--text-secondary)]">
                              {b.beschreibung}
                            </div>
                          )}
                          {b.verwendungszweck && (
                            <div className="text-xs font-mono text-[var(--text-muted)] truncate">
                              Zweck: {b.verwendungszweck}
                            </div>
                          )}
                          {b.lohnanteil_35a_cent > 0 && (
                            <div className="text-xs text-[var(--accent-text)] font-medium mt-0.5 tabular-nums">
                              § 35a Lohnanteil:{" "}
                              {formatCent(b.lohnanteil_35a_cent)}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 text-xs text-[var(--text-secondary)]">
                          <div className="font-medium">{objName}</div>
                          <div className="text-[var(--text-muted)]">
                            {einhName ?? "Gesamtobjekt"}
                          </div>
                        </td>

                        <td
                          className={`py-3 px-3 text-right font-bold tabular-nums whitespace-nowrap ${
                            b.betrag_brutto_cent >= 0
                              ? "text-[var(--accent-text)]"
                              : "text-[var(--text-primary)]"
                          }`}
                        >
                          {formatCent(b.betrag_brutto_cent)}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {b.zahlungsstatus === "offen" &&
                              b.buchungsart === "ausgabe" &&
                              b.empfaenger_iban && (
                                <button
                                  type="button"
                                  onClick={() => setGiroBuchung(b)}
                                  className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1"
                                  title="GiroCode anzeigen"
                                >
                                  <QrCode className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                                  GiroCode
                                </button>
                              )}

                            {b.zahlungsstatus === "offen" && (
                              <button
                                type="button"
                                onClick={() => {
                                  setBezahltModalBuchung(b);
                                  setBezahltDatum(getHeuteIso());
                                }}
                                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1"
                                title="Als bezahlt markieren"
                              >
                                <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                                Bezahlt
                              </button>
                            )}

                            {b.beleg_id !== null && (
                              <button
                                type="button"
                                onClick={() => void openOriginalBeleg(b.beleg_id!)}
                                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1"
                                title="Originalbeleg ansehen"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Beleg
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openEditBuchung(b)}
                              className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                              title="Bearbeiten"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteBuchung(b)}
                              className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                              title="Löschen"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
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

      {/* Spaltenkopf-Filter-Popover per Portal + fixed-Positionierung gegen overflow-Clipping */}
      {openPopover &&
        popoverCoords &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Spaltenfilter"
            style={{
              position: "fixed",
              top: popoverCoords.top,
              left: popoverCoords.left,
              width: popoverCoords.width,
              maxHeight: popoverCoords.maxHeight,
            }}
            className="z-50 flex flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-lg overflow-hidden text-sm text-[var(--text-secondary)]"
          >
            {openPopover === "datum_status" && (
              <div className="p-3.5 space-y-3.5 overflow-y-auto">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Jahr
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

                <div className="border-t border-[var(--border-hairline)] pt-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5">
                    Zahlungsstatus
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { value: "", label: "Alle" },
                        { value: "offen", label: "Offen" },
                        { value: "bezahlt", label: "Bezahlt" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.label}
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

                {datumStatusFilterCount > 0 && (
                  <div className="border-t border-[var(--border-hairline)] pt-2.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterJahr("");
                        setFilterStatus("");
                      }}
                      className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Spaltenfilter zurücksetzen
                    </button>
                  </div>
                )}
              </div>
            )}

            {openPopover === "art_kostenart" && (
              <div className="p-3.5 space-y-3 overflow-y-auto">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Buchungsart
                    </span>
                    {filterArten.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilterArten([])}
                        className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                      >
                        Zurücksetzen
                      </button>
                    )}
                  </div>
                  <div className="space-y-1">
                    {BUCHUNGSART_ORDER.map((art) => {
                      const checked = filterArten.includes(art);
                      return (
                        <button
                          key={art}
                          type="button"
                          onClick={() =>
                            setFilterArten((prev) => toggleArrayItem(prev, art))
                          }
                          className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                            checked
                              ? "bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium"
                              : "hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              checked
                                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                                : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                            }`}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </span>
                          <span>{BUCHUNGSART_META[art].label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-2.5">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Kostenart
                    </span>
                    {filterKostenarten.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilterKostenarten([])}
                        className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                      >
                        Zurücksetzen
                      </button>
                    )}
                  </div>
                  <div className="max-h-52 overflow-y-auto space-y-0.5 pr-1">
                    {KOSTENARTEN_KATALOG.map((k) => {
                      const checked = filterKostenarten.includes(k.schluessel);
                      return (
                        <button
                          key={k.schluessel}
                          type="button"
                          onClick={() =>
                            setFilterKostenarten((prev) =>
                              toggleArrayItem(prev, k.schluessel),
                            )
                          }
                          className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                            checked
                              ? "bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium"
                              : "hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              checked
                                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                                : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                            }`}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </span>
                          <span className="truncate">{k.bezeichnung}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {artKostenartFilterCount > 0 && (
                  <div className="border-t border-[var(--border-hairline)] pt-2.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterArten([]);
                        setFilterKostenarten([]);
                      }}
                      className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Spaltenfilter zurücksetzen
                    </button>
                  </div>
                )}
              </div>
            )}

            {openPopover === "suche" && (
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Textsuche
                  </span>
                  {filterText !== "" && (
                    <button
                      type="button"
                      onClick={() => setFilterText("")}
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
                    placeholder="Aussteller, Beschreibung, Zweck, IBAN …"
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    className="input-field pl-8 text-xs"
                  />
                </div>
              </div>
            )}

            {openPopover === "betrag" && (
              <div className="p-3.5 space-y-3.5 overflow-y-auto">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5">
                    Richtung
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { value: "alle", label: "Alle" },
                        { value: "einnahmen", label: "Einnahmen" },
                        { value: "ausgaben", label: "Ausgaben" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFilterBetragRichtung(opt.value)}
                        className={`rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
                          filterBetragRichtung === opt.value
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
                        (preset.min === "" && betragMinCent === null) ||
                        (preset.min !== "" &&
                          betragMinCent === Number(preset.min) * 100);
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setFilterBetragMinText(preset.min)}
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
                      value={filterBetragMinText}
                      onChange={(e) => setFilterBetragMinText(e.target.value)}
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
                      value={filterBetragMaxText}
                      onChange={(e) => setFilterBetragMaxText(e.target.value)}
                      className="input-field py-1.5 text-xs tabular-nums"
                    />
                  </div>
                </div>

                {betragFilterCount > 0 && (
                  <div className="border-t border-[var(--border-hairline)] pt-2.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterBetragRichtung("alle");
                        setFilterBetragMinText("");
                        setFilterBetragMaxText("");
                      }}
                      className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Spaltenfilter zurücksetzen
                    </button>
                  </div>
                )}
              </div>
            )}

            {openPopover === "aktion" && (
              <div className="p-3.5 space-y-2.5 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Handlungsbedarf
                  </span>
                  {filterAktion !== "alle" && (
                    <button
                      type="button"
                      onClick={() => setFilterAktion("alle")}
                      className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Zurücksetzen
                    </button>
                  )}
                </div>
                <div className="space-y-1">
                  {(
                    [
                      {
                        value: "alle",
                        label: "Alle Buchungen",
                        hint: "Ohne Aktionsfilter",
                      },
                      {
                        value: "erforderlich",
                        label: "Aktion erforderlich",
                        hint: "Offene Zahlung oder fehlende Zuordnung",
                      },
                      {
                        value: "erledigt",
                        label: "Keine Aktion / Erledigt",
                        hint: "Vollständig bezahlt und zugeordnet",
                      },
                    ] as const
                  ).map((opt) => {
                    const active = filterAktion === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setFilterAktion(opt.value);
                          setOpenPopover(null);
                          setPopoverCoords(null);
                        }}
                        className={`flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                          active
                            ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                            : "hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        <div>
                          <div
                            className={`text-xs ${
                              active
                                ? "font-semibold text-[var(--accent-text)]"
                                : "font-medium text-[var(--text-primary)]"
                            }`}
                          >
                            {opt.label}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {opt.hint}
                          </div>
                        </div>
                        {active && (
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                        )}
                      </button>
                    );
                  })}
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

                  <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                    {filterObjektId !== "" ? (
                      <div className="space-y-0.5">
                        {einheiten
                          .filter((e) => e.objekt_id === filterObjektId)
                          .map((einh) => {
                            const active = filterEinheitId === einh.id;
                            return (
                              <button
                                key={einh.id}
                                type="button"
                                onClick={() =>
                                  setFilterEinheitId(active ? "" : einh.id)
                                }
                                className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs transition-colors ${
                                  active
                                    ? "bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium"
                                    : "hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                                }`}
                              >
                                <span className="truncate">
                                  {einh.bezeichnung}
                                </span>
                                {active && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                                )}
                              </button>
                            );
                          })}
                      </div>
                    ) : (
                      objekte.map((o) => {
                        const objEinheiten = einheiten.filter(
                          (e) => e.objekt_id === o.id,
                        );
                        if (objEinheiten.length === 0) return null;
                        return (
                          <div key={o.id} className="space-y-0.5">
                            <div className="px-2 text-[11px] font-medium text-[var(--text-muted)] truncate">
                              {o.bezeichnung}
                            </div>
                            {objEinheiten.map((einh) => {
                              const active = filterEinheitId === einh.id;
                              return (
                                <button
                                  key={einh.id}
                                  type="button"
                                  onClick={() =>
                                    setFilterEinheitId(active ? "" : einh.id)
                                  }
                                  className={`flex w-full items-center justify-between rounded-md px-2 py-1 pl-3 text-left text-xs transition-colors ${
                                    active
                                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium"
                                      : "hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                                  }`}
                                >
                                  <span className="truncate">
                                    {einh.bezeichnung}
                                  </span>
                                  {active && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {objektEinheitFilterCount > 0 && (
                  <div className="border-t border-[var(--border-hairline)] pt-2.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterObjektId("");
                        setFilterEinheitId("");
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

      {/* Modal: GiroCode */}
      {giroBuchung && (
        <GiroCodeModal
          buchung={giroBuchung}
          onClose={() => setGiroBuchung(null)}
          onBezahlt={() => {
            void reloadBuchungen();
          }}
        />
      )}

      {/* Modal: Schnell als bezahlt markieren */}
      {bezahltModalBuchung && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bezahlt-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingBezahlt) {
              setBezahltModalBuchung(null);
            }
          }}
        >
          <div className="card w-full max-w-sm">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
              <h3
                id="bezahlt-modal-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                Als bezahlt markieren
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (!savingBezahlt) setBezahltModalBuchung(null);
                }}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={(e) => void confirmBezahlt(e)}
              className="p-5 space-y-4"
            >
              <p className="text-sm text-[var(--text-secondary)]">
                {bezahltModalBuchung.aussteller ?? "Buchung"}:{" "}
                <strong className="tabular-nums">
                  {formatCent(bezahltModalBuchung.betrag_brutto_cent)}
                </strong>
              </p>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Zahlungsdatum *
                </label>
                <input
                  type="date"
                  required
                  value={bezahltDatum}
                  onChange={(e) => setBezahltDatum(e.target.value)}
                  className="input-field tabular-nums"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={savingBezahlt}
                  onClick={() => setBezahltModalBuchung(null)}
                  className="btn-secondary"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={savingBezahlt}
                  className="btn-primary"
                >
                  {savingBezahlt ? "Speichert …" : "Bestätigen"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Originalbeleg ansehen */}
      {(belegPreviewLoading || belegPreview) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="buchung-beleg-title"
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
                id="buchung-beleg-title"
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
                <div className="py-16 text-center text-sm text-[var(--text-muted)]">
                  Beleg wird geladen …
                </div>
              ) : belegPreview ? (
                <PdfPreview
                  base64Daten={belegPreview.base64_daten}
                  mimeType={belegPreview.mime_type}
                  dateiname={belegPreview.dateiname}
                  className="h-[620px]"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Buchung anlegen / bearbeiten */}
      {editModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="buchung-edit-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) {
              setEditModalOpen(false);
            }
          }}
        >
          <div className="card w-full max-w-2xl my-auto">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <h3
                id="buchung-edit-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                {editingBuchung
                  ? "Buchung bearbeiten"
                  : "Neue manuelle Buchung"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (!saving) setEditModalOpen(false);
                }}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void saveBuchung(e)} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Buchungsart *
                  </label>
                  <select
                    value={formArt}
                    onChange={(e) => setFormArt(e.target.value as Buchungsart)}
                    className="input-field"
                  >
                    <option value="ausgabe">Ausgabe (−)</option>
                    <option value="miete_ist">Miete Ist (+)</option>
                    <option value="gutschrift">Gutschrift (+)</option>
                    <option value="kaution">Kaution (+)</option>
                    <option value="nk_abrechnung_vorjahr">
                      NK Vorjahr (±)
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Zahlungsstatus *
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) =>
                      setFormStatus(e.target.value as Zahlungsstatus)
                    }
                    className="input-field"
                  >
                    <option value="bezahlt">Bezahlt</option>
                    <option value="offen">Offen</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Betrag brutto (€) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. 125,00"
                    value={formBetragText}
                    onChange={(e) => setFormBetragText(e.target.value)}
                    className="input-field tabular-nums font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Objekt *
                  </label>
                  <select
                    value={formObjektId}
                    onChange={(e) => {
                      setFormObjektId(Number(e.target.value));
                      setFormEinheitId(null);
                    }}
                    className="input-field"
                  >
                    {objekte.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.bezeichnung}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Einheit (optional)
                  </label>
                  <select
                    value={formEinheitId ?? ""}
                    onChange={(e) =>
                      setFormEinheitId(
                        e.target.value ? Number(e.target.value) : null,
                      )
                    }
                    className="input-field"
                  >
                    <option value="">Gesamtobjekt</option>
                    {formEinheiten.map((einh) => (
                      <option key={einh.id} value={einh.id}>
                        {einh.bezeichnung}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Vertrag (optional)
                  </label>
                  <select
                    value={formVertragId ?? ""}
                    onChange={(e) =>
                      setFormVertragId(
                        e.target.value ? Number(e.target.value) : null,
                      )
                    }
                    className="input-field"
                  >
                    <option value="">— Kein Vertrag —</option>
                    {vertraege.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.mietername}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Kostenart
                  </label>
                  <select
                    value={formKostenart}
                    onChange={(e) =>
                      setFormKostenart(
                        (e.target.value as KostenartSchluessel | "") || "",
                      )
                    }
                    className="input-field"
                  >
                    <option value="">— Ohne Kostenart —</option>
                    {KOSTENARTEN_KATALOG.map((k) => (
                      <option key={k.schluessel} value={k.schluessel}>
                        {k.bezeichnung}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Aussteller / Zahler
                  </label>
                  <input
                    type="text"
                    value={formAussteller}
                    onChange={(e) => setFormAussteller(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Empfänger-IBAN (optional, für GiroCode)
                  </label>
                  <input
                    type="text"
                    value={formIban}
                    onChange={(e) => setFormIban(e.target.value)}
                    className="input-field font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Verwendungszweck (optional)
                  </label>
                  <input
                    type="text"
                    value={formZweck}
                    onChange={(e) => setFormZweck(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Beschreibung
                </label>
                <input
                  type="text"
                  value={formBeschreibung}
                  onChange={(e) => setFormBeschreibung(e.target.value)}
                  className="input-field"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Zahlungsdatum {formStatus === "bezahlt" ? "*" : "(leer)"}
                  </label>
                  <input
                    type="date"
                    disabled={formStatus === "offen"}
                    required={formStatus === "bezahlt"}
                    value={formStatus === "offen" ? "" : formZahlungsdatum}
                    onChange={(e) => setFormZahlungsdatum(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Leistung von
                  </label>
                  <input
                    type="date"
                    value={formLeistungVon}
                    onChange={(e) => setFormLeistungVon(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Leistung bis
                  </label>
                  <input
                    type="date"
                    value={formLeistungBis}
                    onChange={(e) => setFormLeistungBis(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    § 35a Lohn (€)
                  </label>
                  <input
                    type="text"
                    value={formLohn35aText}
                    onChange={(e) => setFormLohn35aText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="btn-secondary"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-primary"
                >
                  {saving ? "Speichert …" : "Speichern"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteBuchung !== null}
        title="Buchung löschen"
        message={
          pendingDeleteBuchung
            ? `Buchung „${
                pendingDeleteBuchung.aussteller ??
                pendingDeleteBuchung.beschreibung ??
                `#${pendingDeleteBuchung.id}`
              }“ (${formatCent(pendingDeleteBuchung.betrag_brutto_cent)}) wirklich löschen?`
            : ""
        }
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setPendingDeleteBuchung(null);
        }}
        onConfirm={() => void executeDeleteBuchung()}
      />
    </div>
  );
}
