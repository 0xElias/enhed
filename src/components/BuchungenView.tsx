import { KiFormular } from "./KiFormular";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  Edit3,
  Eye,
  Plus,
  QrCode,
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
import {
  FilterColumn,
  PropertyFilter,
  ResetFilters,
  SearchFilter,
  YearFilter,
  useAmountFilter,
} from "./ui/TableFilters";
import { BookingAssignment } from "./ui/BookingAssignment";
import { SegmentedControl } from "./ui/ActionControls";
import { useDelayedLoading } from "../hooks/useDelayedLoading";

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

function istAktionErforderlich(b: Buchung): boolean {
  return (
    b.zahlungsstatus === "offen" ||
    (b.buchungsart === "ausgabe" && b.kostenart === null) ||
    (b.buchungsart === "miete_ist" && b.vertrag_id === null)
  );
}

function FilterChecklist<T extends string>({ title, items, value, onChange }: {
  title: string;
  items: [T, string][];
  value: T[];
  onChange: (selection: T[]) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1 font-semibold">{title}</legend>
      {value.length > 0 && (
        <button type="button" className="btn-ghost text-xs" onClick={() => onChange([])}>
          {title} zurücksetzen
        </button>
      )}
      {items.map(([id, label]) => (
        <label key={id} className="flex items-center gap-2 rounded-md p-1.5 hover:bg-[var(--bg-subtle)]">
          <input type="checkbox" className="size-4 shrink-0 accent-[var(--accent)]"
            checked={value.includes(id)} onChange={(event) => onChange(
              event.target.checked ? [...value, id] : value.filter((other) => other !== id),
            )} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

interface BuchungenViewProps {
  openNewBuchungRequest?: boolean;
  onOpenNewBuchungHandled?: () => void;
  focusBuchungId?: number | null;
  onFocusBuchungHandled?: () => void;
}

export function BuchungenView({
  openNewBuchungRequest = false,
  onOpenNewBuchungHandled,
  focusBuchungId = null,
  onFocusBuchungHandled,
}: BuchungenViewProps = {}) {
  const [allBuchungen, setAllBuchungen] = useState<Buchung[]>([]);
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [vertraege, setVertraege] = useState<Vertrag[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const showInitialLoading = useDelayedLoading(loading && !hasLoaded, 150);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const aktuellesJahr = useMemo(() => new Date().getFullYear(), []);
  const initialYearCheckedRef = useRef(false);

  // Filter (alle über Spaltenköpfe steuerbar; Standard: aktuelles Jahr, alle Beträge)
  const [filterObjektId, setFilterObjektId] = useState<number | "">("");
  const [filterEinheitId, setFilterEinheitId] = useState<number | "">("");
  const [filterJahr, setFilterJahr] = useState<number | "">(aktuellesJahr);
  const { count: amountCount, matches: matchesAmount, controls: amountControls, reset: resetAmount } = useAmountFilter();
  const [filterArten, setFilterArten] = useState<Buchungsart[]>([]);
  const [filterStatus, setFilterStatus] = useState<Zahlungsstatus | "">("");
  const [filterKostenarten, setFilterKostenarten] = useState<
    KostenartSchluessel[]
  >([]);
  const [filterText, setFilterText] = useState("");
  const [filterAktion, setFilterAktion] = useState<
    "alle" | "erforderlich" | "erledigt"
  >("alle");

  // Modals
  const [giroBuchung, setGiroBuchung] = useState<Buchung | null>(null);
  const [bezahltModalBuchung, setBezahltModalBuchung] =
    useState<Buchung | null>(null);
  const [bezahltDatum, setBezahltDatum] = useState(getHeuteIso());

  const [belegPreview, setBelegPreview] = useState<BelegDateiInhalt | null>(
    null,
  );
  const [belegPreviewLoading, setBelegPreviewLoading] = useState(false);
  const showBelegPreviewLoading = useDelayedLoading(belegPreviewLoading, 150);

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
      setHasLoaded(true);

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

  const filteredBuchungen = useMemo(() => {
    const query = filterText.trim().toLowerCase();
    return allBuchungen.filter((b) => {
      if (filterObjektId !== "" && b.objekt_id !== filterObjektId) {
        return false;
      }
      if (filterEinheitId !== "" && b.einheit_id !== filterEinheitId) {
        return false;
      }
      if (!matchesAmount(b.betrag_brutto_cent)) return false;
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
    matchesAmount,
    filterStatus,
    filterArten,
    filterKostenarten,
    filterAktion,
    filterText,
  ]);

  const datumStatusFilterCount = filterStatus !== "" ? 1 : 0;
  const artKostenartFilterCount =
    filterArten.length + filterKostenarten.length;
  const sucheFilterCount = filterText.trim() !== "" ? 1 : 0;
  const objektEinheitFilterCount =
    (filterObjektId !== "" ? 1 : 0) + (filterEinheitId !== "" ? 1 : 0);
  const aktionFilterCount = filterAktion !== "alle" ? 1 : 0;

  const activeColumnFilterCount =
    datumStatusFilterCount +
    artKostenartFilterCount +
    sucheFilterCount +
    objektEinheitFilterCount +
    amountCount +
    aktionFilterCount;

  function resetColumnFilters() {
    setFilterObjektId("");
    setFilterEinheitId("");
    resetAmount();
    setFilterArten([]);
    setFilterStatus("");
    setFilterKostenarten([]);
    setFilterText("");
    setFilterAktion("alle");
  }

  const filterProps = { results: hasLoaded ? filteredBuchungen.length : null };

  function openNewBuchung() {
    setFormError(null);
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

  useEffect(() => {
    if (!openNewBuchungRequest || !hasLoaded) return;
    if (objekte.length) openNewBuchung();
    onOpenNewBuchungHandled?.();
  }, [openNewBuchungRequest, hasLoaded, objekte, onOpenNewBuchungHandled]);

  function openEditBuchung(b: Buchung) {
    setFormError(null);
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
      b.buchungsart === "nk_abrechnung_vorjahr" || b.buchungsart === "kaution"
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
      if (hasLoaded) setError("Diese Buchung ist nicht mehr vorhanden.");
      onFocusBuchungHandled?.();
      return;
    }

    initialYearCheckedRef.current = true;
    const refDatum = target.zahlungsdatum ?? target.leistungszeitraum_von;
    const targetJahr =
      refDatum && /^\d{4}/.test(refDatum) ? Number(refDatum.slice(0, 4)) : "";

    resetColumnFilters();
    setFilterJahr(targetJahr);

    setHighlightedBuchungId(target.id);
    openEditBuchung(target);
    onFocusBuchungHandled?.();
  }, [focusBuchungId, loading, hasLoaded, allBuchungen, onFocusBuchungHandled]);

  async function saveBuchung(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setFormError(null);

    if (!formObjektId) {
      setFormError("Bitte ein Objekt auswählen.");
      return;
    }
    const rawBetrag = parseEuroToCent(formBetragText);
    if (rawBetrag === null || rawBetrag === 0) {
      setFormError("Bitte einen gültigen Betrag ungleich 0,00 € eingeben.");
      return;
    }
    if (formStatus === "bezahlt" && !formZahlungsdatum) {
      setFormError("Bei Status „bezahlt“ ist ein Zahlungsdatum erforderlich.");
      return;
    }
    const lohn35a = formLohn35aText.trim() ? parseEuroToCent(formLohn35aText) : 0;
    if (lohn35a === null || lohn35a < 0 || lohn35a > Math.abs(rawBetrag)) {
      setFormError("Bitte prüfen Sie den Lohnanteil. Er muss zwischen 0 € und dem Bruttobetrag liegen.");
      return;
    }
    if (formLeistungVon && formLeistungBis && formLeistungBis < formLeistungVon) {
      setFormError("Das Ende des Leistungszeitraums liegt vor dem Beginn.");
      return;
    }

    let signedCent = rawBetrag;
    if (formArt === "ausgabe") {
      signedCent = -Math.abs(rawBetrag);
    } else if (formArt === "miete_ist" || formArt === "gutschrift") {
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
      lohnanteil_35a_cent: lohn35a,
    };

    setSaving(true);
    try {
      await buchung_speichern(editingBuchung?.id ?? null, input);
      setEditModalOpen(false);
      await reloadBuchungen();
    } catch (err) {
      setFormError(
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
    setFormError(null);
    try {
      await buchung_als_bezahlt_markieren(bezahltModalBuchung.id, bezahltDatum);
      setBezahltModalBuchung(null);
      await reloadBuchungen();
    } catch (err) {
      setFormError(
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

  let income = 0, expenses = 0, pendingIncome = 0, pendingExpenses = 0;
  for (const { betrag_brutto_cent: amount, zahlungsstatus } of filteredBuchungen) {
    if (zahlungsstatus === "offen") {
      if (amount > 0) pendingIncome += amount;
      else pendingExpenses -= amount;
    } else if (amount > 0) income += amount;
    else expenses -= amount;
  }
  const totals: [string, number, string][] = [
    ["Einnahmen", income, "text-[var(--accent-text)]"],
    ["Ausgaben", expenses, ""],
    ["Saldo", income - expenses, income < expenses ? "text-rose-700 dark:text-rose-400" : ""],
    ["Noch zu erhalten", pendingIncome, pendingIncome ? "text-amber-700 dark:text-amber-300" : ""],
    ["Noch zu zahlen", pendingExpenses, pendingExpenses ? "text-amber-700 dark:text-amber-300" : ""],
  ];
  const visibleError = editModalOpen || bezahltModalBuchung ? formError : error;
  const errorMessage = visibleError && (
    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
      {visibleError}
    </div>
  );

  return (
    <div className="w-full space-y-4">
      <div className="min-h-[3.5rem] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Buchungen
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Über die Spaltenüberschriften können Sie filtern. Der Saldo enthält nur bezahlte Buchungen.
          </p>
        </div>
        <button type="button" onClick={openNewBuchung} disabled={!hasLoaded || objekte.length === 0} className="btn-primary">
          <Plus className="h-4 w-4" />
          Neue Buchung
        </button>
      </div>

      {!editModalOpen && !bezahltModalBuchung && errorMessage}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 min-h-[2.75rem] text-sm tabular-nums">
        <YearFilter years={availableYears} value={filterJahr} onChange={setFilterJahr} />
        {totals.map(([label, amount, color]) => (
          <div className="flex flex-col" key={label}>
            <span className="text-xs text-[var(--text-secondary)]">{label}</span>
            <span className={`font-semibold ${color}`}>{hasLoaded ? formatCent(amount) : "—"}</span>
          </div>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--text-secondary)]">
            {hasLoaded && `${filteredBuchungen.length} von ${allBuchungen.length}`}
          </span>
          <ResetFilters count={activeColumnFilterCount} reset={resetColumnFilters} />
        </div>
      </div>

      {/* Buchungsliste */}
      <div className="surface-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  <FilterColumn {...filterProps} label="Datum / Status" count={datumStatusFilterCount} reset={() => setFilterStatus("")}>
                    <SegmentedControl ariaLabel="Zahlungsstatus" value={filterStatus} onChange={setFilterStatus}
                      options={[
                        { value: "", label: "Alle" },
                        { value: "offen", label: "Offen" },
                        { value: "bezahlt", label: "Bezahlt" },
                      ]} />
                  </FilterColumn>
                  <FilterColumn {...filterProps} label="Art &amp; Kostenart" count={artKostenartFilterCount}
                    reset={() => { setFilterArten([]); setFilterKostenarten([]); }}>
                    <FilterChecklist title="Buchungsart" value={filterArten} onChange={setFilterArten}
                      items={BUCHUNGSART_ORDER.map((art) => [art, BUCHUNGSART_META[art].label])} />
                    <FilterChecklist title="Kostenart" value={filterKostenarten} onChange={setFilterKostenarten}
                      items={KOSTENARTEN_KATALOG.map((k) => [k.schluessel, k.bezeichnung])} />
                  </FilterColumn>
                  <FilterColumn {...filterProps} label="Aussteller &amp; Beschreibung" count={sucheFilterCount} reset={() => setFilterText("")}>
                    <SearchFilter label="Aussteller, Beschreibung, Zweck oder IBAN" value={filterText} onChange={setFilterText} />
                  </FilterColumn>
                  <FilterColumn {...filterProps} label="Objekt / Einheit" count={objektEinheitFilterCount}
                    reset={() => { setFilterObjektId(""); setFilterEinheitId(""); }}>
                    <PropertyFilter objekte={objekte} einheiten={einheiten}
                      objektId={filterObjektId} einheitId={filterEinheitId}
                      onObjekt={setFilterObjektId} onEinheit={setFilterEinheitId} />
                  </FilterColumn>
                  <FilterColumn {...filterProps} label="Betrag" count={amountCount} reset={resetAmount} right>
                    {amountControls}
                  </FilterColumn>
                  <FilterColumn {...filterProps} label="Aktionen" count={aktionFilterCount} reset={() => setFilterAktion("alle")} right>
                    <SegmentedControl ariaLabel="Handlungsbedarf" value={filterAktion} onChange={setFilterAktion}
                      options={[
                        { value: "alle", label: "Alle" },
                        { value: "erforderlich", label: "Zu prüfen" },
                        { value: "erledigt", label: "Erledigt" },
                      ]} />
                    <p>„Zu prüfen“ zeigt offene Zahlungen, Ausgaben ohne Kostenart und Mieten ohne Vertrag.</p>
                  </FilterColumn>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {!hasLoaded ? (
                  showInitialLoading ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="p-8 text-center text-sm text-[var(--text-muted)]"
                      >
                        Buchungen werden geladen …
                      </td>
                    </tr>
                  ) : null
                ) : filteredBuchungen.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="p-10 text-center text-sm text-[var(--text-muted)]"
                    >
                      {!objekte.length
                        ? "Legen Sie zuerst unter „Objekte & Einheiten“ ein Objekt an."
                        : !allBuchungen.length
                          ? "Mit „Neue Buchung“ erfassen Sie Ihre erste Einnahme oder Ausgabe."
                          : "Keine Buchungen für diese Auswahl gefunden."}
                      {allBuchungen.length > 0 && (activeColumnFilterCount > 0 || filterJahr !== "") && (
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
                          <div className="inline-flex flex-wrap justify-end items-center gap-1">
                            {b.zahlungsstatus === "offen" &&
                              b.buchungsart === "ausgabe" &&
                              b.empfaenger_iban && (
                                <button
                                  type="button"
                                  onClick={() => setGiroBuchung(b)}
                                  className="btn-ghost text-xs"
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
                                  setFormError(null);
                                  setBezahltModalBuchung(b);
                                  setBezahltDatum(getHeuteIso());
                                }}
                                className="btn-ghost text-xs"
                                title="Als bezahlt markieren"
                              >
                                <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                                Als bezahlt markieren
                              </button>
                            )}

                            {b.beleg_id !== null && (
                              <button
                                type="button"
                                onClick={() => void openOriginalBeleg(b.beleg_id!)}
                                className="btn-ghost text-xs"
                                title="Originalbeleg ansehen"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Beleg
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openEditBuchung(b)}
                              className="btn-ghost px-2 py-1.5"
                              title="Bearbeiten"
                              aria-label="Buchung bearbeiten"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteBuchung(b)}
                              className="btn-destructive-outline text-xs px-2 py-1.5"
                              title="Löschen"
                              aria-label="Buchung löschen"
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
      </div>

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
                <label htmlFor="BuchungenView-bezahltDatum" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Zahlungsdatum *
                </label>
                <input id="BuchungenView-bezahltDatum"
                  type="date"
                  required
                  value={bezahltDatum}
                  onChange={(e) => setBezahltDatum(e.target.value)}
                  className="input-field tabular-nums"
                />
              </div>
              {errorMessage}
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
                  {savingBezahlt ? "Speichert …" : "Als bezahlt markieren"}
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
              <KiFormular art="buchung" uebernehmen={v => {
                if (v.aussteller) setFormAussteller(v.aussteller);
                if (v.verwendungszweck) setFormZweck(v.verwendungszweck);
                if (v.beschreibung) setFormBeschreibung(v.beschreibung);
                if (v.zahlungsdatum) setFormZahlungsdatum(v.zahlungsdatum);
                if (v.betrag) setFormBetragText(v.betrag);
                if (v.leistung_von) setFormLeistungVon(v.leistung_von);
                if (v.leistung_bis) setFormLeistungBis(v.leistung_bis);
                if (v.art === "ausgabe" || v.art === "gutschrift" || v.art === "miete_ist") setFormArt(v.art);
                if (v.status === "bezahlt" && v.zahlungsdatum) setFormStatus("bezahlt");
                else if (v.status === "offen" || !editingBuchung) setFormStatus("offen");
              }} />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="BuchungenView-formArt" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Buchungsart *
                  </label>
                  <select id="BuchungenView-formArt"
                    value={formArt}
                    onChange={(e) => setFormArt(e.target.value as Buchungsart)}
                    className="input-field"
                  >
                    <option value="ausgabe">Ausgabe (−)</option>
                    <option value="miete_ist">Miete Ist (+)</option>
                    <option value="gutschrift">Gutschrift (+)</option>
                    <option value="kaution">Kaution (±)</option>
                    <option value="nk_abrechnung_vorjahr">
                      NK Vorjahr (±)
                    </option>
                  </select>
                </div>

                <div>
                  <label htmlFor="BuchungenView-formStatus" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Zahlungsstatus *
                  </label>
                  <select id="BuchungenView-formStatus"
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
                  <label htmlFor="BuchungenView-formBetragText" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Betrag brutto (€) *
                  </label>
                  <input id="BuchungenView-formBetragText"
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
                <BookingAssignment
                  objekte={objekte} einheiten={einheiten} vertraege={vertraege}
                  objektId={formObjektId} einheitId={formEinheitId} vertragId={formVertragId}
                  onObjekt={setFormObjektId} onEinheit={setFormEinheitId} onVertrag={setFormVertragId}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="BuchungenView-formKostenart" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Kostenart
                  </label>
                  <select id="BuchungenView-formKostenart"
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
                  <label htmlFor="BuchungenView-formAussteller" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Aussteller / Zahler
                  </label>
                  <input id="BuchungenView-formAussteller"
                    type="text"
                    value={formAussteller}
                    onChange={(e) => setFormAussteller(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="BuchungenView-formIban" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Empfänger-IBAN (optional, für GiroCode)
                  </label>
                  <input id="BuchungenView-formIban"
                    type="text"
                    value={formIban}
                    onChange={(e) => setFormIban(e.target.value)}
                    className="input-field font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="BuchungenView-formZweck" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Verwendungszweck (optional)
                  </label>
                  <input id="BuchungenView-formZweck"
                    type="text"
                    value={formZweck}
                    onChange={(e) => setFormZweck(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="BuchungenView-formBeschreibung" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Beschreibung
                </label>
                <input id="BuchungenView-formBeschreibung"
                  type="text"
                  value={formBeschreibung}
                  onChange={(e) => setFormBeschreibung(e.target.value)}
                  className="input-field"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="BuchungenView-formZahlungsdatum" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Zahlungsdatum {formStatus === "bezahlt" ? "*" : "(leer)"}
                  </label>
                  <input id="BuchungenView-formZahlungsdatum"
                    type="date"
                    disabled={formStatus === "offen"}
                    required={formStatus === "bezahlt"}
                    value={formStatus === "offen" ? "" : formZahlungsdatum}
                    onChange={(e) => setFormZahlungsdatum(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="BuchungenView-formLeistungVon" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Leistung von
                  </label>
                  <input id="BuchungenView-formLeistungVon"
                    type="date"
                    value={formLeistungVon}
                    onChange={(e) => setFormLeistungVon(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="BuchungenView-formLeistungBis" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Leistung bis
                  </label>
                  <input id="BuchungenView-formLeistungBis"
                    type="date"
                    value={formLeistungBis}
                    onChange={(e) => setFormLeistungBis(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="BuchungenView-formLohn35aText" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    § 35a Lohn (€)
                  </label>
                  <input id="BuchungenView-formLohn35aText"
                    type="text"
                    value={formLohn35aText}
                    onChange={(e) => setFormLohn35aText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
              </div>

              {errorMessage}
              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  disabled={saving}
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
