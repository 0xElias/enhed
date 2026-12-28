import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Mail,
  Search,
  Wallet,
} from "lucide-react";
import type { MietkontoMonat, MietkontoUebersicht } from "../types/domain";
import { formatCent, formatDatum, getHeuteIso } from "../lib/format";
import {
  bankumsaetze_mit_vorschlaegen,
  buchungen_liste,
  mietkonten_alle_berechnen,
} from "../lib/tauri";
import { ermittleBankAktualitaet } from "../lib/bankStatus";
import { getViewSession, setViewSession } from "../lib/viewSessionStore";
import { useAsyncData } from "../hooks/useAsyncState";
import { SegmentedControl } from "./ui/ActionControls";
import { ListCardHeader } from "./ui/ListCardHeader";

const LazyZahlungserinnerungModal = lazy(() =>
  import("./ZahlungserinnerungModal").then((m) => ({
    default: m.ZahlungserinnerungModal,
  })),
);

interface MietkontoViewProps {
  initialVertragId?: number | null;
  onInitialVertragHandled?: () => void;
  onOpenSettings?: () => void;
  onNavigateBankImport?: () => void;
}

type ListeFilter = "alle" | "rueckstand" | "ausgeglichen" | "archiv";

function saldoStatusMeta(cent: number) {
  if (cent < 0) return { label: "Rückstand", textClass: "text-rose-700 dark:text-rose-400" };
  if (cent > 0) return { label: "Guthaben", textClass: "text-[var(--accent-text)]" };
  return { label: "Ausgeglichen", textClass: "text-[var(--text-secondary)]" };
}

function gruppiereNachJahren(monate: MietkontoMonat[]) {
  const gruppen = new Map<string, MietkontoMonat[]>();
  for (const monat of monate) {
    const jahr = monat.monat.slice(0, 4);
    if (!gruppen.has(jahr)) gruppen.set(jahr, []);
    gruppen.get(jahr)!.push(monat);
  }
  return [...gruppen.entries()].reverse().map(([jahr, liste]) => {
    const summe = (feld: keyof Betraege) => liste.reduce((sum, m) => sum + m[feld], 0);
    return {
      jahr,
      monate: liste,
      uebertrag: liste[0].laufender_saldo_cent - liste[0].monatsdifferenz_cent,
      soll_kaltmiete_cent: summe("soll_kaltmiete_cent"),
      soll_nk_cent: summe("soll_nk_cent"),
      soll_gesamt_cent: summe("soll_gesamt_cent"),
      ist_bezahlt_cent: summe("ist_bezahlt_cent"),
      monatsdifferenz_cent: summe("monatsdifferenz_cent"),
      laufender_saldo_cent: liste[liste.length - 1].laufender_saldo_cent,
    };
  });
}

type Betraege = Pick<MietkontoMonat,
  "soll_gesamt_cent" | "ist_bezahlt_cent" | "monatsdifferenz_cent" |
  "laufender_saldo_cent" | "soll_kaltmiete_cent" | "soll_nk_cent"
>;

function Betragszellen({ werte }: { werte: Betraege }) {
  const saldo = saldoStatusMeta(werte.laufender_saldo_cent);
  return (
    <>
      <td>{formatCent(werte.soll_gesamt_cent)}</td>
      <td>{formatCent(werte.ist_bezahlt_cent)}</td>
      <td className={saldoStatusMeta(werte.monatsdifferenz_cent).textClass}>
        {formatCent(werte.monatsdifferenz_cent)}
      </td>
      <td className={`font-semibold ${saldo.textClass}`}>
        {formatCent(werte.laufender_saldo_cent)}
        <span className="block text-xs font-medium">{saldo.label}</span>
      </td>
      <td>{formatCent(werte.soll_kaltmiete_cent)}</td>
      <td>{formatCent(werte.soll_nk_cent)}</td>
    </>
  );
}

function Mietzahlungen({ konto }: { konto: MietkontoUebersicht }) {
  const { summe_soll_cent: soll, summe_ist_cent: bezahlt, startsaldo_cent: start } = konto;
  const max = Math.max(soll, bezahlt, 1);
  return (
    <div className="space-y-2 text-sm tabular-nums">
      {([
        ["Miete inkl. Nebenkosten", soll, "bg-[var(--text-muted)]"],
        ["Gezahlt", bezahlt, "bg-[var(--accent)]"],
      ] as const).map(([label, cent, farbe]) => (
        <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1">
          <span>{label}</span>
          <strong>{formatCent(cent)}</strong>
          <div aria-hidden className="col-span-2 rounded-full bg-[var(--bg-hover)] h-1.5">
            <div className={`h-full rounded-full ${farbe}`} style={{ width: `${100 * Math.max(0, cent) / max}%` }} />
          </div>
        </div>
      ))}
      <p className="text-xs text-[var(--text-secondary)]">
        Anfangsstand am {formatDatum(konto.mietkonto_ab)}: {formatCent(start)}.
        {" "}Der Kontostand berücksichtigt auch diesen Betrag.
      </p>
    </div>
  );
}

