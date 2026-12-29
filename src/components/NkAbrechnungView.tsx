import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  Printer,
  Save,
  Settings2,
  X,
} from "lucide-react";
import type {
  Einheit,
  KostenartSchluessel,
  NkAbrechnungErgebnis,
  NkAbschliessenErgebnis,
  NkDirektzuordnungInput,
  NkMieterAbrechnung,
  NkSchluesselTyp,
  NkUmlageschluessel,
  Objekt,
  VermieterAbsender,
  ZaehlerArt,
} from "../types/domain";
import {
  formatCent,
  formatCentInput,
  formatDatum,
  formatIban,
  formatWohnflaeche,
  getHeuteIso,
  parseEuroToCent,
} from "../lib/format";
import {
  formatEmpfaengerName,
  getAbsenderKontaktZeile,
  getAbsenderVollerName,
  loadVermieterAbsender,
  syncAbsenderFromEinstellungen,
} from "../lib/absender";
import {
  einheiten_liste,
  einstellungen_laden,
  nk_abrechnung_abschliessen,
  nk_abrechnung_berechnen,
  nk_direktzuordnungen_liste,
  nk_direktzuordnungen_speichern,
  nk_umlageschluessel_liste,
  nk_umlageschluessel_speichern,
  objekte_liste,
} from "../lib/tauri";
import { ConfirmDialog } from "./ConfirmDialog";
import { ActionDropdown, SegmentedControl } from "./ui/ActionControls";
import { ListCardHeader } from "./ui/ListCardHeader";
import { useDelayedLoading } from "../hooks/useDelayedLoading";

const SCHLUESSEL_LABEL: Record<NkSchluesselTyp, string> = {
  flaeche: "Wohnfläche (m²)",
  personen_tage: "Personentage",
  einheiten: "Nach Einheiten",
  verbrauch_zaehler: "Zählerverbrauch",
  direkt: "Direktzuordnung",
  nicht_umlagefaehig: "Nicht umlagefähig",
};

const ZAEHLER_ART_LABEL: Record<ZaehlerArt, string> = {
  kaltwasser: "Kaltwasser",
  warmwasser: "Warmwasser",
  heizung: "Heizung",
  strom_allgemein: "Allgemeinstrom",
  gas: "Gas",
  sonstiges: "Sonstiges",
};

