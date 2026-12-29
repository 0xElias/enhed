import { lazy, Suspense, useState, type ReactNode } from "react";
import { ChevronRight, Mail, QrCode } from "lucide-react";
import type {
  AbschlussTab, AppSeite, BelegeImportTab, Buchung, DashboardDaten,
  DashboardNaechsteZinsbindung, MietkontoUebersicht,
} from "../types/domain";
import {
  bankumsaetze_mit_vorschlaegen, buchungen_liste, dashboard_daten,
  einheiten_liste, einstellungen_laden, mietkonten_alle_berechnen,
  objekte_liste, medien_auflisten,
} from "../lib/tauri";
import {
  formatCent, formatDatum, formatDeltaBp, formatProzentBp1, formatWohnflaeche, getHeuteIso,
} from "../lib/format";
import { getKostenartLabel } from "../lib/kostenarten";
import { ermittleBankAktualitaet } from "../lib/bankStatus";
import { ermittleAuslaufendeVertraege } from "../lib/vertragsStatus";
import { getViewSession, setViewSession } from "../lib/viewSessionStore";
import { useAsyncData } from "../hooks/useAsyncState";
import { SegmentedControl } from "./ui/ActionControls";
import { ResponsiveChartContainer, computeTickStep } from "./ui/ResponsiveChart";

const LazyGiroCodeModal = lazy(() =>
  import("./GiroCodeModal").then((m) => ({ default: m.GiroCodeModal })),
);
const LazyZahlungserinnerungModal = lazy(() =>
  import("./ZahlungserinnerungModal").then((m) => ({ default: m.ZahlungserinnerungModal })),
);

interface DashboardViewProps {
  beispiel?: boolean;
  onEinrichten?: () => void;
  onCreateEinheit?: (id: number) => void;
  onCreateVertrag?: (id: number) => void;
  onOpenAkte?: (id: number) => void;
  onBackup?: () => void;
  onNavigate: (seite: AppSeite, tab?: BelegeImportTab) => void;
  onNavigateAbschluss?: (tab: AbschlussTab) => void;
  onOpenObjekt?: (objektId: number) => void;
  onCreateObjekt?: () => void;
  onOpenBuchung?: (buchungId: number) => void;
  onOpenDarlehen?: (darlehenId: number) => void;
  onOpenMietkonto?: (vertragId: number) => void;
  onOpenVertrag?: (vertragId: number) => void;
}

async function ladeUebersicht() {
  const heute = getHeuteIso();
  const [daten, objekte, einheiten, buchungen, umsaetze, einstellungen, konten, medien] =
    await Promise.all([
      dashboard_daten(heute),
      objekte_liste(),
      einheiten_liste(),
      buchungen_liste(),
      bankumsaetze_mit_vorschlaegen(null),
      einstellungen_laden(),
      mietkonten_alle_berechnen(heute),
      medien_auflisten().catch(() => null),
    ]);

  const bank = ermittleBankAktualitaet(umsaetze, buchungen, heute);
  const rechnungen = buchungen.filter((b) => b.zahlungsstatus === "offen" && b.buchungsart === "ausgabe");
  const vertraege = konten.map((m) => m.vertrag);
  const offen = umsaetze.filter(({ bankumsatz: u }) => u.status === "offen" && u.buchungstag <= heute).length;
  const aktiv = konten.filter(({ vertrag: v }) =>
    v.vertragsbeginn <= heute && (!v.vertragsende || v.vertragsende >= heute),
  );
  const rueckstaende = aktiv.filter((m) => m.aktueller_saldo_cent < 0)
    .sort((a, b) => a.aktueller_saldo_cent - b.aktueller_saldo_cent);

  const mitEinheit = new Set(einheiten.map(e => e.objekt_id));
  const mitVertrag = new Set(vertraege.map(v => v.einheit_id));
  const mitPlan = new Set(medien?.filter(m => m.kategorie === "grundriss_original" ||
    m.kategorie === "grundriss_inserat").map(m => m.einheit_id));
  const namen = new Map(objekte.map(o => [o.id, o.bezeichnung]));
  const mietEinheiten = einheiten.filter(e => e.nutzungsart !== "eigengenutzt")
    .map(e => ({ id: e.id, name: [namen.get(e.objekt_id), e.bezeichnung].join(" · ") }));
  return {
    anzahlObjekte: objekte.length, anzahlEinheiten: einheiten.length,
    ohneEinheit: objekte.filter(o => !mitEinheit.has(o.id)),
    ohneVertrag: mietEinheiten.filter(e => !mitVertrag.has(e.id)),
    ohnePlan: medien && mietEinheiten.filter(e => !mitPlan.has(e.id)),
    daten, bank, offen, rechnungen, rueckstaende,
    anzahlAktiv: aktiv.length,
    kautionen: konten.filter(m => m.kaution_offen_cent > 0 &&
      (!m.vertrag.vertragsende || m.vertrag.vertragsende >= heute)),
    ohneNachfolger: ermittleAuslaufendeVertraege(vertraege, einheiten, objekte, heute)
      .filter((v) => v.status === "nachmieter_gesucht"),
    ruecklage: einstellungen.instandhaltung_ruecklage_aktiv,
    leer: !objekte.length && !buchungen.length && !offen && !daten.finanzierungen.anzahl_aktiv,
  };
}

