import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Edit3,
  FileSignature,
  History,
  Megaphone,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import type {
  Einheit,
  Mietkondition,
  Objekt,
  Vertrag,
  VertragInput,
} from "../types/domain";
import {
  formatCent,
  formatCentInput,
  formatDatum,
  formatIban,
  getHeuteIso,
  getStandardStichtag,
  isValidIban,
  normalizeIban,
  parseEuroToCent,
} from "../lib/format";
import {
  einheit_speichern,
  einheiten_liste,
  einstellungen_laden,
  ki_vertrag_auslesen,
  mietkondition_loeschen,
  mietkondition_speichern,
  mietkonditionen_nach_vertrag,
  objekte_liste,
  vertrag_loeschen,
  vertrag_speichern,
  vertraege_liste,
} from "../lib/tauri";
import {
  extractPdfText,
  fileToBytesAndBase64,
  renderPdfToPngBase64,
} from "./PdfPreview";
import { ConfirmDialog } from "./ConfirmDialog";
import { InseratModal } from "./InseratModal";
import { findeNachfolgeVertrag } from "../lib/vertragsStatus";
import { addDaysIso } from "../lib/absender";
import { useEscapeKey } from "../lib/useEscapeKey";
import { useAsyncData } from "../hooks/useAsyncState";
import { SegmentedControl } from "./ui/ActionControls";
import { ListCardHeader } from "./ui/ListCardHeader";

function optionalerBetrag(text: string) {
  return text.trim() ? parseEuroToCent(text) : 0;
}

interface VertragsfeldProps {
  label: string;
  wert: string;
  setzen: (wert: string) => void;
  typ?: "date" | "text" | "geld" | "iban";
  required?: boolean;
  placeholder?: string;
  hinweis?: string | null;
}

function Vertragsfeld({
  label, wert, setzen, typ = "text", required, placeholder, hinweis,
}: VertragsfeldProps) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-sm font-medium text-[var(--text-secondary)] mb-1">
        {label}{required && " *"}
      </label>
      <input id={id} type={typ === "date" ? "date" : "text"}
        required={required} placeholder={placeholder ?? (typ === "geld" ? "0,00" : undefined)}
        min={typ === "date" ? "1900-01-01" : undefined}
        max={typ === "date" ? "2200-12-31" : undefined}
        value={wert} onChange={(e) => setzen(e.target.value)}
        aria-describedby={hinweis ? id + "-hinweis" : undefined}
        className={`input-field tabular-nums ${typ === "iban" ? "font-mono" : ""}`}
      />
      {hinweis && (
        <p id={id + "-hinweis"} className={`mt-1 text-xs ${typ === "iban"
          ? "text-amber-700 dark:text-amber-300" : "text-[var(--text-secondary)]"}`}>
          {hinweis}
        </p>
      )}
    </div>
  );
}

function Mietfelder({ ab, kalt, nk, setAb, setKalt, setNk, required = false }: {
  ab: string; kalt: string; nk: string; required?: boolean;
  setAb: (v: string) => void; setKalt: (v: string) => void; setNk: (v: string) => void;
}) {
  const kaltCent = optionalerBetrag(kalt);
  const nkCent = optionalerBetrag(nk);
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Vertragsfeld label="Gültig ab" typ="date" wert={ab} setzen={setAb} required={required} />
        <Vertragsfeld label="Kaltmiete (€)" typ="geld" wert={kalt} setzen={setKalt}
          placeholder="z. B. 820,00" required={required} />
        <Vertragsfeld label="Nebenkosten (€)" typ="geld" wert={nk} setzen={setNk} placeholder="z. B. 210,00" />
      </div>
      {(kalt.trim() || nk.trim()) && kaltCent !== null && nkCent !== null && kaltCent >= 0 && nkCent >= 0 && (
        <p className="text-sm tabular-nums">Gesamt pro Monat <strong>{formatCent(kaltCent + nkCent)}</strong></p>
      )}
    </>
  );
}

type WizardStep = 1 | 2 | 3;

interface VertraegeViewProps {
  focusVertragId?: number | null;
  onFocusVertragHandled?: () => void;
  prefillEinheitId?: number | null;
  onPrefillEinheitHandled?: () => void;
  openNewVertragRequest?: boolean;
  onOpenNewVertragHandled?: () => void;
  onOpenMietkonto?: (vertragId: number) => void;
}