export function NkAbrechnungView() {
  const aktuellesJahr = useMemo(() => new Date().getFullYear(), []);
  const heuteIso = useMemo(() => getHeuteIso(), []);

  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [objektId, setObjektId] = useState<number>(0);
  const [zeitraumVon, setZeitraumVon] = useState<string>(
    `${aktuellesJahr - 1}-01-01`,
  );
  const [zeitraumBis, setZeitraumBis] = useState<string>(
    `${aktuellesJahr - 1}-12-31`,
  );

  const [schluesselListe, setSchluesselListe] = useState<NkUmlageschluessel[]>(
    [],
  );
  const [direktTextMap, setDirektTextMap] = useState<Record<string, string>>(
    {},
  );
  const [ergebnis, setErgebnis] = useState<NkAbrechnungErgebnis | null>(null);
  const [absender, setAbsender] = useState<VermieterAbsender>(() =>
    loadVermieterAbsender(),
  );

  const [konfigOffen, setKonfigOffen] = useState(false);
  const [kostenartenOffen, setKostenartenOffen] = useState(false);
  const [expandedVertraege, setExpandedVertraege] = useState<
    Record<number, boolean>
  >({});

  const [loading, setLoading] = useState(true);
  const [hasLoadedObjekte, setHasLoadedObjekte] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const showInitialLoading = useDelayedLoading(loading && !hasLoaded, 150);
  const [savingKonfig, setSavingKonfig] = useState(false);
  const [savingDirekt, setSavingDirekt] = useState(false);
  const [abschliessenConfirmOpen, setAbschliessenConfirmOpen] = useState(false);
  const [abschliessenBusy, setAbschliessenBusy] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [abschlussErgebnis, setAbschlussErgebnis] =
    useState<NkAbschliessenErgebnis | null>(null);

  // Druckauswahl: entweder alle Mieter oder genau ein bestimmter Vertrag
  const [printVertragIds, setPrintVertragIds] = useState<number[] | null>(null);

  const loadSeqRef = useRef(0);

  useEffect(() => {
    function handleAfterPrint() {
      document.body.classList.remove("printing-nk");
      setPrintVertragIds(null);
    }
    window.addEventListener("afterprint", handleAfterPrint);
    return () => {
      window.removeEventListener("afterprint", handleAfterPrint);
      document.body.classList.remove("printing-nk");
    };
  }, []);

  const initialLaden = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [objs, einhs, einst] = await Promise.all([
        objekte_liste(),
        einheiten_liste(),
        einstellungen_laden(),
      ]);
      setObjekte(objs);
      setEinheiten(einhs);
      setHasLoadedObjekte(true);
      setAbsender(syncAbsenderFromEinstellungen(einst).absender);
      if (objs.length > 0) {
        setObjektId((prev) => (prev > 0 ? prev : objs[0].id));
      } else {
        setHasLoaded(true);
        setLoading(false);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Objekte konnten nicht geladen werden.",
      );
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void initialLaden();
  }, [initialLaden]);

  const ladeAbrechnung = useCallback(
    async (zielObjId: number, von: string, bis: string) => {
      if (!zielObjId || !von || !bis || von > bis) return;
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const [schl, direkt, erg] = await Promise.all([
          nk_umlageschluessel_liste(zielObjId),
          nk_direktzuordnungen_liste(zielObjId, von, bis),
          nk_abrechnung_berechnen(zielObjId, von, bis),
        ]);
        if (seq !== loadSeqRef.current) return;

        setSchluesselListe(schl);
        const dMap: Record<string, string> = {};
        for (const d of direkt) {
          dMap[`${d.kostenart}:${d.einheit_id}`] = formatCentInput(d.betrag_cent);
        }
        setDirektTextMap(dMap);
        setErgebnis(erg);
        setHasLoaded(true);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "Nebenkostenabrechnung konnte nicht berechnet werden.",
        );
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (objektId > 0) {
      void ladeAbrechnung(objektId, zeitraumVon, zeitraumBis);
    }
  }, [objektId, zeitraumVon, zeitraumBis, ladeAbrechnung]);

  const objektEinheiten = useMemo(
    () => einheiten.filter((e) => e.objekt_id === objektId),
    [einheiten, objektId],
  );

  const direktKostenarten = useMemo(
    () => schluesselListe.filter((s) => s.schluessel === "direkt"),
    [schluesselListe],
  );

  function updateSchluessel(
    kostenart: KostenartSchluessel,
    schluessel: NkSchluesselTyp,
  ) {
    setSchluesselListe((prev) =>
      prev.map((s) =>
        s.kostenart === kostenart
          ? {
              ...s,
              schluessel,
              zaehler_art:
                schluessel === "verbrauch_zaehler"
                  ? (s.zaehler_art ?? "kaltwasser")
                  : null,
            }
          : s,
      ),
    );
  }

  function updateZaehlerArt(
    kostenart: KostenartSchluessel,
    zaehlerArt: ZaehlerArt,
  ) {
    setSchluesselListe((prev) =>
      prev.map((s) =>
        s.kostenart === kostenart ? { ...s, zaehler_art: zaehlerArt } : s,
      ),
    );
  }

  async function handleSaveSchluessel() {
    if (!objektId || savingKonfig) return;
    setSavingKonfig(true);
    setError(null);
    setInfoMsg(null);
    try {
      await nk_umlageschluessel_speichern(
        objektId,
        schluesselListe.map((s) => ({
          objekt_id: objektId,
          kostenart: s.kostenart,
          schluessel: s.schluessel,
          zaehler_art: s.schluessel === "verbrauch_zaehler" ? s.zaehler_art : null,
        })),
      );
      setInfoMsg("Umlageschlüssel gespeichert und Abrechnung neu berechnet.");
      await ladeAbrechnung(objektId, zeitraumVon, zeitraumBis);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Umlageschlüssel konnten nicht gespeichert werden.",
      );
    } finally {
      setSavingKonfig(false);
    }
  }

  async function handleSaveDirektbetraege() {
    if (!objektId || savingDirekt) return;
    setSavingDirekt(true);
    setError(null);
    setInfoMsg(null);
    try {
      const eintraege: NkDirektzuordnungInput[] = [];
      for (const ka of direktKostenarten) {
        for (const einh of objektEinheiten) {
          const raw =
            direktTextMap[`${ka.kostenart}:${einh.id}`]?.trim() ?? "";
          if (!raw) continue;
          const betrag = parseEuroToCent(raw);
          if (betrag === null || betrag < 0) {
            throw new Error(
              `Ungültiger Direktbetrag bei ${ka.kostenart_bezeichnung} (${einh.bezeichnung}).`,
            );
          }
          if (betrag > 0) {
            eintraege.push({
              objekt_id: objektId,
              zeitraum_von: zeitraumVon,
              zeitraum_bis: zeitraumBis,
              kostenart: ka.kostenart,
              einheit_id: einh.id,
              betrag_cent: betrag,
              notiz: null,
            });
          }
        }
      }
      await nk_direktzuordnungen_speichern(
        objektId,
        zeitraumVon,
        zeitraumBis,
        eintraege,
      );
      setInfoMsg("Direktbeträge gespeichert und Abrechnung neu berechnet.");
      await ladeAbrechnung(objektId, zeitraumVon, zeitraumBis);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Direktbeträge konnten nicht gespeichert werden.",
      );
    } finally {
      setSavingDirekt(false);
    }
  }

  async function executeAbschliessen() {
    if (!objektId || abschliessenBusy) return;
    setAbschliessenBusy(true);
    setError(null);
    setInfoMsg(null);
    try {
      const erg = await nk_abrechnung_abschliessen(
        objektId,
        zeitraumVon,
        zeitraumBis,
      );
      setAbschlussErgebnis(erg);
      setAbschliessenConfirmOpen(false);
      await ladeAbrechnung(objektId, zeitraumVon, zeitraumBis);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Mietkonto-Übergabe fehlgeschlagen.",
      );
      setAbschliessenConfirmOpen(false);
    } finally {
      setAbschliessenBusy(false);
    }
  }

  function handlePrintAbrechnungen(vertragIds: number[]) {
    if (vertragIds.length === 0) return;
    setPrintVertragIds(vertragIds);
    window.setTimeout(() => {
      document.body.classList.add("printing-nk");
      window.print();
      window.setTimeout(() => {
        document.body.classList.remove("printing-nk");
        setPrintVertragIds(null);
      }, 1000);
    }, 40);
  }

  // Balkenaufteilung (rein ganzzahlig)
  const balkenEinheiten = useMemo(() => {
    if (!ergebnis) return { mieter: 0, vermieter: 0 };
    const mieterPos = Math.max(0, ergebnis.summe_umlagefaehig_mieter_cent);
    const vermPos = Math.max(0, ergebnis.summe_vermieter_anteil_cent);
    const summe = mieterPos + vermPos;
    if (summe <= 0) return { mieter: 0, vermieter: 0 };
    const mieter =
      mieterPos > 0 ? Math.max(8, Math.round((mieterPos * 1000) / summe)) : 0;
    const clampedMieter = Math.min(1000, mieter);
    return {
      mieter: clampedMieter,
      vermieter: vermPos > 0 ? Math.max(0, 1000 - clampedMieter) : 0,
    };
  }, [ergebnis]);

  const zuDruckendeMieter = useMemo<NkMieterAbrechnung[]>(() => {
    if (!ergebnis || !printVertragIds) return [];
    return ergebnis.mieter_abrechnungen.filter((m) =>
      printVertragIds.includes(m.vertrag_id),
    );
  }, [ergebnis, printVertragIds]);

  const absenderName = getAbsenderVollerName(absender);
  const absenderKontakt = getAbsenderKontaktZeile(absender);
  const absenderZeile = [absenderName, absender.strasse, absender.plz_ort]
    .filter(Boolean)
    .join(" · ");

  const nkPrintPortal =
    typeof document !== "undefined" && ergebnis && zuDruckendeMieter.length > 0
      ? createPortal(
          <div
            id="nk-print-root"
            className="hidden print:block bg-white text-[#141413] text-xs leading-relaxed"
          >
            {zuDruckendeMieter.map((m, idx) => {
              const istLetzte = idx === zuDruckendeMieter.length - 1;
              const empfaenger = formatEmpfaengerName(m.mietername, m.mitmieter);
              const istNachzahlung = m.saldo_cent > 0;
              const istGuthaben = m.saldo_cent < 0;

              return (
                <article
                  key={m.vertrag_id}
                  className="flex flex-col justify-between min-h-[266mm] p-2"
                  style={istLetzte ? undefined : { breakAfter: "page" }}
                >
                  <div>
                    {/* DIN-5008-Kopf */}
                    <div className="flex justify-between items-start border-b border-[#D1CCC0] pb-4 mb-6">
                      <div>
                        <div className="text-[10px] uppercase tracking-widest text-[#5C5A52]">
                          {absenderZeile || "Vermieter"}
                        </div>
                        <div className="mt-4 text-sm font-semibold text-[#141413]">
                          {empfaenger}
                        </div>
                        <div className="text-xs text-[#4A4842]">
                          {ergebnis.objekt_bezeichnung} · {m.einheit_bezeichnung}
                        </div>
                        {ergebnis.objekt_adresse && (
                          <div className="text-xs text-[#4A4842]">
                            {ergebnis.objekt_adresse}
                          </div>
                        )}
                      </div>
                      <div className="text-right text-[11px] text-[#4A4842] tabular-nums">
                        {absenderName && (
                          <div className="font-semibold text-[#141413]">
                            {absenderName}
                          </div>
                        )}
                        {absender.strasse && <div>{absender.strasse}</div>}
                        {absender.plz_ort && <div>{absender.plz_ort}</div>}
                        {absenderKontakt && (
                          <div className="mt-1">{absenderKontakt}</div>
                        )}
                        <div className="mt-2">Datum: {formatDatum(heuteIso)}</div>
                      </div>
                    </div>

                    {/* Betreff & Zeitraum */}
                    <div className="mb-5">
                      <h1 className="text-lg font-bold text-[#141413]">
                        Betriebskostenabrechnung (Nebenkostenabrechnung)
                      </h1>
                      <div className="mt-1 text-xs text-[#4A4842] tabular-nums">
                        Abrechnungszeitraum:{" "}
                        <strong>
                          {formatDatum(ergebnis.zeitraum_von)} –{" "}
                          {formatDatum(ergebnis.zeitraum_bis)}
                        </strong>{" "}
                        ({ergebnis.periode_tage} Tage) · Ihr Nutzungszeitraum:{" "}
                        <strong>
                          {formatDatum(m.zeitraum_von)} –{" "}
                          {formatDatum(m.zeitraum_bis)}
                        </strong>{" "}
                        ({m.aktive_tage} Tage) · Wohnfläche:{" "}
                        <strong>
                          {formatWohnflaeche(m.wohnflaeche_hundertstel)}
                        </strong>
                      </div>
                    </div>

                    {/* Kostenpositionen-Tabelle */}
                    <table className="w-full text-left text-[11px] border-collapse mb-5 tabular-nums">
                      <thead>
                        <tr className="border-y border-[#B8B2A4] bg-[#F6F5F1] font-semibold text-[#141413]">
                          <th className="py-2 pr-2">Kostenart</th>
                          <th className="py-2 px-2 text-right">Gesamtkosten</th>
                          <th className="py-2 px-2">Verteilerschlüssel</th>
                          <th className="py-2 px-2 text-right">Ihr Anteil</th>
                          <th className="py-2 px-2 text-right">Zeitanteil</th>
                          <th className="py-2 pl-2 text-right">Ihr Betrag</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E1D8]">
                        {m.positionen.map((p) => (
                          <tr key={p.kostenart}>
                            <td className="py-1.5 pr-2 font-medium text-[#141413]">
                              {p.kostenart_bezeichnung}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {formatCent(p.gesamtkosten_cent)}
                            </td>
                            <td className="py-1.5 px-2 text-[#4A4842]">
                              {p.verteilungsbasis_label}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {p.einheit_anteil_label}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {p.zeitanteil_tage} / {p.periode_tage} T.
                            </td>
                            <td className="py-1.5 pl-2 text-right font-semibold text-[#141413]">
                              {formatCent(p.mieter_betrag_cent)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {/* Gesamtergebnis */}
                    <div className="border-t border-[#141413] pt-3 mb-5 space-y-1.5 text-xs tabular-nums">
                      <div className="flex justify-between">
                        <span>Summe Ihrer umlagefähigen Betriebskosten</span>
                        <span className="font-semibold">
                          {formatCent(m.summe_kosten_cent)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[#4A4842]">
                        <span>Abzüglich geleistete Vorauszahlungen</span>
                        <span>− {formatCent(m.vorauszahlungen_cent)}</span>
                      </div>
                      <div className="flex justify-between border-t border-[#D1CCC0] pt-2 text-sm font-bold">
                        <span>
                          {istNachzahlung
                            ? "Nachzahlung (zu Ihren Lasten)"
                            : istGuthaben
                              ? "Guthaben (zu Ihren Gunsten)"
                              : "Abrechnung ausgeglichen"}
                        </span>
                        <span className={istGuthaben ? "text-[#164428]" : ""}>
                          {formatCent(Math.abs(m.saldo_cent))}
                        </span>
                      </div>
                    </div>

                    {istNachzahlung && (
                      <p className="mb-4 text-[11px] text-[#4A4842]">
                        Bitte überweisen Sie den Nachzahlungsbetrag von{" "}
                        <strong>{formatCent(m.saldo_cent)}</strong> innerhalb
                        von 30 Tagen
                        {absender.iban.trim()
                          ? ` auf das Konto ${formatIban(absender.iban)}`
                          : ""}
                        .
                      </p>
                    )}
                    {istGuthaben && (
                      <p className="mb-4 text-[11px] text-[#4A4842]">
                        Ihr Guthaben in Höhe von{" "}
                        <strong>{formatCent(Math.abs(m.saldo_cent))}</strong>{" "}
                        wird Ihrem Mietkonto gutgeschrieben bzw. erstattet.
                      </p>
                    )}

                    {/* § 35a EStG Bescheinigungshinweis */}
                    {m.lohnanteil_35a_cent > 0 && (
                      <div className="rounded border border-[#D1CCC0] bg-[#F6F5F1] p-3 text-[11px] tabular-nums">
                        <div className="font-semibold text-[#141413]">
                          Steuerhinweis zu haushaltsnahen Dienstleistungen &amp;
                          Handwerkerleistungen (§ 35a EStG)
                        </div>
                        <p className="mt-1 text-[#4A4842]">
                          In den oben abgerechneten Betriebskosten ist für Ihren
                          Nutzungszeitraum ein anteiliger Lohnkostenanteil nach
                          § 35a EStG in Höhe von{" "}
                          <strong className="text-[#141413]">
                            {formatCent(m.lohnanteil_35a_cent)}
                          </strong>{" "}
                          enthalten.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Fußzeile */}
                  <footer className="border-t border-[#E5E1D8] pt-2.5 text-[10px] text-[#5C5A52] flex justify-between gap-4">
                    <span>
                      {absenderZeile || ergebnis.objekt_bezeichnung}
                    </span>
                    {absender.iban.trim() && (
                      <span className="font-mono">
                        IBAN: {formatIban(absender.iban)}
                      </span>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  const zeitraumPreset: "vorjahr" | "jahr" | "custom" =
    zeitraumVon === `${aktuellesJahr - 1}-01-01` &&
    zeitraumBis === `${aktuellesJahr - 1}-12-31`
      ? "vorjahr"
      : zeitraumVon === `${aktuellesJahr}-01-01` &&
          zeitraumBis === `${aktuellesJahr}-12-31`
        ? "jahr"
        : "custom";

  return (
    <div className="w-full space-y-5">
      {/* Steuerleiste */}
      <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.5rem]">
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="sr-only" htmlFor="nk-objekt">
            Objekt wählen
          </label>
          <select
            id="nk-objekt"
            value={objektId || ""}
            onChange={(e) => setObjektId(Number(e.target.value))}
            className="input-field w-auto min-w-[13rem]"
            disabled={objekte.length === 0}
          >
            {!hasLoadedObjekte ? (
              <option value="">Objekt wählen …</option>
            ) : objekte.length === 0 ? (
              <option value="">Kein Objekt vorhanden</option>
            ) : (
              objekte.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.bezeichnung}
                </option>
              ))
            )}
          </select>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="date"
              aria-label="Abrechnungszeitraum von"
              value={zeitraumVon}
              onChange={(e) => setZeitraumVon(e.target.value)}
              className="input-field w-auto tabular-nums"
            />
            <span className="text-xs text-[var(--text-muted)]">bis</span>
            <input
              type="date"
              aria-label="Abrechnungszeitraum bis"
              value={zeitraumBis}
              onChange={(e) => setZeitraumBis(e.target.value)}
              className="input-field w-auto tabular-nums"
            />
          </div>

          <SegmentedControl<"vorjahr" | "jahr" | "custom">
            ariaLabel="Abrechnungszeitraum Schnellwahl"
            size="sm"
            className="tabular-nums"
            value={zeitraumPreset}
            onChange={(next) => {
              if (next === "vorjahr") {
                setZeitraumVon(`${aktuellesJahr - 1}-01-01`);
                setZeitraumBis(`${aktuellesJahr - 1}-12-31`);
              } else if (next === "jahr") {
                setZeitraumVon(`${aktuellesJahr}-01-01`);
                setZeitraumBis(`${aktuellesJahr}-12-31`);
              }
            }}
            options={[
              { value: "vorjahr", label: `Vorjahr ${aktuellesJahr - 1}` },
              { value: "jahr", label: `Jahr ${aktuellesJahr}` },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {ergebnis && (
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-medium tabular-nums ${
                ergebnis.status.status === "abgeschlossen"
                  ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-hairline)]"
              }`}
            >
              {ergebnis.status.status === "abgeschlossen"
                ? `Abgeschlossen${ergebnis.status.abgeschlossen_am ? ` (${formatDatum(ergebnis.status.abgeschlossen_am)})` : ""}`
                : "Entwurf"}
            </span>
          )}

          <button
            type="button"
            onClick={() => setKonfigOffen((prev) => !prev)}
            disabled={!objektId}
            aria-expanded={konfigOffen}
            className="btn-secondary"
          >
            <Settings2 className="h-4 w-4" />
            Umlageschlüssel
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      {infoMsg && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
          <span>{infoMsg}</span>
          <button
            type="button"
            onClick={() => setInfoMsg(null)}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            aria-label="Hinweis schließen"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {abschlussErgebnis && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--text-primary)]">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
            <span>
              <strong>Mietkonto-Übergabe abgeschlossen:</strong>{" "}
              {abschlussErgebnis.erzeugte_buchungen} neue{" "}
              <span className="font-mono">nk_abrechnung_vorjahr</span>-Buchung(en)
              erzeugt, {abschlussErgebnis.aktualisierte_buchungen} aktualisiert.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setAbschlussErgebnis(null)}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            aria-label="Meldung schließen"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Klappbare Konfiguration: Umlageschlüssel & Direktbeträge */}
      {konfigOffen && objektId > 0 && (
        <section className="surface-panel overflow-hidden divide-y divide-[var(--border-hairline)]">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-subtle)] px-5 py-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Umlageschlüssel je Kostenart (BetrKV)
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Gilt dauerhaft für das ausgewählte Objekt.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSaveSchluessel()}
              disabled={savingKonfig}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              <Save className="h-3.5 w-3.5" />
              {savingKonfig ? "Speichert …" : "Schlüssel speichern"}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  <th className="px-5 py-2">Kostenart</th>
                  <th className="px-4 py-2">BetrKV</th>
                  <th className="px-4 py-2">Verteilerschlüssel</th>
                  <th className="px-5 py-2">Zählerart (bei Verbrauch)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {schluesselListe.map((s) => (
                  <tr key={s.kostenart}>
                    <td className="px-5 py-2.5 font-medium text-[var(--text-primary)]">
                      {s.kostenart_bezeichnung}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--text-muted)]">
                      {s.betrkv_nr ?? "Nein"}
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        value={s.schluessel}
                        onChange={(e) =>
                          updateSchluessel(
                            s.kostenart,
                            e.target.value as NkSchluesselTyp,
                          )
                        }
                        className="input-field w-auto py-1 text-xs"
                      >
                        {(Object.keys(SCHLUESSEL_LABEL) as NkSchluesselTyp[]).map(
                          (typ) => (
                            <option key={typ} value={typ}>
                              {SCHLUESSEL_LABEL[typ]}
                            </option>
                          ),
                        )}
                      </select>
                    </td>
                    <td className="px-5 py-2.5">
                      {s.schluessel === "verbrauch_zaehler" ? (
                        <select
                          value={s.zaehler_art ?? "kaltwasser"}
                          onChange={(e) =>
                            updateZaehlerArt(
                              s.kostenart,
                              e.target.value as ZaehlerArt,
                            )
                          }
                          className="input-field w-auto py-1 text-xs"
                        >
                          {(Object.keys(ZAEHLER_ART_LABEL) as ZaehlerArt[]).map(
                            (zArt) => (
                              <option key={zArt} value={zArt}>
                                {ZAEHLER_ART_LABEL[zArt]}
                              </option>
                            ),
                          )}
                        </select>
                      ) : (
                        <span className="text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {direktKostenarten.length > 0 && objektEinheiten.length > 0 && (
            <div className="p-5 space-y-3 bg-[var(--bg-subtle)]/35">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                    Direktbeträge (Messdienst) für {formatDatum(zeitraumVon)} –{" "}
                    {formatDatum(zeitraumBis)}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Erfassen Sie die Beträge pro Einheit für Kostenarten mit
                    Schlüssel „Direktzuordnung“.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveDirektbetraege()}
                  disabled={savingDirekt}
                  className="btn-secondary text-xs py-1.5 px-3"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingDirekt ? "Speichert …" : "Direktbeträge speichern"}
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      <th className="py-2 pr-4">Kostenart</th>
                      {objektEinheiten.map((einh) => (
                        <th key={einh.id} className="px-3 py-2 text-right">
                          {einh.bezeichnung}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {direktKostenarten.map((ka) => (
                      <tr key={ka.kostenart}>
                        <td className="py-2 pr-4 font-medium text-[var(--text-primary)]">
                          {ka.kostenart_bezeichnung}
                        </td>
                        {objektEinheiten.map((einh) => {
                          const key = `${ka.kostenart}:${einh.id}`;
                          return (
                            <td key={einh.id} className="px-3 py-2 text-right">
                              <input
                                type="text"
                                placeholder="0,00"
                                value={direktTextMap[key] ?? ""}
                                onChange={(e) =>
                                  setDirektTextMap((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }))
                                }
                                className="input-field w-28 ml-auto py-1 px-2 text-right text-xs tabular-nums"
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {!hasLoaded ? (
        showInitialLoading ? (
          <div className="surface-panel p-8 text-sm text-[var(--text-muted)]">
            Nebenkostenabrechnung wird berechnet …
          </div>
        ) : null
      ) : ergebnis ? (
        <>
          {/* Prüf-Hinweise (nur sichtbar wenn vorhanden) */}
          {ergebnis.pruef_hinweise.length > 0 && (
            <section className="space-y-2">
              <h2 className="section-heading">
                Prüf-Hinweise ({ergebnis.pruef_hinweise.length})
              </h2>
              <div className="surface-panel divide-y divide-[var(--border-hairline)]">
                {ergebnis.pruef_hinweise.map((h, idx) => (
                  <div
                    key={`${h.titel}:${idx}`}
                    className="flex items-start gap-2.5 px-5 py-3 text-xs"
                  >
                    {h.schweregrad === "warnung" ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    )}
                    <div className="space-y-0.5">
                      <div className="font-semibold text-[var(--text-primary)]">
                        {h.titel}
                      </div>
                      <p className="text-[var(--text-secondary)]">
                        {h.beschreibung}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Visuelle Zusammenfassung */}
          <section className="surface-panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 text-xs tabular-nums">
              <div>
                <div className="text-[var(--text-muted)]">Gesamtkosten</div>
                <div className="mt-0.5 text-lg font-bold text-[var(--text-primary)]">
                  {formatCent(ergebnis.gesamt_objektkosten_cent)}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">
                  Umlagefähig an Mieter
                </div>
                <div className="mt-0.5 text-base font-semibold text-[var(--accent-text)]">
                  {formatCent(ergebnis.summe_umlagefaehig_mieter_cent)}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">
                  Vermieteranteil (Leerstand / Eigennutzung / nicht umlagefähig)
                </div>
                <div className="mt-0.5 text-base font-semibold text-[var(--text-primary)]">
                  {formatCent(ergebnis.summe_vermieter_anteil_cent)}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">Vorauszahlungen</div>
                <div className="mt-0.5 text-base font-semibold text-[var(--text-primary)]">
                  {formatCent(ergebnis.summe_vorauszahlungen_cent)}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">Gesamtsaldo</div>
                <div
                  className={`mt-0.5 text-base font-bold ${
                    ergebnis.summe_saldo_cent < 0
                      ? "text-[var(--accent-text)]"
                      : ergebnis.summe_saldo_cent > 0
                        ? "text-amber-700 dark:text-amber-300"
                        : "text-[var(--text-primary)]"
                  }`}
                >
                  {ergebnis.summe_saldo_cent > 0
                    ? `Nachzahlung ${formatCent(ergebnis.summe_saldo_cent)}`
                    : ergebnis.summe_saldo_cent < 0
                      ? `Guthaben ${formatCent(Math.abs(ergebnis.summe_saldo_cent))}`
                      : "0,00 €"}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <svg
                viewBox="0 0 1000 12"
                preserveAspectRatio="none"
                className="h-3 w-full overflow-hidden rounded-full"
                role="img"
                aria-label="Aufteilung umlagefähige Kosten vs. Vermieteranteil"
              >
                <rect
                  x={0}
                  y={0}
                  width={1000}
                  height={12}
                  rx={6}
                  fill="var(--bg-subtle)"
                />
                {balkenEinheiten.mieter > 0 && (
                  <rect
                    x={0}
                    y={0}
                    width={balkenEinheiten.mieter}
                    height={12}
                    fill="var(--accent)"
                  />
                )}
                {balkenEinheiten.vermieter > 0 && (
                  <rect
                    x={balkenEinheiten.mieter}
                    y={0}
                    width={balkenEinheiten.vermieter}
                    height={12}
                    fill="var(--chart-expense)"
                  />
                )}
              </svg>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: "var(--accent)" }}
                    />
                    An Mieter umlagefähig
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: "var(--chart-expense)" }}
                    />
                    Vermieteranteil
                  </span>
                </div>

                {ergebnis.kostenarten.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setKostenartenOffen((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:underline"
                  >
                    {kostenartenOffen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    Kostenarten-Übersicht ({ergebnis.kostenarten.length})
                  </button>
                )}
              </div>
            </div>

            {kostenartenOffen && ergebnis.kostenarten.length > 0 && (
              <div className="border-t border-[var(--border-hairline)] pt-3 overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      <th className="py-1.5 pr-3">Kostenart</th>
                      <th className="py-1.5 px-3">Schlüssel</th>
                      <th className="py-1.5 px-3 text-right">Gesamt</th>
                      <th className="py-1.5 px-3 text-right">An Mieter</th>
                      <th className="py-1.5 pl-3 text-right">Vermieteranteil</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {ergebnis.kostenarten.map((k) => (
                      <tr key={k.kostenart} className="text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                          {k.kostenart_bezeichnung}
                        </td>
                        <td className="py-2 px-3">
                          {SCHLUESSEL_LABEL[k.schluessel]}
                          {k.zaehler_art
                            ? ` (${ZAEHLER_ART_LABEL[k.zaehler_art]})`
                            : ""}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {formatCent(k.gesamt_kosten_cent)}
                        </td>
                        <td className="py-2 px-3 text-right text-[var(--accent-text)] font-medium">
                          {formatCent(k.umlagefaehig_an_mieter_cent)}
                        </td>
                        <td className="py-2 pl-3 text-right">
                          {formatCent(k.vermieter_anteil_cent)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Ergebnis pro Mieter */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="section-heading">
                Abrechnung je Mietvertrag ({ergebnis.mieter_abrechnungen.length})
              </h2>

              <ActionDropdown
                variant="primary"
                label="Abrechnung & Druck"
                icon={<Printer className="h-4 w-4" />}
                disabled={
                  ergebnis.mieter_abrechnungen.length === 0 || abschliessenBusy
                }
                items={[
                  {
                    id: "alle-drucken",
                    label: "Alle Abrechnungen drucken",
                    description:
                      "DIN-5008-Schreiben für alle Mieter dieses Zeitraums drucken oder als PDF speichern",
                    icon: <Printer className="h-4 w-4" />,
                    onSelect: () =>
                      handlePrintAbrechnungen(
                        ergebnis.mieter_abrechnungen.map((m) => m.vertrag_id),
                      ),
                  },
                  {
                    id: "abschliessen",
                    label: "Abschließen & ins Mietkonto übernehmen",
                    description:
                      "Nachzahlungen und Guthaben als offene Posten ins Mietkonto buchen",
                    icon: <CheckCircle2 className="h-4 w-4" />,
                    disabled: abschliessenBusy,
                    onSelect: () => setAbschliessenConfirmOpen(true),
                  },
                ]}
              />
            </div>

            {ergebnis.mieter_abrechnungen.length === 0 ? (
              <div className="surface-panel p-8 text-center text-sm text-[var(--text-muted)]">
                Im gewählten Zeitraum liegen keine Mietverträge für dieses
                Objekt vor.
              </div>
            ) : (
              <div className="surface-panel divide-y divide-[var(--border-hairline)] overflow-hidden">
                {ergebnis.mieter_abrechnungen.map((m) => {
                  const isExpanded = Boolean(expandedVertraege[m.vertrag_id]);
                  const istNachzahlung = m.saldo_cent > 0;
                  const istGuthaben = m.saldo_cent < 0;

                  return (
                    <div key={m.vertrag_id}>
                      <div className="p-5">
                        <ListCardHeader
                          stackBelow="3xl"
                          className="items-center"
                          actionsClassName="gap-x-5 gap-y-2 tabular-nums"
                          actions={
                            <>
                              <div className="text-left @3xl:text-right text-xs">
                                <div className="text-[var(--text-muted)]">
                                  Kosten / Vorauszahlung
                                </div>
                                <div className="font-medium text-[var(--text-primary)]">
                                  {formatCent(m.summe_kosten_cent)} /{" "}
                                  {formatCent(m.vorauszahlungen_cent)}
                                </div>
                              </div>

                              <div className="text-left @3xl:text-right text-xs min-w-[7rem]">
                                <div className="text-[var(--text-muted)]">
                                  {istNachzahlung
                                    ? "Nachzahlung"
                                    : istGuthaben
                                      ? "Guthaben"
                                      : "Saldo"}
                                </div>
                                <div
                                  className={`text-sm font-bold ${
                                    istGuthaben
                                      ? "text-[var(--accent-text)]"
                                      : istNachzahlung
                                        ? "text-amber-700 dark:text-amber-300"
                                        : "text-[var(--text-primary)]"
                                  }`}
                                >
                                  {formatCent(Math.abs(m.saldo_cent))}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedVertraege((prev) => ({
                                      ...prev,
                                      [m.vertrag_id]: !prev[m.vertrag_id],
                                    }))
                                  }
                                  aria-expanded={isExpanded}
                                  className="btn-ghost text-xs px-2.5 py-1.5"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  )}
                                  Positionen
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handlePrintAbrechnungen([m.vertrag_id])
                                  }
                                  className="btn-ghost text-xs px-2.5 py-1.5"
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                  Abrechnung drucken
                                </button>
                              </div>
                            </>
                          }
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                                {formatEmpfaengerName(m.mietername, m.mitmieter)}
                              </h3>
                              <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                                {m.einheit_bezeichnung}
                              </span>
                              {m.bereits_abgeschlossen && (
                                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                                  Im Mietkonto gebucht
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] tabular-nums">
                              <span>
                                Zeitraum: {formatDatum(m.zeitraum_von)} –{" "}
                                {formatDatum(m.zeitraum_bis)} ({m.aktive_tage} /{" "}
                                {m.periode_tage} Tage)
                              </span>
                              <span>
                                Fläche:{" "}
                                {formatWohnflaeche(m.wohnflaeche_hundertstel)}
                              </span>
                              {m.lohnanteil_35a_cent > 0 && (
                                <span className="text-[var(--accent-text)] font-medium">
                                  § 35a Lohnanteil:{" "}
                                  {formatCent(m.lohnanteil_35a_cent)}
                                </span>
                              )}
                            </div>
                          </div>
                        </ListCardHeader>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/45 px-5 py-3.5">
                          {m.positionen.length === 0 ? (
                            <div className="text-xs text-[var(--text-muted)]">
                              Keine umlagefähigen Kostenpositionen in diesem
                              Zeitraum.
                            </div>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs tabular-nums">
                                <thead>
                                  <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                                    <th className="py-1.5 pr-3">Kostenart</th>
                                    <th className="py-1.5 px-3">Schlüssel / Basis</th>
                                    <th className="py-1.5 px-3 text-right">
                                      Gesamtkosten
                                    </th>
                                    <th className="py-1.5 px-3 text-right">
                                      Einheit-Anteil
                                    </th>
                                    <th className="py-1.5 px-3 text-right">
                                      Zeitanteil
                                    </th>
                                    <th className="py-1.5 px-3 text-right">
                                      Mieterbetrag
                                    </th>
                                    <th className="py-1.5 pl-3 text-right">
                                      § 35a
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--border-hairline)]">
                                  {m.positionen.map((p) => (
                                    <tr
                                      key={p.kostenart}
                                      className="text-[var(--text-secondary)]"
                                    >
                                      <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                                        {p.kostenart_bezeichnung}
                                      </td>
                                      <td className="py-2 px-3">
                                        {p.verteilungsbasis_label}
                                      </td>
                                      <td className="py-2 px-3 text-right">
                                        {formatCent(p.gesamtkosten_cent)}
                                      </td>
                                      <td className="py-2 px-3 text-right">
                                        {p.einheit_anteil_label} (
                                        {formatCent(p.anteil_einheit_cent)})
                                      </td>
                                      <td className="py-2 px-3 text-right">
                                        {p.zeitanteil_tage} / {p.periode_tage} T.
                                      </td>
                                      <td className="py-2 px-3 text-right font-semibold text-[var(--text-primary)]">
                                        {formatCent(p.mieter_betrag_cent)}
                                      </td>
                                      <td className="py-2 pl-3 text-right">
                                        {p.lohnanteil_35a_cent > 0
                                          ? formatCent(p.lohnanteil_35a_cent)
                                          : "—"}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}

      {nkPrintPortal}

      <ConfirmDialog
        open={abschliessenConfirmOpen}
        title="Nebenkostenabrechnung abschließen und ins Mietkonto übernehmen"
        message={
          ergebnis
            ? `Für „${ergebnis.objekt_bezeichnung}“ (${formatDatum(ergebnis.zeitraum_von)} – ${formatDatum(ergebnis.zeitraum_bis)}) werden für alle Mieter mit Saldo ≠ 0,00 € offene Vorjahres-Abrechnungsbuchungen im Mietkonto erzeugt oder aktualisiert. Fortfahren?`
            : ""
        }
        confirmLabel="Abschließen & übernehmen"
        destructive={false}
        busy={abschliessenBusy}
        onCancel={() => {
          if (!abschliessenBusy) setAbschliessenConfirmOpen(false);
        }}
        onConfirm={() => void executeAbschliessen()}
      />
    </div>
  );
}
