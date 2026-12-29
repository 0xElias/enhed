import { KiFormular } from "./KiFormular";
import { useFocusTarget } from "../hooks/useFocusTarget";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Edit3,
  FolderOpen,
  Landmark,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type {
  Darlehen,
  DarlehenBerechnung,
  DarlehenInput,
  DarlehenObjektAnteilInput,
  DarlehenStatus,
  DarlehenTyp,
  FinanzierungenUebersicht,
  Objekt,
  Zahlungsrhythmus,
} from "../types/domain";
import {
  formatCent,
  formatCentInput,
  formatDatum,
  formatZinssatzBp,
  formatZinssatzInput,
  getHeuteIso,
  getStandardStichtag,
  parseEuroToCent,
  parseZinssatzToBp,
} from "../lib/format";
import { addDaysIso } from "../lib/belegung";
import {
  darlehen_loeschen,
  darlehen_speichern,
  darlehen_stand_loeschen,
  darlehen_stand_speichern,
  finanzierungen_uebersicht,
  medien_auflisten,
  objekte_liste,
} from "../lib/tauri";
import { ConfirmDialog } from "./ConfirmDialog";
import { MedienAkte } from "./MedienAkte";
import { SegmentedControl } from "./ui/ActionControls";
import { ListCardHeader } from "./ui/ListCardHeader";
import {
  computeTickStep,
  ResponsiveChartContainer,
} from "./ui/ResponsiveChart";
import { useEscapeKey } from "../lib/useEscapeKey";
import { useDelayedLoading } from "../hooks/useDelayedLoading";

const TYP_LABEL: Record<DarlehenTyp, string> = {
  annuitaet: "Annuität",
  endfaellig: "Endfällig",
  bauspar: "Bauspar",
  privat: "Privat",
};

