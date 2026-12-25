import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  ki_vertrag_auslesen,
  mietkondition_loeschen,
  mietkondition_speichern,
  mietkonditionen_liste,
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

type WizardStep = 1 | 2 | 3;

interface VertraegeViewProps {
  focusVertragId?: number | null;
  onFocusVertragHandled?: () => void;
  prefillEinheitId?: number | null;
  onPrefillEinheitHandled?: () => void;
  onOpenMietkonto?: (vertragId: number) => void;
}

export function VertraegeView({
  focusVertragId = null,
  onFocusVertragHandled,
  prefillEinheitId = null,
  onPrefillEinheitHandled,
  onOpenMietkonto,
}: VertraegeViewProps = {}) {
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [vertraege, setVertraege] = useState<Vertrag[]>([]);
  const [konditionenMap, setKonditionenMap] = useState<
    Record<number, Mietkondition[]>
  >({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
  const loadSeqRef = useRef(0);
  const heuteIso = useMemo(() => getHeuteIso(), []);

  const partnerLinks = useMemo(() => {
    const nachfolgerById = new Map<number, Vertrag>();
    const sortiert = [...vertraege].sort((a, b) => {
      const d = a.vertragsbeginn.localeCompare(b.vertragsbeginn);
      return d !== 0 ? d : a.id - b.id;
    });
    for (const v of sortiert) {
      const nach = findeNachfolgeVertrag(v, sortiert);
      if (nach) {
        nachfolgerById.set(v.id, nach);
      }
    }
    return { nachfolgerById };
  }, [vertraege]);

  useEscapeKey(modalOpen && !saving, () => setModalOpen(false));
  useEscapeKey(kondVertrag !== null && !savingKondition, () =>
    setKondVertrag(null),
  );

  const loadAll = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [objs, einhs, verts] = await Promise.all([
        objekte_liste(),
        einheiten_liste(),
        vertraege_liste(),
      ]);
      if (seq !== loadSeqRef.current) return;

      const kondEntries = await Promise.all(
        verts.map(async (v) => {
          const list = await mietkonditionen_liste(v.id);
          return [v.id, list] as const;
        }),
      );
      if (seq !== loadSeqRef.current) return;

      const map: Record<number, Mietkondition[]> = {};
      for (const [vid, list] of kondEntries) {
        map[vid] = list;
      }

      setObjekte(objs);
      setEinheiten(einhs);
      setVertraege(verts);
      setKonditionenMap(map);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Verträge konnten nicht geladen werden.",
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
    if (focusVertragId === null || loading) return;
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
    const timer = window.setTimeout(() => {
      const el = cardRefs.current[focusVertragId];
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 60);
    onFocusVertragHandled?.();
    return () => window.clearTimeout(timer);
  }, [focusVertragId, loading, vertraege, heuteIso, onFocusVertragHandled]);

  const openNewVertrag = useCallback(
    (targetEinheitId?: number) => {
      const stichtag = getStandardStichtag();
      const defaultEinheit =
        (targetEinheitId
          ? einheiten.find((e) => e.id === targetEinheitId)
          : undefined) ??
        einheiten.find((e) => e.nutzungsart !== "eigengenutzt") ??
        einheiten[0];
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
    [einheiten],
  );

  useEffect(() => {
    if (prefillEinheitId === null || loading) return;
    openNewVertrag(prefillEinheitId);
    onPrefillEinheitHandled?.();
  }, [prefillEinheitId, loading, openNewVertrag, onPrefillEinheitHandled]);

  useEffect(() => {
    if (highlightedId === null) return;
    const timer = window.setTimeout(() => setHighlightedId(null), 2600);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  function getEinheitLabel(eId: number): string {
    const einheit = einheiten.find((e) => e.id === eId);
    if (!einheit) return `Einheit #${eId}`;
    const obj = objekte.find((o) => o.id === einheit.objekt_id);
    return obj ? `${obj.bezeichnung} · ${einheit.bezeichnung}` : einheit.bezeichnung;
  }

  function getAktuelleKondition(vertragId: number): Mietkondition | null {
    const list = konditionenMap[vertragId] ?? [];
    if (list.length === 0) return null;
    const sorted = [...list].sort((a, b) =>
      b.gueltig_ab.localeCompare(a.gueltig_ab),
    );
    return sorted[0];
  }

  function openEditVertrag(v: Vertrag) {
    setEditingVertrag(v);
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
      setKiError(
        err instanceof Error
          ? err.message
          : "KI-Auslesung fehlgeschlagen. Sie können alle Felder jederzeit manuell ausfüllen.",
      );
    } finally {
      setKiLoading(false);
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

  async function saveVertrag(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);

    if (!einheitId) {
      setError("Bitte eine Einheit auswählen.");
      return;
    }
    if (!mietername.trim()) {
      setError("Bitte mindestens den Namen des Mieters angeben.");
      return;
    }
    if (!vertragsbeginn || !mietkontoAb) {
      setError("Bitte Vertragsbeginn und Mietkonto-Stichtag angeben.");
      return;
    }

    const startsaldo = parseEuroToCent(startsaldoText) ?? 0;
    const kautionSoll = parseEuroToCent(kautionSollText) ?? 0;
    const kautionErhalten = parseEuroToCent(kautionErhaltenText) ?? 0;

    const input: VertragInput = {
      einheit_id: einheitId,
      mietername: mietername.trim(),
      mitmieter: mitmieter.trim() || null,
      kontaktdaten: kontaktdaten.trim() || null,
      mieter_iban: normalizeIban(mieterIban) || null,
      vertragsbeginn,
      vertragsende: vertragsende.trim() || null,
      kaution_soll_cent: Math.max(0, kautionSoll),
      mietkonto_ab: mietkontoAb,
      startsaldo_cent: startsaldo,
      kaution_erhalten_cent: Math.max(0, kautionErhalten),
    };

    setSaving(true);
    try {
      const saved = await vertrag_speichern(editingVertrag?.id ?? null, input);

      // Bei Neuanlage optional direkt erste Mietkondition speichern
      if (!editingVertrag) {
        const kalt = parseEuroToCent(initialKaltText);
        const nk = parseEuroToCent(initialNkText) ?? 0;
        if (kalt !== null && (kalt > 0 || nk > 0)) {
          await mietkondition_speichern({
            vertrag_id: saved.id,
            gueltig_ab: initialKondAb || vertragsbeginn,
            kaltmiete_cent: kalt,
            nk_vorauszahlung_cent: nk,
          });
        }
      }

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

  function deleteVertrag(v: Vertrag) {
    setPendingDeleteVertrag(v);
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
    const akt = getAktuelleKondition(v.id);
    setKondVertrag(v);
    setNeueKondAb(getStandardStichtag());
    setNeueKondKaltText(akt ? formatCentInput(akt.kaltmiete_cent) : "");
    setNeueKondNkText(akt ? formatCentInput(akt.nk_vorauszahlung_cent) : "");
  }

  async function addKondition(e: React.FormEvent) {
    e.preventDefault();
    if (!kondVertrag || savingKondition) return;
    const kalt = parseEuroToCent(neueKondKaltText);
    const nk = parseEuroToCent(neueKondNkText) ?? 0;
    if (!neueKondAb || kalt === null || kalt < 0 || nk < 0) {
      setError("Bitte gültiges Datum sowie gültige Beträge für Kaltmiete und NK angeben.");
      return;
    }
    setSavingKondition(true);
    setError(null);
    try {
      await mietkondition_speichern({
        vertrag_id: kondVertrag.id,
        gueltig_ab: neueKondAb,
        kaltmiete_cent: kalt,
        nk_vorauszahlung_cent: nk,
      });
      const updated = await mietkonditionen_liste(kondVertrag.id);
      setKonditionenMap((prev) => ({ ...prev, [kondVertrag.id]: updated }));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Mietkondition konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingKondition(false);
    }
  }

  async function deleteKondition(vertragId: number, kondId: number) {
    if (savingKondition) return;
    setSavingKondition(true);
    setError(null);
    try {
      await mietkondition_loeschen(kondId);
      const updated = await mietkonditionen_liste(vertragId);
      setKonditionenMap((prev) => ({ ...prev, [vertragId]: updated }));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Mietkondition konnte nicht gelöscht werden.",
      );
    } finally {
      setSavingKondition(false);
    }
  }

  const ibanHint =
    mieterIban.trim().length > 0 && !isValidIban(mieterIban)
      ? "IBAN-Prüfsumme wirkt ungewöhnlich (kann trotzdem gespeichert werden)."
      : null;

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Mietverträge
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Mietverhältnisse, Stichtags-Startwerte, Kautionen und zeitlich versionierte Mietkonditionen.
          </p>
        </div>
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
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="surface-panel p-8 text-center text-sm text-[var(--text-muted)]">
          Verträge werden geladen …
        </div>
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

            const sichtbareGruppen = alleGruppen.filter((g) => {
              if (statusFilter === "uebergang") {
                return g.folgeVertraege.length > 0;
              }
              if (statusFilter === "nachmieter") {
                return (
                  Boolean(g.hauptVertrag.vertragsende) &&
                  g.folgeVertraege.length === 0
                );
              }
              return true;
            });

            const renderVertragRow = (
              v: Vertrag,
              istBeendet = false,
              hatFolgevertrag = false,
            ) => {
              const aktKond = getAktuelleKondition(v.id);
              const kondCount = (konditionenMap[v.id] ?? []).length;
              const einh = einheiten.find((e) => e.id === v.einheit_id);
              const nachfolgerOffen =
                !istBeendet &&
                Boolean(v.vertragsende) &&
                !hatFolgevertrag &&
                !partnerLinks.nachfolgerById.has(v.id);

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
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">
                          {v.mietername}
                        </h3>
                        <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                          {einh ? einh.bezeichnung : getEinheitLabel(v.einheit_id)}
                        </span>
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

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                              className="btn-secondary text-xs px-2.5 py-1.5 text-[var(--accent-text)]"
                            >
                              <Megaphone className="h-3.5 w-3.5" />
                              Inserat vorbereiten
                            </button>
                          );
                        })()}
                      {onOpenMietkonto && (
                        <button
                          type="button"
                          onClick={() => onOpenMietkonto(v.id)}
                          className="btn-secondary text-xs px-2.5 py-1.5"
                        >
                          <Wallet className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                          Mietkonto
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openKonditionenModal(v)}
                        className="btn-secondary text-xs px-2.5 py-1.5"
                      >
                        <History className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                        Konditionen ({kondCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditVertrag(v)}
                        className="btn-secondary text-xs px-2.5 py-1.5"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Bearbeiten
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteVertrag(v)}
                        className="btn-secondary text-xs px-2 py-1.5 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                        title="Vertrag löschen"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5 pt-2.5 border-t border-[var(--border-hairline)] text-xs tabular-nums">
                    <div>
                      <span className="text-[var(--text-muted)]">Kaltmiete </span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {aktKond ? formatCent(aktKond.kaltmiete_cent) : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">NK </span>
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
                        Kaution Soll / Vor Stichtag{" "}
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
              const aktKond = getAktuelleKondition(f.id);
              const kondCount = (konditionenMap[f.id] ?? []).length;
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
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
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

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFolgeIds((prev) => ({
                            ...prev,
                            [f.id]: !prev[f.id],
                          }))
                        }
                        className="btn-ghost text-xs px-2 py-1 text-[var(--text-secondary)]"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        Details
                      </button>
                      {onOpenMietkonto && (
                        <button
                          type="button"
                          onClick={() => onOpenMietkonto(f.id)}
                          className="btn-secondary text-xs px-2 py-1"
                        >
                          <Wallet className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                          Mietkonto
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openKonditionenModal(f)}
                        className="btn-secondary text-xs px-2 py-1"
                      >
                        <History className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                        Konditionen ({kondCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditVertrag(f)}
                        className="btn-secondary text-xs px-2 py-1"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Bearbeiten
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteVertrag(f)}
                        className="btn-secondary text-xs px-2 py-1 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                        title="Vertrag löschen"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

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
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3 tabular-nums text-[var(--text-secondary)]">
                    <span>
                      <strong className="text-[var(--text-primary)]">
                        {laufende.length}
                      </strong>{" "}
                      laufend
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
                      <div className="flex flex-wrap items-center gap-1.5 pl-1">
                        <button
                          type="button"
                          onClick={() => setStatusFilter("alle")}
                          className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                            statusFilter === "alle"
                              ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                          }`}
                        >
                          Alle
                        </button>
                        {uebergaengeCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setStatusFilter((prev) =>
                                prev === "uebergang" ? "alle" : "uebergang",
                              )
                            }
                            className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                              statusFilter === "uebergang"
                                ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                            }`}
                          >
                            {uebergaengeCount}{" "}
                            {uebergaengeCount === 1
                              ? "Übergang geplant"
                              : "Übergänge geplant"}
                          </button>
                        )}
                        {nachmieterOffenCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setStatusFilter((prev) =>
                                prev === "nachmieter" ? "alle" : "nachmieter",
                              )
                            }
                            className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                              statusFilter === "nachmieter"
                                ? "bg-amber-100 text-amber-900 dark:bg-amber-950/75 dark:text-amber-200"
                                : "text-amber-800 dark:text-amber-300 hover:bg-[var(--bg-subtle)]"
                            }`}
                          >
                            {nachmieterOffenCount} Nachmieter offen
                          </button>
                        )}
                      </div>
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
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h2 className="section-heading">
                            {obj.bezeichnung}
                          </h2>
                          <span className="text-xs text-[var(--text-muted)] tabular-nums">
                            {obj.strasse ? `${obj.strasse}, ` : ""}
                            {obj.plz} {obj.ort} · {objGruppen.length}{" "}
                            {objGruppen.length === 1
                              ? "Einheit"
                              : "Einheiten"}
                          </span>
                        </div>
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
            if (e.target === e.currentTarget && !saving) {
              setModalOpen(false);
            }
          }}
        >
          <div className="card w-full max-w-2xl my-auto">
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
                  Schrittweise Erfassung – nur wenige Eckdaten nötig, alles andere optional.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!saving) setModalOpen(false);
                }}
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
                        Einstiegshilfe: Mietvertrag (PDF/Foto) per KI vorausfüllen
                      </span>
                    </div>
                    <label className="btn-secondary text-xs px-3 py-1.5 cursor-pointer">
                      <Upload className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                      {kiLoading ? "Liest Vertrag aus …" : "Datei wählen & auslesen"}
                      <input
                        type="file"
                        accept=".pdf,image/*"
                        className="hidden"
                        disabled={kiLoading}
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

              {/* Frei wählbare Schritte */}
              <div className="flex border-b border-[var(--border-hairline)] text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className={`px-3 py-2 border-b-2 transition-colors ${
                    step === 1
                      ? "border-[var(--accent)] text-[var(--accent-text)]"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  1. Einheit &amp; Mieter
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className={`px-3 py-2 border-b-2 transition-colors ${
                    step === 2
                      ? "border-[var(--accent)] text-[var(--accent-text)]"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  2. Laufzeit &amp; Miete
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className={`px-3 py-2 border-b-2 transition-colors ${
                    step === 3
                      ? "border-[var(--accent)] text-[var(--accent-text)]"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  3. Stichtag &amp; Kaution
                </button>
              </div>

              {step === 1 && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Einheit *
                    </label>
                    <select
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
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Mietername *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="z. B. Hannah & Lukas Weber"
                        value={mietername}
                        onChange={(e) => setMietername(e.target.value)}
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Mitmieter (optional)
                      </label>
                      <input
                        type="text"
                        value={mitmieter}
                        onChange={(e) => setMitmieter(e.target.value)}
                        className="input-field"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Mieter-IBAN (für CSV-Abgleich, optional)
                      </label>
                      <input
                        type="text"
                        placeholder="DE44 5001 0517 …"
                        value={mieterIban}
                        onChange={(e) => setMieterIban(e.target.value)}
                        className="input-field font-mono"
                      />
                      {ibanHint && (
                        <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{ibanHint}</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Kontaktdaten (optional)
                      </label>
                      <input
                        type="text"
                        placeholder="E-Mail, Telefon"
                        value={kontaktdaten}
                        onChange={(e) => setKontaktdaten(e.target.value)}
                        className="input-field"
                      />
                    </div>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Echter Vertragsbeginn *
                      </label>
                      <input
                        type="date"
                        required
                        value={vertragsbeginn}
                        onChange={(e) => setVertragsbeginn(e.target.value)}
                        className="input-field"
                      />
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        Bleibt unverändert als historisches Einzugsdatum erhalten.
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Vertragsende (optional)
                      </label>
                      <input
                        type="date"
                        value={vertragsende}
                        onChange={(e) => setVertragsende(e.target.value)}
                        className="input-field"
                      />
                    </div>
                  </div>

                  {!editingVertrag ? (
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 space-y-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                        Aktuelle Mietkondition (optional direkt anlegen)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                            Gültig ab
                          </label>
                          <input
                            type="date"
                            value={initialKondAb}
                            onChange={(e) => setInitialKondAb(e.target.value)}
                            className="input-field"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                            Kaltmiete (€)
                          </label>
                          <input
                            type="text"
                            placeholder="z. B. 820,00"
                            value={initialKaltText}
                            onChange={(e) => setInitialKaltText(e.target.value)}
                            className="input-field tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                            NK-Vorauszahlung (€)
                          </label>
                          <input
                            type="text"
                            placeholder="z. B. 210,00"
                            value={initialNkText}
                            onChange={(e) => setInitialNkText(e.target.value)}
                            className="input-field tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-hairline)] p-3 text-xs text-[var(--text-secondary)]">
                      Mietanpassungen verwalten Sie bei bestehenden Verträgen über den Button „Mietkonditionen“ direkt am Vertrag, damit die Vergangenheit nicht überschrieben wird.
                    </p>
                  )}
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Mietkonto-Stichtag (`mietkonto_ab`) *
                      </label>
                      <input
                        type="date"
                        required
                        value={mietkontoAb}
                        onChange={(e) => setMietkontoAb(e.target.value)}
                        className="input-field"
                      />
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        Ab diesem Datum läuft das Soll-Mietkonto (Standard: 01.01. laufendes Jahr).
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Startsaldo zum Stichtag (€)
                      </label>
                      <input
                        type="text"
                        placeholder="0,00"
                        value={startsaldoText}
                        onChange={(e) => setStartsaldoText(e.target.value)}
                        className="input-field tabular-nums"
                      />
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        Negativ = offener Rückstand, positiv = Guthaben vor Stichtag.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Vereinbarte Kaution Soll (€)
                      </label>
                      <input
                        type="text"
                        placeholder="0,00"
                        value={kautionSollText}
                        onChange={(e) => setKautionSollText(e.target.value)}
                        className="input-field tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Kaution bereits vor Stichtag erhalten (€)
                      </label>
                      <input
                        type="text"
                        placeholder="0,00"
                        value={kautionErhaltenText}
                        onChange={(e) => setKautionErhaltenText(e.target.value)}
                        className="input-field tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-hairline)]">
                <div className="flex gap-2">
                  {step > 1 && (
                    <button
                      type="button"
                      onClick={() => setStep((s) => (s - 1) as WizardStep)}
                      className="btn-secondary"
                    >
                      Zurück
                    </button>
                  )}
                  {step < 3 && (
                    <button
                      type="button"
                      onClick={() => setStep((s) => (s + 1) as WizardStep)}
                      className="btn-secondary"
                    >
                      Weiter
                    </button>
                  )}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="btn-secondary"
                  >
                    Abbrechen
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn-primary"
                  >
                    {saving ? "Speichert …" : "Vertrag speichern"}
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
            if (e.target === e.currentTarget && !savingKondition) {
              setKondVertrag(null);
            }
          }}
        >
          <div className="card w-full max-w-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h3
                  id="konditionen-modal-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  Mietkonditionen: {kondVertrag.mietername}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Jede Anpassung gilt ab ihrem Stichtag – bestehende Monate bleiben unverfälscht.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!savingKondition) setKondVertrag(null);
                }}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <form
                onSubmit={(e) => void addKondition(e)}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 space-y-3"
              >
                <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Neue Mietanpassung hinzufügen
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                      Gültig ab *
                    </label>
                    <input
                      type="date"
                      required
                      value={neueKondAb}
                      onChange={(e) => setNeueKondAb(e.target.value)}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                      Kaltmiete (€) *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="860,00"
                      value={neueKondKaltText}
                      onChange={(e) => setNeueKondKaltText(e.target.value)}
                      className="input-field tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                      NK-Vorauszahlung (€)
                    </label>
                    <input
                      type="text"
                      placeholder="230,00"
                      value={neueKondNkText}
                      onChange={(e) => setNeueKondNkText(e.target.value)}
                      className="input-field tabular-nums"
                    />
                  </div>
                </div>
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
                          onClick={() => void deleteKondition(kondVertrag.id, k.id)}
                          className="rounded p-1.5 text-[var(--text-muted)] hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300 disabled:opacity-50"
                          title="Kondition löschen"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setKondVertrag(null)}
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