type Uebersicht = Awaited<ReturnType<typeof ladeUebersicht>>;
type Modus = "jahre" | "monate12";
const chartKey = "dashboard:chartModus";
const monatsnamen = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const euroAchse = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const zeile = "flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--bg-subtle)]";
const hinweis = "text-xs leading-relaxed text-[var(--text-secondary)]";
const warnung = "text-amber-800 dark:text-amber-300";

function Betrag({ cent }: { cent: number }) {
  return (
    <strong className={`whitespace-nowrap tabular-nums ${cent < 0 ? "text-rose-700 dark:text-rose-300" : ""}`}>
      {formatCent(cent)}
    </strong>
  );
}

function Verlauf({ daten }: { daten: DashboardDaten }) {
  const [modus, setModus] = useState<Modus>(() =>
    getViewSession<Modus>(chartKey, "monate12"),
  );
  const [auswahl, setAuswahl] = useState<string>();
  const [vorschau, setVorschau] = useState<string>();

  const punkte = modus === "jahre"
    ? daten.jahres_entwicklung.map((p) => ({
        ...p, label: String(p.jahr), name: String(p.jahr), delta: p.einnahmen_delta_bp,
      }))
    : daten.monats_entwicklung_12m.map((p) => {
        const label = monatsnamen[Number(p.monat_key.slice(5)) - 1];
        return { ...p, label, name: `${label} ${p.monat_key.slice(0, 4)}`, delta: null };
      });
  const aktiv = punkte.find((p) => p.name === (vorschau ?? auswahl)) ?? punkte.at(-1);
  const oben = Math.max(0, ...punkte.flatMap((p) => [p.einnahmen_cent, p.ausgaben_cent]));
  const unten = Math.min(0, ...punkte.map((p) => p.netto_cent));

  return (
    <section className="min-w-0 space-y-3">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
        <h2 className="section-heading">Zahlungsverlauf</h2>
        <SegmentedControl<Modus>
          ariaLabel="Zeitraum der Entwicklung"
          options={[{ value: "jahre", label: "Jahre" }, { value: "monate12", label: "12 Monate" }]}
          value={modus}
          onChange={(next) => {
            setModus(next);
            setViewSession(chartKey, next);
          }}
        />
      </div>
      {!aktiv || !oben ? (
        <p className="surface-panel p-5 text-sm">In diesem Zeitraum gibt es noch keine bezahlten Einnahmen oder Ausgaben.</p>
      ) : (
        <div className="surface-panel space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <select
              className="input-field w-auto min-w-[7rem]"
              aria-label={modus === "jahre" ? "Jahr anzeigen" : "Monat anzeigen"}
              value={aktiv.name}
              onChange={(e) => setAuswahl(e.target.value)}
            >
              {punkte.map(({ name }) => <option key={name}>{name}</option>)}
            </select>
            <dl aria-live={vorschau ? "off" : "polite"} aria-atomic="true" className="flex flex-1 flex-wrap justify-between gap-x-3 gap-y-1">
              {([
                ["Einnahmen", aktiv.einnahmen_cent, "bg-[var(--chart-income)] h-2.5"],
                ["Ausgaben", aktiv.ausgaben_cent, "bg-[var(--chart-expense)] h-2.5"],
                ["Saldo", aktiv.netto_cent, "bg-[var(--text-primary)] h-0.5"],
              ] as const).map(([label, wert, farbe]) => (
                <div key={label}>
                  <dt className={`flex items-center gap-1.5 ${hinweis}`}>
                    <span className={`inline-block w-2.5 rounded-xs ${farbe}`} />
                    {label}
                  </dt>
                  <dd><Betrag cent={wert} /></dd>
                </div>
              ))}
            </dl>
          </div>
          <ResponsiveChartContainer className="h-48" onMouseLeave={() => setVorschau(undefined)}>
            {({ width, height }) => {
              const ticks = [0, oben, unten, Math.round(oben / 2)];
              const euro = (cent: number) => `${euroAchse.format(cent / 100)} €`;
              const links = Math.max(...ticks.map((v) => euro(v).length)) * 8 + 10;
              const plot = Math.max(1, width - links - 16);
              const abstand = plot / punkte.length;
              const balken = Math.min(34, abstand * 0.3);
              const schritt = computeTickStep(punkte.length, plot, 46);
              const x = (i: number) => links + (i + 0.5) * abstand;
              const y = (v: number) => 11 + ((oben - v) / (oben - unten)) * (height - 39);
              const nullY = y(0);

              return (
                <svg width={width} height={height} aria-hidden="true" className="block text-xs tabular-nums">
                  {punkte.map((p, i) => p.name === aktiv.name && (
                    <rect key={p.name} x={x(i) - abstand / 2} width={abstand} height={height}
                      rx={6} fill="var(--bg-subtle)" />
                  ))}
                  {ticks.map((wert, i) => {
                    if (ticks.slice(0, i).some((v) => Math.abs(y(wert) - y(v)) < 18)) return null;
                    return (
                      <g key={wert}>
                        <line x1={links} x2={width} y1={y(wert)} y2={y(wert)}
                          stroke={wert ? "var(--border-hairline)" : "var(--border-strong)"}
                          strokeDasharray={wert ? "4 3" : undefined} />
                        <text x={links - 8} y={y(wert) + 4} textAnchor="end" fill="var(--text-secondary)">
                          {euro(wert)}
                        </text>
                      </g>
                    );
                  })}
                  {punkte.map((p, i) => (
                    <g key={p.name}>
                      <rect x={x(i) - balken * 1.1} y={y(p.einnahmen_cent)} width={balken}
                        height={nullY - y(p.einnahmen_cent)} fill="var(--chart-income)" rx={2} />
                      <rect x={x(i) + balken * 0.1} y={y(p.ausgaben_cent)} width={balken}
                        height={nullY - y(p.ausgaben_cent)} fill="var(--chart-expense)" rx={2} />
                      {(punkte.length - 1 - i) % schritt === 0 && (
                        <text x={x(i)} y={height - 7} textAnchor="middle" fill="var(--text-secondary)">
                          {p.label}
                        </text>
                      )}
                    </g>
                  ))}
                  <polyline points={punkte.map((p, i) => `${x(i)},${y(p.netto_cent)}`).join(" ")}
                    stroke="var(--text-primary)" strokeWidth={2} fill="none" strokeLinejoin="round" />
                  {punkte.map((p, i) => (
                    <g key={p.name}>
                      <circle cx={x(i)} cy={y(p.netto_cent)} r={p.name === aktiv.name ? 5 : Math.min(3, abstand / 4)}
                        fill="var(--bg-surface)" stroke="var(--text-primary)" strokeWidth={2} />
                      <rect x={x(i) - abstand / 2} width={abstand} height={height}
                        fill="transparent" className="cursor-pointer"
                        onMouseEnter={() => setVorschau(p.name)}
                        onClick={() => setAuswahl(p.name)} />
                    </g>
                  ))}
                </svg>
              );
            }}
          </ResponsiveChartContainer>
          <p className={`${hinweis} border-t border-[var(--border-hairline)] pt-2 ${modus === "jahre" ? "min-h-12" : ""}`}>
            Bezahlte Buchungen ohne Kautionen und vor Rücklage.
            {aktiv.delta !== null && ` Einnahmen ${formatDeltaBp(aktiv.delta)} gegenüber dem gesamten Vorjahr.`}
          </p>
        </div>
      )}
    </section>
  );
}
function Fortschritt({ anteil, geteilt = false }: { anteil: number; geteilt?: boolean }) {
  return (
    <span aria-hidden="true" className={`block h-2 overflow-hidden rounded-full ${geteilt ? "bg-[var(--chart-expense)]" : "bg-[var(--bg-subtle)]"}`}>
      <span className="block h-full bg-[var(--chart-income)]" style={{ width: `${Math.min(100, Math.max(0, anteil * 100))}%` }} />
    </span>
  );
}

