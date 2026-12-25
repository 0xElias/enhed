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
import { useEscapeKey } from "../lib/useEscapeKey";

const TYP_LABEL: Record<DarlehenTyp, string> = {
  annuitaet: "Annuität",
  endfaellig: "Endfällig",
  bauspar: "Bauspar",
  privat: "Privat",
};

function istZinsbindungBald(
  zinsbindungEnde: string | null,
  heuteIso: string,
): boolean {
  if (!zinsbindungEnde) return false;
  const grenzIso = addDaysIso(heuteIso, 366);
  return zinsbindungEnde >= heuteIso && zinsbindungEnde <= grenzIso;
}

export function FinanzierungenView() {
  const heuteIso = useMemo(() => getHeuteIso(), []);
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [objektFilterId, setObjektFilterId] = useState<number | null>(null);
  const [uebersicht, setUebersicht] = useState<FinanzierungenUebersicht | null>(
    null,
  );
  const [docCounts, setDocCounts] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Detail-Aufklappzustand (standardmäßig eingeklappt)
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Chart-Hover
  const [hoveredJahr, setHoveredJahr] = useState<number | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const chartBoxRef = useRef<HTMLDivElement | null>(null);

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

  // SVG-Verlaufsdiagramm-Koordinaten (rein ganzzahlig)
  const chartData = useMemo(() => {
    const punkte = uebersicht?.verlauf ?? [];
    if (punkte.length === 0) return null;

    const padL = 78;
    const padR = 24;
    const padT = 24;
    const padB = 30;
    const width = 720;
    const height = 190;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const maxRestschuld = Math.max(
      1,
      ...punkte.map((p) => p.gesamt_restschuld_cent),
    );
    const count = punkte.length;
    const coords = punkte.map((p, idx) => {
      const x =
        count > 1
          ? padL + Math.round((idx * innerW) / (count - 1))
          : padL + Math.round(innerW / 2);
      const y =
        padT +
        innerH -
        Math.round((p.gesamt_restschuld_cent * innerH) / maxRestschuld);
      return { ...p, x, y, idx };
    });

    const linePoints = coords.map((c) => `${c.x},${c.y}`).join(" ");
    const firstX = coords[0].x;
    const lastX = coords[coords.length - 1].x;
    const baseY = padT + innerH;
    const areaPoints = `${firstX},${baseY} ${linePoints} ${lastX},${baseY}`;

    const minJahr = punkte[0].jahr;
    const maxJahr = punkte[punkte.length - 1].jahr;
    const zinsbindungsMarker: Array<{
      id: number;
      label: string;
      datum: string;
      x: number;
    }> = [];

    if (maxJahr > minJahr) {
      for (const calc of uebersicht?.darlehen ?? []) {
        const zb = calc.darlehen.zinsbindung_ende;
        if (calc.darlehen.status !== "aktiv" || !zb) continue;
        const zbJahr = Number.parseInt(zb.slice(0, 4), 10);
        const zbMonat = Number.parseInt(zb.slice(5, 7), 10) || 12;
        if (zbJahr < minJahr || zbJahr > maxJahr) continue;
        // Position in Zwölftel-Jahren ohne Float-Rechnung
        const monateAbStart = (zbJahr - minJahr) * 12 + zbMonat - 12;
        const gesamtMonate = (maxJahr - minJahr) * 12;
        const clampedMonate = Math.max(0, Math.min(gesamtMonate, monateAbStart));
        const x =
          padL + Math.round((clampedMonate * innerW) / Math.max(1, gesamtMonate));
        zinsbindungsMarker.push({
          id: calc.darlehen.id,
          label: calc.darlehen.bezeichnung,
          datum: zb,
          x,
        });
      }
    }

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      innerW,
      innerH,
      baseY,
      maxRestschuld,
      coords,
      linePoints,
      areaPoints,
      zinsbindungsMarker,
    };
  }, [uebersicht]);

  function updateChartPointer(jahr: number, clientX: number, clientY: number) {
    setHoveredJahr(jahr);
    const box = chartBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const rawX = clientX - rect.left;
    const rawY = clientY - rect.top;
    const clampedX = Math.max(100, Math.min(rawX, rect.width - 100));
    const clampedY = Math.max(6, rawY - 56);
    setTooltipPos({ x: clampedX, y: clampedY });
  }

  const aktiverChartPunkt =
    chartData?.coords.find((c) => c.jahr === hoveredJahr) ?? null;

  const naechsteZinsbBald = istZinsbindungBald(
    uebersicht?.naechste_zinsbindung ?? null,
    heuteIso,
  );

  return (
    <div className="w-full space-y-5">
      {/* Einheitlicher Seitenkopf */}
      <div className="flex flex-wrap items-center justify-between gap-4">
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

      {loading && !uebersicht ? (
        <div className="surface-panel p-8 text-sm text-[var(--text-muted)]">
          Finanzierungsdaten werden berechnet …
        </div>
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
                  className="btn-primary"
                >
                  <Plus className="h-4 w-4" />
                  Erstes Darlehen anlegen
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* SVG-Restschuld-Verlaufsdiagramm */}
              {chartData && (
                <section className="surface-panel p-5 space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="section-heading">
                      Restschuld-Verlauf (Prognose über 10 Jahre)
                    </h2>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 rounded-full bg-[var(--accent)]" />
                        Restschuld zum Jahresende
                      </span>
                      {chartData.zinsbindungsMarker.length > 0 && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-block h-3 w-0.5 bg-amber-600 dark:bg-amber-400" />
                          Zinsbindungsende
                        </span>
                      )}
                    </div>
                  </div>

                  <div
                    ref={chartBoxRef}
                    className="relative h-48 w-full"
                    onMouseLeave={() => {
                      setHoveredJahr(null);
                      setTooltipPos(null);
                    }}
                  >
                    <svg
                      viewBox={`0 0 ${chartData.width} ${chartData.height}`}
                      className="h-full w-full overflow-visible"
                      role="img"
                      aria-label="Restschuld-Verlaufsdiagramm"
                    >
                      {[0, 50, 100].map((pct) => {
                        const y =
                          chartData.padT +
                          Math.round((pct * chartData.innerH) / 100);
                        const wertCent = Math.round(
                          (chartData.maxRestschuld * (100 - pct)) / 100,
                        );
                        return (
                          <g key={pct}>
                            <line
                              x1={chartData.padL}
                              y1={y}
                              x2={chartData.width - chartData.padR}
                              y2={y}
                              stroke="var(--border-hairline)"
                              strokeWidth="1"
                              strokeDasharray={pct === 100 ? undefined : "3 4"}
                            />
                            <text
                              x={chartData.padL - 8}
                              y={y + 4}
                              textAnchor="end"
                              fontSize="10"
                              fill="var(--text-muted)"
                              className="tabular-nums"
                            >
                              {formatCent(wertCent)}
                            </text>
                          </g>
                        );
                      })}

                      {/* Fläche & Linie */}
                      <polygon
                        points={chartData.areaPoints}
                        fill="var(--accent-soft)"
                        opacity="0.7"
                      />
                      <polyline
                        fill="none"
                        stroke="var(--accent)"
                        strokeWidth="2.5"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        points={chartData.linePoints}
                      />

                      {/* Zinsbindungsende-Markierungen */}
                      {chartData.zinsbindungsMarker.map((m) => (
                        <g key={`${m.id}-${m.datum}`}>
                          <line
                            x1={m.x}
                            y1={chartData.padT}
                            x2={m.x}
                            y2={chartData.baseY}
                            stroke="#D97706"
                            strokeWidth="1.5"
                            strokeDasharray="4 3"
                          />
                          <circle
                            cx={m.x}
                            cy={chartData.padT + 4}
                            r="3.5"
                            fill="#D97706"
                          />
                          <text
                            x={m.x}
                            y={chartData.padT - 6}
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="600"
                            fill="#B45309"
                            className="tabular-nums"
                          >
                            ZB {m.datum.slice(0, 4)}
                          </text>
                        </g>
                      ))}

                      {/* Punkte & Trefferzonen */}
                      {chartData.coords.map((c) => {
                        const aktiv = hoveredJahr === c.jahr;
                        const hitW = Math.round(
                          chartData.innerW /
                            Math.max(1, chartData.coords.length - 1),
                        );
                        return (
                          <g
                            key={c.jahr}
                            className="cursor-pointer"
                            onMouseEnter={(e) =>
                              updateChartPointer(c.jahr, e.clientX, e.clientY)
                            }
                            onMouseMove={(e) =>
                              updateChartPointer(c.jahr, e.clientX, e.clientY)
                            }
                          >
                            <rect
                              x={c.x - Math.round(hitW / 2)}
                              y={chartData.padT}
                              width={hitW}
                              height={chartData.innerH + chartData.padB}
                              fill="transparent"
                            />
                            <circle
                              cx={c.x}
                              cy={c.y}
                              r={aktiv ? 5 : 3.5}
                              fill="var(--accent)"
                              stroke="var(--bg-surface)"
                              strokeWidth="1.5"
                              pointerEvents="none"
                            />
                            <text
                              x={c.x}
                              y={chartData.baseY + 18}
                              textAnchor="middle"
                              fontSize="11"
                              fontWeight={aktiv ? "600" : "500"}
                              fill={
                                aktiv
                                  ? "var(--text-primary)"
                                  : "var(--text-muted)"
                              }
                              pointerEvents="none"
                              className="tabular-nums"
                            >
                              {c.jahr}
                            </text>
                          </g>
                        );
                      })}
                    </svg>

                    {aktiverChartPunkt && tooltipPos && (
                      <div
                        role="tooltip"
                        className="pointer-events-none absolute z-20 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 shadow-lg text-xs tabular-nums whitespace-nowrap"
                        style={{
                          left: `${tooltipPos.x}px`,
                          top: `${tooltipPos.y}px`,
                          transform: "translateX(-50%)",
                        }}
                      >
                        <div className="font-semibold text-[var(--text-primary)]">
                          Ende {aktiverChartPunkt.jahr} (
                          {formatDatum(aktiverChartPunkt.datum)})
                        </div>
                        <div className="text-[var(--accent-text)] font-medium mt-0.5">
                          Restschuld:{" "}
                          {formatCent(aktiverChartPunkt.gesamt_restschuld_cent)}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Kompakte Darlehens-Liste */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="section-heading">
                    Darlehen ({uebersicht.darlehen.length})
                  </h2>
                  <span className="text-xs text-[var(--text-muted)]">
                    Klick auf „Tilgungsplan“ zeigt Jahresverlauf &amp;
                    Kontoauszüge
                  </span>
                </div>

                <div className="surface-panel divide-y divide-[var(--border-hairline)] overflow-hidden">
                  {uebersicht.darlehen.map((calc: DarlehenBerechnung) => {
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
                      <div key={d.id}>
                        <div className="p-5 space-y-3.5">
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0 space-y-1.5">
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

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setAkteDarlehen(d)}
                                className="btn-secondary text-xs px-2.5 py-1.5 tabular-nums"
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
                                className="btn-secondary text-xs px-2.5 py-1.5"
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
                                className="btn-secondary text-xs px-2.5 py-1.5"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Bearbeiten
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteDarlehen(d)}
                                className="btn-secondary text-xs px-2 py-1.5 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                                title="Darlehen löschen"
                                aria-label={`Darlehen ${d.bezeichnung} löschen`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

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
                            <svg
                              viewBox="0 0 1000 8"
                              preserveAspectRatio="none"
                              className="h-2 w-full overflow-hidden rounded-full"
                              role="img"
                              aria-label={`Tilgungsfortschritt ${formatZinssatzBp(calc.getilgt_prozent_bp)}`}
                            >
                              <rect
                                x={0}
                                y={0}
                                width={1000}
                                height={8}
                                rx={4}
                                fill="var(--bg-subtle)"
                              />
                              {getilgtEinheiten > 0 && (
                                <rect
                                  x={0}
                                  y={0}
                                  width={getilgtEinheiten}
                                  height={8}
                                  rx={4}
                                  fill="var(--accent)"
                                />
                              )}
                            </svg>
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
                                    <div
                                      key={s.id}
                                      className="flex flex-wrap items-center justify-between gap-3 py-2 text-xs tabular-nums"
                                    >
                                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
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
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPendingDeleteStand({
                                            id: s.id,
                                            stichtag: s.stichtag,
                                          })
                                        }
                                        className="rounded p-1 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                                        title="Jahresstand löschen"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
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
                  })}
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
