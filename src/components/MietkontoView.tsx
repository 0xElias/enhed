import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  ChevronDown,
  ChevronRight,
  Mail,
  Search,
  Upload,
  Wallet,
} from "lucide-react";
import type { MietkontoMonat, MietkontoUebersicht } from "../types/domain";
import { formatCent, formatDatum, getHeuteIso } from "../lib/format";
import {
  bankumsaetze_mit_vorschlaegen,
  buchungen_liste,
  mietkonto_berechnen,
  vertraege_liste,
} from "../lib/tauri";
import {
  ermittleBankAktualitaet,
  type BankAktualitaet,
} from "../lib/bankStatus";
import { ZahlungserinnerungModal } from "./ZahlungserinnerungModal";

interface MietkontoViewProps {
  initialVertragId?: number | null;
  onInitialVertragHandled?: () => void;
  onOpenSettings?: () => void;
  onNavigateBankImport?: () => void;
}

type ListeFilter = "alle" | "rueckstand" | "ausgeglichen" | "archiv";

function saldoStatusMeta(saldoCent: number): {
  label: string;
  badgeClass: string;
  textClass: string;
} {
  if (saldoCent < 0) {
    return {
      label: "Rückstand",
      badgeClass:
        "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900/60",
      textClass: "text-rose-700 dark:text-rose-400",
    };
  }
  if (saldoCent > 0) {
    return {
      label: "Guthaben",
      badgeClass:
        "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900/60",
      textClass: "text-sky-700 dark:text-sky-300",
    };
  }
  return {
    label: "Ausgeglichen",
    badgeClass:
      "bg-[var(--accent-soft)] text-[var(--accent-text)] border-transparent",
    textClass: "text-[var(--accent-text)]",
  };
}

interface JahresGruppe {
  jahr: string;
  monate: MietkontoMonat[];
  uebertragVorjahrCent: number;
  sollKaltCent: number;
  sollNkCent: number;
  sollGesamtCent: number;
  istBezahltCent: number;
  differenzCent: number;
  endsaldoCent: number;
}

function gruppiereNachJahren(
  monate: MietkontoMonat[],
  startsaldoCent: number,
): JahresGruppe[] {
  const byJahr = new Map<string, MietkontoMonat[]>();
  for (const m of monate) {
    const jahr = m.monat.slice(0, 4);
    const list = byJahr.get(jahr);
    if (list) list.push(m);
    else byJahr.set(jahr, [m]);
  }

  const gruppen: JahresGruppe[] = [];
  for (const [jahr, list] of byJahr.entries()) {
    const erster = list[0];
    const letzter = list[list.length - 1];
    const uebertrag = erster
      ? erster.laufender_saldo_cent - erster.monatsdifferenz_cent
      : startsaldoCent;
    let sollKaltCent = 0;
    let sollNkCent = 0;
    let sollGesamtCent = 0;
    let istBezahltCent = 0;
    let differenzCent = 0;
    for (const m of list) {
      sollKaltCent += m.soll_kaltmiete_cent;
      sollNkCent += m.soll_nk_cent;
      sollGesamtCent += m.soll_gesamt_cent;
      istBezahltCent += m.ist_bezahlt_cent;
      differenzCent += m.monatsdifferenz_cent;
    }
    gruppen.push({
      jahr,
      monate: list,
      uebertragVorjahrCent: uebertrag,
      sollKaltCent,
      sollNkCent,
      sollGesamtCent,
      istBezahltCent,
      differenzCent,
      endsaldoCent: letzter ? letzter.laufender_saldo_cent : uebertrag,
    });
  }

  return gruppen.sort((a, b) => b.jahr.localeCompare(a.jahr));
}

