import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Printer, X } from "lucide-react";
import type {
  DarlehenBerechnung,
  DarlehenTyp,
  Einheit,
  FinanzierungenUebersicht,
  Mietkondition,
  Objekt,
  VermieterAbsender,
  Vertrag,
  Zaehler,
  ZaehlerArt,
} from "../types/domain";
import {
  formatCent,
  formatDatum,
  formatIban,
  formatWohnflaeche,
  formatZinssatzBp,
  getHeuteIso,
} from "../lib/format";
import {
  formatEmpfaengerName,
  getAbsenderKontaktZeile,
  getAbsenderVollerName,
  hasAbsenderDetails,
  loadVermieterAbsender,
  syncAbsenderFromEinstellungen,
} from "../lib/absender";
import {
  einheiten_liste,
  einstellungen_laden,
  finanzierungen_uebersicht,
  mietkonditionen_nach_vertrag,
  objekte_liste,
  vertraege_liste,
  zaehler_liste,
} from "../lib/tauri";
import { useEscapeKey } from "../lib/useEscapeKey";

export interface NotfallmappeModalProps {
  open: boolean;
  onClose: () => void;
}

const DARLEHEN_TYP_LABEL: Record<DarlehenTyp, string> = {
  annuitaet: "Annuität",
  endfaellig: "Endfällig",
  bauspar: "Bauspar",
  privat: "Privat",
};

const ZAEHLER_ART_LABEL: Record<ZaehlerArt, string> = {
  kaltwasser: "Kaltwasser",
  warmwasser: "Warmwasser",
  heizung: "Heizung",
  strom_allgemein: "Allgemeinstrom",
  gas: "Gas",
  sonstiges: "Sonstiges",
};

function waehleAktivenVertrag(
  vertraege: Vertrag[],
  einheitId: number,
  heuteIso: string,
): Vertrag | null {
  const aktiv = vertraege
    .filter(
      (v) =>
        v.einheit_id === einheitId &&
        v.vertragsbeginn <= heuteIso &&
        (!v.vertragsende || v.vertragsende >= heuteIso),
    )
    .sort((a, b) => b.vertragsbeginn.localeCompare(a.vertragsbeginn));
  return aktiv[0] ?? null;
}

function waehleAktuelleKondition(
  konditionen: Mietkondition[],
  heuteIso: string,
): Mietkondition | null {
  if (konditionen.length === 0) return null;
  const sortiert = [...konditionen].sort((a, b) =>
    a.gueltig_ab.localeCompare(b.gueltig_ab),
  );
  let aktuell: Mietkondition | null = null;
  for (const k of sortiert) {
    if (k.gueltig_ab <= heuteIso) {
      aktuell = k;
    }
  }
  return aktuell ?? sortiert[0];
}

function getEffektiveNutzungLabel(
  einheit: Einheit,
  aktiverVertrag: Vertrag | null,
): string {
  if (einheit.nutzungsart === "eigengenutzt") return "Eigengenutzt";
  if (aktiverVertrag) return "Vermietet";
  return "Leerstand";
}