function monatsende(monat: string) {
  const [jahr, nummer] = monat.split("-").map(Number);
  return getHeuteIso(new Date(jahr, nummer, 0));
}

function useSessionWert<T>(key: string, standard: T) {
  const [wert, setzen] = useState<T>(() => getViewSession(key, standard));
  useEffect(() => setViewSession(key, wert), [key, wert]);
  return [wert, setzen] as const;
}

export function MietkontoView({
  initialVertragId,
  onInitialVertragHandled,
  onOpenSettings,
  onNavigateBankImport,
}: MietkontoViewProps = {}) {
  const heuteIso = useMemo(() => getHeuteIso(), []);
  const [stichtag, setStichtag] = useSessionWert("mietkonto:stichtag", heuteIso);
  const bisDatum = initialVertragId ? heuteIso : stichtag;
  const letzterTag = monatsende(bisDatum);
  const [selectedVertragId, setSelectedVertragId] = useSessionWert<number | null>(
    "mietkonto:selectedVertragId", initialVertragId ?? null,
  );
  const [suchtext, setSuchtext] = useSessionWert("mietkonto:suchtext", "");
  const [listeFilter, setListeFilter] = useSessionWert<ListeFilter>("mietkonto:listeFilter", "alle");
  const [nurAbweichungen, setNurAbweichungen] = useSessionWert("mietkonto:nurAbweichungen", false);
  const [jahrModus, setJahrModus] = useState("auto");
  const [expandedJahre, setExpandedJahre] = useState<Record<string, boolean>>({});
  const [erinnerung, setErinnerung] = useState<MietkontoUebersicht | null>(null);

  const { data, reload, error, hasLoaded, showInitialLoading, isLoading } =
    useAsyncData(async () => ({
      bis: bisDatum,
      konten: await mietkonten_alle_berechnen(bisDatum),
    }), [bisDatum], {
      cacheKey: "mietkonto",
      fallbackError: "Mietkonten konnten nicht geladen werden.",
    });

  const { data: bankStatus, error: bankFehler } = useAsyncData(async () => {
    const [umsaetze, buchungen] = await Promise.all([
      bankumsaetze_mit_vorschlaegen(null),
      buchungen_liste({ zahlungsstatus: "bezahlt" }),
    ]);
    return ermittleBankAktualitaet(umsaetze, buchungen, heuteIso);
  }, [heuteIso]);

  useEffect(() => {
    if (!initialVertragId) return;
    setStichtag(heuteIso);
    if (!data || isLoading || data.bis !== heuteIso) return;
    setSelectedVertragId(initialVertragId);
    setSuchtext("");
    const ende = data.konten.find((k) => k.vertrag.id === initialVertragId)?.vertrag.vertragsende;
    setListeFilter(ende && ende < heuteIso ? "archiv" : "alle");
    onInitialVertragHandled?.();
  }, [initialVertragId, data, isLoading, heuteIso, onInitialVertragHandled, setStichtag, setListeFilter, setSelectedVertragId, setSuchtext]);

  const stand = data?.bis ?? bisDatum;
  const { konten, aktiv, rueckstaende, offen, saldo } = useMemo(() => {
    const konten = (data?.konten ?? []).map((konto) => ({
      konto,
      archiv: Boolean(konto.vertrag.vertragsende && konto.vertrag.vertragsende < stand),
      geplant: konto.vertrag.vertragsbeginn > stand,
      rueckstand: konto.aktueller_saldo_cent < 0,
    })).sort((a, b) =>
      Number(a.archiv) - Number(b.archiv) || Number(a.geplant) - Number(b.geplant) ||
      Number(b.rueckstand) - Number(a.rueckstand) ||
      a.konto.vertrag.mietername.localeCompare(b.konto.vertrag.mietername, "de"),
    );
    const aktiv = konten.filter((k) => !k.archiv && !k.geplant);
    const rueckstaende = aktiv.filter((k) => k.rueckstand);
    const summe = (liste: typeof konten) => liste.reduce((s, k) => s + k.konto.aktueller_saldo_cent, 0);
    return { konten, aktiv, rueckstaende, offen: -summe(rueckstaende), saldo: summe(aktiv) };
  }, [data, stand]);

  const suche = suchtext.trim().toLowerCase();
  const gefilterteKonten = konten.filter(({ konto: k, archiv, geplant, rueckstand }) => {
    if (listeFilter === "archiv" && !archiv) return false;
    if (listeFilter === "rueckstand" && (archiv || geplant || !rueckstand)) return false;
    if (listeFilter === "ausgeglichen" && (archiv || geplant || rueckstand)) return false;
    return !suche || [k.vertrag.mietername, k.vertrag.mitmieter, k.objekt_bezeichnung, k.einheit_bezeichnung]
      .join(" ").toLowerCase().includes(suche);
  });

  // Details und Zahlungserinnerung gehören immer zu einem sichtbaren Treffer.
  const uebersicht = (gefilterteKonten.find((k) => k.konto.vertrag.id === selectedVertragId)
    ?? gefilterteKonten[0])?.konto;
  const vertragId = uebersicht?.vertrag.id;
  useEffect(() => {
    setJahrModus("auto");
    setExpandedJahre({});
  }, [vertragId]);

  const jahresGruppen = useMemo(() => gruppiereNachJahren(uebersicht?.monate ?? []), [uebersicht]);
  const alleJahre = jahrModus === "alle" && jahresGruppen.length > 1;
  const gruppe = jahresGruppen.find((g) => g.jahr === jahrModus) ?? jahresGruppen[0];
  const saldoMeta = uebersicht && saldoStatusMeta(uebersicht.aktueller_saldo_cent);
  const warnung = bankFehler
    ? "Der Stand der Bankdaten konnte nicht geprüft werden."
    : bankStatus?.hinweis ?? (bankStatus?.offeneEingaengeCount
      ? `Noch nicht zugeordnete Zahlungseingänge im Bankimport: ${bankStatus.offeneEingaengeCount}.`
      : null);

  return (
    <div className="w-full flex-1 min-h-0 flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4 shrink-0 min-h-[3.5rem]">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Mietkonto
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Die Monatsmiete wird mit den Zahlungen bis zum gewählten Tag verglichen.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="mietkonto-bis">Bis einschließlich</label>
          <input
            id="mietkonto-bis"
            type="date"
            min="1900-01-01"
            max="2200-12-31"
            required
            value={bisDatum}
            onChange={(e) => {
              if (e.target.validity.valid && e.target.value) setStichtag(e.target.value);
            }}
            className="input-field !w-auto tabular-nums"
          />
          <button type="button" className="btn-secondary" disabled={bisDatum === letzterTag}
            onClick={() => setStichtag(letzterTag)}>Monatsende</button>
          <button type="button" className="btn-secondary" disabled={bisDatum === heuteIso}
            onClick={() => setStichtag(heuteIso)}>Heute</button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-rose-700 dark:text-rose-400">
          {error} {data && `Angezeigt wird der letzte Stand bis ${formatDatum(data.bis)}.`}
          <button type="button" className="btn-secondary" onClick={() => void reload()}>
            Erneut versuchen
          </button>
        </div>
      )}

      {!hasLoaded ? (
        showInitialLoading ? (
          <div className="surface-panel p-8 text-center text-sm text-[var(--text-secondary)]">
            Mietkonten werden geladen …
          </div>
        ) : null
      ) : konten.length === 0 ? (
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
        <div className="flex-1 lg:min-h-0 flex flex-col lg:flex-row gap-5 items-stretch">
          {/* Linke Vertragsliste */}
          <aside className="w-full lg:w-[18rem] xl:w-[22rem] shrink-0 flex flex-col min-h-0 gap-3 max-lg:h-80">
            <div className="space-y-1 text-sm tabular-nums">
              <div className="flex flex-wrap justify-between gap-x-2">
                <span>Mit Rückstand ({rueckstaende.length})</span>
                <strong className={offen > 0 ? "text-rose-700 dark:text-rose-400" : ""}>{formatCent(offen)}</strong>
              </div>
              <div className="flex flex-wrap justify-between gap-x-2 text-xs text-[var(--text-secondary)]">
                <span>Saldo aller aktiven Verträge ({aktiv.length})</span>
                <span>{formatCent(saldo)}</span>
              </div>
            </div>

            <div className="surface-panel flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5 shrink-0">
                <div className="relative">
                  <Search className="pointer-events-none h-3.5 w-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    aria-label="Mieter, Objekt oder Einheit suchen"
                    value={suchtext}
                    onChange={(e) => setSuchtext(e.target.value)}
                    placeholder="Mieter, Objekt, Einheit suchen …"
                    className="input-field !pl-8 py-1.5 text-sm"
                  />
                </div>
                <SegmentedControl
                  size="sm"
                  ariaLabel="Mietkonten nach Status filtern"
                  className="w-full justify-between [&_button]:px-2"
                  options={[
                    { value: "alle", label: "Alle" },
                    { value: "rueckstand", label: "Offen" },
                    { value: "ausgeglichen", label: "Gedeckt" },
                    { value: "archiv", label: "Archiv" },
                  ]}
                  value={listeFilter}
                  onChange={setListeFilter}
                />
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                {gefilterteKonten.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                    Kein Mietvertrag passt zu diesem Filter.
                    <button className="btn-secondary mt-3" type="button" onClick={() => {
                      setSuchtext("");
                      setListeFilter("alle");
                    }}>Filter zurücksetzen</button>
                  </div>
                ) : (
                  gefilterteKonten.map(({ konto: mk, archiv, geplant }) => {
                    const aktiv = mk.vertrag.id === vertragId;
                    const meta = saldoStatusMeta(mk.aktueller_saldo_cent);
                    return (
                      <button
                        key={mk.vertrag.id}
                        type="button"
                        aria-pressed={aktiv}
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
                              {(archiv || geplant) && (
                                <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-xs font-medium text-[var(--text-muted)]">
                                  {archiv ? "Beendet" : "Geplant"}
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
                            <div className="text-xs text-[var(--text-secondary)]">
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
            <div className="flex-1 min-w-0 lg:min-h-0 space-y-5 lg:overflow-y-auto lg:pr-1 w-full @container">
              {/* Freistehender Detail-Kopf */}
              <ListCardHeader
                stackBelow="lg"
                className="border-b border-[var(--border-hairline)] pb-4"
                actions={
                  uebersicht.aktueller_saldo_cent < 0 ? (
                    <button
                      type="button"
                      disabled={isLoading || Boolean(error) || data?.bis !== bisDatum}
                      onClick={() => setErinnerung(uebersicht)}
                      className="btn-secondary text-xs"
                    >
                      <Mail className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                      Erinnerung vorbereiten
                    </button>
                  ) : undefined
                }
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-xl font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                      {uebersicht.vertrag.mietername}
                    </h2>
                    <span className={`text-base tabular-nums font-semibold ${saldoMeta.textClass}`}>
                      {saldoMeta.label}{uebersicht.aktueller_saldo_cent !== 0 &&
                        ` · ${formatCent(Math.abs(uebersicht.aktueller_saldo_cent))}`}
                    </span>
                  </div>
                  <div className="text-sm text-[var(--text-secondary)]">
                    {uebersicht.objekt_bezeichnung} · {uebersicht.einheit_bezeichnung}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                    Vertrag ab {formatDatum(uebersicht.vertrag.vertragsbeginn)} · Mietkonto ab{" "}
                    {formatDatum(uebersicht.mietkonto_ab)} · Auswertung bis {formatDatum(data?.bis)}
                  </div>
                </div>
              </ListCardHeader>

              {warnung && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/45 dark:text-amber-200">
                  <span className="flex-1 min-w-[min(100%,14rem)]">
                    {warnung} Prüfen Sie vor einer Erinnerung die Zahlungseingänge.
                  </span>
                  {onNavigateBankImport && (
                    <button type="button" onClick={onNavigateBankImport} className="btn-secondary text-xs">
                      Zum Bankimport
                    </button>
                  )}
                </div>
              )}

              <Mietzahlungen konto={uebersicht} />

              {/* Monatsübersicht mit Jahres-Umschaltung */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.5rem]">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="section-heading">Monatsübersicht</h3>

                    {jahresGruppen.length > 1 && (
                      <select aria-label="Jahr auswählen" className="input-field !w-auto text-sm tabular-nums"
                        value={alleJahre ? "alle" : gruppe.jahr}
                        onChange={(e) => setJahrModus(e.target.value)}>
                        {jahresGruppen.map((g) => <option key={g.jahr}>{g.jahr}</option>)}
                        <option value="alle">Alle Jahre</option>
                      </select>
                    )}
                  </div>

                  {gruppe && !alleJahre && (
                    <SegmentedControl
                      size="sm"
                      ariaLabel="Monate filtern"
                      options={[
                        { value: "alle", label: "Alle Monate" },
                        { value: "abweichungen", label: "Nur Abweichungen" },
                      ]}
                      value={nurAbweichungen ? "abweichungen" : "alle"}
                      onChange={(val) =>
                        setNurAbweichungen(val === "abweichungen")
                      }
                    />
                  )}
                </div>

                <div className="surface-panel overflow-hidden">
                  {!gruppe ? (
                    <div className="p-6 text-center text-sm text-[var(--text-secondary)]">
                      Bis {formatDatum(data?.bis)} liegen noch keine Monatswerte vor.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table aria-label="Miete und Zahlungen" className="w-full whitespace-nowrap text-right text-sm tabular-nums [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2">
                        <thead>
                          <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            <th className="text-left">{alleJahre ? "Jahr / Monat" : "Monat"}</th>
                            <th>Vereinbart</th>
                            <th>Gezahlt</th>
                            <th>Differenz</th>
                            <th>Kontostand</th>
                            <th>Kaltmiete</th>
                            <th>Nebenkosten</th>
                            <th>{alleJahre ? "Dauer" : "Miettage"}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {(alleJahre ? jahresGruppen : [gruppe]).map((g) => {
                            const offen = !alleJahre || expandedJahre[g.jahr];
                            const zeilen = !alleJahre && nurAbweichungen
                              ? g.monate.filter((m) => m.monatsdifferenz_cent !== 0) : g.monate;
                            return (
                              <Fragment key={g.jahr}>
                                {alleJahre ? (
                                  <tr className="font-semibold hover:bg-[var(--bg-subtle)] cursor-pointer"
                                    onClick={() => setExpandedJahre((prev) => ({ ...prev, [g.jahr]: !prev[g.jahr] }))}>
                                    <th scope="row" className="text-left">
                                      <button type="button" className="inline-flex items-center gap-1" aria-expanded={Boolean(offen)}>
                                        {offen ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}
                                        {g.jahr}
                                      </button>
                                    </th>
                                    <Betragszellen werte={g} />
                                    <td>{g.monate.length} {g.monate.length === 1 ? "Monat" : "Monate"}</td>
                                  </tr>
                                ) : (
                                  <tr className="text-xs text-[var(--text-secondary)]">
                                    <th scope="row" colSpan={4} className="text-left">Übertrag vor {g.jahr}</th>
                                    <td>{formatCent(g.uebertrag)}</td>
                                    <td colSpan={3} />
                                  </tr>
                                )}
                                {offen && zeilen.map((m) => (
                                  <tr key={m.monat} className="hover:bg-[var(--bg-subtle)]">
                                    <th scope="row" className="text-left font-medium">
                                      {m.bezeichnung}
                                      {m.ist_teilmonat && <span className="block text-xs text-[var(--text-secondary)]">Teilmonat</span>}
                                    </th>
                                    <Betragszellen werte={m} />
                                    <td>{m.aktive_tage} / {m.tage_im_monat}</td>
                                  </tr>
                                ))}
                                {zeilen.length === 0 && (
                                  <tr><td colSpan={8} className="text-left text-[var(--text-secondary)]">
                                    Keine Abweichungen im Jahr {g.jahr}.
                                  </td></tr>
                                )}
                                {!alleJahre && (
                                  <tr className="bg-[var(--bg-subtle)] font-semibold">
                                    <th scope="row" className="text-left">Jahressumme {g.jahr}</th>
                                    <Betragszellen werte={g} />
                                    <td />
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>

              <div className="grid gap-5 @3xl:grid-cols-2">
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="section-heading">
                      Kaution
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
                        : "Offen"}
                    </span>
                  </div>

                  <div className="surface-panel p-4">
                    <dl className="grid grid-cols-2 gap-3 text-sm tabular-nums">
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
                    Nebenkosten aus dem Vorjahr
                  </h3>

                  <div className="surface-panel overflow-hidden">
                    {uebersicht.nk_vorjahr_buchungen.length === 0 ? (
                      <div className="px-4 py-4 text-xs text-[var(--text-muted)]">
                        Keine Nachzahlungen oder Erstattungen erfasst.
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

      {erinnerung && (
        <Suspense fallback={null}>
          <LazyZahlungserinnerungModal
            open
            mietkonto={erinnerung}
            onClose={() => setErinnerung(null)}
            onOpenSettings={onOpenSettings}
          />
        </Suspense>
      )}
    </div>
  );
}
