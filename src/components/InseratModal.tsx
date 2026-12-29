import { SegmentedControl } from "./ui/ActionControls";
import { namen } from "../lib/ki";
import { formatCentInput, parseEuroToCent } from "../lib/format";
import { ConfirmDialog } from "./ConfirmDialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  FolderDown,
  Image as ImageIcon,
  Printer,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import type {
  Einheit,
  InseratExportErgebnis,
  MedienKategorie,
  Medium,
  Mietkondition,
  Objekt,
  VermieterAbsender,
} from "../types/domain";
import {
  formatCent,
  formatDateigroesse,
  formatDatum,
  formatWohnflaeche,
  formatZimmerzahl,
  getHeuteIso,
} from "../lib/format";
import {
  addDaysIso,
  getAbsenderKontaktZeile,
  getAbsenderVollerName,
  loadVermieterAbsender,
  syncAbsenderFromEinstellungen,
} from "../lib/absender";
import {
  dialog_ordner_waehlen,
  einstellungen_laden,
  inserat_paket_exportieren,
  isTauriRuntime,
  ki_inseratstext_formulieren,
  medien_auflisten,
  medium_datei_lesen,
  mietkonditionen_liste,
  vertraege_liste,
} from "../lib/tauri";
import { useEscapeKey } from "../lib/useEscapeKey";
import { CopyButton } from "./ui/CopyButton";

export interface InseratModalProps {
  open: boolean;
  objekt: Objekt;
  einheit: Einheit;
  kondition?: Mietkondition | null;
  bezugsfreiAb?: string | null;
  onClose: () => void;
}

interface GegPruefung {
  istBefreit: boolean;
  istVollstaendig: boolean;
  abgelaufen: boolean;
  fehlend: string[];
  hinweise: string[];
}

const ENERGIE_TYP_LABEL: Record<string, string> = {
  bedarf: "Bedarfsausweis",
  verbrauch: "Verbrauchsausweis",
  befreit: "Befreit (z. B. Denkmalschutz)",
};

const KATEGORIE_BADGE: Record<MedienKategorie, string> = {
  grundriss_inserat: "Grundriss",
  grundriss_original: "Original-Grundriss",
  foto: "Foto",
  energieausweis: "Energieausweis",
  flaechenberechnung: "Flächenberechnung",
  vertrag: "Vertrag",
  uebergabe: "Übergabe",
  sonstiges: "Dokument",
};

function istBildMime(mimeType: string): boolean {
  return (
    mimeType === "image/jpeg" ||
    mimeType === "image/png" ||
    mimeType === "image/webp"
  );
}

export function pruefeGegPflichtangaben(
  objekt: Objekt,
  heuteIso: string,
): GegPruefung {
  if (objekt.energieausweis_typ === "befreit") {
    return {
      istBefreit: true,
      istVollstaendig: true,
      abgelaufen: false,
      fehlend: [],
      hinweise: [],
    };
  }

  const fehlend: string[] = [];
  const hinweise: string[] = [];

  if (!objekt.energieausweis_typ) {
    fehlend.push("Energieausweis-Typ (Bedarf / Verbrauch)");
  }
  if (
    objekt.energiekennwert === null ||
    objekt.energiekennwert === undefined
  ) {
    fehlend.push("Energiekennwert (kWh/(m²·a))");
  }
  if (!objekt.heizungsart?.trim()) {
    fehlend.push("Wesentlicher Energieträger / Heizungsart");
  }
  if (!objekt.baujahr) {
    fehlend.push("Baujahr");
  }
  if (!objekt.energie_gueltig_bis) {
    fehlend.push("Gültigkeitsdatum des Energieausweises");
  }

  const abgelaufen = Boolean(
    objekt.energie_gueltig_bis && objekt.energie_gueltig_bis < heuteIso,
  );
  if (abgelaufen && objekt.energie_gueltig_bis) {
    hinweise.push(
      `Der hinterlegte Energieausweis ist am ${formatDatum(objekt.energie_gueltig_bis)} abgelaufen.`,
    );
  }
  if (fehlend.length > 0) {
    hinweise.push(`Fehlende Pflichtangaben (§ 87 GEG): ${fehlend.join(", ")}.`);
  }

  return {
    istBefreit: false,
    istVollstaendig: fehlend.length === 0 && !abgelaufen,
    abgelaufen,
    fehlend,
    hinweise,
  };
}

function sortiereInseratMedien(medien: Medium[]): Medium[] {
  const rank = (m: Medium): number => {
    if (m.ist_titelbild) return 0;
    if (m.kategorie === "grundriss_inserat") return 1;
    if (m.kategorie === "foto") return 2;
    return 3;
  };
  return [...medien].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    const scopeA = a.einheit_id !== null ? 0 : 1;
    const scopeB = b.einheit_id !== null ? 0 : 1;
    if (scopeA !== scopeB) return scopeA - scopeB;
    return a.sortierung - b.sortierung || a.id - b.id;
  });
}