export function NotfallmappeModal({ open, onClose }: NotfallmappeModalProps) {
  const heuteIso = useMemo(() => getHeuteIso(), []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [absender, setAbsender] = useState<VermieterAbsender>(() =>
    loadVermieterAbsender(),
  );
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [vertraege, setVertraege] = useState<Vertrag[]>([]);
  const [konditionenByVertrag, setKonditionenByVertrag] = useState<
    Record<number, Mietkondition[]>
  >({});
  const [finanzierungen, setFinanzierungen] =
    useState<FinanzierungenUebersicht | null>(null);
  const [zaehlerListe, setZaehlerListe] = useState<Zaehler[]>([]);

  const loadSeqRef = useRef(0);

  useEscapeKey(open, onClose);

  useEffect(() => {
    function handleAfterPrint() {
      document.body.classList.remove("printing-notfallmappe");
    }
    window.addEventListener("afterprint", handleAfterPrint);
    return () => {
      window.removeEventListener("afterprint", handleAfterPrint);
      document.body.classList.remove("printing-notfallmappe");
    };
  }, []);

  const ladeDaten = useCallback(async () => {
    if (!open) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [einst, objs, einhs, verts, fin, zaehlers, kondMap] =
        await Promise.all([
          einstellungen_laden(),
          objekte_liste(),
          einheiten_liste(),
          vertraege_liste(),
          finanzierungen_uebersicht(heuteIso, null),
          zaehler_liste(null),
          mietkonditionen_nach_vertrag(),
        ]);
      if (seq !== loadSeqRef.current) return;

      const synced = syncAbsenderFromEinstellungen(einst);
      setAbsender(synced.absender);
      setObjekte(objs);
      setEinheiten(einhs);
      setVertraege(verts);
      setKonditionenByVertrag(kondMap);
      setFinanzierungen(fin);
      setZaehlerListe(zaehlers);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Daten für die Notfallmappe konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [open, heuteIso]);

  useEffect(() => {
    void ladeDaten();
  }, [ladeDaten]);

  const sortierteObjekte = useMemo(
    () =>
      [...objekte].sort(
        (a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de") || a.id - b.id,
      ),
    [objekte],
  );

  const objektMap = useMemo(
    () => new Map(objekte.map((o) => [o.id, o])),
    [objekte],
  );

  const einheitMap = useMemo(
    () => new Map(einheiten.map((e) => [e.id, e])),
    [einheiten],
  );

  const einheitenMitVertrag = useMemo(() => {
    return einheiten.map((einheit) => {
      const aktiverVertrag = waehleAktivenVertrag(
        vertraege,
        einheit.id,
        heuteIso,
      );
      const kondition = aktiverVertrag
        ? waehleAktuelleKondition(
            konditionenByVertrag[aktiverVertrag.id] ?? [],
            heuteIso,
          )
        : null;
      return { einheit, aktiverVertrag, kondition };
    });
  }, [einheiten, vertraege, konditionenByVertrag, heuteIso]);

  const aktiveVertraegeAnzahl = useMemo(
    () => einheitenMitVertrag.filter((item) => item.aktiverVertrag !== null).length,
    [einheitenMitVertrag],
  );

  const aktiveDarlehen = useMemo<DarlehenBerechnung[]>(
    () =>
      (finanzierungen?.darlehen ?? []).filter(
        (d) => d.darlehen.status === "aktiv",
      ),
    [finanzierungen],
  );

  const aktiveZaehler = useMemo(
    () =>
      zaehlerListe
        .filter((z) => z.aktiv)
        .sort((a, b) => {
          const objA = objektMap.get(a.objekt_id)?.bezeichnung ?? "";
          const objB = objektMap.get(b.objekt_id)?.bezeichnung ?? "";
          return (
            objA.localeCompare(objB, "de") ||
            (a.einheit_id ?? 0) - (b.einheit_id ?? 0) ||
            a.art.localeCompare(b.art, "de") ||
            a.bezeichnung.localeCompare(b.bezeichnung, "de")
          );
        }),
    [zaehlerListe, objektMap],
  );

  function handlePrint() {
    document.body.classList.add("printing-notfallmappe");
    window.print();
  }

  if (!open) return null;

  const absenderName = getAbsenderVollerName(absender);
  const absenderKontakt = getAbsenderKontaktZeile(absender);
  const absenderAnschrift = [absender.strasse, absender.plz_ort]
    .filter((s) => Boolean(s?.trim()))
    .join(", ");
  const telefonText = [
    absender.telefon_festnetz?.trim()
      ? `Festnetz: ${absender.telefon_festnetz.trim()}`
      : "",
    absender.telefon_mobil?.trim()
      ? `Mobil: ${absender.telefon_mobil.trim()}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const gesamtRestschuldAktive = aktiveDarlehen.reduce(
    (sum, d) => sum + d.aktuelle_restschuld_cent,
    0,
  );
  const gesamtRateAktive = aktiveDarlehen.reduce(
    (sum, d) => sum + d.monatliche_rate_cent,
    0,
  );

  const printPortal =
    typeof document !== "undefined"
      ? createPortal(
          <div
            id="notfallmappe-print-root"
            className="hidden print:block bg-white text-[#141413] text-xs leading-relaxed"
          >
            {/* Deckkopf */}
            <header className="border-b border-[#D1CCC0] pb-3.5 mb-5 flex items-start justify-between gap-6">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-widest text-[#1A4D2E]">
                  Notfallmappe · Bestandsübersicht
                </div>
                <h1 className="mt-1 text-xl font-bold tracking-[-0.02em] text-[#141413]">
                  Vermieter- &amp; Immobilien-Notfallmappe
                </h1>
                <p className="mt-1 text-xs italic text-[#5C5A52]">
                  Wichtige Bestandsübersicht für Angehörige, Bevollmächtigte und
                  Verwalter
                </p>
              </div>
              <div className="text-right text-xs text-[#5C5A52] shrink-0 tabular-nums">
                <div>
                  Erstellt am:{" "}
                  <strong className="text-[#141413]">
                    {formatDatum(heuteIso)}
                  </strong>
                </div>
                <div className="mt-1">
                  {sortierteObjekte.length}{" "}
                  {sortierteObjekte.length === 1 ? "Objekt" : "Objekte"} ·{" "}
                  {einheiten.length}{" "}
                  {einheiten.length === 1 ? "Einheit" : "Einheiten"} ·{" "}
                  {aktiveDarlehen.length} Darlehen
                </div>
              </div>
            </header>

            {/* 1. Stammdaten & Kontakte (Vermieter) */}
            <section className="mb-5 break-inside-avoid">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#1A4D2E] border-b border-[#E5E1D8] pb-1 mb-2.5">
                1. Stammdaten &amp; Kontakte (Vermieter)
              </h2>
              <div className="rounded-lg border border-[#E5E1D8] p-3.5">
                <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs">
                  <div>
                    <div className="text-[11px] text-[#8A877D]">
                      Name / Eigentümer
                    </div>
                    <div className="font-semibold text-[#141413]">
                      {absenderName || "Nicht hinterlegt"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8A877D]">Anschrift</div>
                    <div className="font-medium text-[#141413]">
                      {absenderAnschrift || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8A877D]">E-Mail</div>
                    <div className="font-medium text-[#141413]">
                      {absender.email?.trim() || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8A877D]">
                      Telefon / Mobil
                    </div>
                    <div className="font-medium text-[#141413] tabular-nums">
                      {telefonText || absenderKontakt || "—"}
                    </div>
                  </div>
                  <div className="col-span-2 pt-1 border-t border-[#E5E1D8]">
                    <div className="text-[11px] text-[#8A877D]">
                      Bankverbindung (IBAN)
                    </div>
                    <div className="font-mono font-medium text-[#141413] tabular-nums">
                      {formatIban(absender.iban)}
                    </div>
                  </div>
                </div>
                <div className="mt-2.5 pt-2 border-t border-[#E5E1D8] text-[11px] text-[#5C5A52]">
                  Hinweis für Angehörige / Bevollmächtigte: Wichtige
                  Bestandsübersicht für Angehörige, Bevollmächtigte und
                  Verwalter. Originale von Mietverträgen, Darlehensunterlagen
                  und Belegen befinden sich im lokalen Enhed-Datenordner sowie
                  in den zugehörigen Objektakten.
                </div>
              </div>
            </section>

            {/* 2. Objekte, Einheiten & Mietverträge */}
            <section className="mb-5">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#1A4D2E] border-b border-[#E5E1D8] pb-1 mb-2.5">
                2. Objekte, Einheiten &amp; Mietverträge
              </h2>
              {sortierteObjekte.length === 0 ? (
                <p className="text-xs text-[#5C5A52]">
                  Keine Objekte erfasst.
                </p>
              ) : (
                <div className="space-y-4">
                  {sortierteObjekte.map((obj) => {
                    const objEinheiten = einheitenMitVertrag.filter(
                      (item) => item.einheit.objekt_id === obj.id,
                    );
                    const adresse = [
                      obj.strasse,
                      `${obj.plz} ${obj.ort}`.trim(),
                    ]
                      .filter(Boolean)
                      .join(", ");
                    const gebaeudeMeta = [
                      obj.baujahr ? `Baujahr ${obj.baujahr}` : "",
                      obj.heizungsart ? `Heizung: ${obj.heizungsart}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ");

                    return (
                      <div
                        key={obj.id}
                        className="rounded-lg border border-[#E5E1D8] overflow-hidden break-inside-avoid"
                      >
                        <div className="bg-[#F6F5F1] px-3 py-2 border-b border-[#E5E1D8] flex flex-wrap items-baseline justify-between gap-2">
                          <div>
                            <span className="font-bold text-[#141413]">
                              {obj.bezeichnung}
                            </span>
                            {adresse && (
                              <span className="ml-2 text-[#5C5A52]">
                                · {adresse}
                              </span>
                            )}
                          </div>
                          {gebaeudeMeta && (
                            <span className="text-[11px] text-[#5C5A52] tabular-nums">
                              {gebaeudeMeta}
                            </span>
                          )}
                        </div>

                        {objEinheiten.length === 0 ? (
                          <div className="px-3 py-2 text-[11px] text-[#5C5A52]">
                            Keine Einheiten erfasst.
                          </div>
                        ) : (
                          <table className="w-full text-left text-[11px] border-collapse">
                            <thead>
                              <tr className="border-b border-[#E5E1D8] text-[10px] font-semibold uppercase tracking-wide text-[#5C5A52]">
                                <th className="py-1.5 px-3">Einheit</th>
                                <th className="py-1.5 px-2">Nutzung</th>
                                <th className="py-1.5 px-2 text-right">
                                  Fläche
                                </th>
                                <th className="py-1.5 px-2">
                                  Aktueller Mieter &amp; Kontakt
                                </th>
                                <th className="py-1.5 px-3 text-right">
                                  Gesamtmiete / Monat
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E5E1D8]">
                              {objEinheiten.map(
                                ({ einheit, aktiverVertrag, kondition }) => {
                                  const gesamtCent = kondition
                                    ? kondition.kaltmiete_cent +
                                      kondition.nk_vorauszahlung_cent
                                    : null;
                                  const mieterText = aktiverVertrag
                                    ? formatEmpfaengerName(
                                        aktiverVertrag.mietername,
                                        aktiverVertrag.mitmieter,
                                      )
                                    : "—";

                                  return (
                                    <tr key={einheit.id}>
                                      <td className="py-1.5 px-3 font-medium text-[#141413]">
                                        {einheit.bezeichnung}
                                      </td>
                                      <td className="py-1.5 px-2 text-[#5C5A52]">
                                        {getEffektiveNutzungLabel(
                                          einheit,
                                          aktiverVertrag,
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2 text-right whitespace-nowrap tabular-nums">
                                        {formatWohnflaeche(
                                          einheit.wohnflaeche_hundertstel,
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2">
                                        <div className="font-medium text-[#141413]">
                                          {mieterText}
                                        </div>
                                        {aktiverVertrag?.kontaktdaten && (
                                          <div className="text-[10px] text-[#5C5A52]">
                                            {aktiverVertrag.kontaktdaten}
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-1.5 px-3 text-right whitespace-nowrap tabular-nums">
                                        {gesamtCent !== null && kondition ? (
                                          <div>
                                            <div className="font-semibold text-[#141413]">
                                              {formatCent(gesamtCent)}
                                            </div>
                                            <div className="text-[10px] text-[#5C5A52]">
                                              Kalt{" "}
                                              {formatCent(
                                                kondition.kaltmiete_cent,
                                              )}{" "}
                                              + NK{" "}
                                              {formatCent(
                                                kondition.nk_vorauszahlung_cent,
                                              )}
                                            </div>
                                          </div>
                                        ) : (
                                          <span className="text-[#8A877D]">
                                            —
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                },
                              )}
                            </tbody>
                          </table>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 3. Aktive Finanzierungen & Darlehen */}
            <section className="mb-5 break-inside-avoid">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#1A4D2E] border-b border-[#E5E1D8] pb-1 mb-2.5">
                3. Aktive Finanzierungen &amp; Darlehen
              </h2>
              {aktiveDarlehen.length === 0 ? (
                <p className="text-xs text-[#5C5A52]">
                  Keine aktiven Darlehen erfasst.
                </p>
              ) : (
                <div className="rounded-lg border border-[#E5E1D8] overflow-hidden">
                  <table className="w-full text-left text-[11px] border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E1D8] bg-[#F6F5F1] text-[10px] font-semibold uppercase tracking-wide text-[#5C5A52]">
                        <th className="py-1.5 px-3">Darlehen</th>
                        <th className="py-1.5 px-2">Bank</th>
                        <th className="py-1.5 px-2">Darlehens-Nr.</th>
                        <th className="py-1.5 px-2 text-right">Monatl. Rate</th>
                        <th className="py-1.5 px-2 text-right">Restschuld</th>
                        <th className="py-1.5 px-2 text-right">Zinssatz</th>
                        <th className="py-1.5 px-3 text-right">
                          Zinsbindungsende
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E1D8]">
                      {aktiveDarlehen.map((d) => (
                        <tr key={d.darlehen.id}>
                          <td className="py-1.5 px-3">
                            <div className="font-medium text-[#141413]">
                              {d.darlehen.bezeichnung}
                            </div>
                            <div className="text-[10px] text-[#5C5A52]">
                              {DARLEHEN_TYP_LABEL[d.darlehen.typ]}
                            </div>
                          </td>
                          <td className="py-1.5 px-2 text-[#141413]">
                            {d.darlehen.bank}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-[10px] text-[#5C5A52]">
                            {d.darlehen.darlehensnummer?.trim() || "—"}
                          </td>
                          <td className="py-1.5 px-2 text-right whitespace-nowrap tabular-nums">
                            {formatCent(d.monatliche_rate_cent)}
                          </td>
                          <td className="py-1.5 px-2 text-right whitespace-nowrap font-semibold text-[#141413] tabular-nums">
                            {formatCent(d.aktuelle_restschuld_cent)}
                          </td>
                          <td className="py-1.5 px-2 text-right whitespace-nowrap tabular-nums">
                            {formatZinssatzBp(d.darlehen.zinssatz_bp)}
                          </td>
                          <td className="py-1.5 px-3 text-right whitespace-nowrap tabular-nums">
                            {d.darlehen.zinsbindung_ende
                              ? formatDatum(d.darlehen.zinsbindung_ende)
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-[#D1CCC0] bg-[#F6F5F1] font-semibold text-[#141413] tabular-nums">
                        <td className="py-1.5 px-3" colSpan={3}>
                          Summe aktive Darlehen ({aktiveDarlehen.length})
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">
                          {formatCent(gesamtRateAktive)}
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">
                          {formatCent(gesamtRestschuldAktive)}
                        </td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>

            {/* 4. Zähler & Versorger */}
            <section className="mb-5 break-inside-avoid">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#1A4D2E] border-b border-[#E5E1D8] pb-1 mb-2.5">
                4. Zähler &amp; Versorger
              </h2>
              {aktiveZaehler.length === 0 ? (
                <p className="text-xs text-[#5C5A52]">
                  Keine aktiven Zähler erfasst.
                </p>
              ) : (
                <div className="rounded-lg border border-[#E5E1D8] overflow-hidden">
                  <table className="w-full text-left text-[11px] border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E1D8] bg-[#F6F5F1] text-[10px] font-semibold uppercase tracking-wide text-[#5C5A52]">
                        <th className="py-1.5 px-3">Objekt / Einheit</th>
                        <th className="py-1.5 px-2">Art</th>
                        <th className="py-1.5 px-2">Bezeichnung</th>
                        <th className="py-1.5 px-2">Zählernummer</th>
                        <th className="py-1.5 px-2">Einheit</th>
                        <th className="py-1.5 px-3 text-right">Eichfrist</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E1D8]">
                      {aktiveZaehler.map((z) => {
                        const objName =
                          objektMap.get(z.objekt_id)?.bezeichnung ??
                          `Objekt #${z.objekt_id}`;
                        const einhName = z.einheit_id
                          ? einheitMap.get(z.einheit_id)?.bezeichnung ??
                            `Einheit #${z.einheit_id}`
                          : "Allgemein";
                        return (
                          <tr key={z.id}>
                            <td className="py-1.5 px-3">
                              <span className="font-medium text-[#141413]">
                                {objName}
                              </span>
                              <span className="text-[#5C5A52]">
                                {" "}
                                · {einhName}
                              </span>
                            </td>
                            <td className="py-1.5 px-2 text-[#5C5A52]">
                              {ZAEHLER_ART_LABEL[z.art]}
                            </td>
                            <td className="py-1.5 px-2 font-medium text-[#141413]">
                              {z.bezeichnung}
                            </td>
                            <td className="py-1.5 px-2 font-mono text-[10px] text-[#141413]">
                              {z.zaehlernummer}
                            </td>
                            <td className="py-1.5 px-2 text-[#5C5A52]">
                              {z.einheit_label}
                            </td>
                            <td className="py-1.5 px-3 text-right whitespace-nowrap tabular-nums">
                              {z.eichfrist_bis
                                ? formatDatum(z.eichfrist_bis)
                                : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <footer className="mt-5 pt-2.5 border-t border-[#E5E1D8] text-[10px] text-[#5C5A52] flex flex-wrap justify-between gap-2 tabular-nums">
              <span>
                Enhed · Notfallmappe · Stand {formatDatum(heuteIso)}
              </span>
              <span>
                {[absenderName, absenderAnschrift].filter(Boolean).join(" · ") ||
                  "Vertraulich aufbewahren"}
              </span>
            </footer>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <div
        className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4 print:hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notfallmappe-modal-title"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="card w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
          <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
            <div className="min-w-0">
              <h3
                id="notfallmappe-modal-title"
                className="text-base font-semibold text-[var(--text-primary)] truncate"
              >
                Notfallmappe (PDF)
              </h3>
              <p className="text-xs text-[var(--text-muted)] truncate">
                Wichtige Bestandsübersicht für Angehörige, Bevollmächtigte und
                Verwalter · Stand {formatDatum(heuteIso)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handlePrint}
                disabled={loading}
                className="btn-secondary text-xs px-3 py-1.5"
              >
                <Printer className="h-3.5 w-3.5" />
                Notfallmappe drucken / PDF
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                {error}
              </div>
            )}

            {loading ? (
              <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                Bestandsdaten für die Notfallmappe werden zusammengestellt …
              </div>
            ) : (
              <>
                {!hasAbsenderDetails(absender) && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      Vermieter- und Bankdaten sind noch unvollständig. Sie
                      können sie jederzeit unter{" "}
                      <strong>Einstellungen → Vermieter &amp; Bank</strong>{" "}
                      ergänzen.
                    </span>
                  </div>
                )}

                {/* Freistehende Inline-Zusammenfassung ohne 4-Felder-Kasten */}
                <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5 border-b border-[var(--border-hairline)] pb-3 text-xs text-[var(--text-secondary)] tabular-nums">
                  <span>
                    <strong className="text-sm font-semibold text-[var(--text-primary)]">
                      {sortierteObjekte.length}
                    </strong>{" "}
                    {sortierteObjekte.length === 1 ? "Objekt" : "Objekte"}
                  </span>
                  <span>
                    <strong className="text-sm font-semibold text-[var(--text-primary)]">
                      {einheiten.length}
                    </strong>{" "}
                    {einheiten.length === 1 ? "Einheit" : "Einheiten"} (
                    {aktiveVertraegeAnzahl} aktiv vermietet)
                  </span>
                  <span>
                    <strong className="text-sm font-semibold text-[var(--text-primary)]">
                      {aktiveDarlehen.length}
                    </strong>{" "}
                    aktive Darlehen
                    {aktiveDarlehen.length > 0
                      ? ` · ${formatCent(gesamtRestschuldAktive)}`
                      : ""}
                  </span>
                  <span>
                    <strong className="text-sm font-semibold text-[var(--text-primary)]">
                      {aktiveZaehler.length}
                    </strong>{" "}
                    aktive Zähler
                  </span>
                </div>

                {/* Kompakte Vorschau der 4 Abschnitte */}
                <section className="surface-panel divide-y divide-[var(--border-hairline)]">
                  <div className="px-4 py-3 space-y-1">
                    <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      1. Vermieter &amp; Kontakte
                    </div>
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      {absenderName || "Nicht hinterlegt"}
                      {absenderAnschrift ? ` · ${absenderAnschrift}` : ""}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap gap-x-4 gap-y-0.5 tabular-nums">
                      <span>{absenderKontakt || "Keine Kontaktdaten"}</span>
                      <span className="font-mono">
                        IBAN: {formatIban(absender.iban)}
                      </span>
                    </div>
                  </div>

                  <div className="px-4 py-3 space-y-1.5">
                    <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      2. Objekte, Einheiten &amp; Mietverträge
                    </div>
                    {sortierteObjekte.length === 0 ? (
                      <div className="text-xs text-[var(--text-muted)]">
                        Keine Objekte erfasst.
                      </div>
                    ) : (
                      <div className="space-y-1.5 text-xs">
                        {sortierteObjekte.map((obj) => {
                          const objEinh = einheitenMitVertrag.filter(
                            (e) => e.einheit.objekt_id === obj.id,
                          );
                          const aktivCount = objEinh.filter(
                            (e) => e.aktiverVertrag !== null,
                          ).length;
                          return (
                            <div
                              key={obj.id}
                              className="flex flex-wrap items-baseline justify-between gap-2"
                            >
                              <span className="font-medium text-[var(--text-primary)]">
                                {obj.bezeichnung}
                                {obj.ort ? ` (${obj.ort})` : ""}
                              </span>
                              <span className="text-[var(--text-secondary)] tabular-nums">
                                {objEinh.length}{" "}
                                {objEinh.length === 1 ? "Einheit" : "Einheiten"}{" "}
                                · {aktivCount} aktiv vermietet
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="px-4 py-3 space-y-1.5">
                    <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      3. Aktive Finanzierungen &amp; Darlehen
                    </div>
                    {aktiveDarlehen.length === 0 ? (
                      <div className="text-xs text-[var(--text-muted)]">
                        Keine aktiven Darlehen erfasst.
                      </div>
                    ) : (
                      <div className="space-y-1 text-xs">
                        {aktiveDarlehen.map((d) => (
                          <div
                            key={d.darlehen.id}
                            className="flex flex-wrap items-baseline justify-between gap-2"
                          >
                            <span className="text-[var(--text-primary)]">
                              <span className="font-medium">
                                {d.darlehen.bezeichnung}
                              </span>
                              <span className="text-[var(--text-muted)]">
                                {" "}
                                · {d.darlehen.bank}
                              </span>
                            </span>
                            <span className="text-[var(--text-secondary)] tabular-nums">
                              Rate {formatCent(d.monatliche_rate_cent)} ·
                              Restschuld {formatCent(d.aktuelle_restschuld_cent)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="px-4 py-3 space-y-1">
                    <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      4. Zähler &amp; Versorger
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                      {aktiveZaehler.length === 0
                        ? "Keine aktiven Zähler erfasst."
                        : `${aktiveZaehler.length} aktive Zähler mit Zählernummern und Eichfristen enthalten.`}
                    </div>
                  </div>
                </section>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-6 py-3.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary"
            >
              Schließen
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={loading}
              className="btn-primary"
            >
              <Printer className="h-4 w-4" />
              Notfallmappe drucken / PDF
            </button>
          </div>
        </div>
      </div>

      {printPortal}
    </>
  );
}