export function MietkontoView({
  initialVertragId,
  onInitialVertragHandled,
  onOpenSettings,
  onNavigateBankImport,
}: MietkontoViewProps = {}) {
  const heuteIso = getHeuteIso();
  const [bisDatum, setBisDatum] = useState<string>(heuteIso);
  const [alleKonten, setAlleKonten] = useState<MietkontoUebersicht[]>([]);
  const [selectedVertragId, setSelectedVertragId] = useState<number | null>(
    null,
  );
  const [bankStatus, setBankStatus] = useState<BankAktualitaet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Vertragsliste-Filter (links)
  const [suchtext, setSuchtext] = useState("");
  const [listeFilter, setListeFilter] = useState<ListeFilter>("alle");

  // Monatsübersicht-Steuerung (rechts)
  const [jahrModus, setJahrModus] = useState<string>("auto");
  const [nurAbweichungen, setNurAbweichungen] = useState(false);
  const [expandedJahre, setExpandedJahre] = useState<Record<string, boolean>>(
    {},
  );

  const [erinnerungOpen, setErinnerungOpen] = useState(false);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    if (!initialVertragId) return;
    setSelectedVertragId(initialVertragId);
    onInitialVertragHandled?.();
  }, [initialVertragId, onInitialVertragHandled]);

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [vertraege, umsaetze, bezahlteBuchungen] = await Promise.all([
        vertraege_liste(),
        bankumsaetze_mit_vorschlaegen(null),
        buchungen_liste({ zahlungsstatus: "bezahlt" }),
      ]);
      if (seq !== loadSeqRef.current) return;

      const konten = await Promise.all(
        vertraege.map((v) => mietkonto_berechnen(v.id, bisDatum)),
      );
      if (seq !== loadSeqRef.current) return;

      setBankStatus(
        ermittleBankAktualitaet(umsaetze, bezahlteBuchungen, getHeuteIso()),
      );
      setAlleKonten(konten);

      if (konten.length > 0) {
        setSelectedVertragId((cur) => {
          if (cur && konten.some((k) => k.vertrag.id === cur)) return cur;
          const ersterRueckstand = konten.find(
            (k) =>
              (!k.vertrag.vertragsende || k.vertrag.vertragsende >= heuteIso) &&
              k.aktueller_saldo_cent < 0,
          );
          const ersterAktiv = konten.find(
            (k) => !k.vertrag.vertragsende || k.vertrag.vertragsende >= heuteIso,
          );
          return (
            ersterRueckstand?.vertrag.id ??
            ersterAktiv?.vertrag.id ??
            konten[0].vertrag.id
          );
        });
      } else {
        setSelectedVertragId(null);
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Mietkonten konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [bisDatum, heuteIso]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Bei Vertragswechsel Jahr-Auswahl auf das neueste Jahr zurücksetzen
  useEffect(() => {
    setJahrModus("auto");
    setExpandedJahre({});
  }, [selectedVertragId]);

  const aktiveKonten = useMemo(
    () =>
      alleKonten.filter(
        (k) => !k.vertrag.vertragsende || k.vertrag.vertragsende >= heuteIso,
      ),
    [alleKonten, heuteIso],
  );

  const gesamtStatistik = useMemo(() => {
    let rueckstandAnzahl = 0;
    let gesamtSaldoCent = 0;
    for (const k of aktiveKonten) {
      if (k.aktueller_saldo_cent < 0) rueckstandAnzahl += 1;
      gesamtSaldoCent += k.aktueller_saldo_cent;
    }
    return {
      aktivAnzahl: aktiveKonten.length,
      rueckstandAnzahl,
      gesamtSaldoCent,
    };
  }, [aktiveKonten]);

  const gefilterteKonten = useMemo(() => {
    const q = suchtext.trim().toLowerCase();
    const list = alleKonten.filter((k) => {
      const istArchiv =
        k.vertrag.vertragsende !== null && k.vertrag.vertragsende < heuteIso;
      if (listeFilter === "archiv") {
        if (!istArchiv) return false;
      } else if (listeFilter === "rueckstand") {
        if (istArchiv || k.aktueller_saldo_cent >= 0) return false;
      } else if (listeFilter === "ausgeglichen") {
        if (istArchiv || k.aktueller_saldo_cent < 0) return false;
      }

      if (q) {
        const hay = [
          k.vertrag.mietername,
          k.vertrag.mitmieter,
          k.objekt_bezeichnung,
          k.einheit_bezeichnung,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      const aArch =
        a.vertrag.vertragsende !== null && a.vertrag.vertragsende < heuteIso
          ? 1
          : 0;
      const bArch =
        b.vertrag.vertragsende !== null && b.vertrag.vertragsende < heuteIso
          ? 1
          : 0;
      if (aArch !== bArch) return aArch - bArch;

      const aRueck = a.aktueller_saldo_cent < 0 ? 0 : 1;
      const bRueck = b.aktueller_saldo_cent < 0 ? 0 : 1;
      if (aRueck !== bRueck) return aRueck - bRueck;

      return a.vertrag.mietername.localeCompare(b.vertrag.mietername, "de");
    });
  }, [alleKonten, listeFilter, suchtext, heuteIso]);

  const uebersicht = useMemo(
    () => alleKonten.find((k) => k.vertrag.id === selectedVertragId) ?? null,
    [alleKonten, selectedVertragId],
  );

  const jahresGruppen = useMemo(
    () =>
      uebersicht
        ? gruppiereNachJahren(uebersicht.monate, uebersicht.startsaldo_cent)
        : [],
    [uebersicht],
  );

  const effektiverJahrModus = useMemo(() => {
    if (jahresGruppen.length === 0) return "alle";
    if (jahrModus === "alle") return "alle";
    if (jahresGruppen.some((g) => g.jahr === jahrModus)) return jahrModus;
    return jahresGruppen[0].jahr;
  }, [jahresGruppen, jahrModus]);

  const ausgewaehlteGruppe =
    effektiverJahrModus !== "alle"
      ? (jahresGruppen.find((g) => g.jahr === effektiverJahrModus) ?? null)
      : null;

  const saldoMeta = uebersicht
    ? saldoStatusMeta(uebersicht.aktueller_saldo_cent)
    : null;

  return (
    <div className="w-full flex-1 min-h-0 flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4 shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Mietkonto
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Soll-Ist-Übersicht ab Stichtag inklusive taggenauer Teilmonate und
            Jahresverdichtung.
          </p>
        </div>

        {alleKonten.length > 0 && (
          <div className="flex items-center gap-2.5">
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              Auswertung bis
            </label>
            <input
              type="date"
              value={bisDatum}
              onChange={(e) => setBisDatum(e.target.value)}
              className="input-field w-40 py-1.5 text-xs tabular-nums"
            />
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading && alleKonten.length === 0 ? (
        <div className="surface-panel p-8 text-center text-sm text-[var(--text-secondary)]">
          Mietkonten werden geladen …
        </div>
      ) : alleKonten.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-2">
          <Wallet className="h-10 w-10 text-[var(--text-muted)] mx-auto" />
          <div className="text-base font-semibold text-[var(--text-primary)]">
            Keine Mietverträge vorhanden
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            Legen Sie unter „Verträge“ einen Mietvertrag mit Mietkonditionen
            an, um das Mietkonto einzusehen.
          </p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-6 items-stretch">
          {/* Linke Vertragsliste */}
          <aside className="w-full lg:w-[320px] xl:w-[348px] shrink-0 flex flex-col min-h-0 gap-3">
            <div className="flex items-baseline justify-between gap-2 text-xs text-[var(--text-secondary)] tabular-nums shrink-0">
              <span>
                <strong className="text-[var(--text-primary)]">
                  {gesamtStatistik.aktivAnzahl}
                </strong>{" "}
                aktiv ·{" "}
                <strong
                  className={
                    gesamtStatistik.rueckstandAnzahl > 0
                      ? "text-rose-700 dark:text-rose-400"
                      : "text-[var(--text-primary)]"
                  }
                >
                  {gesamtStatistik.rueckstandAnzahl}
                </strong>{" "}
                Rückstände
              </span>
              <span>
                Gesamt:{" "}
                <strong className="text-[var(--text-primary)]">
                  {formatCent(gesamtStatistik.gesamtSaldoCent)}
                </strong>
              </span>
            </div>

            <div className="surface-panel flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5 shrink-0">
                <div className="relative">
                  <Search className="pointer-events-none h-3.5 w-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={suchtext}
                    onChange={(e) => setSuchtext(e.target.value)}
                    placeholder="Mieter, Objekt, Einheit suchen …"
                    className="input-field pl-8 py-1.5 text-xs"
                  />
                </div>
                <div className="grid grid-cols-4 gap-1 rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px] font-medium">
                  {(
                    [
                      { id: "alle", label: "Alle" },
                      { id: "rueckstand", label: "Rückstand" },
                      { id: "ausgeglichen", label: "Ok" },
                      { id: "archiv", label: "Archiv" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setListeFilter(opt.id)}
                      className={`rounded-md py-1 transition-colors ${
                        listeFilter === opt.id
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                {gefilterteKonten.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                    Kein Mietvertrag passt zu diesem Filter.
                  </div>
                ) : (
                  gefilterteKonten.map((mk) => {
                    const aktiv = mk.vertrag.id === selectedVertragId;
                    const istArchiv =
                      mk.vertrag.vertragsende !== null &&
                      mk.vertrag.vertragsende < heuteIso;
                    const meta = saldoStatusMeta(mk.aktueller_saldo_cent);
                    return (
                      <button
                        key={mk.vertrag.id}
                        type="button"
                        onClick={() => setSelectedVertragId(mk.vertrag.id)}
                        className={`w-full px-3.5 py-3 text-left transition-colors ${
                          aktiv
                            ? "bg-[var(--accent-soft)]"
                            : "hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`truncate text-sm font-semibold ${
                                  aktiv
                                    ? "text-[var(--accent-text)]"
                                    : "text-[var(--text-primary)]"
                                }`}
                              >
                                {mk.vertrag.mietername}
                              </span>
                              {istArchiv && (
                                <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                                  Beendet
                                </span>
                              )}
                            </div>
                            <div className="truncate text-xs text-[var(--text-secondary)]">
                              {mk.objekt_bezeichnung} · {mk.einheit_bezeichnung}
                            </div>
                          </div>

                          <div className="text-right shrink-0 tabular-nums">
                            <div
                              className={`text-sm font-semibold ${meta.textClass}`}
                            >
                              {formatCent(mk.aktueller_saldo_cent)}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {meta.label}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </aside>

          {/* Rechter Detailbereich */}
          {uebersicht && saldoMeta ? (
            <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-5 lg:overflow-y-auto lg:pr-1 w-full">
              {/* Freistehender Detail-Kopf */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-xl font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                      {uebersicht.vertrag.mietername}
                    </h2>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${saldoMeta.badgeClass}`}
                    >
                      {saldoMeta.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)] tabular-nums">
                    <span>
                      {uebersicht.objekt_bezeichnung} ·{" "}
                      {uebersicht.einheit_bezeichnung}
                    </span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      Mietkonto {formatDatum(uebersicht.mietkonto_ab)} –{" "}
                      {formatDatum(uebersicht.bis_datum)} (Beginn{" "}
                      {formatDatum(uebersicht.vertrag.vertragsbeginn)})
                    </span>
                  </div>
                </div>

                {uebersicht.aktueller_saldo_cent < 0 && (
                  <button
                    type="button"
                    onClick={() => setErinnerungOpen(true)}
                    className="btn-secondary text-xs"
                  >
                    <Mail className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                    Zahlungserinnerung
                  </button>
                )}
              </div>

              {bankStatus && !bankStatus.istAktuell && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/45 dark:text-amber-200">
                  <span>
                    {bankStatus.hinweis} Ein möglicher Rückstand kann daher
                    noch auf fehlenden Bankumsätzen beruhen.
                  </span>
                  {onNavigateBankImport && (
                    <button
                      type="button"
                      onClick={onNavigateBankImport}
                      className="btn-secondary px-2.5 py-1 text-xs shrink-0"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      CSV importieren
                    </button>
                  )}
                </div>
              )}

              {/* Freistehende 4-Spalten-Kennzahlenleiste */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)] py-1">
                <div className="lg:pr-4">
                  <div className="text-xs text-[var(--text-secondary)]">
                    Startsaldo ({formatDatum(uebersicht.mietkonto_ab)})
                  </div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-[var(--text-primary)]">
                    {formatCent(uebersicht.startsaldo_cent)}
                  </div>
                </div>

                <div className="pt-3 lg:pt-0 lg:px-4">
                  <div className="text-xs text-[var(--text-secondary)]">
                    Summe Soll (Kalt + NK)
                  </div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-[var(--text-primary)]">
                    {formatCent(uebersicht.summe_soll_cent)}
                  </div>
                </div>

                <div className="pt-3 lg:pt-0 lg:px-4">
                  <div className="text-xs text-[var(--text-secondary)]">
                    Gezahltes Ist (Miete)
                  </div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-[var(--accent-text)]">
                    {formatCent(uebersicht.summe_ist_cent)}
                  </div>
                </div>

                <div className="pt-3 lg:pt-0 lg:pl-4">
                  <div className="text-xs text-[var(--text-secondary)]">
                    Laufender Saldo
                  </div>
                  <div
                    className={`mt-1 text-xl font-bold tabular-nums ${saldoMeta.textClass}`}
                  >
                    {formatCent(uebersicht.aktueller_saldo_cent)}
                  </div>
                </div>
              </div>

              {/* Monatsübersicht mit Jahres-Umschaltung */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="section-heading">Monatsübersicht</h3>

                    {jahresGruppen.length > 0 && (
                      <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
                        {jahresGruppen.map((g) => (
                          <button
                            key={g.jahr}
                            type="button"
                            onClick={() => setJahrModus(g.jahr)}
                            className={`rounded-md px-2.5 py-1 font-medium tabular-nums transition-colors ${
                              effektiverJahrModus === g.jahr
                                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {g.jahr}
                          </button>
                        ))}
                        {jahresGruppen.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setJahrModus("alle")}
                            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                              effektiverJahrModus === "alle"
                                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            Alle Jahre (kompakt)
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {effektiverJahrModus !== "alle" && (
                    <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setNurAbweichungen(false)}
                        className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                          !nurAbweichungen
                            ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        Alle Monate
                      </button>
                      <button
                        type="button"
                        onClick={() => setNurAbweichungen(true)}
                        className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                          nurAbweichungen
                            ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        Nur Abweichungen
                      </button>
                    </div>
                  )}
                </div>

                <div className="surface-panel overflow-hidden">
                  {uebersicht.monate.length === 0 ? (
                    <div className="p-6 text-center text-sm text-[var(--text-secondary)]">
                      Für den gewählten Zeitraum bis {formatDatum(bisDatum)}{" "}
                      fallen noch keine Monate an.
                    </div>
                  ) : effektiverJahrModus === "alle" ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                            <th className="py-2.5 px-4">Jahr / Monat</th>
                            <th className="py-2.5 px-3">Monate</th>
                            <th className="py-2.5 px-3 text-right">Soll Kalt</th>
                            <th className="py-2.5 px-3 text-right">Soll NK</th>
                            <th className="py-2.5 px-3 text-right">
                              Soll Gesamt
                            </th>
                            <th className="py-2.5 px-3 text-right">
                              Ist bezahlt
                            </th>
                            <th className="py-2.5 px-3 text-right">Differenz</th>
                            <th className="py-2.5 px-4 text-right">
                              Endsaldo
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
                          {jahresGruppen.map((g) => {
                            const offen = Boolean(expandedJahre[g.jahr]);
                            const gMeta = saldoStatusMeta(g.endsaldoCent);
                            return (
                              <Fragment key={g.jahr}>
                                <tr
                                  onClick={() =>
                                    setExpandedJahre((prev) => ({
                                      ...prev,
                                      [g.jahr]: !prev[g.jahr],
                                    }))
                                  }
                                  className="cursor-pointer bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] font-semibold"
                                >
                                  <td className="py-2.5 px-4 text-[var(--text-primary)]">
                                    <span className="inline-flex items-center gap-1.5">
                                      {offen ? (
                                        <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
                                      ) : (
                                        <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
                                      )}
                                      {g.jahr}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-xs font-normal text-[var(--text-secondary)]">
                                    {g.monate.length}{" "}
                                    {g.monate.length === 1 ? "Monat" : "Monate"}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                                    {formatCent(g.sollKaltCent)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                                    {formatCent(g.sollNkCent)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[var(--text-primary)]">
                                    {formatCent(g.sollGesamtCent)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[var(--accent-text)]">
                                    {formatCent(g.istBezahltCent)}
                                  </td>
                                  <td
                                    className={`py-2.5 px-3 text-right ${
                                      g.differenzCent < 0
                                        ? "text-rose-700 dark:text-rose-400"
                                        : g.differenzCent > 0
                                          ? "text-[var(--accent-text)]"
                                          : "text-[var(--text-muted)]"
                                    }`}
                                  >
                                    {formatCent(g.differenzCent)}
                                  </td>
                                  <td
                                    className={`py-2.5 px-4 text-right ${gMeta.textClass}`}
                                  >
                                    {formatCent(g.endsaldoCent)}
                                  </td>
                                </tr>
                                {offen &&
                                  g.monate.map((m) => {
                                    const mMeta = saldoStatusMeta(
                                      m.laufender_saldo_cent,
                                    );
                                    return (
                                      <tr
                                        key={m.monat}
                                        className="bg-[var(--bg-subtle)]/35 hover:bg-[var(--bg-subtle)]"
                                      >
                                        <td className="py-2 pl-9 pr-4 text-xs font-medium text-[var(--text-primary)]">
                                          {m.bezeichnung}
                                        </td>
                                        <td className="py-2 px-3 text-xs text-[var(--text-muted)]">
                                          {m.aktive_tage} / {m.tage_im_monat}
                                        </td>
                                        <td className="py-2 px-3 text-right text-xs text-[var(--text-secondary)]">
                                          {formatCent(m.soll_kaltmiete_cent)}
                                        </td>
                                        <td className="py-2 px-3 text-right text-xs text-[var(--text-secondary)]">
                                          {formatCent(m.soll_nk_cent)}
                                        </td>
                                        <td className="py-2 px-3 text-right text-xs font-medium text-[var(--text-primary)]">
                                          {formatCent(m.soll_gesamt_cent)}
                                        </td>
                                        <td className="py-2 px-3 text-right text-xs font-medium text-[var(--accent-text)]">
                                          {formatCent(m.ist_bezahlt_cent)}
                                        </td>
                                        <td
                                          className={`py-2 px-3 text-right text-xs ${
                                            m.monatsdifferenz_cent < 0
                                              ? "text-rose-700 dark:text-rose-400"
                                              : m.monatsdifferenz_cent > 0
                                                ? "text-[var(--accent-text)]"
                                                : "text-[var(--text-muted)]"
                                          }`}
                                        >
                                          {formatCent(m.monatsdifferenz_cent)}
                                        </td>
                                        <td
                                          className={`py-2 px-4 text-right text-xs font-medium ${mMeta.textClass}`}
                                        >
                                          {formatCent(m.laufender_saldo_cent)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : ausgewaehlteGruppe ? (
                    <div className="overflow-x-auto">
                      {(() => {
                        const zeilen = nurAbweichungen
                          ? ausgewaehlteGruppe.monate.filter(
                              (m) => m.monatsdifferenz_cent !== 0,
                            )
                          : ausgewaehlteGruppe.monate;
                        const endMeta = saldoStatusMeta(
                          ausgewaehlteGruppe.endsaldoCent,
                        );
                        return (
                          <table className="w-full text-left text-sm">
                            <thead>
                              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                                <th className="py-2.5 px-4">Monat</th>
                                <th className="py-2.5 px-3">Tage</th>
                                <th className="py-2.5 px-3 text-right">
                                  Soll Kalt
                                </th>
                                <th className="py-2.5 px-3 text-right">
                                  Soll NK
                                </th>
                                <th className="py-2.5 px-3 text-right">
                                  Soll Gesamt
                                </th>
                                <th className="py-2.5 px-3 text-right">
                                  Ist bezahlt
                                </th>
                                <th className="py-2.5 px-3 text-right">
                                  Differenz
                                </th>
                                <th className="py-2.5 px-4 text-right">
                                  Laufender Saldo
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
                              <tr className="bg-[var(--bg-subtle)]/40 text-xs text-[var(--text-secondary)]">
                                <td className="py-2 px-4 font-medium" colSpan={7}>
                                  Übertrag vor {ausgewaehlteGruppe.jahr}
                                </td>
                                <td className="py-2 px-4 text-right font-semibold text-[var(--text-primary)]">
                                  {formatCent(
                                    ausgewaehlteGruppe.uebertragVorjahrCent,
                                  )}
                                </td>
                              </tr>

                              {zeilen.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={8}
                                    className="py-6 px-4 text-center text-xs text-[var(--text-muted)]"
                                  >
                                    Keine Abweichungen in{" "}
                                    {ausgewaehlteGruppe.jahr} — alle Monate
                                    vollständig ausgeglichen.
                                  </td>
                                </tr>
                              ) : (
                                zeilen.map((m) => {
                                  const mMeta = saldoStatusMeta(
                                    m.laufender_saldo_cent,
                                  );
                                  return (
                                    <tr
                                      key={m.monat}
                                      className="hover:bg-[var(--bg-subtle)]"
                                    >
                                      <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">
                                        <div className="flex items-center gap-2">
                                          <span>{m.bezeichnung}</span>
                                          {m.ist_teilmonat && (
                                            <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/60 dark:text-sky-300">
                                              Teilmonat
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)]">
                                        {m.aktive_tage} / {m.tage_im_monat}
                                      </td>
                                      <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                                        {formatCent(m.soll_kaltmiete_cent)}
                                      </td>
                                      <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                                        {formatCent(m.soll_nk_cent)}
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-semibold text-[var(--text-primary)]">
                                        {formatCent(m.soll_gesamt_cent)}
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-medium text-[var(--accent-text)]">
                                        {formatCent(m.ist_bezahlt_cent)}
                                      </td>
                                      <td
                                        className={`py-2.5 px-3 text-right font-medium ${
                                          m.monatsdifferenz_cent < 0
                                            ? "text-rose-700 dark:text-rose-400"
                                            : m.monatsdifferenz_cent > 0
                                              ? "text-[var(--accent-text)]"
                                              : "text-[var(--text-muted)]"
                                        }`}
                                      >
                                        {formatCent(m.monatsdifferenz_cent)}
                                      </td>
                                      <td className="py-2.5 px-4 text-right">
                                        <span
                                          className={`font-semibold ${mMeta.textClass}`}
                                        >
                                          {formatCent(m.laufender_saldo_cent)}
                                        </span>
                                        <span className="ml-2 text-xs text-[var(--text-muted)]">
                                          ({mMeta.label})
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })
                              )}

                              <tr className="bg-[var(--bg-subtle)]/70 font-semibold text-[var(--text-primary)]">
                                <td className="py-2.5 px-4" colSpan={2}>
                                  Jahressumme {ausgewaehlteGruppe.jahr}
                                </td>
                                <td className="py-2.5 px-3 text-right">
                                  {formatCent(ausgewaehlteGruppe.sollKaltCent)}
                                </td>
                                <td className="py-2.5 px-3 text-right">
                                  {formatCent(ausgewaehlteGruppe.sollNkCent)}
                                </td>
                                <td className="py-2.5 px-3 text-right">
                                  {formatCent(
                                    ausgewaehlteGruppe.sollGesamtCent,
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right text-[var(--accent-text)]">
                                  {formatCent(
                                    ausgewaehlteGruppe.istBezahltCent,
                                  )}
                                </td>
                                <td
                                  className={`py-2.5 px-3 text-right ${
                                    ausgewaehlteGruppe.differenzCent < 0
                                      ? "text-rose-700 dark:text-rose-400"
                                      : ausgewaehlteGruppe.differenzCent > 0
                                        ? "text-[var(--accent-text)]"
                                        : "text-[var(--text-muted)]"
                                  }`}
                                >
                                  {formatCent(ausgewaehlteGruppe.differenzCent)}
                                </td>
                                <td
                                  className={`py-2.5 px-4 text-right ${endMeta.textClass}`}
                                >
                                  {formatCent(ausgewaehlteGruppe.endsaldoCent)}
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        );
                      })()}
                    </div>
                  ) : null}
                </div>
              </section>

              {/* Kaution & Vorjahres-NK kompakt */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="section-heading">
                      Kaution (getrennt vom Mietkonto)
                    </h3>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                        uebersicht.kaution_offen_cent <= 0
                          ? "bg-[var(--accent-soft)] text-[var(--accent-text)] border-transparent"
                          : "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900/60"
                      }`}
                    >
                      {uebersicht.kaution_offen_cent <= 0
                        ? "Vollständig"
                        : "Teilweise offen"}
                    </span>
                  </div>

                  <div className="surface-panel p-4">
                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm tabular-nums">
                      <div>
                        <dt className="text-xs text-[var(--text-secondary)]">
                          Soll
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                          {formatCent(uebersicht.kaution_soll_cent)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--text-secondary)]">
                          Vor Stichtag
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                          {formatCent(uebersicht.kaution_vor_stichtag_cent)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--text-secondary)]">
                          Buchungen
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                          {formatCent(uebersicht.kaution_buchungen_cent)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--text-secondary)]">
                          Noch offen
                        </dt>
                        <dd
                          className={`mt-0.5 font-bold ${
                            uebersicht.kaution_offen_cent > 0
                              ? "text-amber-700 dark:text-amber-300"
                              : "text-[var(--accent-text)]"
                          }`}
                        >
                          {formatCent(
                            Math.max(0, uebersicht.kaution_offen_cent),
                          )}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </section>

                <section className="space-y-2.5">
                  <h3 className="section-heading">
                    Nachzahlungen / Erstattungen Vorjahres-NK
                  </h3>

                  <div className="surface-panel overflow-hidden">
                    {uebersicht.nk_vorjahr_buchungen.length === 0 ? (
                      <div className="px-4 py-4 text-xs text-[var(--text-muted)]">
                        Keine Vorjahres-NK-Buchungen zu diesem Vertrag
                        vorhanden.
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--border-hairline)] max-h-48 overflow-y-auto">
                        {uebersicht.nk_vorjahr_buchungen.map((b) => (
                          <div
                            key={b.id}
                            className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-[var(--text-primary)] truncate">
                                {b.beschreibung ??
                                  b.verwendungszweck ??
                                  "NK-Abrechnung Vorjahr"}
                              </div>
                              <div className="text-xs text-[var(--text-secondary)]">
                                {b.zahlungsdatum
                                  ? `Gezahlt am ${formatDatum(b.zahlungsdatum)}`
                                  : "Noch offen"}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`font-semibold tabular-nums ${
                                  b.betrag_brutto_cent >= 0
                                    ? "text-[var(--accent-text)]"
                                    : "text-rose-700 dark:text-rose-400"
                                }`}
                              >
                                {formatCent(b.betrag_brutto_cent)}
                              </span>
                              {b.zahlungsstatus === "offen" && (
                                <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              </div>
            </div>
          ) : null}
        </div>
      )}

      <ZahlungserinnerungModal
        open={erinnerungOpen}
        mietkonto={uebersicht}
        onClose={() => setErinnerungOpen(false)}
        onOpenSettings={onOpenSettings}
      />
    </div>
  );
}
