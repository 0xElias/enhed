import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Mail, QrCode, Upload } from "lucide-react";
import type {
  AppSeite,
  BankumsatzMitVorschlag,
  BelegeImportTab,
  Buchung,
  DarlehenBerechnung,
  Einheit,
  MietkontoUebersicht,
  Objekt,
  Vertrag,
} from "../types/domain";
import {
  bankumsaetze_mit_vorschlaegen,
  buchungen_liste,
  einheiten_liste,
  finanzierungen_uebersicht,
  mietkonto_berechnen,
  objekte_liste,
  vertraege_liste,
} from "../lib/tauri";
import {
  formatCent,
  formatDatum,
  formatWohnflaeche,
  getHeuteIso,
} from "../lib/format";
import { addDaysIso, diffDaysInclusive } from "../lib/belegung";
import { getKostenartLabel } from "../lib/kostenarten";
import { ermittleBankAktualitaet } from "../lib/bankStatus";
import { ermittleAuslaufendeVertraege } from "../lib/vertragsStatus";
import { GiroCodeModal } from "./GiroCodeModal";
import { ZahlungserinnerungModal } from "./ZahlungserinnerungModal";

interface DashboardViewProps {
  onNavigate: (seite: AppSeite, tab?: BelegeImportTab) => void;
  onOpenMietkonto?: (vertragId: number) => void;
  onOpenVertrag?: (vertragId: number) => void;
}