function zinsFrist(z: DashboardNaechsteZinsbindung) {
  const monate = z.monate_verbleibend;
  return `${formatDatum(z.datum)} (${monate === 0 ? "unter einem Monat" : `in ${monate} ${monate === 1 ? "Monat" : "Monaten"}`})`;
}

function Finanzierung({ daten, oeffnen }: { daten: DashboardDaten; oeffnen: () => void }) {
  const f = daten.finanzierungen;
  const z = f.naechste_zinsbindung;
  return (
    <section className="space-y-3">
      <h2 className="section-heading">Kaltmiete und Darlehen</h2>
      <button type="button" className="surface-panel block w-full space-y-3 p-4 text-left text-sm hover:bg-[var(--bg-subtle)]" onClick={oeffnen}>
        <span className="flex flex-wrap items-baseline justify-between gap-2">
          Vereinbarte Kaltmiete pro Monat
          <Betrag cent={daten.soll_kaltmiete_monat_cent} />
        </span>
        {!f.anzahl_aktiv ? (
          <span className={`block ${hinweis}`}>Keine aktiven Darlehen</span>
        ) : (
          <>
            <span className="flex flex-wrap items-baseline justify-between gap-2">
              Monatliche Kreditrate
              <Betrag cent={f.monatliche_rate_cent} />
            </span>
            {f.monatliche_rate_cent > 0 && (
              <span className="block space-y-1">
                <Fortschritt anteil={f.monatliche_tilgung_cent / f.monatliche_rate_cent} geteilt />
                <span className={`flex flex-wrap justify-between gap-1 ${hinweis}`}>
                  <span>Tilgung {formatCent(f.monatliche_tilgung_cent)}</span>
                  <span>Zinsen {formatCent(f.monatlicher_zins_cent)}</span>
                </span>
              </span>
            )}
            <span className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
              Kaltmiete nach Kreditrate
              <Betrag cent={daten.freier_cashflow_monat_cent} />
            </span>
            <span className="block space-y-1.5 border-t border-[var(--border-hairline)] pt-3">
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                Restschuld <Betrag cent={f.gesamt_restschuld_cent} />
              </span>
              <Fortschritt anteil={f.getilgt_prozent_bp / 10000} />
              <span className={hinweis}>
                {formatProzentBp1(f.getilgt_prozent_bp)} von {formatCent(f.ursprungssumme_cent)} getilgt
              </span>
            </span>
            <span className={`block ${hinweis}`}>
              {z
                ? `Nächste Zinsbindung endet am ${zinsFrist(z)} · ${z.bezeichnung} · Restschuld dann ${formatCent(z.restschuld_bei_ende_cent)}`
                : "Keine kommende Zinsbindung hinterlegt."}
            </span>
          </>
        )}
        <span className="flex items-center gap-1 font-medium text-[var(--accent-text)]">
          {f.anzahl_aktiv ? "Alle Darlehen" : "Darlehen erfassen"} <ChevronRight className="size-4" />
        </span>
      </button>
    </section>
  );
}

