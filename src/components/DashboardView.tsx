import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, Mail, QrCode, X } from "lucide-react";
import type {
  AppSeite,
  BankumsatzMitVorschlag,
  BelegeImportTab,
  Buchung,
  Einheit,
  GiroCodeErgebnis,
  MietkontoUebersicht,
  Objekt,
} from "../types/domain";
import {
  bankumsaetze_mit_vorschlaegen,
  buchung_als_bezahlt_markieren,
  buchungen_liste,
  einheiten_liste,
  girocode_erzeugen,
  mietkonto_berechnen,
  objekte_liste,
  vertraege_liste,
} from "../lib/tauri";
import {
  formatCent,
  formatDatum,
  formatIban,
  formatWohnflaeche,
  getHeuteIso,
} from "../lib/format";
import { getKostenartLabel } from "../lib/kostenarten";
import { ZahlungserinnerungModal } from "./ZahlungserinnerungModal";

interface DashboardViewProps {
  onNavigate: (seite: AppSeite, tab?: BelegeImportTab) => void;
  onOpenMietkonto?: (vertragId: number) => void;
}

interface MonatsFluss {
  ym: string;
  label: string;
  fullLabel: string;
  einnahmenCent: number;
  ausgabenCent: number; // positiv in Cent als Betragshöhe
}

const MONAT_KURZ = [
  "Jan",
  "Feb",
  "Mär",
  "Apr",
  "Mai",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Okt",
  "Nov",
  "Dez",
];

function buildYearMonths(year: number): MonatsFluss[] {
  return MONAT_KURZ.map((label, idx) => {
    const mm = String(idx + 1).padStart(2, "0");
    return {
      ym: `${year}-${mm}`,
      label,
      fullLabel: `${label} ${year}`,
      einnahmenCent: 0,
      ausgabenCent: 0,
    };
  });
}

function buildLastMonths(count: number, heuteIso: string): MonatsFluss[] {
  const [yStr, mStr] = heuteIso.split("-");
  let year = Number(yStr) || new Date().getFullYear();
  let month = (Number(mStr) || new Date().getMonth() + 1) - 1; // 0-indexed

  const list: MonatsFluss[] = [];
  for (let i = 0; i < count; i++) {
    const mm = String(month + 1).padStart(2, "0");
    list.unshift({
      ym: `${year}-${mm}`,
      label: MONAT_KURZ[month],
      fullLabel: `${MONAT_KURZ[month]} ${year}`,
      einnahmenCent: 0,
      ausgabenCent: 0,
    });
    month -= 1;
    if (month < 0) {
      month = 11;
      year -= 1;
    }
  }
  return list;
}

function getCurrentMonthTitle(): string {
  try {
    return new Intl.DateTimeFormat("de-DE", {
      month: "long",
      year: "numeric",
    }).format(new Date());
  } catch {
    return getHeuteIso().slice(0, 7);
  }
}