interface MonatsFluss {
  ym: string;
  label: string;
  fullLabel: string;
  einnahmenCent: number;
  ausgabenCent: number;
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
  let month = (Number(mStr) || new Date().getMonth() + 1) - 1;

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
  onOpenVertrag,
}: DashboardViewProps) {
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [vertraege, setVertraege] = useState<Vertrag[]>([]);
  const [alleBuchungen, setAlleBuchungen] = useState<Buchung[]>([]);
  const [offeneRechnungen, setOffeneRechnungen] = useState<Buchung[]>([]);
  const [mietkonten, setMietkonten] = useState<MietkontoUebersicht[]>([]);
  const [alleUmsaetze, setAlleUmsaetze] = useState<BankumsatzMitVorschlag[]>([]);
  const [darlehenListe, setDarlehenListe] = useState<DarlehenBerechnung[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [flussModus, setFlussModus] = useState<"jahr" | "6m">("jahr");
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const chartBoxRef = useRef<HTMLDivElement | null>(null);

  const [giroBuchung, setGiroBuchung] = useState<Buchung | null>(null);
  const [erinnerungKonto, setErinnerungKonto] =
    useState<MietkontoUebersicht | null>(null);
  const [alleAktionenZeigen, setAlleAktionenZeigen] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const heuteIso = useMemo(() => getHeuteIso(), []);

  useEffect(() => {
    void allesLaden();
  }, []);

  async function allesLaden() {
    const seq = ++loadSeqRef.current;
    setLaedt(true);
    setFehler(null);
    try {
      const [objs, einhs, verts, buchList, offeneBuch, umsaetze, finanz] =
        await Promise.all([
          objekte_liste(),
          einheiten_liste(),
          vertraege_liste(),
          buchungen_liste({ zahlungsstatus: "bezahlt" }),
          buchungen_liste({ zahlungsstatus: "offen", buchungsart: "ausgabe" }),
          bankumsaetze_mit_vorschlaegen(null),
          finanzierungen_uebersicht(getHeuteIso(), null).catch(() => null),
        ]);
      if (seq !== loadSeqRef.current) return;

      const heute = getHeuteIso();
      const laufende = verts.filter(
        (v) => !v.vertragsende || v.vertragsende >= heute,
      );
      const konten = await Promise.all(
        laufende.map((v) => mietkonto_berechnen(v.id)),
      );
      if (seq !== loadSeqRef.current) return;

      setObjekte(objs);
      setEinheiten(einhs);
      setVertraege(verts);
      setAlleBuchungen(buchList);
      setOffeneRechnungen(offeneBuch);
      setAlleUmsaetze(umsaetze);
      setMietkonten(konten);
      setDarlehenListe(finanz?.darlehen ?? []);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setFehler(
        err instanceof Error
          ? err.message
          : "Übersicht konnte nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLaedt(false);
      }
    }
  }

  const aktuellesJahr = useMemo(
    () => Number(heuteIso.slice(0, 4)) || new Date().getFullYear(),
    [heuteIso],
  );

  const monatsFluss = useMemo(() => {
    const monate =
      flussModus === "jahr"
        ? buildYearMonths(aktuellesJahr)
        : buildLastMonths(6, heuteIso);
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
  }, [alleBuchungen, flussModus, aktuellesJahr, heuteIso]);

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

  const bankStatus = useMemo(
    () => ermittleBankAktualitaet(alleUmsaetze, alleBuchungen, heuteIso),
    [alleUmsaetze, alleBuchungen, heuteIso],
  );

  const offeneUmsaetze = useMemo(
    () => alleUmsaetze.filter((u) => u.bankumsatz.status === "offen"),
    [alleUmsaetze],
  );

  const rueckstaende = useMemo(
    () => mietkonten.filter((m) => m.aktueller_saldo_cent < 0),
    [mietkonten],
  );

  const auslaufendeVertraege = useMemo(
    () => ermittleAuslaufendeVertraege(vertraege, einheiten, objekte, heuteIso),
    [vertraege, einheiten, objekte, heuteIso],
  );

  const nachmieterGesucht = useMemo(
    () =>
      auslaufendeVertraege.filter((v) => v.status === "nachmieter_gesucht"),
    [auslaufendeVertraege],
  );

  const offeneKautionen = useMemo(
    () => mietkonten.filter((m) => m.kaution_offen_cent > 0),
    [mietkonten],
  );

  const aktiveMietkonten = useMemo(() => {
    return mietkonten
      .filter((m) => m.vertrag.vertragsbeginn <= heuteIso)
      .sort((a, b) => {
        const sa = a.aktueller_saldo_cent;
        const sb = b.aktueller_saldo_cent;
        const ga = sa < 0 ? 0 : sa > 0 ? 1 : 2;
        const gb = sb < 0 ? 0 : sb > 0 ? 1 : 2;
        if (ga !== gb) return ga - gb;
        if (ga === 0) return sa - sb; // höchster Rückstand zuerst
        if (ga === 1) return sb - sa; // höchstes Guthaben zuerst
        return a.vertrag.mietername.localeCompare(b.vertrag.mietername, "de");
      });
  }, [mietkonten, heuteIso]);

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

  // Wenn Bankdaten nicht aktuell sind, keine irreführenden Mietrückstands-Mahnungen zählen/anzeigen
  const angezeigteRueckstaende = useMemo(
    () =>
      bankStatus.istAktuell
        ? [...rueckstaende].sort(
            (a, b) => a.aktueller_saldo_cent - b.aktueller_saldo_cent,
          )
        : [],
    [bankStatus.istAktuell, rueckstaende],
  );

  const auslaufendeZinsbindungen = useMemo(() => {
    const grenzIso = addDaysIso(heuteIso, 366);
    return darlehenListe
      .filter((c) => {
        const zb = c.darlehen.zinsbindung_ende;
        return (
          c.darlehen.status === "aktiv" &&
          Boolean(zb) &&
          zb! >= heuteIso &&
          zb! <= grenzIso
        );
      })
      .map((c) => ({
        calc: c,
        restTage: Math.max(
          0,
          diffDaysInclusive(heuteIso, c.darlehen.zinsbindung_ende!) - 1,
        ),
      }))
      .sort((a, b) => a.restTage - b.restTage);
  }, [darlehenListe, heuteIso]);

  type HandlungsItem =
    | { kind: "bank_veraltet"; key: string }
    | { kind: "rueckstand"; key: string; mk: MietkontoUebersicht }
    | { kind: "rechnung"; key: string; buchung: Buchung }
    | { kind: "nachmieter"; key: string; info: (typeof nachmieterGesucht)[number] }
    | { kind: "zinsbindung"; key: string; calc: DarlehenBerechnung; restTage: number }
    | { kind: "kaution"; key: string; mk: MietkontoUebersicht }
    | { kind: "bank_offen"; key: string };

  const handlungsListe = useMemo<HandlungsItem[]>(() => {
    const items: HandlungsItem[] = [];
    if (!bankStatus.istAktuell) {
      items.push({ kind: "bank_veraltet", key: "bank-veraltet" });
    }
    for (const mk of angezeigteRueckstaende) {
      items.push({ kind: "rueckstand", key: `rueck-${mk.vertrag.id}`, mk });
    }
    for (const b of offeneRechnungen) {
      items.push({ kind: "rechnung", key: `rech-${b.id}`, buchung: b });
    }
    for (const info of nachmieterGesucht) {
      items.push({ kind: "nachmieter", key: `ausl-${info.vertrag.id}`, info });
    }
    for (const zb of auslaufendeZinsbindungen) {
      items.push({
        kind: "zinsbindung",
        key: `zinsb-${zb.calc.darlehen.id}`,
        calc: zb.calc,
        restTage: zb.restTage,
      });
    }
    for (const mk of offeneKautionen) {
      items.push({ kind: "kaution", key: `kaut-${mk.vertrag.id}`, mk });
    }
    if (offeneUmsaetze.length > 0) {
      items.push({ kind: "bank_offen", key: "bank-offen" });
    }
    return items;
  }, [
    bankStatus.istAktuell,
    angezeigteRueckstaende,
    offeneRechnungen,
    nachmieterGesucht,
    auslaufendeZinsbindungen,
    offeneKautionen,
    offeneUmsaetze.length,
  ]);

  const offeneAktionenCount = handlungsListe.length;

  const ausgeglicheneKontenCount = useMemo(
    () =>
      aktiveMietkonten.filter((m) => m.aktueller_saldo_cent >= 0).length,
    [aktiveMietkonten],
  );

  const vermietbareFlaeche = flaechen.vermietet + flaechen.leerstand;
  const auslastungProzent =
    vermietbareFlaeche > 0
      ? Math.round((flaechen.vermietet * 100) / vermietbareFlaeche)
      : 0;

  const sichtbareHandlungen = useMemo(() => {
    if (alleAktionenZeigen || handlungsListe.length <= 7) {
      return handlungsListe;
    }
    return handlungsListe.slice(0, 7);
  }, [handlungsListe, alleAktionenZeigen]);

  const aktiverMonat =
    monatsFluss.find((m) => m.ym === hoveredMonth) ?? null;

  function updateChartPointer(ym: string, clientX: number, clientY: number) {
    setHoveredMonth(ym);
    const box = chartBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const rawX = clientX - rect.left;
    const rawY = clientY - rect.top;
    const clampedX = Math.max(120, Math.min(rawX, rect.width - 120));
    const clampedY = Math.max(6, rawY - 62);
    setTooltipPos({ x: clampedX, y: clampedY });
  }

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Übersicht
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Zahlungsfluss, Bestand und offener Handlungsbedarf im Überblick.
          </p>
        </div>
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
        <div className="surface-panel p-8 text-sm text-[var(--text-secondary)]">
          Aktualisiere Bestandsdaten…
        </div>
      ) : istLeer ? (
        <section className="surface-panel p-8 space-y-5">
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
          {/* Schlanke, freistehende Kennzahlenzeile ohne Kästen */}
          <div className="flex flex-wrap items-center gap-x-8 gap-y-2 border-b border-[var(--border-hairline)] pb-3.5 text-xs">
            <div className="flex items-baseline gap-2">
              <span className="text-[var(--text-muted)]">
                {flussModus === "jahr"
                  ? `Cashflow ${aktuellesJahr}`
                  : "Cashflow 6 Mon."}
              </span>
              <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                {formatCent(flussSummen.saldo)}
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-[var(--text-muted)]">Offene Aufgaben</span>
              <span
                className={`text-sm font-semibold tabular-nums ${
                  offeneAktionenCount === 0
                    ? "text-[var(--accent-text)]"
                    : "text-[var(--text-primary)]"
                }`}
              >
                {offeneAktionenCount}
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-[var(--text-muted)]">Mietkonten</span>
              <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                {ausgeglicheneKontenCount} / {aktiveMietkonten.length}{" "}
                ausgeglichen
              </span>
              {bankStatus.istAktuell && angezeigteRueckstaende.length > 0 && (
                <span className="font-medium tabular-nums text-rose-700 dark:text-rose-400">
                  · {angezeigteRueckstaende.length}{" "}
                  {angezeigteRueckstaende.length === 1
                    ? "Rückstand"
                    : "Rückstände"}
                </span>
              )}
              {!bankStatus.istAktuell && (
                <span className="text-[var(--text-muted)]">
                  · Bankdaten veraltet
                </span>
              )}
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-[var(--text-muted)]">Auslastung</span>
              <span className="text-sm font-semibold tabular-nums text-[var(--accent-text)]">
                {vermietbareFlaeche > 0 ? `${auslastungProzent} % vermietet` : "—"}
              </span>
            </div>
          </div>

          {/* Entschlacktes 2-Spalten-Layout: links Zahlungsfluss + Bestand, rechts Handlungsbedarf */}
          <div className="grid gap-6 lg:grid-cols-12 items-start">
            {/* Linke Spalte: Zahlungsfluss & Bestand */}
            <div className="lg:col-span-7 space-y-6 min-w-0">
              {/* Zahlungsfluss */}
              <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h2 className="section-heading">Zahlungsfluss</h2>
                  <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setFlussModus("jahr")}
                      className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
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
                      className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                        flussModus === "6m"
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      6 Mon.
                    </button>
                  </div>
                </div>
              </div>

              <div className="surface-panel p-5 flex flex-col justify-between gap-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-secondary)]">
                      {flussModus === "jahr"
                        ? `Jahr ${aktuellesJahr}`
                        : "Letzte 6 Monate"}
                    </div>
                    <div className="mt-1 text-3xl font-bold tracking-[-0.03em] tabular-nums text-[var(--text-primary)]">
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

                {/* SVG Säulendiagramm mit lückenloser Trefferfläche & schwebendem Tooltip */}
                <div
                  ref={chartBoxRef}
                  className="relative h-44 w-full"
                  onMouseLeave={() => {
                    setHoveredMonth(null);
                    setTooltipPos(null);
                  }}
                >
                  <svg
                    viewBox="0 0 600 160"
                    className="h-full w-full overflow-visible"
                    role="img"
                    aria-label="Zahlungsfluss"
                  >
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
                          onMouseEnter={(e) =>
                            updateChartPointer(m.ym, e.clientX, e.clientY)
                          }
                          onMouseMove={(e) =>
                            updateChartPointer(m.ym, e.clientX, e.clientY)
                          }
                          className="cursor-pointer"
                        >
                          {/* Lückenlose unsichtbare Trefferfläche je Spalte */}
                          <rect
                            x={idx * groupW}
                            y={0}
                            width={groupW}
                            height={160}
                            fill="transparent"
                          />
                          {/* Sichtbares Highlight eingerückt */}
                          <rect
                            x={idx * groupW + 3}
                            y={8}
                            width={groupW - 6}
                            height={146}
                            rx={8}
                            fill={active ? "var(--bg-subtle)" : "transparent"}
                            pointerEvents="none"
                          />
                          <rect
                            x={baseX}
                            y={130 - hEin}
                            width={barW}
                            height={hEin}
                            rx={4}
                            fill="var(--chart-income)"
                            opacity={m.einnahmenCent > 0 ? 1 : 0.22}
                            pointerEvents="none"
                          />
                          <rect
                            x={baseX + barW + gap}
                            y={130 - hAus}
                            width={barW}
                            height={hAus}
                            rx={4}
                            fill="var(--chart-expense)"
                            opacity={m.ausgabenCent > 0 ? 1 : 0.22}
                            pointerEvents="none"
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
                            pointerEvents="none"
                          >
                            {m.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>

                  {aktiverMonat && tooltipPos && (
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
                        {aktiverMonat.fullLabel}
                      </div>
                      <div className="mt-0.5 text-[var(--text-secondary)]">
                        <span className="text-[var(--accent-text)]">
                          +{formatCent(aktiverMonat.einnahmenCent)}
                        </span>{" "}
                        · -{formatCent(aktiverMonat.ausgabenCent)} · Saldo{" "}
                        <strong className="text-[var(--text-primary)]">
                          {formatCent(
                            aktiverMonat.einnahmenCent -
                              aktiverMonat.ausgabenCent,
                          )}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>

                {/* Ruhige, statische Fußzeile ohne Text-Springen */}
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>Bezahlte Buchungen ohne Kautionen</span>
                  <span className="tabular-nums">
                    {bankStatus.datenStandIso
                      ? `Bankdaten Stand ${formatDatum(bankStatus.datenStandIso)}`
                      : "Noch kein Bank-Import"}
                  </span>
                </div>
              </div>
            </section>

              {/* Bestand & Auslastung */}
              <section className="space-y-3">
                <h2 className="section-heading">Bestand &amp; Auslastung</h2>

                <div className="surface-panel overflow-hidden">
                  {flaechen.gesamt > 0 && (
                    <div className="border-b border-[var(--border-hairline)] px-4 py-3 space-y-2">
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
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
                            Eigengenutzt{" "}
                            {formatWohnflaeche(flaechen.eigengenutzt)}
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
                        const leerstand = objEinheiten.filter(
                          (e) => e.nutzungsart === "leerstand",
                        ).length;
                        return (
                          <div
                            key={obj.id}
                            className="flex items-center justify-between gap-3 px-4 py-2.5"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                                {obj.bezeichnung}
                              </div>
                              <div className="truncate text-xs text-[var(--text-secondary)]">
                                {[obj.strasse, `${obj.plz} ${obj.ort}`.trim()]
                                  .filter(Boolean)
                                  .join(", ")}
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
                                {leerstand > 0
                                  ? ` · ${leerstand} Leerstand`
                                  : ""}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            </div>

            {/* Rechte Spalte: Handlungsbedarf als zentrale Aufgabenliste */}
            <div className="lg:col-span-5 min-w-0">
              {/* Handlungsbedarf */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="section-heading">Handlungsbedarf</h2>
                  {offeneAktionenCount > 0 && (
                    <span className="rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-2.5 py-0.5 text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                      {offeneAktionenCount} offen
                    </span>
                  )}
                </div>

                <div className="surface-panel overflow-hidden">
                  {offeneAktionenCount === 0 ? (
                    <div className="flex flex-col items-center justify-center p-8 text-center">
                      <CheckCircle2 className="h-7 w-7 text-[var(--accent-text)] mb-2" />
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        Alles aktuell – kein Handlungsbedarf
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-secondary)]">
                        Alle Bankdaten, Mietkonten, Rechnungen, Verträge und
                        Kautionen sind auf dem aktuellen Stand.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="divide-y divide-[var(--border-hairline)]">
                        {sichtbareHandlungen.map((item) => {
                          if (item.kind === "bank_veraltet") {
                            return (
                              <div
                                key={item.key}
                                className="flex items-center justify-between gap-3 px-4 py-3.5 bg-[var(--bg-subtle)]/55"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="shrink-0 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                      Bankdaten aktualisieren
                                    </span>
                                  </div>
                                  <p className="mt-1 text-xs text-[var(--text-secondary)] leading-relaxed">
                                    {bankStatus.hinweis} Zahlungserinnerungen werden
                                    erst nach aktuellem Import empfohlen.
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onNavigate("belege_import", "bankimport")
                                  }
                                  className="btn-secondary px-2.5 py-1.5 text-xs shrink-0"
                                >
                                  <Upload className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                                  CSV importieren
                                </button>
                              </div>
                            );
                          }
                          if (item.kind === "rechnung") {
                            const b = item.buchung;
                            return (
                              <div
                                key={item.key}
                                className="flex items-center justify-between gap-3 px-4 py-3"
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
                                    {b.verwendungszweck
                                      ? ` · ${b.verwendungszweck}`
                                      : ""}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2.5 shrink-0">
                                  <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                                    {formatCent(Math.abs(b.betrag_brutto_cent))}
                                  </span>
                                  {b.empfaenger_iban && (
                                    <button
                                      type="button"
                                      onClick={() => setGiroBuchung(b)}
                                      className="btn-secondary px-2.5 py-1.5 text-xs"
                                    >
                                      <QrCode className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                                      GiroCode
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          }
                          if (item.kind === "rueckstand") {
                            const mk = item.mk;
                            return (
                              <div
                                key={item.key}
                                className="flex items-center justify-between gap-3 px-4 py-3"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenMietkonto
                                      ? onOpenMietkonto(mk.vertrag.id)
                                      : onNavigate("mietkonto")
                                  }
                                  className="min-w-0 flex-1 text-left hover:opacity-85 transition-opacity"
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
                            );
                          }
                          if (item.kind === "nachmieter") {
                            const info = item.info;
                            return (
                              <div
                                key={item.key}
                                className="flex items-center justify-between gap-3 px-4 py-3"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="shrink-0 whitespace-nowrap rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                      Nachmieter gesucht
                                    </span>
                                    <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                                      {info.objekt.bezeichnung} ·{" "}
                                      {info.einheit.bezeichnung}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 truncate text-xs text-[var(--text-secondary)] tabular-nums">
                                    {info.vertrag.mietername} endet am{" "}
                                    {formatDatum(info.vertrag.vertragsende)} (in{" "}
                                    {info.restTage}{" "}
                                    {info.restTage === 1 ? "Tag" : "Tagen"})
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenVertrag
                                      ? onOpenVertrag(info.vertrag.id)
                                      : onNavigate("vertraege")
                                  }
                                  className="btn-secondary px-2.5 py-1.5 text-xs shrink-0"
                                >
                                  Prüfen
                                </button>
                              </div>
                            );
                          }
                          if (item.kind === "zinsbindung") {
                            const d = item.calc.darlehen;
                            return (
                              <div
                                key={item.key}
                                className="flex items-center justify-between gap-3 px-4 py-3"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="shrink-0 whitespace-nowrap rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                      Zinsbindung endet
                                    </span>
                                    <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                                      {d.bezeichnung}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 truncate text-xs text-[var(--text-secondary)] tabular-nums">
                                    {d.bank} · endet am{" "}
                                    {formatDatum(d.zinsbindung_ende)} (in{" "}
                                    {item.restTage}{" "}
                                    {item.restTage === 1 ? "Tag" : "Tagen"})
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onNavigate("finanzierungen")}
                                  className="btn-secondary px-2.5 py-1.5 text-xs shrink-0"
                                >
                                  Prüfen
                                </button>
                              </div>
                            );
                          }
                          if (item.kind === "kaution") {
                            const mk = item.mk;
                            return (
                              <button
                                key={item.key}
                                type="button"
                                onClick={() =>
                                  onOpenMietkonto
                                    ? onOpenMietkonto(mk.vertrag.id)
                                    : onNavigate("mietkonto")
                                }
                                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--bg-subtle)] transition-colors"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="shrink-0 whitespace-nowrap rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                      Kaution offen
                                    </span>
                                    <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                                      {mk.vertrag.mietername}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                                    {mk.objekt_bezeichnung} ·{" "}
                                    {mk.einheit_bezeichnung}
                                  </div>
                                </div>
                                <span className="shrink-0 text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                                  {formatCent(mk.kaution_offen_cent)}
                                </span>
                              </button>
                            );
                          }
                          return (
                            <button
                              key={item.key}
                              type="button"
                              onClick={() =>
                                onNavigate("belege_import", "bankimport")
                              }
                              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--bg-subtle)] transition-colors"
                            >
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-[var(--text-primary)]">
                                  {offeneUmsaetze.length}{" "}
                                  {offeneUmsaetze.length === 1
                                    ? "offener Bankumsatz"
                                    : "offene Bankumsätze"}
                                </div>
                                <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                                  Unter Belege &amp; Import (Bank-CSV) zuordnen
                                </div>
                              </div>
                              <span className="btn-secondary px-2.5 py-1.5 text-xs shrink-0">
                                Zuordnen
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {handlungsListe.length > 7 && (
                        <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 px-4 py-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setAlleAktionenZeigen((prev) => !prev)
                            }
                            className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                          >
                            {alleAktionenZeigen
                              ? "Weniger anzeigen"
                              : `Alle ${handlungsListe.length} Einträge anzeigen`}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>
            </div>
          </div>
        </>
      )}

      {/* GiroCode-Modal für offene Rechnungen */}
      {giroBuchung && (
        <GiroCodeModal
          buchung={giroBuchung}
          onClose={() => setGiroBuchung(null)}
          onBezahlt={() => {
            void allesLaden();
          }}
        />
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