function waehleAktiveOderNaechsteKondition(
  kondList: Mietkondition[],
  heuteIso: string,
): Mietkondition | null {
  if (kondList.length === 0) return null;
  const aktive = kondList
    .filter((k) => k.gueltig_ab <= heuteIso)
    .sort((a, b) => b.gueltig_ab.localeCompare(a.gueltig_ab));
  if (aktive.length > 0) return aktive[0];
  const kuenftige = [...kondList].sort((a, b) =>
    a.gueltig_ab.localeCompare(b.gueltig_ab),
  );
  return kuenftige[0] ?? null;
}

export function buildInseratFaktenText(params: {
  objekt: Objekt;
  einheit: Einheit;
  kondition: Mietkondition | null;
  bezugsfreiAb: string | null;
}): string {
  const { objekt, einheit, kondition, bezugsfreiAb } = params;
  const adresse = [
    objekt.strasse,
    `${objekt.plz} ${objekt.ort}`.trim(),
  ]
    .filter(Boolean)
    .join(", ");

  const lines: string[] = [
    `${einheit.bezeichnung}${adresse ? ` · ${adresse}` : ` · ${objekt.bezeichnung}`}`,
    "",
    "Eckdaten der Einheit:",
    `- Wohnfläche: ${formatWohnflaeche(einheit.wohnflaeche_hundertstel)}`,
  ];

  if (
    einheit.zimmerzahl_zehntel !== null &&
    einheit.zimmerzahl_zehntel !== undefined
  ) {
    lines.push(`- Zimmer: ${formatZimmerzahl(einheit.zimmerzahl_zehntel)}`);
  }
  if (einheit.etage?.trim()) {
    lines.push(`- Etage: ${einheit.etage.trim()}`);
  }
  if (einheit.balkon_terrasse?.trim() && einheit.balkon_terrasse !== "Kein") {
    lines.push(`- Balkon / Terrasse: ${einheit.balkon_terrasse.trim()}`);
  }
  if (einheit.stellplatz?.trim() && einheit.stellplatz !== "Kein") {
    lines.push(`- Stellplatz: ${einheit.stellplatz.trim()}`);
  }
  if (einheit.ausstattung_kurz?.trim()) {
    lines.push(`- Ausstattung: ${einheit.ausstattung_kurz.trim()}`);
  }
  if (bezugsfreiAb) {
    lines.push(`- Bezugsfrei ab: ${formatDatum(bezugsfreiAb)}`);
  }

  if (kondition) {
    const warm = kondition.kaltmiete_cent + kondition.nk_vorauszahlung_cent;
    lines.push(
      "",
      "Mietkonditionen:",
      `- Kaltmiete: ${formatCent(kondition.kaltmiete_cent)} / Monat`,
      `- Nebenkostenvorauszahlung: ${formatCent(kondition.nk_vorauszahlung_cent)} / Monat`,
      `- Gesamtmiete (Warm): ${formatCent(warm)} / Monat`,
    );
  }

  const gegTeile: string[] = [];
  if (objekt.baujahr) gegTeile.push(`- Baujahr: ${objekt.baujahr}`);
  if (objekt.heizungsart?.trim()) {
    gegTeile.push(`- Heizungsart / Energieträger: ${objekt.heizungsart.trim()}`);
  }
  if (objekt.energieausweis_typ) {
    gegTeile.push(
      `- Energieausweis: ${ENERGIE_TYP_LABEL[objekt.energieausweis_typ] ?? objekt.energieausweis_typ}`,
    );
  }
  if (
    objekt.energiekennwert !== null &&
    objekt.energiekennwert !== undefined
  ) {
    gegTeile.push(
      `- Energiekennwert: ${objekt.energiekennwert} kWh/(m²·a)`,
    );
  }
  if (objekt.energie_gueltig_bis) {
    gegTeile.push(
      `- Energieausweis gültig bis: ${formatDatum(objekt.energie_gueltig_bis)}`,
    );
  }

  if (gegTeile.length > 0) {
    lines.push("", "Gebäude & Energie (§ 87 GEG):", ...gegTeile);
  }

  return lines.join("\n");
}