function Objektertrag({ daten, oeffnen }: { daten: DashboardDaten; oeffnen: (id: number) => void }) {
  const max = Math.max(1, ...daten.objekt_ertraege.flatMap((o) => [o.einnahmen_jahr_cent, o.ausgaben_jahr_cent]));
  return (
    <section className="space-y-3">
      <h2 className="section-heading">Ertrag je Objekt {daten.aktuelles_jahr}</h2>
      <div className="surface-panel divide-y divide-[var(--border-hairline)]">
        {!daten.objekt_ertraege.length && <p className="p-4 text-sm">Noch keine Objekte angelegt.</p>}
        {daten.objekt_ertraege.map((o) => (
          <button key={o.objekt_id} type="button" onClick={() => oeffnen(o.objekt_id)} className={`${zeile} text-sm`}>
            <span className="min-w-0 flex-1 space-y-1.5">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold">{o.bezeichnung}</span>
                <span>Saldo <Betrag cent={o.netto_jahr_cent} /></span>
              </span>
              <span className={`block ${hinweis}`}>
                {formatWohnflaeche(o.flaeche_hundertstel_qm)} · {o.durchschnitt_kaltmiete_pro_qm_cent === null
                  ? "Keine vermietete Fläche"
                  : `Ø ${formatCent(o.durchschnitt_kaltmiete_pro_qm_cent)}/m² Kaltmiete`}
              </span>
              <span className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 ${hinweis}`}>
                {([
                  ["Einnahmen", o.einnahmen_jahr_cent, "bg-[var(--chart-income)]"],
                  ["Ausgaben", o.ausgaben_jahr_cent, "bg-[var(--chart-expense)]"],
                ] as const).map(([label, wert, farbe]) => (
                  <span key={label} className="contents">
                    <span>{label}</span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <span className={`block h-full rounded-full ${farbe}`} style={{ width: `${wert / max * 100}%` }} />
                    </span>
                    <span className="text-right">{formatCent(wert)}</span>
                  </span>
                ))}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0" />
          </button>
        ))}
      </div>
    </section>
  );
}

function Abschluss({ daten, oeffnen }: { daten: DashboardDaten; oeffnen: (tab: AbschlussTab) => void }) {
  const s = daten.abschluss_status;
  const steuer = s.anlage_v_pruefpunkte_offen;
  const nk = s.nk_vorjahr_offen_anzahl;
  const gesamt = s.nk_vorjahr_gesamt_objekte;
  return (
    <section className="space-y-3">
      <h2 className="section-heading">Abschluss &amp; Steuer</h2>
      <div className="surface-panel divide-y divide-[var(--border-hairline)]">
        {([
          ["steuer", `Anlage V ${s.steuer_jahr}`, steuer,
            steuer ? `${steuer} ${steuer === 1 ? "Prüfpunkt" : "Prüfpunkte"} offen` : "Keine offenen Prüfpunkte"],
          ["nk", `Nebenkosten ${s.nk_vorjahr}`, nk,
            !gesamt ? "Keine Objekte" : nk ? `${nk} von ${gesamt} offen` : "Alle abgeschlossen"],
        ] as const).map(([tab, titel, offen, status]) => (
          <button key={tab} type="button" onClick={() => oeffnen(tab)} className={`${zeile} text-sm`}>
            <span className="flex flex-1 flex-wrap items-baseline justify-between gap-1">
              {titel}
              <span className={offen ? warnung : hinweis}>{status}</span>
            </span>
            <ChevronRight className="size-4 shrink-0" />
          </button>
        ))}
      </div>
    </section>
  );
}
interface Aufgabe {
  key: string;
  titel: string;
  hinweis: string;
  oeffnen: () => void;
  betrag?: number;
  aktion?: ReactNode;
}

function Aufgaben({ liste }: { liste: Aufgabe[] }) {
  const [alle, setAlle] = useState(false);
  const limit = 5;
  return (
    <section className="space-y-3">
      <div className="flex min-h-10 items-center justify-between gap-2">
        <h2 className="section-heading">Zahlungen und Fristen</h2>
        <span className="text-sm text-[var(--text-secondary)]">
          {liste.length} {liste.length === 1 ? "Aufgabe" : "Aufgaben"}
        </span>
      </div>
      <div className="surface-panel divide-y divide-[var(--border-hairline)]">
        {!liste.length && <p className="p-4 text-sm">Zurzeit gibt es hier nichts zu prüfen.</p>}
        {(alle ? liste : liste.slice(0, limit)).map((a) => (
          <div key={a.key} className="flex flex-wrap items-center gap-x-1 pr-2">
            <button type="button" onClick={a.oeffnen} className={`${zeile} min-w-0 flex-[1_1_15rem] gap-1 px-3 text-sm`}>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline justify-between gap-x-2 font-semibold">
                  <span>{a.titel}</span>
                  {a.betrag !== undefined && <Betrag cent={a.betrag} />}
                </span>
                <span className={`mt-0.5 block ${hinweis}`}>{a.hinweis}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-[var(--text-secondary)]" />
            </button>
            {a.aktion}
          </div>
        ))}
        {liste.length > limit && (
          <button type="button" aria-expanded={alle} className="btn-ghost w-full py-3 text-[var(--accent-text)]" onClick={() => setAlle(!alle)}>
            {alle ? "Weniger anzeigen" : `Alle ${liste.length} Aufgaben anzeigen`}
          </button>
        )}
      </div>
    </section>
  );
}

function Einrichtung({ data, nav }: { data: Uebersicht; nav: DashboardViewProps }) {
  const [alle, setAlle] = useState(false);
  const { anzahlObjekte, anzahlEinheiten, ohneEinheit, ohneVertrag, ohnePlan } = data;
  const schritte = [
    ...ohneEinheit.map(o => ({ name: o.bezeichnung, text: "Einheit anlegen",
      klick: () => nav.onCreateEinheit?.(o.id) })),
    ...ohneVertrag.map(e => ({ name: e.name, text: "Mietvertrag eintragen",
      klick: () => nav.onCreateVertrag?.(e.id) })),
  ];
  return <section className="surface-panel space-y-3 p-5" aria-labelledby="einrichtung">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="einrichtung" className="text-lg font-semibold">Was muss ich noch erledigen?</h2>
      {anzahlObjekte > 0 && <span className="text-sm text-[var(--text-secondary)]">
        {anzahlObjekte} {anzahlObjekte === 1 ? "Objekt" : "Objekte"} · {anzahlEinheiten} {anzahlEinheiten === 1 ? "Einheit" : "Einheiten"} erfasst
      </span>}
    </div>
    {!anzahlObjekte && <>
      <p>Beginnen Sie mit einem Haus. Speichern Sie es und kommen Sie über „Übersicht“ hierher zurück. Dann tragen Sie die erste Wohnung ein.</p>
      <button type="button" className="btn-primary" onClick={nav.onCreateObjekt ?? (() => nav.onNavigate("objekte"))}>Erstes Objekt anlegen</button>
    </>}
    {anzahlObjekte > 0 && <>
      {ohneVertrag.length > 0 && <p className="text-sm">
        {ohneVertrag.length === 1 ? "Eine Mieteinheit hat" : `${ohneVertrag.length} Mieteinheiten haben`} noch keinen Vertrag. Nur bei Vermietung eintragen. Freie Wohnungen können Sie überspringen.
      </p>}
      {!schritte.length && <p>Alle erfassten Häuser haben Einheiten. Für jede erfasste Mieteinheit ist mindestens ein Vertrag hinterlegt.</p>}
      {(alle ? schritte : schritte.slice(0, 3)).map(({ name, text, klick }, i) => <div key={i} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
        <span className="font-medium">{name}</span>
        <button type="button" className={i ? "btn-secondary" : "btn-primary"} aria-label={text + " · " + name} onClick={klick}>{text}</button>
      </div>)}
      {schritte.length > 3 && <button className="btn-secondary" type="button" aria-expanded={alle}
        onClick={() => setAlle(!alle)}>{alle ? "Weniger anzeigen" : `Alle ${schritte.length} Einträge anzeigen`}</button>}
      {!ohnePlan ? <p role="status">Die Grundrisse konnten nicht geprüft werden.</p> :
        ohnePlan.length > 0 && <details>
          <summary className="cursor-pointer py-2 font-semibold">Grundrisse · {ohnePlan.length} {ohnePlan.length === 1 ? "Mieteinheit" : "Mieteinheiten"} ohne Plan (optional)</summary>
          {ohnePlan.map(e => <button key={e.id} type="button" className={zeile} onClick={() => nav.onOpenAkte?.(e.id)}>
            {e.name}<span className="shrink-0 font-semibold text-[var(--accent-text)]">Akte öffnen</span>
          </button>)}
        </details>}
      {!nav.beispiel && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
        <p className="text-sm">Für heute fertig? Sichern Sie Ihre Daten auch an einem zweiten Ort.</p>
        <button type="button" className="btn-secondary" onClick={nav.onBackup}>Vollständige Sicherung (ZIP)</button>
      </div>}
    </>}
  </section>;
}

function Bestand({ data, aktuell, reload, navigation }: {
  data: Uebersicht;
  aktuell: boolean;
  reload: () => void;
  navigation: DashboardViewProps;
}) {
  const [giro, setGiro] = useState<Buchung | null>(null);
  const [erinnerung, setErinnerung] = useState<MietkontoUebersicht | null>(null);
  const { daten, bank, offen, anzahlAktiv, rueckstaende, ruecklage } = data;
  const { onNavigate, onOpenBuchung, onOpenMietkonto, onOpenVertrag, onOpenDarlehen } = navigation;
  const zurBank = () => onNavigate("belege_import", "bankimport");
  const zumKonto = (id: number) => onOpenMietkonto ? onOpenMietkonto(id) : onNavigate("mietkonto");

  if (data.leer) return null;

  const aufgaben: Aufgabe[] = [];
  if (!bank.istAktuell && anzahlAktiv) {
    aufgaben.push({
      key: "bank", titel: "Zahlungseingänge prüfen", oeffnen: zurBank,
      hinweis: "Die Zahlungsdaten sind unvollständig. Prüfen Sie die Bankumsätze vor einer Erinnerung.",
    });
  }
  if (offen) {
    aufgaben.push({
      key: "zuordnen", oeffnen: zurBank,
      titel: `${offen} ${offen === 1 ? "Bankumsatz" : "Bankumsätze"} zuordnen`,
      hinweis: bank.offeneEingaengeCount ? "Darunter können noch Mietzahlungen sein." : "Unter „Belege & Import“ den Kontoauszug prüfen.",
    });
  }
  if (bank.istAktuell) {
    for (const m of rueckstaende) {
      aufgaben.push({
        key: `miete-${m.vertrag.id}`, titel: `Miete prüfen · ${m.vertrag.mietername}`,
        betrag: m.aktueller_saldo_cent, hinweis: `${m.objekt_bezeichnung} · ${m.einheit_bezeichnung}`,
        oeffnen: () => zumKonto(m.vertrag.id),
        aktion: (
          <button type="button" className="btn-ghost ml-auto" disabled={!aktuell}
            aria-label={`Erinnerung für ${m.vertrag.mietername} vorbereiten`} onClick={() => setErinnerung(m)}>
            <Mail className="size-4" /> Erinnern
          </button>
        ),
      });
    }
  }
  for (const b of data.rechnungen) {
    const name = b.aussteller || getKostenartLabel(b.kostenart);
    aufgaben.push({
      key: `rechnung-${b.id}`, titel: `Rechnung offen · ${name}`,
      hinweis: [b.aussteller && getKostenartLabel(b.kostenart), b.verwendungszweck || b.beschreibung]
        .filter(Boolean).join(" · ") || "Buchung prüfen",
      betrag: Math.abs(b.betrag_brutto_cent),
      oeffnen: () => onOpenBuchung ? onOpenBuchung(b.id) : onNavigate("buchungen"),
      aktion: b.empfaenger_iban && (
        <button type="button" className="btn-ghost ml-auto" disabled={!aktuell}
          aria-label={`QR-Code für Überweisung an ${name} anzeigen`} onClick={() => setGiro(b)}>
          <QrCode className="size-4" /> QR-Code
        </button>
      ),
    });
  }
  for (const { vertrag, objekt, einheit, restTage } of data.ohneNachfolger) {
    const frist = restTage ? `in ${restTage} ${restTage === 1 ? "Tag" : "Tagen"}` : "heute";
    aufgaben.push({
      key: `ende-${vertrag.id}`, titel: `Nachmieter gesucht · ${objekt.bezeichnung} · ${einheit.bezeichnung}`,
      hinweis: `${vertrag.mietername} · Vertragsende ${formatDatum(vertrag.vertragsende)} (${frist})`,
      oeffnen: () => onOpenVertrag ? onOpenVertrag(vertrag.id) : onNavigate("vertraege"),
    });
  }
  for (const z of daten.finanzierungen.auslaufende_zinsbindungen) {
    aufgaben.push({
      key: `zins-${z.darlehen_id}`, titel: `Zinsbindung endet · ${z.bezeichnung}`,
      hinweis: `${zinsFrist(z)} · Restschuld dann ${formatCent(z.restschuld_bei_ende_cent)}`,
      oeffnen: () => onOpenDarlehen ? onOpenDarlehen(z.darlehen_id) : onNavigate("finanzierungen"),
    });
  }
  for (const m of data.kautionen) {
    const status = m.vertrag.vertragsbeginn > daten.stichtag
      ? "Kaution ab " + formatDatum(m.vertrag.vertragsbeginn)
      : "Kaution offen";
    aufgaben.push({
      key: `kaution-${m.vertrag.id}`, titel: `${status} · ${m.vertrag.mietername}`,
      betrag: m.kaution_offen_cent, hinweis: `${m.objekt_bezeichnung} · ${m.einheit_bezeichnung}`,
      oeffnen: () => zumKonto(m.vertrag.id),
    });
  }

  const netto = daten.aktuelles_jahr_netto_cent - (ruecklage ? daten.instandhaltung_puffer_jahr_cent : 0);
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4 text-sm">
        <div>
          <p>Einnahmen {daten.aktuelles_jahr}</p>
          <p className="mt-1 text-lg"><Betrag cent={daten.aktuelles_jahr_einnahmen_cent} /></p>
          {daten.aktuelles_jahr_einnahmen_delta_bp !== null && (
            <p className={hinweis}>{formatDeltaBp(daten.aktuelles_jahr_einnahmen_delta_bp)} gegenüber dem gesamten Vorjahr</p>
          )}
        </div>
        <div>
          <p>{netto < 0 ? "Fehlbetrag" : "Überschuss"} {daten.aktuelles_jahr}{ruecklage && " nach Rücklage"}</p>
          <p className="mt-1 text-lg"><Betrag cent={netto} /></p>
          <p className={hinweis}>{ruecklage
            ? `Abzüglich ${formatCent(daten.instandhaltung_puffer_jahr_cent)} (${formatCent(daten.instandhaltung_satz_cent_pro_qm)}/m²)`
            : `Nach ${formatCent(daten.aktuelles_jahr_ausgaben_cent)} Ausgaben`}</p>
        </div>
        <button type="button" className="text-left hover:underline" onClick={() => onNavigate("mietkonto")}>
          <span className="flex items-center gap-1">Mietkonten <ChevronRight className="size-4" /></span>
          <strong className={`mt-1 block text-lg ${bank.istAktuell && rueckstaende.length ? warnung : ""}`}>
            {!anzahlAktiv ? "Keine aktiven Verträge"
              : !bank.istAktuell ? "Zahlungen prüfen"
              : rueckstaende.length ? `${rueckstaende.length} von ${anzahlAktiv} mit Rückstand`
              : `${anzahlAktiv} ${anzahlAktiv === 1 ? "Konto" : "Konten"} ohne Rückstand`}
          </strong>
          <span className={hinweis}>{bank.datenStandIso
            ? `Letzter Umsatz oder Mieteingang am ${formatDatum(bank.datenStandIso)}`
            : "Noch kein Umsatz oder Mieteingang"}</span>
        </button>
      </div>

      <div className="@container">
        <div className="grid items-start gap-6 @min-[49rem]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="contents min-w-0 @min-[49rem]:grid @min-[49rem]:gap-6">
            <Aufgaben liste={aufgaben} />
            <div className="order-last min-w-0 space-y-6">
              <Finanzierung daten={daten} oeffnen={() => onNavigate("finanzierungen")} />
              <Abschluss daten={daten} oeffnen={navigation.onNavigateAbschluss ?? (() => onNavigate("abschluss"))} />
            </div>
          </div>
          <div className="min-w-0 space-y-6">
            <Verlauf daten={daten} />
            <Objektertrag daten={daten} oeffnen={navigation.onOpenObjekt ?? (() => onNavigate("objekte"))} />
          </div>
        </div>
      </div>
      <Suspense fallback={null}>
        {giro && <LazyGiroCodeModal buchung={giro} onClose={() => setGiro(null)} onBezahlt={reload} />}
        {erinnerung && (
          <LazyZahlungserinnerungModal open mietkonto={erinnerung}
            onClose={() => setErinnerung(null)} onOpenSettings={() => onNavigate("einstellungen")} />
        )}
      </Suspense>
    </>
  );
}

export function DashboardView(props: DashboardViewProps) {
  const { data, error, reload, isLoading, showInitialLoading } = useAsyncData(ladeUebersicht, [], {
    cacheKey: "dashboard",
    fallbackError: "Übersicht konnte nicht geladen werden.",
  });

  return (
    <div className="w-full space-y-5 tabular-nums [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">Übersicht</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">Offene Aufgaben und Zahlungen{data && ` · Stand ${formatDatum(data.daten.stichtag)}`}</p>
        </div>
      </div>
      {props.beispiel && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--accent-soft)] p-4">
          <div className="min-w-[14rem] flex-1">
            <p className="font-semibold">Sie üben im Beispielbestand.</p>
            <p className="mt-1 text-sm">Verwenden Sie hier nur Testdaten. Eigene Wohnungen und Verträge bleiben getrennt.</p>
          </div>
          {props.onEinrichten && (
            <button type="button" className="btn-secondary" onClick={props.onEinrichten}>
              Zur Einrichtung
            </button>
          )}
        </div>
      )}
      {error && (
        <div role="alert" className="surface-panel flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <span>{error} {data && "Sie sehen den letzten gespeicherten Stand."}</span>
          <button type="button" className="btn-secondary" onClick={reload}>Erneut versuchen</button>
        </div>
      )}
      {showInitialLoading && <p role="status">Übersicht wird geladen …</p>}
      {data && !isLoading && !error && <Einrichtung data={data} nav={props} />}
      {data && <Bestand data={data} aktuell={!isLoading && !error} reload={reload} navigation={props} />}
    </div>
  );
}