export function VertraegeView({
  focusVertragId = null,
  onFocusVertragHandled,
  prefillEinheitId = null,
  onPrefillEinheitHandled,
  openNewVertragRequest,
  onOpenNewVertragHandled,
  onOpenMietkonto,
}: VertraegeViewProps = {}) {
  const {
    data, error: ladeFehler, hasLoaded, isLoading: loading, showInitialLoading, reload: loadAll,
  } = useAsyncData(async () => {
    const [objekte, einheiten, vertraege, konditionenMap, einstellungen] = await Promise.all([
      objekte_liste(), einheiten_liste(), vertraege_liste(), mietkonditionen_nach_vertrag(), einstellungen_laden(),
    ]);
    return { objekte, einheiten, vertraege, konditionenMap, stichtag: einstellungen.stichtag_standard.trim() };
  }, [], { fallbackError: "Verträge konnten nicht geladen werden." });
  const { objekte = [], einheiten = [], vertraege = [], konditionenMap = {} } = data ?? {};
  const [error, setError] = useState<string | null>(null);
  const fehlermeldung = (error || ladeFehler) && (
    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
      {error || ladeFehler}
      {ladeFehler && <button type="button" className="btn-secondary ml-3" onClick={() => void loadAll()}>Erneut versuchen</button>}
    </div>
  );

  // Vertrag-Modal (schrittweise, ohne Pflichtfeld-Wand)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingVertrag, setEditingVertrag] = useState<Vertrag | null>(null);
  const [step, setStep] = useState<WizardStep>(1);

  const [einheitId, setEinheitId] = useState<number>(0);
  const [mietername, setMietername] = useState("");
  const [mitmieter, setMitmieter] = useState("");
  const [kontaktdaten, setKontaktdaten] = useState("");
  const [mieterIban, setMieterIban] = useState("");

  const [vertragsbeginn, setVertragsbeginn] = useState(getStandardStichtag());
  const [vertragsende, setVertragsende] = useState("");
  const [initialKaltText, setInitialKaltText] = useState("");
  const [initialNkText, setInitialNkText] = useState("");
  const [initialKondAb, setInitialKondAb] = useState(getStandardStichtag());

  const [mietkontoAb, setMietkontoAb] = useState(getStandardStichtag());
  const [startsaldoText, setStartsaldoText] = useState("0,00");
  const [kautionSollText, setKautionSollText] = useState("0,00");
  const [kautionErhaltenText, setKautionErhaltenText] = useState("0,00");

  // KI-Vorausfüllung aus Mietvertrag
  const [kiLoading, setKiLoading] = useState(false);
  const [kiHinweis, setKiHinweis] = useState<string | null>(null);
  const [kiError, setKiError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Konditionen-Modal (Anpassungshistorie)
  const [kondVertrag, setKondVertrag] = useState<Vertrag | null>(null);
  const [neueKondAb, setNeueKondAb] = useState(getStandardStichtag());
  const [neueKondKaltText, setNeueKondKaltText] = useState("");
  const [neueKondNkText, setNeueKondNkText] = useState("");
  const [pendingDeleteVertrag, setPendingDeleteVertrag] =
    useState<Vertrag | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [savingKondition, setSavingKondition] = useState(false);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  const [expandedFolgeIds, setExpandedFolgeIds] = useState<
    Record<number, boolean>
  >({});
  const [statusFilter, setStatusFilter] = useState<
    "alle" | "uebergang" | "nachmieter"
  >("alle");
  const [archivOffen, setArchivOffen] = useState(false);
  const [inseratContext, setInseratContext] = useState<{
    objekt: Objekt;
    einheit: Einheit;
    kondition: Mietkondition | null;
    bezugsfreiAb: string | null;
  } | null>(null);
  const cardRefs = useRef<Record<number, HTMLElement | null>>({});
  const kiAuftrag = useRef(0);
  const [kondAktion, setKondAktion] = useState<{
    titel: string; text: string; bestaetigen: string; ausfuehren: () => void;
  } | null>(null);
  const heuteIso = useMemo(() => getHeuteIso(), []);

  function closeVertrag() {
    if (saving) return;
    kiAuftrag.current++;
    setKiLoading(false);
    setModalOpen(false);
    setError(null);
  }

  function closeKonditionen() {
    if (savingKondition || kondAktion) return;
    setKondVertrag(null);
    setError(null);
  }

  useEscapeKey(modalOpen && !saving, closeVertrag);
  useEscapeKey(kondVertrag !== null && !savingKondition && !kondAktion, closeKonditionen);

  useEffect(() => {
    if (focusVertragId === null || loading || !hasLoaded) return;
    const target = vertraege.find((v) => v.id === focusVertragId);
    if (!target) {
      onFocusVertragHandled?.();
      return;
    }
    if (target.vertragsende && target.vertragsende < heuteIso) {
      setArchivOffen(true);
    }
    setExpandedFolgeIds((prev) => ({ ...prev, [focusVertragId]: true }));
    setHighlightedId(focusVertragId);
    setStatusFilter("alle");
    onFocusVertragHandled?.();
  }, [focusVertragId, loading, hasLoaded, vertraege, heuteIso, onFocusVertragHandled]);

  const openNewVertrag = useCallback(
    (targetEinheitId?: number) => {
      const stichtag = data?.stichtag || getStandardStichtag();
      const defaultEinheit =
        (targetEinheitId
          ? einheiten.find((e) => e.id === targetEinheitId)
          : undefined) ??
        einheiten.find((e) => e.nutzungsart !== "eigengenutzt") ??
        einheiten[0];
      setError(null);
      setEditingVertrag(null);
      setStep(1);
      setEinheitId(defaultEinheit?.id ?? 0);
      setMietername("");
      setMitmieter("");
      setKontaktdaten("");
      setMieterIban("");
      setVertragsbeginn(stichtag);
      setVertragsende("");
      setInitialKaltText("");
      setInitialNkText("");
      setInitialKondAb(stichtag);
      setMietkontoAb(stichtag);
      setStartsaldoText("0,00");
      setKautionSollText("0,00");
      setKautionErhaltenText("0,00");
      setKiHinweis(null);
      setKiError(null);
      setModalOpen(true);
    },
    [einheiten, data?.stichtag],
  );

  useEffect(() => {
    if ((!openNewVertragRequest && prefillEinheitId === null) || loading || !hasLoaded) return;
    if (einheiten.length) openNewVertrag(prefillEinheitId ?? undefined);
    if (prefillEinheitId !== null) onPrefillEinheitHandled?.();
    if (openNewVertragRequest) onOpenNewVertragHandled?.();
  }, [prefillEinheitId, openNewVertragRequest, loading, hasLoaded, einheiten, openNewVertrag,
    onPrefillEinheitHandled, onOpenNewVertragHandled]);

  useEffect(() => {
    if (highlightedId === null) return;
    cardRefs.current[highlightedId]?.scrollIntoView?.({ block: "center" });
    const timer = window.setTimeout(() => setHighlightedId(null), 2600);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  function getEinheitLabel(eId: number): string {
    const einheit = einheiten.find((e) => e.id === eId);
    if (!einheit) return `Einheit #${eId}`;
    const obj = objekte.find((o) => o.id === einheit.objekt_id);
    return obj ? `${obj.bezeichnung} · ${einheit.bezeichnung}` : einheit.bezeichnung;
  }

  function getAktuelleKondition(v: Vertrag): Mietkondition | null {
    const stichtag = v.vertragsende && v.vertragsende < heuteIso
      ? v.vertragsende : v.vertragsbeginn > heuteIso ? v.vertragsbeginn : heuteIso;
    return (konditionenMap[v.id] ?? []).reduce<Mietkondition | null>((aktuell, k) =>
      k.gueltig_ab <= stichtag && (!aktuell || k.gueltig_ab > aktuell.gueltig_ab) ? k : aktuell, null);
  }

  function openEditVertrag(v: Vertrag) {
    setError(null);
    setEditingVertrag(v);
    setInitialKaltText("");
    setInitialNkText("");
    setStep(1);
    setEinheitId(v.einheit_id);
    setMietername(v.mietername);
    setMitmieter(v.mitmieter ?? "");
    setKontaktdaten(v.kontaktdaten ?? "");
    setMieterIban(v.mieter_iban ?? "");
    setVertragsbeginn(v.vertragsbeginn);
    setVertragsende(v.vertragsende ?? "");
    setMietkontoAb(v.mietkonto_ab);
    setStartsaldoText(formatCentInput(v.startsaldo_cent));
    setKautionSollText(formatCentInput(v.kaution_soll_cent));
    setKautionErhaltenText(formatCentInput(v.kaution_erhalten_cent));
    setKiHinweis(null);
    setKiError(null);
    setModalOpen(true);
  }

  async function handleKiVertragUpload(file: File) {
    const auftrag = ++kiAuftrag.current;
    setKiLoading(true);
    setKiError(null);
    setKiHinweis(null);
    try {
      const { bytes, base64 } = await fileToBytesAndBase64(file);
      const isPdf =
        file.type.includes("pdf") || file.name.toLowerCase().endsWith(".pdf");

      let seitenBilder: string[] | null = null;
      let pdfText: string | null = null;

      if (isPdf) {
        try {
          pdfText = await extractPdfText(bytes, 6);
        } catch {
          pdfText = null;
        }
        try {
          seitenBilder = await renderPdfToPngBase64(bytes, 3, 1.4);
        } catch {
          seitenBilder = null;
        }
      } else {
        const mime = file.type || "image/jpeg";
        seitenBilder = [`data:${mime};base64,${base64}`];
      }

      const vorschlag = await ki_vertrag_auslesen({
        datei_pfad: null,
        seiten_bilder_base64: seitenBilder,
        pdf_text: pdfText,
      });

      if (auftrag !== kiAuftrag.current) return;
      if (vorschlag.mietername) setMietername(vorschlag.mietername);
      if (vorschlag.mitmieter) setMitmieter(vorschlag.mitmieter);
      if (vorschlag.kontaktdaten) setKontaktdaten(vorschlag.kontaktdaten);
      if (vorschlag.mieter_iban) setMieterIban(vorschlag.mieter_iban);
      if (vorschlag.vertragsbeginn) {
        setVertragsbeginn(vorschlag.vertragsbeginn);
        if (!editingVertrag) setInitialKondAb(vorschlag.vertragsbeginn);
      }
      if (vorschlag.vertragsende) setVertragsende(vorschlag.vertragsende);
      if (vorschlag.kaltmiete_cent !== null) {
        setInitialKaltText(formatCentInput(vorschlag.kaltmiete_cent));
      }
      if (vorschlag.nk_vorauszahlung_cent !== null) {
        setInitialNkText(formatCentInput(vorschlag.nk_vorauszahlung_cent));
      }
      if (vorschlag.kaution_soll_cent !== null) {
        setKautionSollText(formatCentInput(vorschlag.kaution_soll_cent));
      }
      setKiHinweis(
        vorschlag.hinweis ??
          "Mietvertragsdaten per KI vorausgefüllt. Bitte kurz prüfen und bei Bedarf ergänzen.",
      );
    } catch (err) {
      if (auftrag !== kiAuftrag.current) return;
      setKiError(
        err instanceof Error
          ? err.message
          : "KI-Auslesung fehlgeschlagen. Sie können alle Felder jederzeit manuell ausfüllen.",
      );
    } finally {
      if (auftrag === kiAuftrag.current) setKiLoading(false);
    }
  }

  async function syncEinheitenStatus(affectedEinheitIds: number[]) {
    try {
      const [aktuelleEinheiten, aktuelleVertraege] = await Promise.all([
        einheiten_liste(),
        vertraege_liste(),
      ]);
      const heute = getHeuteIso();
      for (const eId of Array.from(new Set(affectedEinheitIds))) {
        const einh = aktuelleEinheiten.find((e) => e.id === eId);
        if (!einh || einh.nutzungsart === "eigengenutzt") continue;
        const hatAktivenVertrag = aktuelleVertraege.some(
          (v) =>
            v.einheit_id === eId &&
            v.vertragsbeginn <= heute &&
            (!v.vertragsende || v.vertragsende >= heute),
        );
        const sollNutzung = hatAktivenVertrag ? "vermietet" : "leerstand";
        if (einh.nutzungsart !== sollNutzung) {
          await einheit_speichern(einh.id, {
            objekt_id: einh.objekt_id,
            bezeichnung: einh.bezeichnung,
            nutzungsart: sollNutzung,
            wohnflaeche_hundertstel: einh.wohnflaeche_hundertstel,
            zimmerzahl_zehntel: einh.zimmerzahl_zehntel ?? null,
            etage: einh.etage ?? null,
            balkon_terrasse: einh.balkon_terrasse ?? null,
            stellplatz: einh.stellplatz ?? null,
            ausstattung_kurz: einh.ausstattung_kurz ?? null,
          });
        }
      }
    } catch {
      // Status-Abgleich best-effort; Anzeige berechnet ohnehin live
    }
  }

  function ungueltig(schritt: WizardStep, meldung: string) {
    setStep(schritt);
    setError(meldung);
  }

  async function saveVertrag(e: React.FormEvent) {
    e.preventDefault();
    if (saving || kiLoading) return;
    setError(null);

    if (!einheitId || !mietername.trim()) return ungueltig(1, "Bitte wählen Sie die Einheit und geben Sie den Mieternamen ein.");
    if (step === 1) return setStep(2);
    if (!vertragsbeginn || (vertragsende && vertragsende < vertragsbeginn)) {
      return ungueltig(2, "Bitte prüfen Sie den Vertragsbeginn. Das Ende darf nicht davor liegen.");
    }
    const kalt = optionalerBetrag(initialKaltText);
    const nk = optionalerBetrag(initialNkText);
    if (kalt === null || nk === null || kalt < 0 || nk < 0) {
      return ungueltig(2, "Bitte geben Sie die Miete und Nebenkosten als positive Eurobeträge ein, zum Beispiel 850,00.");
    }
    if (step === 2) return setStep(3);
    if (!mietkontoAb) return ungueltig(3, "Bitte geben Sie das Startdatum für das Mietkonto an.");

    const startsaldo = optionalerBetrag(startsaldoText);
    const kautionSoll = optionalerBetrag(kautionSollText);
    const kautionErhalten = optionalerBetrag(kautionErhaltenText);
    if (startsaldo === null || kautionSoll === null || kautionErhalten === null ||
        kautionSoll < 0 || kautionErhalten < 0) {
      return ungueltig(3, "Bitte prüfen Sie die Beträge. Nur der Anfangsstand darf negativ sein.");
    }

    const input: VertragInput = {
      einheit_id: einheitId,
      mietername: mietername.trim(),
      mitmieter: mitmieter.trim() || null,
      kontaktdaten: kontaktdaten.trim() || null,
      mieter_iban: normalizeIban(mieterIban) || null,
      vertragsbeginn,
      vertragsende: vertragsende.trim() || null,
      kaution_soll_cent: kautionSoll,
      mietkonto_ab: mietkontoAb,
      startsaldo_cent: startsaldo,
      kaution_erhalten_cent: kautionErhalten,
      erste_miete: !editingVertrag && (initialKaltText.trim() || initialNkText.trim())
        ? {
            gueltig_ab: initialKondAb || vertragsbeginn,
            kaltmiete_cent: kalt,
            nk_vorauszahlung_cent: nk,
          }
        : undefined,
    };

    setSaving(true);
    try {
      await vertrag_speichern(editingVertrag?.id ?? null, input);

      const affected = [einheitId];
      if (editingVertrag && editingVertrag.einheit_id !== einheitId) {
        affected.push(editingVertrag.einheit_id);
      }
      await syncEinheitenStatus(affected);

      setModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Vertrag konnte nicht gespeichert werden.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function executeDeleteVertrag() {
    if (!pendingDeleteVertrag) return;
    setDeleteBusy(true);
    setError(null);
    const affectedEinheit = pendingDeleteVertrag.einheit_id;
    try {
      await vertrag_loeschen(pendingDeleteVertrag.id);
      await syncEinheitenStatus([affectedEinheit]);
      setPendingDeleteVertrag(null);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Vertrag konnte nicht gelöscht werden.",
      );
      setPendingDeleteVertrag(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  function openKonditionenModal(v: Vertrag) {
    const akt = getAktuelleKondition(v);
    setError(null);
    setKondVertrag(v);
    setNeueKondAb(akt ? heuteIso : v.vertragsbeginn);
    setNeueKondKaltText(akt ? formatCentInput(akt.kaltmiete_cent) : "");
    setNeueKondNkText(akt ? formatCentInput(akt.nk_vorauszahlung_cent) : "");
  }

  async function aendereKondition(aktion: () => Promise<unknown>) {
    if (savingKondition) return;
    setSavingKondition(true);
    setError(null);
    try {
      await aktion();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Die Änderung konnte nicht gespeichert werden.");
    } finally {
      setKondAktion(null);
      setSavingKondition(false);
    }
  }

  function addKondition(e: React.FormEvent) {
    e.preventDefault();
    if (!kondVertrag || savingKondition) return;
    const kalt = parseEuroToCent(neueKondKaltText);
    const nk = optionalerBetrag(neueKondNkText);
    if (!neueKondAb || kalt === null || kalt < 0 || nk === null || nk < 0) {
      setError("Bitte prüfen Sie Datum, Kaltmiete und Nebenkosten.");
      return;
    }
    const speichern = () => void aendereKondition(() => mietkondition_speichern({
      vertrag_id: kondVertrag.id,
      gueltig_ab: neueKondAb,
      kaltmiete_cent: kalt,
      nk_vorauszahlung_cent: nk,
    }));
    const alt = konditionenMap[kondVertrag.id]?.find((k) => k.gueltig_ab === neueKondAb);
    if (!alt) return speichern();
    setKondAktion({
      titel: "Bestehende Miete ersetzen?",
      text: `Ab ${formatDatum(neueKondAb)} sind bereits ${formatCent(alt.kaltmiete_cent + alt.nk_vorauszahlung_cent)} hinterlegt. Mit ${formatCent(kalt + nk)} wird das Mietkonto ab diesem Datum neu berechnet.`,
      bestaetigen: "Miete ersetzen",
      ausfuehren: speichern,
    });
  }

  const ibanHint =
    mieterIban.trim().length > 0 && !isValidIban(mieterIban)
      ? "IBAN-Prüfsumme wirkt ungewöhnlich (kann trotzdem gespeichert werden)."
      : null;

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 min-h-[3.5rem]">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Mietverträge
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Hier ändern Sie Mieten, prüfen Vertragsenden und legen Nachfolgeverträge an.
          </p>
        </div>
        {hasLoaded && (einheiten.length === 0 || vertraege.length > 0) && (
          <button
            type="button"
            onClick={() => openNewVertrag()}
            disabled={einheiten.length === 0}
            className="btn-primary"
            title={
              einheiten.length === 0
                ? "Bitte zuerst eine Einheit unter Objekte & Einheiten anlegen"
                : undefined
            }
          >
            <Plus className="h-4 w-4" />
            Neuer Mietvertrag
          </button>
        )}
      </div>

      {!modalOpen && !kondVertrag && fehlermeldung}

      {!hasLoaded ? (
        showInitialLoading ? (
          <div className="surface-panel p-8 text-center text-sm text-[var(--text-muted)]">
            Verträge werden geladen …
          </div>
        ) : null
      ) : einheiten.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-2">
          <FileSignature className="h-10 w-10 text-[var(--text-muted)] mx-auto" />
          <div className="text-base font-semibold text-[var(--text-primary)]">
            Zuerst eine Einheit anlegen
          </div>
          <p className="text-sm text-[var(--text-muted)]">
            Mietverträge werden einer Einheit zugeordnet. Legen Sie unter „Objekte &amp; Einheiten“ bitte mindestens eine Einheit an.
          </p>
        </div>
      ) : vertraege.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <FileSignature className="h-10 w-10 text-[var(--text-muted)] mx-auto" />
          <div className="text-base font-semibold text-[var(--text-primary)]">
            Noch keine Mietverträge erfasst
          </div>
          <p className="text-sm text-[var(--text-muted)]">
            Erfassen Sie bestehende Mietverhältnisse schrittweise oder lassen Sie einen vorhandenen Mietvertrag optional per KI vorausfüllen.
          </p>
          <button type="button" onClick={() => openNewVertrag()} className="btn-primary">
            <Plus className="h-4 w-4" />
            Ersten Mietvertrag anlegen
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {(() => {
            const laufende = vertraege.filter(
              (v) => !v.vertragsende || v.vertragsende >= heuteIso,
            );
            const beendete = vertraege.filter(
              (v) => v.vertragsende !== null && v.vertragsende < heuteIso,
            );

            const einheitNameById = new Map(
              einheiten.map((e) => [e.id, e.bezeichnung]),
            );

            interface EinheitVertragsGruppe {
              einheitId: number;
              einheitName: string;
              hauptVertrag: Vertrag;
              folgeVertraege: Vertrag[];
            }

            const nachEinheitMap = new Map<number, Vertrag[]>();
            for (const v of laufende) {
              const bucket = nachEinheitMap.get(v.einheit_id);
              if (bucket) bucket.push(v);
              else nachEinheitMap.set(v.einheit_id, [v]);
            }

            const alleGruppen: EinheitVertragsGruppe[] = Array.from(
              nachEinheitMap.entries(),
            )
              .map(([einhId, list]) => {
                const sortiert = [...list].sort((a, b) => {
                  const dCmp = a.vertragsbeginn.localeCompare(b.vertragsbeginn);
                  return dCmp !== 0 ? dCmp : a.id - b.id;
                });
                const aktuellIdx = sortiert.findIndex(
                  (v) => v.vertragsbeginn <= heuteIso,
                );
                const hauptVertrag =
                  aktuellIdx >= 0 ? sortiert[aktuellIdx] : sortiert[0];
                const folgeVertraege = sortiert.filter(
                  (v) => v.id !== hauptVertrag.id,
                );
                return {
                  einheitId: einhId,
                  einheitName:
                    einheitNameById.get(einhId) ?? getEinheitLabel(einhId),
                  hauptVertrag,
                  folgeVertraege,
                };
              })
              .sort((a, b) => a.einheitName.localeCompare(b.einheitName, "de"));

            const uebergaengeCount = alleGruppen.filter(
              (g) => g.folgeVertraege.length > 0,
            ).length;
            const nachmieterOffenCount = alleGruppen.filter(
              (g) =>
                Boolean(g.hauptVertrag.vertragsende) &&
                g.folgeVertraege.length === 0,
            ).length;

            const effectiveStatusFilter =
              (statusFilter === "uebergang" && uebergaengeCount === 0) ||
              (statusFilter === "nachmieter" && nachmieterOffenCount === 0)
                ? "alle"
                : statusFilter;

            const sichtbareGruppen = alleGruppen.filter((g) => {
              if (effectiveStatusFilter === "uebergang") {
                return g.folgeVertraege.length > 0;
              }
              if (effectiveStatusFilter === "nachmieter") {
                return (
                  Boolean(g.hauptVertrag.vertragsende) &&
                  g.folgeVertraege.length === 0
                );
              }
              return true;
            });

            const aktionen = (v: Vertrag) => (
              <>
                {onOpenMietkonto && (
                  <button type="button" onClick={() => onOpenMietkonto(v.id)} className="btn-ghost text-xs">
                    <Wallet className="h-3.5 w-3.5" /> Mietkonto
                  </button>
                )}
                <button type="button" onClick={() => openKonditionenModal(v)} className="btn-ghost text-xs">
                  <History className="h-3.5 w-3.5" /> Miete ({konditionenMap[v.id]?.length ?? 0})
                </button>
                <button type="button" onClick={() => openEditVertrag(v)} className="btn-ghost text-xs">
                  <Edit3 className="h-3.5 w-3.5" /> Bearbeiten
                </button>
                <button type="button" onClick={() => setPendingDeleteVertrag(v)}
                  className="btn-destructive-outline text-xs px-2 py-1" title="Vertrag löschen"
                  aria-label={`Vertrag von ${v.mietername} löschen`}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            );

            const renderVertragRow = (
              v: Vertrag,
              istBeendet = false,
              hatFolgevertrag = false,
            ) => {
              const aktKond = getAktuelleKondition(v);
              const einh = einheiten.find((e) => e.id === v.einheit_id);
              const nachfolgerOffen =
                !istBeendet &&
                Boolean(v.vertragsende) &&
                !hatFolgevertrag &&
                !findeNachfolgeVertrag(v, vertraege);

              return (
                <article
                  key={v.id}
                  ref={(el) => {
                    cardRefs.current[v.id] = el;
                  }}
                  className={`p-5 space-y-3.5 transition-colors ${
                    highlightedId === v.id ? "bg-[var(--accent-soft)]/65" : ""
                  }`}
                >
                  <ListCardHeader
                    stackBelow="3xl"
                    actions={
                      <>
                        {nachfolgerOffen &&
                          einh &&
                          (() => {
                            const obj = objekte.find(
                              (o) => o.id === einh.objekt_id,
                            );
                            if (!obj) return null;
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  setInseratContext({
                                    objekt: obj,
                                    einheit: einh,
                                    kondition: aktKond,
                                    bezugsfreiAb: v.vertragsende
                                      ? addDaysIso(v.vertragsende, 1)
                                      : null,
                                  })
                                }
                                className="btn-ghost text-xs text-[var(--accent-text)]"
                              >
                                <Megaphone className="h-3.5 w-3.5" />
                                Inserat vorbereiten
                              </button>
                            );
                          })()}
                        {aktionen(v)}
                      </>
                    }
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">
                          {v.mietername}
                        </h3>
                        <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                          {einh ? einh.bezeichnung : getEinheitLabel(v.einheit_id)}
                        </span>
                        {!aktKond && !istBeendet && (
                          <span className="text-sm font-medium text-amber-800 dark:text-amber-300">Keine gültige Miete hinterlegt</span>
                        )}
                        {v.vertragsbeginn > heuteIso && <span className="text-xs">Geplant</span>}
                        {v.vertragsende && (
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums ${
                              !nachfolgerOffen
                                ? "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                                : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/75 dark:text-amber-200"
                            }`}
                          >
                            {istBeendet ? "Beendet: " : "Ende: "}
                            {formatDatum(v.vertragsende)}
                          </span>
                        )}
                        {nachfolgerOffen && (
                          <span className="inline-flex items-center gap-2">
                            <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/75 dark:text-amber-200">
                              Nachmieter gesucht
                            </span>
                            <button
                              type="button"
                              onClick={() => openNewVertrag(v.einheit_id)}
                              className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                            >
                              + Nachfolgevertrag
                            </button>
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                        <span>
                          Vertragsbeginn: {formatDatum(v.vertragsbeginn)}
                        </span>
                        <span>Mietkonto ab: {formatDatum(v.mietkonto_ab)}</span>
                        {v.mieter_iban && (
                          <span className="font-mono">
                            IBAN: {formatIban(v.mieter_iban)}
                          </span>
                        )}
                        {v.kontaktdaten && <span>{v.kontaktdaten}</span>}
                      </div>
                    </div>
                  </ListCardHeader>

                  <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5 pt-2.5 border-t border-[var(--border-hairline)] text-xs tabular-nums">
                    <div>
                      <span className="text-[var(--text-muted)]">Kaltmiete </span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {aktKond ? formatCent(aktKond.kaltmiete_cent) : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">Nebenkosten </span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {aktKond
                          ? formatCent(aktKond.nk_vorauszahlung_cent)
                          : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">Gesamt / Monat </span>
                      <span className="font-bold text-[var(--accent-text)]">
                        {aktKond
                          ? formatCent(
                              aktKond.kaltmiete_cent +
                                aktKond.nk_vorauszahlung_cent,
                            )
                          : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">
                        Kaution vereinbart / vorab erhalten{" "}
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {formatCent(v.kaution_soll_cent)} /{" "}
                        <span className="text-[var(--text-secondary)]">
                          {formatCent(v.kaution_erhalten_cent)}
                        </span>
                      </span>
                    </div>
                  </div>
                </article>
              );
            };

            const renderFolgeStrip = (f: Vertrag) => {
              const aktKond = getAktuelleKondition(f);
              const isExpanded = Boolean(expandedFolgeIds[f.id]);

              return (
                <div
                  key={f.id}
                  ref={(el) => {
                    cardRefs.current[f.id] = el;
                  }}
                  className={`border-t border-dashed border-[var(--border-strong)]/80 px-5 py-3 transition-colors ${
                    highlightedId === f.id
                      ? "bg-[var(--accent-soft)]/55"
                      : "bg-[var(--bg-subtle)]/75"
                  }`}
                >
                  <ListCardHeader
                    stackBelow="3xl"
                    className="items-center"
                    actions={
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFolgeIds((prev) => ({
                              ...prev,
                              [f.id]: !prev[f.id],
                            }))
                          }
                          aria-expanded={isExpanded}
                          className="btn-ghost text-xs px-2 py-1 text-[var(--text-secondary)]"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          Details
                        </button>
                        {aktionen(f)}
                      </>
                    }
                  >
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-xs font-medium text-[var(--accent-text)] tabular-nums">
                        ↳ Folgevertrag ab {formatDatum(f.vertragsbeginn)}
                      </span>
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {f.mietername}
                      </span>
                      {aktKond && (
                        <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                          {formatCent(
                            aktKond.kaltmiete_cent +
                              aktKond.nk_vorauszahlung_cent,
                          )}{" "}
                          / Monat
                        </span>
                      )}
                      {f.vertragsende && (
                        <span className="text-xs tabular-nums text-[var(--text-muted)]">
                          Ende: {formatDatum(f.vertragsende)}
                        </span>
                      )}
                    </div>
                  </ListCardHeader>

                  {isExpanded && (
                    <div className="mt-2.5 pt-2.5 border-t border-[var(--border-hairline)] flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums text-[var(--text-secondary)]">
                      <span>Mietkonto ab: {formatDatum(f.mietkonto_ab)}</span>
                      {f.mieter_iban && (
                        <span className="font-mono">
                          IBAN: {formatIban(f.mieter_iban)}
                        </span>
                      )}
                      {f.kontaktdaten && <span>{f.kontaktdaten}</span>}
                      <span>
                        Kaltmiete:{" "}
                        <strong className="text-[var(--text-primary)]">
                          {aktKond ? formatCent(aktKond.kaltmiete_cent) : "—"}
                        </strong>
                      </span>
                      <span>
                        NK:{" "}
                        <strong className="text-[var(--text-primary)]">
                          {aktKond
                            ? formatCent(aktKond.nk_vorauszahlung_cent)
                            : "—"}
                        </strong>
                      </span>
                      <span>
                        Kaution Soll / Vor Stichtag:{" "}
                        <strong className="text-[var(--text-primary)]">
                          {formatCent(f.kaution_soll_cent)}
                        </strong>{" "}
                        / {formatCent(f.kaution_erhalten_cent)}
                      </span>
                    </div>
                  )}
                </div>
              );
            };

            return (
              <>
                {/* Schlanke Inline-Übersichts- und Filterzeile unterhalb des Seitenkopfs */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3 min-h-[2.5rem] text-xs">
                  <div className="flex flex-wrap items-center gap-3 tabular-nums text-[var(--text-secondary)]">
                    <span>
                      <strong className="text-[var(--text-primary)]">
                        {laufende.length}
                      </strong>{" "}
                      laufend oder geplant
                    </span>
                    {beendete.length > 0 && (
                      <span>
                        ·{" "}
                        <strong className="text-[var(--text-primary)]">
                          {beendete.length}
                        </strong>{" "}
                        beendet
                      </span>
                    )}
                    {(uebergaengeCount > 0 || nachmieterOffenCount > 0) && (
                      <SegmentedControl
                        size="sm"
                        ariaLabel="Vertragsstatus filtern"
                        options={[
                          { value: "alle", label: "Alle" },
                          ...(uebergaengeCount > 0
                            ? [
                                {
                                  value: "uebergang" as const,
                                  label:
                                    uebergaengeCount === 1
                                      ? "Übergang geplant"
                                      : "Übergänge geplant",
                                  badge: uebergaengeCount,
                                },
                              ]
                            : []),
                          ...(nachmieterOffenCount > 0
                            ? [
                                {
                                  value: "nachmieter" as const,
                                  label: "Nachmieter offen",
                                  badge: nachmieterOffenCount,
                                },
                              ]
                            : []),
                        ]}
                        value={effectiveStatusFilter}
                        onChange={setStatusFilter}
                      />
                    )}
                  </div>
                </div>

                {sichtbareGruppen.length === 0 ? (
                  <div className="surface-panel p-6 text-sm text-[var(--text-secondary)]">
                    Keine laufenden Mietverträge in dieser Auswahl.
                  </div>
                ) : (
                  objekte.map((obj) => {
                    const objGruppen = sichtbareGruppen.filter((g) => {
                      const einh = einheiten.find((e) => e.id === g.einheitId);
                      return einh?.objekt_id === obj.id;
                    });
                    if (objGruppen.length === 0) return null;
                    return (
                      <section key={obj.id} className="space-y-2.5">
                        <ListCardHeader
                          stackBelow="md"
                          className="items-baseline"
                          actions={
                            <span className="text-xs text-[var(--text-muted)] tabular-nums">
                              {obj.strasse ? `${obj.strasse}, ` : ""}
                              {obj.plz} {obj.ort} · {objGruppen.length}{" "}
                              {objGruppen.length === 1
                                ? "Einheit"
                                : "Einheiten"}
                            </span>
                          }
                        >
                          <h2 className="section-heading">
                            {obj.bezeichnung}
                          </h2>
                        </ListCardHeader>
                        <div className="surface-panel divide-y divide-[var(--border-strong)]/70 overflow-hidden">
                          {objGruppen.map((gruppe) => (
                            <div key={gruppe.einheitId}>
                              {renderVertragRow(
                                gruppe.hauptVertrag,
                                false,
                                gruppe.folgeVertraege.length > 0,
                              )}
                              {gruppe.folgeVertraege.map((folge) =>
                                renderFolgeStrip(folge),
                              )}
                            </div>
                          ))}
                        </div>
                      </section>
                    );
                  })
                )}

                {beendete.length > 0 && (
                  <section className="pt-2 space-y-2.5">
                    <button
                      type="button"
                      aria-expanded={archivOffen}
                      onClick={() => setArchivOffen((prev) => !prev)}
                      className="flex w-full items-center justify-between border-b border-[var(--border-hairline)] pb-2.5 text-left text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        {archivOffen ? (
                          <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
                        )}
                        Beendete Verträge (Archiv)
                      </span>
                      <span className="text-xs font-medium tabular-nums text-[var(--text-muted)]">
                        {beendete.length}
                      </span>
                    </button>

                    {archivOffen && (
                      <div className="surface-panel divide-y divide-[var(--border-hairline)] overflow-hidden">
                        {beendete.map((v) => renderVertragRow(v, true))}
                      </div>
                    )}
                  </section>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* Modal: Vertrag schrittweise anlegen / bearbeiten */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="vertrag-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeVertrag();
          }}
        >
          <div className="card w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h3
                  id="vertrag-modal-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  {editingVertrag
                    ? `Vertrag bearbeiten: ${editingVertrag.mietername}`
                    : "Neuen Mietvertrag anlegen"}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Schritt {step} von 3. Felder mit * sind erforderlich.
                </p>
              </div>
              <button
                type="button"
                onClick={closeVertrag}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void saveVertrag(e)} className="p-5 space-y-5">
              {/* Einstiegshilfe Abschnitt 10: Optionaler KI-Upload */}
              {!editingVertrag && (
                <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                      <Sparkles className="h-4 w-4 text-[var(--accent-text)]" />
                      <span>
                        Optional mit KI aus PDF oder Foto übernehmen
                      </span>
                    </div>
                    <label className="btn-secondary text-xs px-3 py-1.5 cursor-pointer focus-within:ring-2 focus-within:ring-[var(--accent)]">
                      <Upload className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                      {kiLoading ? "Liest Vertrag aus …" : "Datei wählen & auslesen"}
                      <input
                        type="file"
                        accept=".pdf,image/*"
                        className="sr-only"
                        disabled={kiLoading || saving}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleKiVertragUpload(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  </div>
                  {kiHinweis && (
                    <div className="rounded-lg bg-[var(--bg-surface)]/95 border border-[var(--accent)]/30 px-3 py-2 text-xs text-[var(--accent-text)]">
                      {kiHinweis}
                    </div>
                  )}
                  {kiError && (
                    <div className="rounded-lg bg-rose-50 border border-rose-200 dark:bg-rose-950/50 dark:border-rose-900/70 px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
                      {kiError}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap border-b border-[var(--border-hairline)] text-sm font-medium">
                {["Einheit & Mieter", "Laufzeit & Miete", "Mietkonto & Kaution"].map((titel, index) => (
                  <button key={titel} type="button" aria-current={step === index + 1 ? "step" : undefined}
                    onClick={() => { setError(null); setStep((index + 1) as WizardStep); }}
                    className={`px-3 py-2 border-b-2 ${step === index + 1
                      ? "border-[var(--accent)] text-[var(--accent-text)]"
                      : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
                    {index + 1}. {titel}
                  </button>
                ))}
              </div>

              {fehlermeldung}

              {step === 1 && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="vertrag-einheitId" className="block text-sm font-medium text-[var(--text-secondary)] mb-1">
                      Einheit *
                    </label>
                    <select id="vertrag-einheitId"
                      value={einheitId}
                      onChange={(e) => setEinheitId(Number(e.target.value))}
                      className="input-field"
                    >
                      {einheiten.map((einh) => (
                        <option key={einh.id} value={einh.id}>
                          {getEinheitLabel(einh.id)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Vertragsfeld label="Mietername" wert={mietername} setzen={setMietername}
                      required placeholder="z. B. Hannah & Lukas Weber" />
                    <Vertragsfeld label="Mitmieter (optional)" wert={mitmieter} setzen={setMitmieter} />
                    <Vertragsfeld label="Mieter-IBAN (optional)" wert={mieterIban} setzen={setMieterIban}
                      typ="iban" placeholder="DE44 5001 0517 …" hinweis={ibanHint} />
                    <Vertragsfeld label="Kontaktdaten (optional)" wert={kontaktdaten}
                      setzen={setKontaktdaten} placeholder="E-Mail, Telefon" />
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Vertragsfeld label="Vertragsbeginn" required typ="date" wert={vertragsbeginn}
                      setzen={(wert) => {
                        if (initialKondAb === vertragsbeginn) setInitialKondAb(wert);
                        setVertragsbeginn(wert);
                      }} />
                    <Vertragsfeld label="Vertragsende (optional)" typ="date" wert={vertragsende} setzen={setVertragsende} />
                  </div>
                  {!editingVertrag ? (
                    <div className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
                      <h4 className="text-sm font-semibold">Monatliche Miete (optional)</h4>
                      <Mietfelder ab={initialKondAb} kalt={initialKaltText} nk={initialNkText}
                        setAb={setInitialKondAb} setKalt={setInitialKaltText} setNk={setInitialNkText} />
                    </div>
                  ) : (
                    <p className="text-sm text-[var(--text-secondary)]">
                      Ändern Sie die Miete über „Miete“ direkt am Vertrag. Dort sehen Sie auch frühere Beträge.
                    </p>
                  )}
                </div>
              )}

              {step === 3 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Vertragsfeld label="Mietkonto führen ab" typ="date" required wert={mietkontoAb} setzen={setMietkontoAb}
                    hinweis="Ab hier berücksichtigt Enhed die Mietzahlungen." />
                  <Vertragsfeld label="Anfangsstand (€)" typ="geld" wert={startsaldoText} setzen={setStartsaldoText}
                    hinweis="Für 50 € Rückstand geben Sie -50 ein, für 50 € Guthaben 50." />
                  <Vertragsfeld label="Vereinbarte Kaution (€)" typ="geld" wert={kautionSollText} setzen={setKautionSollText} />
                  <Vertragsfeld label="Davon vorab erhalten (€)" typ="geld" wert={kautionErhaltenText}
                    setzen={setKautionErhaltenText} hinweis="Nur Zahlungen vor dem Start des Mietkontos." />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-hairline)]">
                <div className="flex gap-2">
                  {step > 1 && (
                    <button
                      type="button"
                      onClick={() => { setError(null); setStep((s) => (s - 1) as WizardStep); }}
                      className="btn-secondary"
                    >
                      Zurück
                    </button>
                  )}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={closeVertrag}
                    className="btn-secondary"
                  >
                    Abbrechen
                  </button>
                  <button
                    type="submit"
                    disabled={saving || kiLoading}
                    className="btn-primary"
                  >
                    {step < 3 ? "Weiter" : saving ? "Speichert …" : "Vertrag speichern"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Zeitlich versionierte Mietkonditionen */}
      {kondVertrag && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="konditionen-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeKonditionen();
          }}
        >
          <div className="card w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h3
                  id="konditionen-modal-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  Mietkonditionen: {kondVertrag.mietername}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Eine Änderung berechnet das Mietkonto ab dem gewählten Datum neu.
                </p>
              </div>
              <button
                type="button"
                onClick={closeKonditionen}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {fehlermeldung}
              <form
                onSubmit={addKondition}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 space-y-3"
              >
                <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Neue Mietanpassung hinzufügen
                </div>
                <Mietfelder required ab={neueKondAb} kalt={neueKondKaltText} nk={neueKondNkText}
                  setAb={setNeueKondAb} setKalt={setNeueKondKaltText} setNk={setNeueKondNkText} />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingKondition}
                    className="btn-primary text-xs px-3 py-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {savingKondition ? "Speichert …" : "Kondition hinzufügen"}
                  </button>
                </div>
              </form>

              <div className="space-y-2 max-h-64 overflow-y-auto">
                {(konditionenMap[kondVertrag.id] ?? []).length === 0 ? (
                  <p className="text-sm text-[var(--text-muted)] text-center py-4">
                    Noch keine Mietkonditionen hinterlegt.
                  </p>
                ) : (
                  [...(konditionenMap[kondVertrag.id] ?? [])]
                    .sort((a, b) => b.gueltig_ab.localeCompare(a.gueltig_ab))
                    .map((k) => (
                      <div
                        key={k.id}
                        className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] px-3.5 py-2.5 text-sm"
                      >
                        <div className="space-y-0.5">
                          <div className="font-semibold text-[var(--text-primary)]">
                            Ab {formatDatum(k.gueltig_ab)}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                            Kalt: {formatCent(k.kaltmiete_cent)} · NK:{" "}
                            {formatCent(k.nk_vorauszahlung_cent)} · Gesamt:{" "}
                            <strong className="text-[var(--accent-text)]">
                              {formatCent(
                                k.kaltmiete_cent + k.nk_vorauszahlung_cent,
                              )}
                            </strong>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={savingKondition}
                          onClick={() => setKondAktion({
                            titel: "Mietkondition löschen?",
                            text: `Die Miete für ${kondVertrag.mietername} ab ${formatDatum(k.gueltig_ab)} wird entfernt. Das Mietkonto wird neu berechnet.`,
                            bestaetigen: "Löschen",
                            ausfuehren: () => void aendereKondition(() => mietkondition_loeschen(k.id)),
                          })}
                          className="btn-destructive-outline text-xs px-2 py-1"
                          title="Kondition löschen"
                          aria-label="Mietkondition löschen"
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
                  onClick={closeKonditionen}
                  className="btn-secondary"
                >
                  Schließen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {inseratContext && (
        <InseratModal
          open
          objekt={inseratContext.objekt}
          einheit={inseratContext.einheit}
          kondition={inseratContext.kondition}
          bezugsfreiAb={inseratContext.bezugsfreiAb}
          onClose={() => setInseratContext(null)}
        />
      )}

      {kondAktion && (
        <ConfirmDialog open title={kondAktion.titel} message={kondAktion.text}
          confirmLabel={kondAktion.bestaetigen} busy={savingKondition}
          onCancel={() => setKondAktion(null)} onConfirm={kondAktion.ausfuehren} />
      )}

      <ConfirmDialog
        open={pendingDeleteVertrag !== null}
        title="Mietvertrag löschen"
        message={
          pendingDeleteVertrag
            ? `Mietvertrag mit „${pendingDeleteVertrag.mietername}“ wirklich löschen?`
            : ""
        }
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setPendingDeleteVertrag(null);
        }}
        onConfirm={() => void executeDeleteVertrag()}
      />
    </div>
  );
}