export function InseratModal({
  open,
  objekt,
  einheit,
  kondition = null,
  bezugsfreiAb = null,
  onClose,
}: InseratModalProps) {
  const [medien, setMedien] = useState<Medium[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [thumbCache, setThumbCache] = useState<Record<number, string>>({});
  const [resolvedKondition, setResolvedKondition] =
    useState<Mietkondition | null>(kondition);
  const [resolvedBezugsfrei, setResolvedBezugsfrei] = useState<string | null>(
    bezugsfreiAb,
  );
  const [inseratstext, setInseratstext] = useState("");
  const [kiName, setKiName] = useState("");
  const [vorschau, setVorschau] = useState(false);
  const [ersatz, setErsatz] = useState<(() => void) | null>(null);
  const [preisFehler, setPreisFehler] = useState("");
  const [vorher, setVorher] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const [absender, setAbsender] = useState<VermieterAbsender>(() =>
    loadVermieterAbsender(),
  );

  const [loading, setLoading] = useState(true);
  const [kiBusy, setKiBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportErgebnis, setExportErgebnis] =
    useState<InseratExportErgebnis | null>(null);

  const loadSeqRef = useRef(0);
  const dialogBusyRef = useRef(false);
  const heuteIso = useMemo(() => getHeuteIso(), []);
  const istDemoModus = !isTauriRuntime();

  useEscapeKey(open && !kiBusy && !exportBusy, onClose);

  // Druck-Klasse bereinigen, falls Modal während/nach Druckvorgang geschlossen wird
  useEffect(() => {
    function handleAfterPrint() {
      document.body.classList.remove("printing-expose");
    }
    window.addEventListener("afterprint", handleAfterPrint);
    return () => {
      window.removeEventListener("afterprint", handleAfterPrint);
      document.body.classList.remove("printing-expose");
    };
  }, []);

  const ladeInseratDaten = useCallback(async () => {
    if (!open) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    setExportErgebnis(null);
    try {
      const [objMedien, einhMedien, einst, allVertraege] = await Promise.all([
        medien_auflisten(objekt.id, null, null),
        medien_auflisten(null, einheit.id, null),
        einstellungen_laden(),
        kondition ? Promise.resolve([]) : vertraege_liste(),
      ]);
      if (seq !== loadSeqRef.current) return;

      // Mietkondition / Bezugsfrei-Datum ermitteln, falls nicht übergeben
      let effektiveKondition = kondition;
      let effektivesBezugsdatum = bezugsfreiAb;
      if (!effektiveKondition) {
        const einheitVertraege = allVertraege
          .filter((v) => v.einheit_id === einheit.id)
          .sort((a, b) => b.vertragsbeginn.localeCompare(a.vertragsbeginn));
        const aktivOderLetzter =
          einheitVertraege.find(
            (v) => !v.vertragsende || v.vertragsende >= heuteIso,
          ) ?? einheitVertraege[0];

        if (aktivOderLetzter) {
          if (!effektivesBezugsdatum && aktivOderLetzter.vertragsende) {
            effektivesBezugsdatum = addDaysIso(
              aktivOderLetzter.vertragsende,
              1,
            );
          }
          const kondList = await mietkonditionen_liste(aktivOderLetzter.id);
          if (seq !== loadSeqRef.current) return;
          effektiveKondition = waehleAktiveOderNaechsteKondition(
            kondList,
            heuteIso,
          );
        }
      }

      setResolvedKondition(effektiveKondition);
      setResolvedBezugsfrei(effektivesBezugsdatum);
      const anbieter = einst.ki_konfiguration.anbieter ?? "aus";
      setKiName(anbieter === "aus" ? "" : namen[anbieter]);
      setAbsender(syncAbsenderFromEinstellungen(einst).absender);

      // Deduplizieren und ausschließlich Inserats-Medien zulassen (grundriss_original immer ausgeschlossen)
      const byId = new Map<number, Medium>();
      for (const m of [...einhMedien, ...objMedien]) {
        const gehoertZuScope =
          m.einheit_id === einheit.id ||
          (m.objekt_id === objekt.id && m.einheit_id === null);
        if (
          gehoertZuScope &&
          m.fuer_inserat === true &&
          !["grundriss_original", "vertrag", "uebergabe"].includes(m.kategorie)
        ) {
          byId.set(m.id, m);
        }
      }
      const sortiert = sortiereInseratMedien(Array.from(byId.values()));
      setMedien(sortiert);
      // PDF-Anhänge und weitere Pläne müssen bewusst ausgewählt werden.
      const neuester = sortiert.filter(m => m.kategorie === "grundriss_inserat" && istBildMime(m.mime_type))
        .sort((a,b) => b.id - a.id)[0];
      setSelectedIds(sortiert.filter(m => (m.kategorie === "foto" && istBildMime(m.mime_type)) || m === neuester).map(m => m.id));
      setInseratstext(
        buildInseratFaktenText({
          objekt,
          einheit,
          kondition: effektiveKondition,
          bezugsfreiAb: effektivesBezugsdatum,
        }),
      );

      // Bild-Thumbnails für UI & Exposé-Druck laden
      const bilder = sortiert.filter((m) => istBildMime(m.mime_type));
      const entries = await Promise.all(
        bilder.map(async (m) => {
          try {
            const inhalt = await medium_datei_lesen(m.id);
            return [
              m.id,
              `data:${inhalt.mime_type};base64,${inhalt.base64_daten}`,
            ] as const;
          } catch {
            return null;
          }
        }),
      );
      if (seq !== loadSeqRef.current) return;
      const thumbs: Record<number, string> = {};
      for (const entry of entries) {
        if (entry) thumbs[entry[0]] = entry[1];
      }
      setThumbCache(thumbs);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Inseratsdaten konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [open, objekt, einheit, kondition, bezugsfreiAb, heuteIso]);

  useEffect(() => {
    setVorschau(false);
    setVorher("");
    void ladeInseratDaten();
    return () => { loadSeqRef.current++; };
  }, [ladeInseratDaten]);

  const gegPruefung = useMemo(
    () => pruefeGegPflichtangaben(objekt, heuteIso),
    [objekt, heuteIso],
  );

  const ausgewaehlteMedien = useMemo(
    () => medien.filter((m) => selectedIds.includes(m.id)),
    [medien, selectedIds],
  );

  const ausgewaehlteBilder = useMemo(
    () =>
      ausgewaehlteMedien.filter(
        (m) => istBildMime(m.mime_type) && Boolean(thumbCache[m.id]),
      ),
    [ausgewaehlteMedien, thumbCache],
  );

  function toggleMedium(id: number) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function fakten(k = resolvedKondition, datum = resolvedBezugsfrei) {
    return buildInseratFaktenText({ objekt, einheit, kondition: k, bezugsfreiAb: datum });
  }

  function ersetzen(aktion: () => void) {
    if (inseratstext.trim() && inseratstext !== fakten()) setErsatz(() => aktion);
    else aktion();
  }

  function angebot(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const kalt = String(form.get("kalt")).trim();
    const nk = String(form.get("nk")).trim();
    const k = parseEuroToCent(kalt), n = parseEuroToCent(nk);
    const datum = String(form.get("frei")) || null;
    if ((kalt || nk) && (k === null || k < 0 || n === null || n < 0)) {
      setPreisFehler("Bitte beide Beträge ab 0,00 € eintragen oder beide Felder leeren.");
      return;
    }
    setPreisFehler("");
    const neu = kalt && k !== null && n !== null ? {
      id: 0, vertrag_id: 0, gueltig_ab: heuteIso, kaltmiete_cent: k, nk_vorauszahlung_cent: n,
    } : null;
    const details = e.currentTarget.closest("details");
    ersetzen(() => {
      setResolvedKondition(neu);
      setResolvedBezugsfrei(datum);
      setVorher("");
      setInseratstext(fakten(neu, datum));
      if (details) details.open = false;
    });
  }

  async function handleKiFormulieren() {
    if (kiBusy) return;
    setKiBusy(true);
    setError(null);
    try {
      const fakten =
        inseratstext.trim() ||
        buildInseratFaktenText({
          objekt,
          einheit,
          kondition: resolvedKondition,
          bezugsfreiAb: resolvedBezugsfrei,
        });
      const text = await ki_inseratstext_formulieren(fakten);
      setVorher(inseratstext);
      setInseratstext(text);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Inseratstext konnte nicht mit KI formuliert werden.",
      );
    } finally {
      setKiBusy(false);
    }
  }

  async function handleExportPaket() {
    if (exportBusy || dialogBusyRef.current) return;
    dialogBusyRef.current = true;
    setError(null);
    setExportErgebnis(null);
    try {
      const zielOrdner = await dialog_ordner_waehlen();
      if (!zielOrdner) return;
      setExportBusy(true);
      const ergebnis = await inserat_paket_exportieren({
        einheit_id: einheit.id,
        ziel_ordner: zielOrdner,
        inseratstext,
        medien_ids: ausgewaehlteMedien.map((m) => m.id),
      });
      setExportErgebnis(ergebnis);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Inserat-Paket konnte nicht exportiert werden.",
      );
    } finally {
      dialogBusyRef.current = false;
      setExportBusy(false);
    }
  }

  function handlePrintExpose() {
    document.body.classList.add("printing-expose");
    window.print();
  }

  if (!open) return null;

  const adresseZeile = [
    objekt.strasse,
    `${objekt.plz} ${objekt.ort}`.trim(),
  ]
    .filter(Boolean)
    .join(", ");

  const absenderName = getAbsenderVollerName(absender);
  const absenderKontakt = getAbsenderKontaktZeile(absender);
  const titelBild = ausgewaehlteBilder[0] ?? null;
  const weitereBilder = titelBild ? ausgewaehlteBilder.slice(1) : [];

  const expose = (
          <div className="bg-white text-[#141413] text-sm leading-relaxed break-words">
            {/* Exposé-Kopf */}
            <header className="border-b border-[#D1CCC0] pb-4 mb-5 flex flex-wrap items-start justify-between gap-6">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-widest text-[#1A4D2E]">
                  Wohnungs-Exposé
                </div>
                <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-[#141413]">
                  {einheit.bezeichnung}
                </h1>
                <p className="mt-0.5 text-sm text-[#5C5A52]">
                  {objekt.bezeichnung}
                  {adresseZeile ? ` · ${adresseZeile}` : ""}
                </p>
              </div>
              <div className="text-right text-xs text-[#5C5A52] shrink-0 tabular-nums">
                <div>Stand: {formatDatum(heuteIso)}</div>
                {absenderName && (
                  <div className="mt-1 font-semibold text-[#141413]">
                    {absenderName}
                  </div>
                )}
                {absenderKontakt && <div>{absenderKontakt}</div>}
              </div>
            </header>

            {/* Titelbild */}
            {titelBild && thumbCache[titelBild.id] && (
              <div className="mb-5 overflow-hidden rounded-lg border border-[#E5E1D8] break-inside-avoid">
                <img
                  src={thumbCache[titelBild.id]}
                  alt={titelBild.titel}
                  className="w-full max-h-[82mm] object-contain"
                />
              </div>
            )}

            {/* Eckdaten-Tabelle */}
            <section className="mb-5 rounded-lg border border-[#E5E1D8] p-4 break-inside-avoid">
              <div className="grid grid-cols-3 gap-x-6 gap-y-2.5 text-xs tabular-nums">
                <div>
                  <div className="text-[#8A877D]">Wohnfläche</div>
                  <div className="font-semibold text-[#141413]">
                    {formatWohnflaeche(einheit.wohnflaeche_hundertstel)}
                  </div>
                </div>
                {einheit.zimmerzahl_zehntel !== null &&
                  einheit.zimmerzahl_zehntel !== undefined && (
                    <div>
                      <div className="text-[#8A877D]">Zimmer</div>
                      <div className="font-semibold text-[#141413]">
                        {formatZimmerzahl(einheit.zimmerzahl_zehntel)}
                      </div>
                    </div>
                  )}
                {einheit.etage && (
                  <div>
                    <div className="text-[#8A877D]">Etage</div>
                    <div className="font-semibold text-[#141413]">
                      {einheit.etage}
                    </div>
                  </div>
                )}
                {resolvedKondition && (
                  <>
                    <div>
                      <div className="text-[#8A877D]">Kaltmiete</div>
                      <div className="font-semibold text-[#141413]">
                        {formatCent(resolvedKondition.kaltmiete_cent)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#8A877D]">Nebenkosten</div>
                      <div className="font-semibold text-[#141413]">
                        {formatCent(resolvedKondition.nk_vorauszahlung_cent)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#8A877D]">Warmmiete</div>
                      <div className="font-semibold text-[#1A4D2E]">
                        {formatCent(
                          resolvedKondition.kaltmiete_cent +
                            resolvedKondition.nk_vorauszahlung_cent,
                        )}
                      </div>
                    </div>
                  </>
                )}
                {einheit.balkon_terrasse &&
                  einheit.balkon_terrasse !== "Kein" && (
                    <div>
                      <div className="text-[#8A877D]">Außenbereich</div>
                      <div className="font-semibold text-[#141413]">
                        {einheit.balkon_terrasse}
                      </div>
                    </div>
                  )}
                {einheit.stellplatz && einheit.stellplatz !== "Kein" && (
                  <div>
                    <div className="text-[#8A877D]">Stellplatz</div>
                    <div className="font-semibold text-[#141413]">
                      {einheit.stellplatz}
                    </div>
                  </div>
                )}
                {resolvedBezugsfrei && (
                  <div>
                    <div className="text-[#8A877D]">Bezugsfrei ab</div>
                    <div className="font-semibold text-[#141413]">
                      {formatDatum(resolvedBezugsfrei)}
                    </div>
                  </div>
                )}
              </div>
              {einheit.ausstattung_kurz && (
                <div className="mt-3 pt-2.5 border-t border-[#E5E1D8] text-xs">
                  <span className="text-[#8A877D]">Ausstattung: </span>
                  <span className="text-[#141413]">
                    {einheit.ausstattung_kurz}
                  </span>
                </div>
              )}
            </section>

            {/* Beschreibung / Anzeigentext */}
            {inseratstext.trim() && (
              <section className="mb-5">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#5C5A52] mb-2">
                  Beschreibung
                </h2>
                <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#141413]">
                  {inseratstext.trim()}
                </div>
              </section>
            )}

            {/* Gebäude & Energie (§ 87 GEG) */}
            <section className="mb-5 rounded-lg border border-[#E5E1D8] bg-[#F6F5F1] p-3.5 text-xs break-inside-avoid">
              <div className="font-semibold text-[#141413] mb-1.5">
                Gebäude- &amp; Energiedaten (§ 87 GEG)
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-[#5C5A52] tabular-nums">
                {objekt.baujahr && <span>Baujahr: {objekt.baujahr}</span>}
                {objekt.heizungsart && (
                  <span>Heizung: {objekt.heizungsart}</span>
                )}
                {objekt.energieausweis_typ && (
                  <span>
                    Ausweis:{" "}
                    {ENERGIE_TYP_LABEL[objekt.energieausweis_typ] ??
                      objekt.energieausweis_typ}
                  </span>
                )}
                {objekt.energiekennwert !== null &&
                  objekt.energiekennwert !== undefined && (
                    <span>
                      Kennwert: {objekt.energiekennwert} kWh/(m²·a)
                    </span>
                  )}
                {objekt.energie_gueltig_bis && (
                  <span>
                    Gültig bis: {formatDatum(objekt.energie_gueltig_bis)}
                  </span>
                )}
                {!objekt.baujahr &&
                  !objekt.heizungsart &&
                  !objekt.energieausweis_typ && (
                    <span>Keine Energiedaten hinterlegt.</span>
                  )}
              </div>
            </section>

            {/* Weitere ausgewählte Bilder & Grundrisse */}
            {weitereBilder.length > 0 && (
              <section className="mb-5">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#5C5A52] mb-2.5">
                  Grundriss &amp; Impressionen
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  {weitereBilder.map((m) => (
                    <figure
                      key={m.id}
                      className="rounded-lg border border-[#E5E1D8] overflow-hidden break-inside-avoid"
                    >
                      <img
                        src={thumbCache[m.id]}
                        alt={m.titel}
                        className="w-full h-44 object-contain"
                      />
                      <figcaption className="px-2.5 py-1.5 text-[11px] text-[#5C5A52]">
                        {m.titel}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </section>
            )}

            {/* Fußzeile */}
            <footer className="mt-6 pt-3 border-t border-[#E5E1D8] text-[11px] text-[#5C5A52] flex flex-wrap justify-between gap-2">
              <span>
                {[absenderName, absender.strasse, absender.plz_ort]
                  .filter(Boolean)
                  .join(" · ") || objekt.bezeichnung}
              </span>
              {absenderKontakt && <span>{absenderKontakt}</span>}
            </footer>
          </div>
  );

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4 print:hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inserat-modal-title"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !kiBusy && !exportBusy) {
            onClose();
          }
        }}
      >
        <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
            <div className="min-w-0">
              <h3
                id="inserat-modal-title"
                className="text-base font-semibold text-[var(--text-primary)] truncate"
              >
                Inserat &amp; Exposé: {einheit.bezeichnung}
              </h3>
              <p className="text-xs text-[var(--text-muted)] truncate">
                {objekt.bezeichnung}
                {adresseZeile ? ` · ${adresseZeile}` : ""}
              </p>
            </div>
            <button
              type="button"
              disabled={kiBusy || exportBusy}
              onClick={() => {
                if (!kiBusy && !exportBusy) onClose();
              }}
              className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              aria-label="Schließen"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-6 pt-3">
            <SegmentedControl ariaLabel="Anzeige bearbeiten oder prüfen" options={[
              { value: "eingabe", label: "Anzeige vorbereiten" }, { value: "vorschau", label: "Exposé ansehen" }
            ]} value={vorschau ? "vorschau" : "eingabe"} onChange={wert => {
              setVorschau(wert === "vorschau");
              if (scroll.current) scroll.current.scrollTop = 0;
            }} />
            {!loading && <span className="text-sm tabular-nums">{ausgewaehlteMedien.length} Dateien ausgewählt</span>}
          </div>
          <div ref={scroll} className="flex-1 overflow-y-auto p-6 space-y-5">
            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                {error}
              </div>
            )}

            {exportErgebnis && (
              <div className="rounded-xl border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--text-primary)] space-y-1">
                <div className="flex items-center gap-2 font-semibold text-[var(--accent-text)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{istDemoModus ? "Browser-Demo · Export simuliert, keine Dateien erstellt" : "Inserat-Paket erfolgreich exportiert"}</span>
                </div>
                <div className="font-mono break-all text-[var(--text-secondary)]">
                  Ordner: {exportErgebnis.export_ordner}
                </div>
                <div className="text-[var(--text-secondary)] tabular-nums">
                  {exportErgebnis.exportierte_medien.length}{" "}
                  {exportErgebnis.exportierte_medien.length === 1
                    ? "Medium"
                    : "Medien"}{" "}
                  und <span className="font-mono">inseratstext.txt</span>{" "}
                  {istDemoModus ? "vorgesehen" : "gespeichert"}
                  {exportErgebnis.uebersprungene_medien > 0
                    ? ` (${exportErgebnis.uebersprungene_medien} interne/ungültige Dateien übersprungen)`
                    : ""}
                  .
                </div>
              </div>
            )}

            {vorschau && !loading ? <>
              <p className="text-sm">Druckvorschau · Zusätzliche PDF-Dateien liegen nur im Inserat-Paket.</p>
              <div className="rounded-lg bg-white p-5">{expose}</div>
            </> : <>
            {/* GEG-Check (§ 87 GEG) */}
            {gegPruefung.istVollstaendig ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-4 py-2.5 text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-[var(--accent-text)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  {gegPruefung.istBefreit
                    ? "§ 87 GEG: Von der Energieausweispflicht befreit"
                    : "§ 87 GEG: Pflichtangaben vollständig"}
                </span>
                {!gegPruefung.istBefreit && (
                  <span className="text-[var(--text-secondary)] tabular-nums">
                    {[
                      objekt.baujahr ? `Bj. ${objekt.baujahr}` : "",
                      objekt.heizungsart ?? "",
                      objekt.energieausweis_typ
                        ? ENERGIE_TYP_LABEL[objekt.energieausweis_typ]
                        : "",
                      objekt.energiekennwert !== null &&
                      objekt.energiekennwert !== undefined
                        ? `${objekt.energiekennwert} kWh/(m²·a)`
                        : "",
                      objekt.energie_gueltig_bis
                        ? `bis ${formatDatum(objekt.energie_gueltig_bis)}`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200 space-y-1">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    Hinweis zur Energieausweis-Pflicht (§ 87 GEG)
                  </span>
                </div>
                {gegPruefung.hinweise.map((h) => (
                  <p key={h} className="leading-relaxed">
                    {h}
                  </p>
                ))}
                <p className="text-amber-800/90 dark:text-amber-300/90">
                  Sie können die Angaben unter „Objekte &amp; Einheiten →
                  Objekt bearbeiten“ ergänzen. Export und Druck sind trotzdem
                  möglich.
                </p>
              </div>
            )}

            {loading ? (
              <div className="py-10 text-center text-sm text-[var(--text-muted)]">
                Medien und Eckdaten werden geladen …
              </div>
            ) : (
              <>
                <section className="space-y-2 text-sm">
                  <h4 className="section-heading">Vor dem Veröffentlichen prüfen</h4>
                  <p className="text-[var(--text-secondary)]">Miete und Einzug können aus einem früheren Vertrag stammen. Änderungen hier gelten nur für diese Anzeige.</p>
                  <details className="surface-panel p-3">
                    <summary className="cursor-pointer font-semibold tabular-nums">
                      {resolvedKondition ? formatCent(resolvedKondition.kaltmiete_cent + resolvedKondition.nk_vorauszahlung_cent) + " warm" : "Miete ergänzen"}
                      {" · "}{resolvedBezugsfrei ? "Frei ab " + formatDatum(resolvedBezugsfrei) : "Einzug ergänzen"} · Bearbeiten
                    </summary>
                    <form className="mt-3 space-y-3" onSubmit={angebot}>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <label>Kaltmiete (€)<input name="kalt" inputMode="decimal" className="input-field mt-1" defaultValue={resolvedKondition ? formatCentInput(resolvedKondition.kaltmiete_cent) : ""} /></label>
                        <label>Nebenkosten (€)<input name="nk" inputMode="decimal" className="input-field mt-1" defaultValue={resolvedKondition ? formatCentInput(resolvedKondition.nk_vorauszahlung_cent) : ""} /></label>
                        <label>Frei ab<input name="frei" type="date" className="input-field mt-1" defaultValue={resolvedBezugsfrei ?? ""} /></label>
                      </div>
                      {preisFehler && <p role="alert" className="text-rose-700 dark:text-rose-300">{preisFehler}</p>}
                      <button disabled={kiBusy || exportBusy} className="btn-secondary">In den Anzeigentext übernehmen</button>
                    </form>
                  </details>
                  <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[var(--text-secondary)]" aria-label="Prüfliste">
                    {(["foto","grundriss_inserat"] as const).map(k => {
                      const anzahl = ausgewaehlteBilder.filter(m => m.kategorie === k).length;
                      return <li className="flex items-center gap-1" key={k}>
                        {anzahl > 0 && <Check className="size-4 text-[var(--accent-text)]" />}
                        {anzahl || "Keine Auswahl"} · {k === "foto" ? "Fotos" : "Grundrisse"}
                      </li>;
                    })}
                  </ul>
                  {ausgewaehlteMedien.some(m => !istBildMime(m.mime_type)) &&
                    <p className="text-amber-800 dark:text-amber-300">PDF-Anhänge werden vollständig kopiert. Bitte persönliche Angaben vor dem Teilen prüfen.</p>}
                  {ausgewaehlteMedien.some(m => istBildMime(m.mime_type) && !thumbCache[m.id]) &&
                    <p role="alert">Ein Bild konnte nicht geladen werden und fehlt im Exposé.</p>}
                </section>
                {/* Medienauswahl */}
                <section className="space-y-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="section-heading">
                      Medien für das Inserat ({ausgewaehlteMedien.length} /{" "}
                      {medien.length})
                    </h4>
                    <span className="text-xs text-[var(--text-muted)]">
                      Original-Grundrisse und interne Dokumente sind automatisch
                      ausgeschlossen
                    </span>
                  </div>

                  {medien.length === 0 ? (
                    <div className="surface-panel p-5 text-xs text-[var(--text-muted)]">
                      Keine freigegebenen Inserats-Medien vorhanden. Sie können
                      Fotos, Vermarktungs-Grundrisse oder den Energieausweis in
                      der Objekt-/Einheits-Akte hochladen.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {medien.map((m) => {
                        const aktiv = selectedIds.includes(m.id);
                        const istBild = istBildMime(m.mime_type);
                        const thumb = thumbCache[m.id];

                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => toggleMedium(m.id)}
                            aria-pressed={aktiv}
                            className={`flex items-center gap-3 rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                              aktiv
                                ? "border-[var(--accent)] bg-[var(--accent-soft)]/45"
                                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] opacity-75"
                            }`}
                          >
                            <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] flex items-center justify-center">
                              {istBild && thumb ? (
                                <img
                                  src={thumb}
                                  alt={m.titel}
                                  className="h-full w-full object-cover"
                                />
                              ) : istBild ? (
                                <ImageIcon className="h-5 w-5 text-[var(--text-muted)]" />
                              ) : (
                                <FileText className="h-5 w-5 text-[var(--text-muted)]" />
                              )}
                            </div>

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                                  {m.titel}
                                </span>
                                <span
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                    aktiv
                                      ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                                      : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                                  }`}
                                >
                                  {aktiv && <Check className="h-3 w-3" />}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-medium text-[var(--text-secondary)]">
                                  {m.ist_titelbild
                                    ? "Titelbild"
                                    : KATEGORIE_BADGE[m.kategorie]}
                                </span>
                                <span>{formatDateigroesse(m.groesse_bytes)}</span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Anzeigentext */}
                <section className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="inserat-text-area"
                      className="section-heading"
                    >
                      Anzeigentext
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <CopyButton
                        variant="secondary"
                        value={inseratstext}
                        label="Inseratstext kopieren"
                        ariaLabel="Inseratstext kopieren"
                        disabled={!inseratstext.trim() || kiBusy}
                      />
                      <button
                        type="button"
                        onClick={() => ersetzen(() => { setVorher(""); setInseratstext(fakten()); })}
                        disabled={kiBusy}
                        className="btn-ghost text-xs px-2.5 py-1"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Fakten neu laden
                      </button>
                      {vorher && <button className="btn-secondary" type="button" onClick={() => { setInseratstext(vorher); setVorher(""); }}>KI-Text zurücknehmen</button>}
                      {!kiName && !istDemoModus && <span className="text-xs">Optional unter Einstellungen → KI einrichten</span>}
                      {(kiName || istDemoModus) && (
                        <button
                          type="button"
                          onClick={() => void handleKiFormulieren()}
                          disabled={kiBusy}
                          className="btn-secondary text-xs px-3 py-1.5"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                          {kiBusy
                            ? "Formuliert Text …"
                            : istDemoModus ? "KI-Text ausprobieren" : "Mit " + kiName + " formulieren"}
                        </button>
                      )}
                    </div>
                  </div>
                  <textarea disabled={kiBusy || exportBusy}
                    id="inserat-text-area"
                    rows={10}
                    value={inseratstext}
                    onChange={(e) => { setVorher(""); setInseratstext(e.target.value); }}
                    className="input-field font-sans leading-relaxed"
                    placeholder="Sachliche Eckdaten oder ausformulierter Inseratstext …"
                  />
                </section>
              </>
            )}
            </>}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-6 py-3.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={kiBusy || exportBusy}
              className="btn-secondary"
            >
              Schließen
            </button>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handlePrintExpose}
                disabled={loading || kiBusy || exportBusy || !inseratstext.trim()}
                className="btn-secondary"
              >
                <Printer className="h-4 w-4" />
                Exposé drucken / PDF
              </button>
              <button
                type="button"
                onClick={() => void handleExportPaket()}
                disabled={loading || kiBusy || exportBusy || !inseratstext.trim()}
                className="btn-primary"
              >
                <FolderDown className="h-4 w-4" />
                {exportBusy ? "Exportiert …" : "Inserat-Paket exportieren"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {createPortal(<div id="expose-print-root" className="hidden print:block">{expose}</div>, document.body)}
      <ConfirmDialog open={!!ersatz} title="Anzeigentext ersetzen?"
        message="Der Text wird aus den Eckdaten neu erstellt. Eigene Textänderungen gehen dabei verloren."
        confirmLabel="Text ersetzen" destructive={false} onCancel={() => setErsatz(null)}
        onConfirm={() => { ersatz?.(); setErsatz(null); }} />
    </>
  );
}