export function DashboardView({
  onNavigate,
  onOpenMietkonto,
}: DashboardViewProps) {
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [alleBuchungen, setAlleBuchungen] = useState<Buchung[]>([]);
  const [offeneRechnungen, setOffeneRechnungen] = useState<Buchung[]>([]);
  const [mietkonten, setMietkonten] = useState<MietkontoUebersicht[]>([]);
  const [offeneUmsaetze, setOffeneUmsaetze] = useState<BankumsatzMitVorschlag[]>(
    [],
  );
  const [laedt, setLaedt] = useState(true);
  const [flussModus, setFlussModus] = useState<"jahr" | "6m">("jahr");
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);
  const [giroModal, setGiroModal] = useState<{
    buchung: Buchung;
    code: GiroCodeErgebnis;
  } | null>(null);
  const [zahlungsdatum, setZahlungsdatum] = useState(getHeuteIso());
  const [erinnerungKonto, setErinnerungKonto] =
    useState<MietkontoUebersicht | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    void allesLaden();
  }, []);

  async function allesLaden() {
    setLaedt(true);
    setFehler(null);
    try {
      const [objs, einhs, verts, buchList, offeneBuch, umsaetze] =
        await Promise.all([
          objekte_liste(),
          einheiten_liste(),
          vertraege_liste(),
          buchungen_liste({ zahlungsstatus: "bezahlt" }),
          buchungen_liste({ zahlungsstatus: "offen", buchungsart: "ausgabe" }),
          bankumsaetze_mit_vorschlaegen("offen"),
        ]);
      setObjekte(objs);
      setEinheiten(einhs);
      setAlleBuchungen(buchList);
      setOffeneRechnungen(offeneBuch);
      setOffeneUmsaetze(umsaetze);

      const heute = getHeuteIso();
      const laufende = verts.filter(
        (v) => !v.vertragsende || v.vertragsende >= heute,
      );
      const konten = await Promise.all(
        laufende.map((v) => mietkonto_berechnen(v.id)),
      );
      setMietkonten(konten);
    } catch (err) {
      setFehler(
        err instanceof Error
          ? err.message
          : "Übersicht konnte nicht geladen werden.",
      );
    } finally {
      setLaedt(false);
    }
  }

  async function handleGiroCodeOeffnen(buchung: Buchung) {
    setFehler(null);
    try {
      const code = await girocode_erzeugen(buchung.id);
      setZahlungsdatum(getHeuteIso());
      setGiroModal({ buchung, code });
    } catch (err) {
      setFehler(
        err instanceof Error
          ? err.message
          : "GiroCode konnte nicht erzeugt werden.",
      );
    }
  }

  async function handleAlsBezahlt() {
    if (!giroModal) return;
    await buchung_als_bezahlt_markieren(giroModal.buchung.id, zahlungsdatum);
    setGiroModal(null);
    await allesLaden();
  }

  const aktuellesJahr = useMemo(
    () => Number(getHeuteIso().slice(0, 4)) || new Date().getFullYear(),
    [],
  );

  const monatsFluss = useMemo(() => {
    const monate =
      flussModus === "jahr"
        ? buildYearMonths(aktuellesJahr)
        : buildLastMonths(6, getHeuteIso());
    const byYm = new Map(monate.map((m) => [m.ym, m]));
    for (const b of alleBuchungen) {
      if (!b.zahlungsdatum || b.buchungsart === "kaution") continue;
      const ym = b.zahlungsdatum.slice(0, 7);
      const slot = byYm.get(ym);
      if (!slot) continue;
      if (b.betrag_brutto_cent > 0) {
        slot.einnahmenCent += b.betrag_brutto_cent;
      } else if (b.betrag_brutto_cent < 0) {
        slot.ausgabenCent += Math.abs(b.betrag_brutto_cent);
      }
    }
    return monate;
  }, [alleBuchungen, flussModus, aktuellesJahr]);

  const flussSummen = useMemo(() => {
    let einnahmen = 0;
    let ausgaben = 0;
    let maxWert = 0;
    for (const m of monatsFluss) {
      einnahmen += m.einnahmenCent;
      ausgaben += m.ausgabenCent;
      if (m.einnahmenCent > maxWert) maxWert = m.einnahmenCent;
      if (m.ausgabenCent > maxWert) maxWert = m.ausgabenCent;
    }
    return {
      einnahmen,
      ausgaben,
      saldo: einnahmen - ausgaben,
      maxWert,
    };
  }, [monatsFluss]);

  const rueckstaende = useMemo(
    () => mietkonten.filter((m) => m.aktueller_saldo_cent < 0),
    [mietkonten],
  );

  const flaechen = useMemo(() => {
    let vermietet = 0;
    let eigengenutzt = 0;
    let leerstand = 0;
    for (const e of einheiten) {
      if (e.nutzungsart === "vermietet") vermietet += e.wohnflaeche_hundertstel;
      else if (e.nutzungsart === "eigengenutzt")
        eigengenutzt += e.wohnflaeche_hundertstel;
      else leerstand += e.wohnflaeche_hundertstel;
    }
    const gesamt = vermietet + eigengenutzt + leerstand;
    return { vermietet, eigengenutzt, leerstand, gesamt };
  }, [einheiten]);

  const istLeer =
    !laedt &&
    objekte.length === 0 &&
    alleBuchungen.length === 0 &&
    offeneRechnungen.length === 0 &&
    offeneUmsaetze.length === 0;

  const offeneAktionenCount =
    offeneRechnungen.length +
    rueckstaende.length +
    (offeneUmsaetze.length > 0 ? 1 : 0);

  const aktiverMonat =
    monatsFluss.find((m) => m.ym === hoveredMonth) ?? null;

  return (
    <div className="w-full space-y-6">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
          Übersicht
        </h1>
        <span className="text-xs font-medium text-[var(--text-muted)] capitalize">
          {getCurrentMonthTitle()}
        </span>
      </div>

      {fehler && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
          {fehler}
        </div>
      )}

      {laedt ? (
        <div className="card p-8 text-sm text-[var(--text-secondary)]">
          Aktualisiere Bestandsdaten…
        </div>
      ) : istLeer ? (
        <section className="card p-8 space-y-5">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              Bereit für den ersten Bestand
            </h2>
            <p className="max-w-xl text-sm leading-relaxed text-[var(--text-secondary)]">
              Legen Sie Ihr erstes Objekt samt Einheiten und Mietverträgen an
              oder sortieren Sie direkt erste Belege und Bankumsätze unter{" "}
              <span className="font-medium text-[var(--text-primary)]">
                Belege &amp; Import
              </span>{" "}
              ein.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate("objekte")}
              className="btn-primary"
            >
              Erstes Objekt anlegen
            </button>
            <button
              type="button"
              onClick={() => onNavigate("belege_import", "belege")}
              className="btn-secondary"
            >
              Zu Belege &amp; Import
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Oberes Raster: Zahlungsfluss (SVG-Chart) & Handlungsbedarf */}
          <div className="grid gap-5 xl:grid-cols-12">
            {/* Zahlungsfluss */}
            <section className="card p-6 xl:col-span-7 flex flex-col justify-between gap-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Zahlungsfluss ·{" "}
                      {flussModus === "jahr"
                        ? `Jahr ${aktuellesJahr}`
                        : "letzte 6 Monate"}
                    </span>
                    <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setFlussModus("jahr")}
                        className={`rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer ${
                          flussModus === "jahr"
                            ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {aktuellesJahr}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlussModus("6m")}
                        className={`rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer ${
                          flussModus === "6m"
                            ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        6 Mon.
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 text-3xl font-bold tracking-[-0.03em] tabular-nums text-[var(--text-primary)]">
                    {formatCent(flussSummen.saldo)}
                  </div>
                </div>

                <div className="flex items-center gap-5 text-xs tabular-nums">
                  <div>
                    <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: "var(--chart-income)" }}
                      />
                      Einnahmen
                    </div>
                    <div className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                      {formatCent(flussSummen.einnahmen)}
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: "var(--chart-expense)" }}
                      />
                      Ausgaben
                    </div>
                    <div className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                      {formatCent(flussSummen.ausgaben)}
                    </div>
                  </div>
                </div>
              </div>

              {/* SVG Säulendiagramm */}
              <div className="space-y-2">
                <div className="h-44 w-full">
                  <svg
                    viewBox="0 0 600 160"
                    className="h-full w-full overflow-visible"
                    role="img"
                    aria-label="Zahlungsfluss"
                  >
                    {/* Dezente horizontale Rasterlinien */}
                    {[30, 80, 130].map((y) => (
                      <line
                        key={y}
                        x1="0"
                        y1={y}
                        x2="600"
                        y2={y}
                        stroke="var(--border-hairline)"
                        strokeWidth="1"
                        strokeDasharray={y === 130 ? undefined : "3 4"}
                      />
                    ))}

                    {monatsFluss.map((m, idx) => {
                      const groupW = 600 / monatsFluss.length;
                      const barW = monatsFluss.length > 6 ? 14 : 22;
                      const gap = monatsFluss.length > 6 ? 4 : 6;
                      const pairW = barW * 2 + gap;
                      const baseX = idx * groupW + (groupW - pairW) / 2;
                      const maxH = 108;
                      const scaleMax =
                        flussSummen.maxWert > 0 ? flussSummen.maxWert : 1;
                      const hEin =
                        m.einnahmenCent > 0
                          ? Math.max(
                              6,
                              Math.round((m.einnahmenCent * maxH) / scaleMax),
                            )
                          : 2;
                      const hAus =
                        m.ausgabenCent > 0
                          ? Math.max(
                              6,
                              Math.round((m.ausgabenCent * maxH) / scaleMax),
                            )
                          : 2;
                      const active = hoveredMonth === m.ym;

                      return (
                        <g
                          key={m.ym}
                          onMouseEnter={() => setHoveredMonth(m.ym)}
                          onMouseLeave={() => setHoveredMonth(null)}
                          className="cursor-pointer"
                        >
                          <rect
                            x={idx * groupW + 3}
                            y={8}
                            width={groupW - 6}
                            height={146}
                            rx={8}
                            fill={
                              active ? "var(--bg-subtle)" : "transparent"
                            }
                          />
                          <rect
                            x={baseX}
                            y={130 - hEin}
                            width={barW}
                            height={hEin}
                            rx={4}
                            fill="var(--chart-income)"
                            opacity={m.einnahmenCent > 0 ? 1 : 0.22}
                          />
                          <rect
                            x={baseX + barW + gap}
                            y={130 - hAus}
                            width={barW}
                            height={hAus}
                            rx={4}
                            fill="var(--chart-expense)"
                            opacity={m.ausgabenCent > 0 ? 1 : 0.22}
                          />
                          <text
                            x={idx * groupW + groupW / 2}
                            y={149}
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight={active ? "600" : "500"}
                            fill={
                              active
                                ? "var(--text-primary)"
                                : "var(--text-muted)"
                            }
                          >
                            {m.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="flex min-h-[20px] items-center justify-between text-xs text-[var(--text-secondary)] tabular-nums">
                  {aktiverMonat ? (
                    <>
                      <span className="font-medium text-[var(--text-primary)]">
                        {aktiverMonat.fullLabel}
                      </span>
                      <span>
                        Einnahmen {formatCent(aktiverMonat.einnahmenCent)} ·
                        Ausgaben {formatCent(aktiverMonat.ausgabenCent)} ·
                        Saldo{" "}
                        {formatCent(
                          aktiverMonat.einnahmenCent -
                            aktiverMonat.ausgabenCent,
                        )}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>Bezahlte Buchungen ohne Kautionen</span>
                      <button
                        type="button"
                        onClick={() => onNavigate("buchungen")}
                        className="inline-flex items-center gap-1 font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                      >
                        Zu Buchungen <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </section>

            {/* Handlungsbedarf */}
            <section className="card overflow-hidden xl:col-span-5 flex flex-col">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Handlungsbedarf
                </h2>
                {offeneAktionenCount > 0 && (
                  <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                    {offeneAktionenCount} offen
                  </span>
                )}
              </div>

              {offeneAktionenCount === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                  <CheckCircle2 className="h-7 w-7 text-[var(--accent-text)] mb-2.5" />
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    Alles aktuell
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    Keine offenen Rechnungen, keine Mietrückstände und keine
                    unzugeordneten Bankumsätze.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] overflow-y-auto">
                  {offeneRechnungen.map((b) => (
                    <div
                      key={`rech-${b.id}`}
                      className="flex items-center justify-between gap-3 px-5 py-3.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="shrink-0 whitespace-nowrap rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            Rechnung offen
                          </span>
                          <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {b.aussteller ?? "Unbekannter Aussteller"}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                          {getKostenartLabel(b.kostenart)}
                          {b.verwendungszweck ? ` · ${b.verwendungszweck}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                          {formatCent(Math.abs(b.betrag_brutto_cent))}
                        </span>
                        {b.empfaenger_iban && (
                          <button
                            type="button"
                            onClick={() => handleGiroCodeOeffnen(b)}
                            className="btn-secondary px-2.5 py-1.5 text-xs"
                          >
                            <QrCode className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                            GiroCode
                          </button>
                        )}
                      </div>
                    </div>
                  ))}

                  {rueckstaende.map((mk) => (
                    <div
                      key={`rueck-${mk.vertrag.id}`}
                      className="flex items-center justify-between gap-3 px-5 py-3.5"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onOpenMietkonto
                            ? onOpenMietkonto(mk.vertrag.id)
                            : onNavigate("mietkonto")
                        }
                        className="min-w-0 flex-1 text-left hover:opacity-85 transition-opacity cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span className="shrink-0 whitespace-nowrap rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                            Mietrückstand
                          </span>
                          <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {mk.vertrag.mietername}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                          {mk.objekt_bezeichnung} · {mk.einheit_bezeichnung}
                        </div>
                      </button>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-sm font-semibold tabular-nums text-rose-700 dark:text-rose-400">
                          {formatCent(mk.aktueller_saldo_cent)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setErinnerungKonto(mk)}
                          className="btn-secondary px-2.5 py-1.5 text-xs"
                        >
                          <Mail className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                          Erinnern
                        </button>
                      </div>
                    </div>
                  ))}

                  {offeneUmsaetze.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onNavigate("belege_import", "bankimport")}
                      className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--text-primary)]">
                          {offeneUmsaetze.length} offene{" "}
                          {offeneUmsaetze.length === 1
                            ? "Bankumsatz"
                            : "Bankumsätze"}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                          Unter Belege &amp; Import (Bank-CSV) zuordnen
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] shrink-0">
                        Zuordnen <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </button>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Unteres Raster: Mietkonten & Bestand */}
          <div className="grid gap-5 xl:grid-cols-12">
            {/* Mietkonten */}
            <section className="card overflow-hidden xl:col-span-7">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Laufende Mietkonten
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate("mietkonto")}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  Alle ansehen <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              {mietkonten.length === 0 ? (
                <div className="p-6 text-sm text-[var(--text-secondary)]">
                  Noch keine laufenden Mietverträge angelegt.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {mietkonten.map((mk) => {
                    const saldo = mk.aktueller_saldo_cent;
                    const statusLabel =
                      saldo < 0
                        ? "Rückstand"
                        : saldo > 0
                          ? "Guthaben"
                          : "Ausgeglichen";
                    const badgeClass =
                      saldo < 0
                        ? "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900/60"
                        : saldo > 0
                          ? "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900/60"
                          : "bg-[var(--accent-soft)] text-[var(--accent-text)] border-transparent";
                    return (
                      <div
                        key={mk.vertrag.id}
                        className="flex items-center justify-between gap-3 px-5 py-3.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {mk.vertrag.mietername}
                          </div>
                          <div className="truncate text-xs text-[var(--text-secondary)] tabular-nums">
                            {mk.objekt_bezeichnung} · {mk.einheit_bezeichnung}{" "}
                            (ab {formatDatum(mk.mietkonto_ab)})
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${badgeClass}`}
                          >
                            {statusLabel}
                          </span>
                          <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                            {formatCent(saldo)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Bestand & Flächenauslastung */}
            <section className="card overflow-hidden xl:col-span-5">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Bestand &amp; Flächenauslastung
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate("objekte")}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  Verwalten <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {flaechen.gesamt > 0 && (
                <div className="border-b border-[var(--border-hairline)] px-5 py-4 space-y-3">
                  <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    {flaechen.vermietet > 0 && (
                      <div
                        style={{
                          width: `${(flaechen.vermietet * 100) / flaechen.gesamt}%`,
                          backgroundColor: "var(--chart-income)",
                        }}
                        title={`Vermietet: ${formatWohnflaeche(flaechen.vermietet)}`}
                      />
                    )}
                    {flaechen.eigengenutzt > 0 && (
                      <div
                        style={{
                          width: `${(flaechen.eigengenutzt * 100) / flaechen.gesamt}%`,
                          backgroundColor: "var(--chart-owner)",
                        }}
                        title={`Eigengenutzt: ${formatWohnflaeche(flaechen.eigengenutzt)}`}
                      />
                    )}
                    {flaechen.leerstand > 0 && (
                      <div
                        style={{
                          width: `${(flaechen.leerstand * 100) / flaechen.gesamt}%`,
                          backgroundColor: "var(--chart-vacant)",
                        }}
                        title={`Leerstand: ${formatWohnflaeche(flaechen.leerstand)}`}
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: "var(--chart-income)" }}
                      />
                      Vermietet {formatWohnflaeche(flaechen.vermietet)}
                    </span>
                    {flaechen.eigengenutzt > 0 && (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="inline-block h-2 w-2 rounded-full"
                          style={{ backgroundColor: "var(--chart-owner)" }}
                        />
                        Eigengenutzt {formatWohnflaeche(flaechen.eigengenutzt)}
                      </span>
                    )}
                    {flaechen.leerstand > 0 && (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="inline-block h-2 w-2 rounded-full"
                          style={{ backgroundColor: "var(--chart-vacant)" }}
                        />
                        Leerstand {formatWohnflaeche(flaechen.leerstand)}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {objekte.length === 0 ? (
                <div className="p-6 text-sm text-[var(--text-secondary)]">
                  Noch keine Objekte angelegt.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {objekte.map((obj) => {
                    const objEinheiten = einheiten.filter(
                      (e) => e.objekt_id === obj.id,
                    );
                    const flaeche = objEinheiten.reduce(
                      (s, e) => s + e.wohnflaeche_hundertstel,
                      0,
                    );
                    const vermietet = objEinheiten.filter(
                      (e) => e.nutzungsart === "vermietet",
                    ).length;
                    const eigengenutzt = objEinheiten.filter(
                      (e) => e.nutzungsart === "eigengenutzt",
                    ).length;
                    return (
                      <div
                        key={obj.id}
                        className="flex items-center justify-between gap-3 px-5 py-3.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {obj.bezeichnung}
                          </div>
                          <div className="truncate text-xs text-[var(--text-secondary)]">
                            {obj.strasse}, {obj.plz} {obj.ort}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                            {formatWohnflaeche(flaeche)}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)]">
                            {vermietet} vermietet
                            {eigengenutzt > 0
                              ? ` · ${eigengenutzt} eigengenutzt`
                              : ""}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {/* Schnelles GiroCode-Modal für offene Rechnungen */}
      {giroModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div className="card w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                GiroCode (EPC-QR) zum Überweisen
              </h3>
              <button
                type="button"
                onClick={() => setGiroModal(null)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex justify-center rounded-xl border border-[var(--border-hairline)] bg-white p-4">
              <div
                className="h-44 w-44 [&>svg]:h-full [&>svg]:w-full"
                dangerouslySetInnerHTML={{ __html: giroModal.code.svg }}
              />
            </div>

            <dl className="space-y-1.5 rounded-xl bg-[var(--bg-subtle)] p-3.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Empfänger</dt>
                <dd className="font-medium text-[var(--text-primary)]">
                  {giroModal.code.empfaenger}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">IBAN</dt>
                <dd className="font-mono text-[var(--text-primary)]">
                  {formatIban(giroModal.code.iban)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Betrag</dt>
                <dd className="font-semibold tabular-nums text-[var(--text-primary)]">
                  {formatCent(giroModal.code.betrag_cent)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">
                  Verwendungszweck
                </dt>
                <dd className="text-right text-[var(--text-primary)]">
                  {giroModal.code.verwendungszweck}
                </dd>
              </div>
            </dl>

            <div className="flex items-end gap-2 pt-1">
              <div className="flex-1">
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Zahlungsdatum
                </label>
                <input
                  type="date"
                  value={zahlungsdatum}
                  onChange={(e) => setZahlungsdatum(e.target.value)}
                  className="input-field"
                />
              </div>
              <button
                type="button"
                onClick={handleAlsBezahlt}
                className="btn-primary shrink-0"
              >
                <CheckCircle2 className="h-4 w-4" />
                Als bezahlt markieren
              </button>
            </div>
          </div>
        </div>
      )}
      <ZahlungserinnerungModal
        open={erinnerungKonto !== null}
        mietkonto={erinnerungKonto}
        onClose={() => setErinnerungKonto(null)}
        onOpenSettings={() => onNavigate("einstellungen")}
      />
    </div>
  );
}