function RestschuldVerlauf({ daten }: { daten: FinanzierungenUebersicht }) {
  const [auswahl, setAuswahl] = useState<string>();
  const [vorschau, setVorschau] = useState<string>();
  // Der Demo-Verlauf enthält nur Jahresenden. Den Stichtag genau einmal ergänzen.
  const start = {
    datum: daten.stichtag,
    jahr: Number(daten.stichtag.slice(0, 4)),
    gesamt_restschuld_cent: daten.gesamt_restschuld_cent,
  };
  const punkte = [start, ...daten.verlauf.filter((p) => p.datum > start.datum)];
  const ende = punkte[punkte.length - 1];
  const aktiv = punkte.find((p) => p.datum === (vorschau ?? auswahl)) ?? start;
  const fristen = daten.darlehen.flatMap(({ darlehen: d }) => {
    const datum = d.zinsbindung_ende;
    return datum && d.status === "aktiv" && datum >= start.datum && datum <= ende.datum
      ? [{ datum, id: d.id, name: d.bezeichnung }] : [];
  }).sort((a, b) => a.datum.localeCompare(b.datum));
  const max = Math.max(...punkte.map((p) => p.gesamt_restschuld_cent));
  if (max === 0) return null;

  return (
    <section aria-label="Restschuld im Zeitverlauf" className="surface-panel min-w-0 space-y-3 p-4 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="section-heading">Restschuld · Prognose bis {ende.jahr}</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <select className="input-field w-auto" aria-label="Restschuld am Stichtag oder Jahresende"
            value={aktiv.datum} onChange={(e) => setAuswahl(e.target.value)}>
            {punkte.map((p) => (
              <option key={p.datum} value={p.datum}>
                {p === start ? "Stand " : "Prognose "}{formatDatum(p.datum)}
              </option>
            ))}
          </select>
          <output className="text-base font-bold text-[var(--accent-text)]" aria-live={vorschau ? "off" : "polite"}>
            {formatCent(aktiv.gesamt_restschuld_cent)}
          </output>
        </div>
      </div>
      <ResponsiveChartContainer className="h-48" onMouseLeave={() => setVorschau(undefined)}>
        {({ width, height }) => {
          const links = Math.max(70, formatCent(max).length * 9 + 12);
          const rechts = width - 22;
          const unten = height - 28;
          const dauer = Math.max(1, Date.parse(ende.datum) - Date.parse(start.datum));
          const x = (datum: string) => links + (rechts - links) * (Date.parse(datum) - Date.parse(start.datum)) / dauer;
          const y = (cent: number) => unten - (unten - 16) * cent / max;
          const werte = punkte.map((p) => ({ ...p, x: x(p.datum), y: y(p.gesamt_restschuld_cent) }));
          const linie = werte.map((p) => `${p.x},${p.y}`).join(" ");
          // Jahresende und Stichtag können wenige Tage auseinanderliegen.
          const jahre = Array.from(new Map(werte.map((p) => [p.jahr, p])).values());
          const schritt = computeTickStep(jahre.length, rechts - links, 52);
          return (
            <svg width={width} height={height} aria-hidden="true" className="block text-xs">
              <polygon points={`${links},${unten} ${linie} ${x(ende.datum)},${unten}`} fill="var(--accent-soft)" />
              {Array.from(new Set([max, Math.round(max / 2), 0])).map((wert) => (
                <g key={wert}>
                  <line x1={links} x2={rechts} y1={y(wert)} y2={y(wert)}
                    stroke="var(--border-strong)" strokeDasharray={wert ? "3 4" : undefined} />
                  <text x={links - 9} y={y(wert) + 4} textAnchor="end" fill="var(--text-secondary)">
                    {formatCent(wert)}
                  </text>
                </g>
              ))}
              <polyline fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" points={linie} />
              {fristen.map((f) => (
                <g key={f.id} className="text-amber-700 dark:text-amber-300">
                  <line x1={x(f.datum)} x2={x(f.datum)} y1={8} y2={unten}
                    stroke="currentColor" strokeWidth={1.5} strokeDasharray="4 3" />
                  <circle cx={x(f.datum)} cy={8} r={3.5} fill="currentColor" />
                </g>
              ))}
              {jahre.map((p, i) => (jahre.length - 1 - i) % schritt === 0 && (
                <text key={p.jahr} x={p.x} y={height - 6} textAnchor="middle"
                  fontWeight={aktiv.jahr === p.jahr ? 700 : 500} fill="var(--text-secondary)">
                  {p.jahr}
                </text>
              ))}
              {werte.map((p, i) => (i !== 0 || !werte[1] || werte[1].x - p.x > 9) && (
                <circle key={p.datum} cx={p.x} cy={p.y} r={3.5} fill="var(--accent)" stroke="var(--bg-surface)" />
              ))}
              <circle cx={x(aktiv.datum)} cy={y(aktiv.gesamt_restschuld_cent)}
                r={6} fill="var(--bg-surface)" stroke="var(--accent)" strokeWidth={3} />
              {werte.map((p, i) => {
                const von = i ? (werte[i - 1].x + p.x) / 2 : links - 14;
                const bis = werte[i + 1] ? (p.x + werte[i + 1].x) / 2 : width;
                return (
                  <rect key={p.datum} x={von} width={bis - von} height={height}
                    fill="transparent" className="cursor-pointer"
                    onMouseEnter={() => setVorschau(p.datum)} onClick={() => setAuswahl(p.datum)} />
                );
              })}
            </svg>
          );
        }}
      </ResponsiveChartContainer>
      {fristen.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--border-hairline)] pt-3 text-sm text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-2 font-semibold">
            <span className="h-4 border-r-2 border-dashed border-amber-700 dark:border-amber-300" />
            Ende der Zinsbindung
          </span>
          {fristen.map((f) => (
            <span key={f.id} className="[overflow-wrap:anywhere]">
              <time dateTime={f.datum}>{formatDatum(f.datum)}</time> · {f.name}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function istZinsbindungBald(
  zinsbindungEnde: string | null,
  heuteIso: string,
): boolean {
  if (!zinsbindungEnde) return false;
  const grenzIso = addDaysIso(heuteIso, 366);
  return zinsbindungEnde >= heuteIso && zinsbindungEnde <= grenzIso;
}

export function FinanzierungenView({ focusDarlehenId, onHandled }: {
  focusDarlehenId?: number | null;
  onHandled?: () => void;
} = {}) {
  const heuteIso = useMemo(() => getHeuteIso(), []);
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [objektFilterId, setObjektFilterId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    "alle" | "aktiv" | "abgeloest"
  >("alle");
  const [uebersicht, setUebersicht] = useState<FinanzierungenUebersicht | null>(
    null,
  );
  const [docCounts, setDocCounts] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showInitialLoading = useDelayedLoading(loading && !hasLoaded, 150);

  // Detail-Aufklappzustand (standardmäßig eingeklappt)
  const [expandedId, setExpandedId] = useState<number | null>(null);
  useEffect(() => {
    if (focusDarlehenId == null) return;
    setObjektFilterId(null);
    setStatusFilter("alle");
    setExpandedId(focusDarlehenId);
  }, [focusDarlehenId]);
  useFocusTarget(focusDarlehenId != null && expandedId === focusDarlehenId && objektFilterId === null
    ? "darlehen-" + focusDarlehenId : null, onHandled);

  // Dokumente-Modal (MedienAkte)
  const [akteDarlehen, setAkteDarlehen] = useState<Darlehen | null>(null);

  // Darlehen-Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDarlehen, setEditingDarlehen] = useState<Darlehen | null>(null);
  const [formBezeichnung, setFormBezeichnung] = useState("");
  const [formBank, setFormBank] = useState("");
  const [formNummer, setFormNummer] = useState("");
  const [formTyp, setFormTyp] = useState<DarlehenTyp>("annuitaet");
  const [formStatus, setFormStatus] = useState<DarlehenStatus>("aktiv");
  const [formUrsprungText, setFormUrsprungText] = useState("");
  const [formZinsText, setFormZinsText] = useState("");
  const [formRateText, setFormRateText] = useState("");
  const [formRhythmus, setFormRhythmus] =
    useState<Zahlungsrhythmus>("monatlich");
  const [formStichtag, setFormStichtag] = useState(getStandardStichtag());
  const [formRestschuldText, setFormRestschuldText] = useState("");
  const [formZinsbindungEnde, setFormZinsbindungEnde] = useState("");
  const [formSondertilgungText, setFormSondertilgungText] = useState("0,00");
  const [formVerwendungszweck, setFormVerwendungszweck] = useState("");
  const [formNotizen, setFormNotizen] = useState("");
  const [formAnteile, setFormAnteile] = useState<Record<number, string>>({});
  const [modalError, setModalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Jahreskontoauszug-Formular im Detailbereich
  const [standDatum, setStandDatum] = useState(`${new Date().getFullYear() - 1}-12-31`);
  const [standRestschuldText, setStandRestschuldText] = useState("");
  const [standZinsenText, setStandZinsenText] = useState("");
  const [standTilgungText, setStandTilgungText] = useState("");
  const [standNotiz, setStandNotiz] = useState("");
  const [savingStand, setSavingStand] = useState(false);

  // Bestätigungsdialoge (kein window.confirm)
  const [pendingDeleteDarlehen, setPendingDeleteDarlehen] =
    useState<Darlehen | null>(null);
  const [pendingDeleteStand, setPendingDeleteStand] = useState<{
    id: number;
    stichtag: string;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadSeqRef = useRef(0);

  useEscapeKey(modalOpen && !saving, () => setModalOpen(false));

  const ladeDaten = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [objs, erg, medien] = await Promise.all([
        objekte_liste(),
        finanzierungen_uebersicht(heuteIso, objektFilterId),
        medien_auflisten().catch(() => []),
      ]);
      if (seq !== loadSeqRef.current) return;

      const counts: Record<number, number> = {};
      for (const m of medien) {
        if (m.darlehen_id !== undefined && m.darlehen_id !== null) {
          counts[m.darlehen_id] = (counts[m.darlehen_id] ?? 0) + 1;
        }
      }
      setObjekte(objs);
      setUebersicht(erg);
      setDocCounts(counts);
      setHasLoaded(true);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Finanzierungen konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [heuteIso, objektFilterId]);

  useEffect(() => {
    void ladeDaten();
  }, [ladeDaten]);

  function openNeuesDarlehen() {
    setEditingDarlehen(null);
    setFormBezeichnung("");
    setFormBank("");
    setFormNummer("");
    setFormTyp("annuitaet");
    setFormStatus("aktiv");
    setFormUrsprungText("");
    setFormZinsText("");
    setFormRateText("");
    setFormRhythmus("monatlich");
    setFormStichtag(getStandardStichtag());
    setFormRestschuldText("");
    setFormZinsbindungEnde("");
    setFormSondertilgungText("0,00");
    setFormVerwendungszweck("");
    setFormNotizen("");
    const initialAnteile: Record<number, string> = {};
    if (objektFilterId !== null) {
      initialAnteile[objektFilterId] = "100";
    } else if (objekte.length === 1) {
      initialAnteile[objekte[0].id] = "100";
    }
    setFormAnteile(initialAnteile);
    setModalError(null);
    setModalOpen(true);
  }

  function openEditDarlehen(d: Darlehen) {
    setEditingDarlehen(d);
    setFormBezeichnung(d.bezeichnung);
    setFormBank(d.bank);
    setFormNummer(d.darlehensnummer ?? "");
    setFormTyp(d.typ);
    setFormStatus(d.status);
    setFormUrsprungText(formatCentInput(d.ursprungsbetrag_cent));
    setFormZinsText(formatZinssatzInput(d.zinssatz_bp));
    setFormRateText(formatCentInput(d.rate_cent));
    setFormRhythmus(d.zahlungsrhythmus);
    setFormStichtag(d.stichtag);
    setFormRestschuldText(formatCentInput(d.restschuld_stichtag_cent));
    setFormZinsbindungEnde(d.zinsbindung_ende ?? "");
    setFormSondertilgungText(formatCentInput(d.sondertilgung_jahr_cent));
    setFormVerwendungszweck(d.verwendungszweck ?? "");
    setFormNotizen(d.notizen ?? "");
    const anteile: Record<number, string> = {};
    for (const o of d.objekte) {
      anteile[o.objekt_id] = String(o.anteil_prozent);
    }
    setFormAnteile(anteile);
    setModalError(null);
    setModalOpen(true);
  }

  async function saveDarlehen(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setModalError(null);

    if (!formBezeichnung.trim() || !formBank.trim()) {
      setModalError("Bitte Bezeichnung und Bank angeben.");
      return;
    }
    const ursprung = parseEuroToCent(formUrsprungText);
    if (ursprung === null || ursprung <= 0) {
      setModalError("Bitte einen gültigen Ursprungsbetrag > 0,00 € eingeben.");
      return;
    }
    const zinssatzBp = parseZinssatzToBp(formZinsText);
    if (zinssatzBp === null || zinssatzBp < 0) {
      setModalError("Bitte einen gültigen Sollzinssatz (z. B. 3,45 %) eingeben.");
      return;
    }
    const rate = parseEuroToCent(formRateText);
    if (rate === null || rate < 0) {
      setModalError("Bitte eine gültige Rate ≥ 0,00 € eingeben.");
      return;
    }
    if (!formStichtag) {
      setModalError("Bitte einen Stichtag für die Restschuld angeben.");
      return;
    }
    const restschuld = parseEuroToCent(formRestschuldText);
    if (restschuld === null || restschuld < 0) {
      setModalError("Bitte eine gültige Restschuld am Stichtag eingeben.");
      return;
    }
    const sondertilgung = parseEuroToCent(formSondertilgungText) ?? 0;
    if (sondertilgung < 0) {
      setModalError("Die Sondertilgung darf nicht negativ sein.");
      return;
    }

    const objektAnteile: DarlehenObjektAnteilInput[] = [];
    let summeProzent = 0;
    for (const obj of objekte) {
      const raw = formAnteile[obj.id]?.trim() ?? "";
      if (!raw) continue;
      if (!/^\d+$/.test(raw)) {
        setModalError(
          `Ungültiger Prozentanteil für „${obj.bezeichnung}“ (nur ganze Zahlen 1–100).`,
        );
        return;
      }
      const prozent = Number.parseInt(raw, 10);
      if (prozent < 1 || prozent > 100) {
        setModalError(
          `Anteil für „${obj.bezeichnung}“ muss zwischen 1 % und 100 % liegen.`,
        );
        return;
      }
      summeProzent += prozent;
      objektAnteile.push({ objekt_id: obj.id, anteil_prozent: prozent });
    }
    if (summeProzent > 100) {
      setModalError(
        `Die Summe der Objektanteile beträgt ${summeProzent} % (maximal 100 % erlaubt).`,
      );
      return;
    }

    const input: DarlehenInput = {
      bezeichnung: formBezeichnung.trim(),
      bank: formBank.trim(),
      darlehensnummer: formNummer.trim() || null,
      typ: formTyp,
      ursprungsbetrag_cent: ursprung,
      zinssatz_bp: zinssatzBp,
      rate_cent: rate,
      zahlungsrhythmus: formRhythmus,
      stichtag: formStichtag,
      restschuld_stichtag_cent: restschuld,
      zinsbindung_ende: formZinsbindungEnde.trim() || null,
      sondertilgung_jahr_cent: sondertilgung,
      verwendungszweck: formVerwendungszweck.trim() || null,
      status: formStatus,
      notizen: formNotizen.trim() || null,
      objekte: objektAnteile,
    };

    setSaving(true);
    try {
      await darlehen_speichern(editingDarlehen?.id ?? null, input);
      setModalOpen(false);
      await ladeDaten();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : "Darlehen konnte nicht gespeichert werden.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function executeDelete() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setError(null);
    try {
      if (pendingDeleteDarlehen) {
        await darlehen_loeschen(pendingDeleteDarlehen.id);
        if (expandedId === pendingDeleteDarlehen.id) {
          setExpandedId(null);
        }
        setPendingDeleteDarlehen(null);
      } else if (pendingDeleteStand) {
        await darlehen_stand_loeschen(pendingDeleteStand.id);
        setPendingDeleteStand(null);
      }
      await ladeDaten();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Eintrag konnte nicht gelöscht werden.",
      );
      setPendingDeleteDarlehen(null);
      setPendingDeleteStand(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleSaveStand(e: React.FormEvent, darlehenId: number) {
    e.preventDefault();
    if (savingStand) return;
    setError(null);
    const restschuld = parseEuroToCent(standRestschuldText);
    const zinsen = parseEuroToCent(standZinsenText) ?? 0;
    const tilgung = parseEuroToCent(standTilgungText) ?? 0;
    if (!standDatum || restschuld === null || restschuld < 0) {
      setError("Bitte gültiges Stichtagsdatum und gültige Restschuld angeben.");
      return;
    }
    setSavingStand(true);
    try {
      await darlehen_stand_speichern({
        darlehen_id: darlehenId,
        stichtag: standDatum,
        restschuld_cent: restschuld,
        zinsen_jahr_cent: Math.max(0, zinsen),
        tilgung_jahr_cent: Math.max(0, tilgung),
        notiz: standNotiz.trim() || null,
      });
      setStandRestschuldText("");
      setStandZinsenText("");
      setStandTilgungText("");
      setStandNotiz("");
      await ladeDaten();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Jahreskontoauszug konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingStand(false);
    }
  }

  const naechsteZinsbBald = istZinsbindungBald(
    uebersicht?.naechste_zinsbindung ?? null,
    heuteIso,
  );

  const alleDarlehen = uebersicht?.darlehen ?? [];
  const anzahlAktiv = useMemo(
    () => alleDarlehen.filter((c) => c.darlehen.status === "aktiv").length,
    [alleDarlehen],
  );
  const anzahlAbgeloest = useMemo(
    () => alleDarlehen.filter((c) => c.darlehen.status === "abgeloest").length,
    [alleDarlehen],
  );
  const gefilterteDarlehen = useMemo(() => {
    if (statusFilter === "alle") return alleDarlehen;
    return alleDarlehen.filter((c) => c.darlehen.status === statusFilter);
  }, [alleDarlehen, statusFilter]);

  return (
    <div className="w-full space-y-5">
      {/* Einheitlicher Seitenkopf */}
      <div className="flex flex-wrap items-center justify-between gap-4 min-h-[3.5rem]">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Finanzierungen
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Darlehen, Restschulden, Zinsbindungen und Tilgungspläne im Überblick.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="sr-only" htmlFor="finanzierungen-objekt-filter">
            Objektfilter
          </label>
          <select
            id="finanzierungen-objekt-filter"
            value={objektFilterId === null ? "" : String(objektFilterId)}
            onChange={(e) =>
              setObjektFilterId(
                e.target.value === "" ? null : Number(e.target.value),
              )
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

          <button
            type="button"
            onClick={openNeuesDarlehen}
            className="btn-primary"
          >
            <Plus className="h-4 w-4" />
            Neues Darlehen
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      {!hasLoaded ? (
        showInitialLoading ? (
          <div className="surface-panel p-8 text-sm text-[var(--text-muted)]">
            Finanzierungsdaten werden berechnet …
          </div>
        ) : null
      ) : uebersicht ? (
        <>
          {/* Freistehende Kopf-KPIs */}
          <div className="flex flex-wrap items-center gap-x-8 gap-y-2 border-b border-[var(--border-hairline)] pb-4 text-xs tabular-nums">
            <div className="flex items-baseline gap-2">
              <span className="text-[var(--text-muted)]">Gesamtrestschuld</span>
              <span className="text-base font-bold text-[var(--text-primary)]">
                {formatCent(uebersicht.gesamt_restschuld_cent)}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-[var(--text-muted)]">
                Monatliche Belastung
              </span>
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {formatCent(uebersicht.monatliche_belastung_cent)}
              </span>
              <span className="text-[var(--text-muted)]">
                (Zins {formatCent(uebersicht.monatliche_zinsen_cent)} · Tilgung{" "}
                {formatCent(uebersicht.monatliche_tilgung_cent)})
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-[var(--text-muted)]">
                Nächste Zinsbindung
              </span>
              {uebersicht.naechste_zinsbindung ? (
                <span
                  className={`text-sm font-semibold ${
                    naechsteZinsbBald
                      ? "text-amber-700 dark:text-amber-300"
                      : "text-[var(--text-primary)]"
                  }`}
                >
                  {formatDatum(uebersicht.naechste_zinsbindung)}
                  {uebersicht.naechstes_darlehen_bezeichnung && (
                    <span className="ml-1.5 text-xs font-normal text-[var(--text-muted)]">
                      ({uebersicht.naechstes_darlehen_bezeichnung})
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  —
                </span>
              )}
            </div>
          </div>

          {uebersicht.darlehen.length === 0 ? (
            <div className="surface-panel p-10 text-center space-y-3">
              <Landmark className="h-9 w-9 text-[var(--text-muted)] mx-auto" />
              <div className="text-base font-semibold text-[var(--text-primary)]">
                Noch keine Darlehen erfasst
              </div>
              <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">
                Erfassen Sie Ihre Immobilienfinanzierungen mit Restschuld,
                Zinssatz und Zinsbindung für eine lückenlose Restschuld- und
                Zinsübersicht.
              </p>
              <div>
                <button
                  type="button"
                  onClick={openNeuesDarlehen}
                  className="btn-secondary"
                >
                  <Plus className="h-4 w-4" />
                  Erstes Darlehen anlegen
                </button>
              </div>
            </div>
          ) : (
            <>
              {anzahlAktiv > 0 && <RestschuldVerlauf key={objektFilterId} daten={uebersicht} />}

              {/* Kompakte Darlehens-Liste */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.5rem]">
                  <div className="flex flex-wrap items-baseline gap-3">
                    <h2 className="section-heading">
                      Darlehen ({gefilterteDarlehen.length})
                    </h2>
                    <span className="text-xs text-[var(--text-muted)]">
                      Klick auf „Tilgungsplan“ zeigt Jahresverlauf &amp;
                      Kontoauszüge
                    </span>
                  </div>
                  <SegmentedControl<"alle" | "aktiv" | "abgeloest">
                    ariaLabel="Darlehensstatus filtern"
                    size="sm"
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={[
                      {
                        value: "alle",
                        label: "Alle",
                        badge: alleDarlehen.length,
                      },
                      { value: "aktiv", label: "Aktiv", badge: anzahlAktiv },
                      {
                        value: "abgeloest",
                        label: "Abgelöst",
                        badge: anzahlAbgeloest,
                      },
                    ]}
                  />
                </div>

                <div className="surface-panel divide-y divide-[var(--border-hairline)] overflow-hidden">
                  {gefilterteDarlehen.length === 0 ? (
                    <div className="p-6 text-center text-sm text-[var(--text-muted)]">
                      Keine Darlehen mit Status „
                      {statusFilter === "aktiv" ? "Aktiv" : "Abgelöst"}“
                      vorhanden.
                    </div>
                  ) : (
                    gefilterteDarlehen.map((calc: DarlehenBerechnung) => {
                    const d = calc.darlehen;
                    const isExpanded = expandedId === d.id;
                    const zinsbBald =
                      d.status === "aktiv" &&
                      istZinsbindungBald(d.zinsbindung_ende, heuteIso);
                    const getilgtEinheiten = Math.max(
                      0,
                      Math.min(1000, Math.round(calc.getilgt_prozent_bp / 10)),
                    );

                    return (
                      <div key={d.id} id={"darlehen-" + d.id} tabIndex={-1} className="search-target">
                        <div className="p-5 space-y-3.5">
                          <ListCardHeader
                            actions={
                              <>
                                <button
                                  type="button"
                                  onClick={() => setAkteDarlehen(d)}
                                  className="btn-ghost text-xs px-2.5 py-1.5 tabular-nums"
                                >
                                  <FolderOpen className="h-3.5 w-3.5" />
                                  Dokumente ({docCounts[d.id] ?? 0})
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedId((prev) =>
                                      prev === d.id ? null : d.id,
                                    )
                                  }
                                  aria-expanded={isExpanded}
                                  className="btn-ghost text-xs px-2.5 py-1.5"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  )}
                                  Tilgungsplan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditDarlehen(d)}
                                  className="btn-ghost text-xs px-2.5 py-1.5"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                  Bearbeiten
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteDarlehen(d)}
                                  className="btn-destructive-outline text-xs px-2 py-1.5"
                                  title="Darlehen löschen"
                                  aria-label={`Darlehen ${d.bezeichnung} löschen`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            }
                          >
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                                  {d.bezeichnung}
                                </h3>
                                <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                                  {d.bank}
                                </span>
                                <span className="rounded-full border border-[var(--border-hairline)] px-2 py-0.5 text-xs text-[var(--text-secondary)]">
                                  {TYP_LABEL[d.typ]}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                    d.status === "aktiv"
                                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                      : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                                  }`}
                                >
                                  {d.status === "aktiv" ? "Aktiv" : "Abgelöst"}
                                </span>
                                {zinsbBald && (
                                  <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/75 dark:text-amber-200">
                                    Zinsbindung endet bald
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] tabular-nums">
                                <span>
                                  Zinssatz:{" "}
                                  <strong className="text-[var(--text-primary)]">
                                    {formatZinssatzBp(d.zinssatz_bp)}
                                  </strong>
                                </span>
                                <span>
                                  Rate:{" "}
                                  <strong className="text-[var(--text-primary)]">
                                    {formatCent(calc.monatliche_rate_cent)} / Mon.
                                  </strong>
                                  {d.zahlungsrhythmus === "quartalsweise" && (
                                    <span className="text-[var(--text-muted)]">
                                      {" "}
                                      ({formatCent(d.rate_cent)} / Quartal)
                                    </span>
                                  )}
                                </span>
                                <span>
                                  Zinsbindung bis:{" "}
                                  <strong
                                    className={
                                      zinsbBald
                                        ? "text-amber-700 dark:text-amber-300"
                                        : "text-[var(--text-primary)]"
                                    }
                                  >
                                    {d.zinsbindung_ende
                                      ? formatDatum(d.zinsbindung_ende)
                                      : "—"}
                                  </strong>
                                </span>
                                {d.darlehensnummer && (
                                  <span className="font-mono text-[var(--text-muted)]">
                                    Nr. {d.darlehensnummer}
                                  </span>
                                )}
                              </div>

                              {d.objekte.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {d.objekte.map((o) => (
                                    <span
                                      key={o.objekt_id}
                                      className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-xs text-[var(--text-secondary)] tabular-nums"
                                    >
                                      {o.objekt_bezeichnung} · {o.anteil_prozent} %
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </ListCardHeader>

                          {/* Fortschrittsbalken getilgt vs. offen */}
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs tabular-nums">
                              <span className="text-[var(--text-secondary)]">
                                Aktuelle Restschuld:{" "}
                                <strong className="text-[var(--text-primary)]">
                                  {formatCent(calc.aktuelle_restschuld_cent)}
                                </strong>{" "}
                                <span className="text-[var(--text-muted)]">
                                  von {formatCent(d.ursprungsbetrag_cent)}
                                </span>
                              </span>
                              <span className="font-medium text-[var(--accent-text)]">
                                {formatZinssatzBp(calc.getilgt_prozent_bp)}{" "}
                                getilgt
                              </span>
                            </div>
                            <div
                              role="progressbar"
                              aria-label={`Tilgungsfortschritt ${formatZinssatzBp(calc.getilgt_prozent_bp)}`}
                              aria-valuenow={Math.round(calc.getilgt_prozent_bp / 100)}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]"
                            >
                              {getilgtEinheiten > 0 && (
                                <div
                                  className="h-full rounded-full bg-[var(--accent)]"
                                  style={{
                                    width: `${(getilgtEinheiten / 10).toFixed(1)}%`,
                                  }}
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Detail-Ansicht erst auf Klick */}
                        {isExpanded && (
                          <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/45 p-5 space-y-5">
                            {/* Detail-Kennzahlen */}
                            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs tabular-nums text-[var(--text-secondary)]">
                              <span>
                                Basis-Stand ({formatDatum(calc.basis_stichtag)}):{" "}
                                <strong className="text-[var(--text-primary)]">
                                  {formatCent(calc.basis_restschuld_cent)}
                                </strong>
                              </span>
                              <span>
                                Akt. Monatszins:{" "}
                                <strong className="text-[var(--text-primary)]">
                                  {formatCent(calc.aktueller_monat_zins_cent)}
                                </strong>
                              </span>
                              <span>
                                Akt. Monatstilgung:{" "}
                                <strong className="text-[var(--text-primary)]">
                                  {formatCent(calc.aktueller_monat_tilgung_cent)}
                                </strong>
                              </span>
                              {calc.restschuld_zinsbindung_ende_cent !== null && (
                                <span>
                                  Restschuld Zinsbindungsende:{" "}
                                  <strong className="text-[var(--text-primary)]">
                                    {formatCent(
                                      calc.restschuld_zinsbindung_ende_cent,
                                    )}
                                  </strong>
                                </span>
                              )}
                              {d.sondertilgung_jahr_cent > 0 && (
                                <span>
                                  Geplante Sondertilgung/Jahr:{" "}
                                  <strong className="text-[var(--text-primary)]">
                                    {formatCent(d.sondertilgung_jahr_cent)}
                                  </strong>
                                </span>
                              )}
                            </div>

                            {/* Tilgungsplan-Tabelle (flach ohne inneren Kasten) */}
                            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2">
                              <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                                Tilgungsplan nach Jahren
                              </h4>
                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs tabular-nums">
                                  <thead>
                                    <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                                      <th className="py-2 pr-4">Jahr</th>
                                      <th className="px-4 py-2 text-right">
                                        Anfangsschuld
                                      </th>
                                      <th className="px-4 py-2 text-right">
                                        Zinsen
                                      </th>
                                      <th className="px-4 py-2 text-right">
                                        Tilgung
                                      </th>
                                      <th className="px-4 py-2 text-right">
                                        Sondertilgung
                                      </th>
                                      <th className="py-2 pl-4 text-right">
                                        Restschuld Ende
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[var(--border-hairline)]">
                                    {calc.tilgungsplan.map((j) => (
                                      <tr
                                        key={j.jahr}
                                        className="text-[var(--text-secondary)]"
                                      >
                                        <td className="py-2 pr-4 font-semibold text-[var(--text-primary)]">
                                          {j.jahr}
                                        </td>
                                        <td className="px-4 py-2 text-right">
                                          {formatCent(j.anfangsschuld_cent)}
                                        </td>
                                        <td className="px-4 py-2 text-right">
                                          {formatCent(j.zinsen_cent)}
                                        </td>
                                        <td className="px-4 py-2 text-right text-[var(--accent-text)] font-medium">
                                          {formatCent(j.tilgung_cent)}
                                        </td>
                                        <td className="px-4 py-2 text-right">
                                          {formatCent(j.sondertilgung_cent)}
                                        </td>
                                        <td className="py-2 pl-4 text-right font-semibold text-[var(--text-primary)]">
                                          {formatCent(j.restschuld_ende_cent)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>

                            {/* Bestätigte Jahreskontoauszüge (flach über Hairlines) */}
                            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
                              <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                                Bestätigte Jahreskontoauszüge (für Simulation &amp; Zinsabgleich Anlage V)
                              </h4>

                              {d.staende.length > 0 && (
                                <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                                  {d.staende.map((s) => (
                                    <div key={s.id} className="py-2">
                                      <ListCardHeader
                                        stackBelow="md"
                                        className="items-center"
                                        actions={
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setPendingDeleteStand({
                                                id: s.id,
                                                stichtag: s.stichtag,
                                              })
                                            }
                                            className="btn-destructive-outline px-2 py-1 text-xs"
                                            title="Jahresstand löschen"
                                            aria-label={`Jahresstand vom ${formatDatum(s.stichtag)} löschen`}
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        }
                                      >
                                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
                                          <span className="font-semibold text-[var(--text-primary)]">
                                            {formatDatum(s.stichtag)}
                                          </span>
                                          <span>
                                            Restschuld:{" "}
                                            <strong>
                                              {formatCent(s.restschuld_cent)}
                                            </strong>
                                          </span>
                                          <span>
                                            Zinsen Jahr:{" "}
                                            <strong>
                                              {formatCent(s.zinsen_jahr_cent)}
                                            </strong>
                                          </span>
                                          <span>
                                            Tilgung Jahr:{" "}
                                            <strong>
                                              {formatCent(s.tilgung_jahr_cent)}
                                            </strong>
                                          </span>
                                          {s.notiz && (
                                            <span className="text-[var(--text-muted)]">
                                              · {s.notiz}
                                            </span>
                                          )}
                                        </div>
                                      </ListCardHeader>
                                    </div>
                                  ))}
                                </div>
                              )}

                              <form
                                onSubmit={(e) => void handleSaveStand(e, d.id)}
                                className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end pt-1"
                              >
                                <div>
                                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                                    Stichtag *
                                  </label>
                                  <input
                                    type="date"
                                    required
                                    value={standDatum}
                                    onChange={(e) =>
                                      setStandDatum(e.target.value)
                                    }
                                    className="input-field py-1.5 text-xs tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                                    Restschuld (€) *
                                  </label>
                                  <input
                                    type="text"
                                    required
                                    placeholder="z. B. 185.400,00"
                                    value={standRestschuldText}
                                    onChange={(e) =>
                                      setStandRestschuldText(e.target.value)
                                    }
                                    className="input-field py-1.5 text-xs tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                                    Zinsen Jahr (€)
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="0,00"
                                    value={standZinsenText}
                                    onChange={(e) =>
                                      setStandZinsenText(e.target.value)
                                    }
                                    className="input-field py-1.5 text-xs tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                                    Tilgung Jahr (€)
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="0,00"
                                    value={standTilgungText}
                                    onChange={(e) =>
                                      setStandTilgungText(e.target.value)
                                    }
                                    className="input-field py-1.5 text-xs tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                                    Notiz
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="z. B. Kontoauszug 2025"
                                    value={standNotiz}
                                    onChange={(e) =>
                                      setStandNotiz(e.target.value)
                                    }
                                    className="input-field py-1.5 text-xs"
                                  />
                                </div>
                                <button
                                  type="submit"
                                  disabled={savingStand}
                                  className="btn-secondary text-xs py-1.5"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  {savingStand ? "Speichert …" : "Stand sichern"}
                                </button>
                              </form>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                  )}
                </div>
              </section>
            </>
          )}
        </>
      ) : null}

      {/* Modal: Darlehen anlegen / bearbeiten */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="darlehen-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) {
              setModalOpen(false);
            }
          }}
        >
          <div className="card w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
              <h3
                id="darlehen-modal-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                {editingDarlehen
                  ? `Darlehen bearbeiten: ${editingDarlehen.bezeichnung}`
                  : "Neues Darlehen anlegen"}
              </h3>
              <button
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void saveDarlehen(e)}
              className="flex-1 overflow-y-auto p-6 space-y-4"
            >
              <KiFormular art="darlehen" uebernehmen={v => {
                if (v.bezeichnung) setFormBezeichnung(v.bezeichnung);
                if (v.bank) setFormBank(v.bank);
                if (v.nummer) setFormNummer(v.nummer);
                if (v.ursprungssumme) setFormUrsprungText(v.ursprungssumme);
                if (v.sollzins) setFormZinsText(v.sollzins);
                if (v.rate) setFormRateText(v.rate);
                if (v.restschuld) setFormRestschuldText(v.restschuld);
                if (v.stichtag) setFormStichtag(v.stichtag);
                if (v.zinsbindung_ende) setFormZinsbindungEnde(v.zinsbindung_ende);
                if (v.verwendungszweck) setFormVerwendungszweck(v.verwendungszweck);
              }} />
              {modalError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Bezeichnung *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. Hausfinanzierung Lindenstraße"
                    value={formBezeichnung}
                    onChange={(e) => setFormBezeichnung(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Bank / Kreditgeber *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. Sparkasse Münsterland Ost"
                    value={formBank}
                    onChange={(e) => setFormBank(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Darlehenstyp *
                  </label>
                  <select
                    value={formTyp}
                    onChange={(e) => setFormTyp(e.target.value as DarlehenTyp)}
                    className="input-field"
                  >
                    <option value="annuitaet">Annuitätendarlehen</option>
                    <option value="endfaellig">Endfälliges Darlehen</option>
                    <option value="bauspar">Bauspardarlehen</option>
                    <option value="privat">Privatdarlehen</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Status *
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) =>
                      setFormStatus(e.target.value as DarlehenStatus)
                    }
                    className="input-field"
                  >
                    <option value="aktiv">Aktiv</option>
                    <option value="abgeloest">Abgelöst</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Darlehensnummer
                  </label>
                  <input
                    type="text"
                    placeholder="optional"
                    value={formNummer}
                    onChange={(e) => setFormNummer(e.target.value)}
                    className="input-field font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Verwendungszweck
                  </label>
                  <input
                    type="text"
                    placeholder="z. B. Erwerb / Sanierung"
                    value={formVerwendungszweck}
                    onChange={(e) => setFormVerwendungszweck(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>

              <div className="border-t border-[var(--border-hairline)] pt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Ursprungsbetrag (€) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. 240.000,00"
                    value={formUrsprungText}
                    onChange={(e) => setFormUrsprungText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Sollzinssatz p. a. (%) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. 3,45"
                    value={formZinsText}
                    onChange={(e) => setFormZinsText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Rate (€) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. 1.150,00"
                    value={formRateText}
                    onChange={(e) => setFormRateText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Zahlungsrhythmus *
                  </label>
                  <select
                    value={formRhythmus}
                    onChange={(e) =>
                      setFormRhythmus(e.target.value as Zahlungsrhythmus)
                    }
                    className="input-field"
                  >
                    <option value="monatlich">Monatlich</option>
                    <option value="quartalsweise">Quartalsweise</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Stichtag Restschuld *
                  </label>
                  <input
                    type="date"
                    required
                    value={formStichtag}
                    onChange={(e) => setFormStichtag(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Restschuld am Stichtag (€) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. 192.000,00"
                    value={formRestschuldText}
                    onChange={(e) => setFormRestschuldText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Zinsbindungsende
                  </label>
                  <input
                    type="date"
                    value={formZinsbindungEnde}
                    onChange={(e) => setFormZinsbindungEnde(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Jährliche Sondertilgung (€)
                  </label>
                  <input
                    type="text"
                    placeholder="0,00"
                    value={formSondertilgungText}
                    onChange={(e) => setFormSondertilgungText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
              </div>

              {/* Objektzuordnung (m:n mit %) */}
              {objekte.length > 0 && (
                <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Objektzuordnung (Anteil in %, max. 100 %)
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      Leer lassen, falls Objekt nicht zugeordnet
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {objekte.map((obj) => (
                      <div
                        key={obj.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs"
                      >
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {obj.bezeichnung}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="text"
                            inputMode="numeric"
                            placeholder="0"
                            aria-label={`Anteil ${obj.bezeichnung} in Prozent`}
                            value={formAnteile[obj.id] ?? ""}
                            onChange={(e) =>
                              setFormAnteile((prev) => ({
                                ...prev,
                                [obj.id]: e.target.value,
                              }))
                            }
                            className="input-field w-16 py-1 px-2 text-right text-xs tabular-nums"
                          />
                          <span className="text-[var(--text-muted)]">%</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Notizen (optional)
                </label>
                <textarea
                  rows={2}
                  value={formNotizen}
                  onChange={(e) => setFormNotizen(e.target.value)}
                  className="input-field"
                  placeholder="Hinweise zu Sondertilgungsrechten, Förderbedingungen …"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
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
                  {saving ? "Speichert …" : "Speichern"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {akteDarlehen && (
        <MedienAkte
          open
          darlehen={akteDarlehen}
          onClose={() => setAkteDarlehen(null)}
          onChanged={() => void ladeDaten()}
        />
      )}

      <ConfirmDialog
        open={pendingDeleteDarlehen !== null || pendingDeleteStand !== null}
        title={
          pendingDeleteDarlehen
            ? "Darlehen löschen"
            : "Jahreskontoauszug löschen"
        }
        message={
          pendingDeleteDarlehen
            ? `Darlehen „${pendingDeleteDarlehen.bezeichnung}“ inkl. hinterlegter Stände und Dokumente wirklich löschen?`
            : pendingDeleteStand
              ? `Bestätigten Stand vom ${formatDatum(pendingDeleteStand.stichtag)} wirklich löschen?`
              : ""
        }
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) {
            setPendingDeleteDarlehen(null);
            setPendingDeleteStand(null);
          }
        }}
        onConfirm={() => void executeDelete()}
      />
    </div>
  );
}
