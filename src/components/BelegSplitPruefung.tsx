import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  History,
  Plus,
  QrCode,
  Save,
  Sparkles,
  Split,
  Trash2,
} from "lucide-react";
import type {
  AusstellerGedaechtnis,
  BelegArchivBuchungInput,
  Buchung,
  Buchungsart,
  Einheit,
  KostenartSchluessel,
  Objekt,
  Zahlungsstatus,
} from "../types/domain";
import {
  formatCent,
  formatCentInput,
  formatDatum,
  getHeuteIso,
  normalizeIban,
  parseEuroToCent,
} from "../lib/format";
import { getKostenartInfo, KOSTENARTEN_KATALOG } from "../lib/kostenarten";
import {
  aussteller_gedaechtnis,
  beleg_und_buchungen_speichern,
  ki_beleg_auslesen,
} from "../lib/tauri";
import {
  extractPdfText,
  PdfPreview,
  renderPdfToPngBase64,
} from "./PdfPreview";

export interface GeladenerBeleg {
  dateiname: string;
  mimeType: string;
  bytes: Uint8Array;
  base64: string;
  quellPfad: string | null;
}

interface SplitZeileForm {
  key: string;
  objektId: number;
  einheitId: number | null;
  buchungsart: Buchungsart;
  kostenart: KostenartSchluessel | "";
  beschreibung: string;
  leistungsVon: string;
  leistungsBis: string;
  betragText: string;
  lohn35aText: string;
}

interface BelegSplitPruefungProps {
  datei: GeladenerBeleg;
  objekte: Objekt[];
  einheiten: Einheit[];
  onAbbrechen: () => void;
  onGespeichert: (angelegteBuchungen: Buchung[]) => void;
  onOpenGiroCode: (buchung: Buchung) => void;
}

export function BelegSplitPruefung({
  datei,
  objekte,
  einheiten,
  onAbbrechen,
  onGespeichert,
  onOpenGiroCode,
}: BelegSplitPruefungProps) {
  const defaultObjektId = objekte[0]?.id ?? 0;

  // Kopfdaten des Belegs
  const [aussteller, setAussteller] = useState("");
  const [rechnungsdatum, setRechnungsdatum] = useState(getHeuteIso());
  const [istGutschrift, setIstGutschrift] = useState(false);
  const [gesamtbetragText, setGesamtbetragText] = useState("");
  const [empfaengerIban, setEmpfaengerIban] = useState("");
  const [verwendungszweck, setVerwendungszweck] = useState("");
  const [zahlungsstatus, setZahlungsstatus] = useState<Zahlungsstatus>("offen");
  const [zahlungsdatum, setZahlungsdatum] = useState(getHeuteIso());

  // Split-Buchungszeilen
  const [zeilen, setZeilen] = useState<SplitZeileForm[]>(() => [
    {
      key: "z-1",
      objektId: defaultObjektId,
      einheitId: null,
      buchungsart: "ausgabe",
      kostenart: "instandhaltung",
      beschreibung: "",
      leistungsVon: getHeuteIso(),
      leistungsBis: getHeuteIso(),
      betragText: "",
      lohn35aText: "0,00",
    },
  ]);

  // KI-Status & Aussteller-Gedächtnis
  const [kiLoading, setKiLoading] = useState(false);
  const [kiHinweis, setKiHinweis] = useState<string | null>(null);
  const [kiError, setKiError] = useState<string | null>(null);
  const [gedaechtnis, setGedaechtnis] = useState<AusstellerGedaechtnis | null>(
    null,
  );

  // Speicherstatus
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedBuchungen, setSavedBuchungen] = useState<Buchung[] | null>(null);

  // Aussteller-Gedächtnis abfragen (leicht entprellt)
  useEffect(() => {
    const trimmed = aussteller.trim();
    if (trimmed.length < 2) {
      setGedaechtnis(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void aussteller_gedaechtnis(trimmed)
        .then((res) => {
          if (active) setGedaechtnis(res);
        })
        .catch(() => {
          if (active) setGedaechtnis(null);
        });
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [aussteller]);

  // Vorzeichen-Hilfe für Gesamtbetrag & erste Zeile
  const parsedGesamtAbs = (() => {
    const raw = parseEuroToCent(gesamtbetragText);
    if (raw === null) return null;
    return Math.abs(raw);
  })();
  const gesamtbetragCent =
    parsedGesamtAbs === null
      ? null
      : istGutschrift
        ? parsedGesamtAbs
        : -parsedGesamtAbs;

  function zeileBetragCent(z: SplitZeileForm): number {
    const raw = parseEuroToCent(z.betragText);
    if (raw === null) return 0;
    const abs = Math.abs(raw);
    if (z.buchungsart === "ausgabe") return -abs;
    if (z.buchungsart === "gutschrift") return abs;
    return raw;
  }

  const summeZeilenCent = zeilen.reduce(
    (acc, z) => acc + zeileBetragCent(z),
    0,
  );
  const differenzCent =
    gesamtbetragCent === null ? 0 : gesamtbetragCent - summeZeilenCent;
  const summenPassen =
    gesamtbetragCent !== null &&
    gesamtbetragCent !== 0 &&
    differenzCent === 0;

  async function handleKiAuslesen() {
    setKiLoading(true);
    setKiError(null);
    setKiHinweis(null);
    try {
      const isPdf =
        datei.mimeType.toLowerCase().includes("pdf") ||
        datei.dateiname.toLowerCase().endsWith(".pdf");

      let seitenBilder: string[] | null = null;
      let pdfText: string | null = null;

      if (isPdf) {
        try {
          pdfText = await extractPdfText(datei.bytes, 4);
        } catch {
          pdfText = null;
        }
        try {
          seitenBilder = await renderPdfToPngBase64(datei.bytes, 3, 1.5);
        } catch {
          seitenBilder = null;
        }
      } else {
        seitenBilder = [`data:${datei.mimeType};base64,${datei.base64}`];
      }

      const vorschlag = await ki_beleg_auslesen({
        datei_pfad: datei.quellPfad,
        seiten_bilder_base64: seitenBilder,
        pdf_text: pdfText,
      });

      const gutschrift = vorschlag.betrag_brutto_cent > 0;
      const absCent = Math.abs(vorschlag.betrag_brutto_cent);
      const formattedAbs = formatCentInput(absCent);

      setAussteller(vorschlag.aussteller || "");
      if (vorschlag.rechnungsdatum) setRechnungsdatum(vorschlag.rechnungsdatum);
      setIstGutschrift(gutschrift);
      setGesamtbetragText(formattedAbs);
      setEmpfaengerIban(vorschlag.iban ?? "");
      setVerwendungszweck(vorschlag.verwendungszweck ?? "");

      setZeilen((prev) =>
        prev.map((z, idx) =>
          idx === 0
            ? {
                ...z,
                buchungsart: gutschrift ? "gutschrift" : "ausgabe",
                kostenart: vorschlag.kostenart ?? z.kostenart,
                leistungsVon:
                  vorschlag.leistungszeitraum_von ??
                  vorschlag.rechnungsdatum ??
                  z.leistungsVon,
                leistungsBis:
                  vorschlag.leistungszeitraum_bis ??
                  vorschlag.rechnungsdatum ??
                  z.leistungsBis,
                betragText: formattedAbs,
                lohn35aText: formatCentInput(vorschlag.lohnanteil_35a_cent ?? 0),
                beschreibung:
                  z.beschreibung ||
                  vorschlag.verwendungszweck ||
                  vorschlag.aussteller ||
                  "",
              }
            : z,
        ),
      );

      setKiHinweis(
        vorschlag.hinweis ??
          "Vorschlag per KI vorausgefüllt (10 Felder). Bitte vor dem Archivieren prüfen.",
      );
    } catch (err) {
      setKiError(
        err instanceof Error
          ? err.message
          : "KI-Belegauslesung fehlgeschlagen. Sie können alle Felder direkt manuell ausfüllen.",
      );
    } finally {
      setKiLoading(false);
    }
  }

  function applyGedaechtnis() {
    if (!gedaechtnis) return;
    if (!empfaengerIban && gedaechtnis.empfaenger_iban) {
      setEmpfaengerIban(gedaechtnis.empfaenger_iban);
    }
    setZeilen((prev) =>
      prev.map((z, idx) =>
        idx === 0
          ? {
              ...z,
              objektId: gedaechtnis.objekt_id || z.objektId,
              einheitId: gedaechtnis.einheit_id,
              kostenart: gedaechtnis.kostenart ?? z.kostenart,
              beschreibung: gedaechtnis.beschreibung ?? z.beschreibung,
            }
          : z,
      ),
    );
  }

  function addSplitZeile() {
    const restAbs = Math.abs(differenzCent);
    setZeilen((prev) => [
      ...prev,
      {
        key: `z-${Date.now()}-${prev.length + 1}`,
        objektId: prev[0]?.objektId ?? defaultObjektId,
        einheitId: null,
        buchungsart: istGutschrift ? "gutschrift" : "ausgabe",
        kostenart: prev[0]?.kostenart ?? "instandhaltung",
        beschreibung: "",
        leistungsVon: prev[0]?.leistungsVon ?? rechnungsdatum,
        leistungsBis: prev[0]?.leistungsBis ?? rechnungsdatum,
        betragText: restAbs > 0 ? formatCentInput(restAbs) : "",
        lohn35aText: "0,00",
      },
    ]);
  }

  function removeSplitZeile(key: string) {
    setZeilen((prev) => (prev.length <= 1 ? prev : prev.filter((z) => z.key !== key)));
  }

  function updateZeile(key: string, patch: Partial<SplitZeileForm>) {
    setZeilen((prev) =>
      prev.map((z) => (z.key === key ? { ...z, ...patch } : z)),
    );
  }

  function applyRestToZeile(key: string) {
    const current = zeilen.find((z) => z.key === key);
    if (!current || gesamtbetragCent === null) return;
    const otherSum = zeilen
      .filter((z) => z.key !== key)
      .reduce((acc, z) => acc + zeileBetragCent(z), 0);
    const needed = gesamtbetragCent - otherSum;
    updateZeile(key, {
      betragText: formatCentInput(Math.abs(needed)),
    });
  }

  async function handleArchivierenUndSpeichern(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!aussteller.trim()) {
      setError("Bitte den Aussteller (z. B. Handwerker, Versorger) angeben.");
      return;
    }
    if (gesamtbetragCent === null || gesamtbetragCent === 0) {
      setError("Bitte einen gültigen Gesamtbetrag ungleich 0,00 € angeben.");
      return;
    }
    if (!summenPassen) {
      setError(
        `Die Summe der Buchungszeilen weicht um ${formatCent(differenzCent)} vom Gesamtbetrag ab.`,
      );
      return;
    }
    if (zahlungsstatus === "bezahlt" && !zahlungsdatum) {
      setError("Bei Status „bezahlt“ ist ein Zahlungsdatum erforderlich.");
      return;
    }

    const buchungsInputs: BelegArchivBuchungInput[] = [];
    for (let i = 0; i < zeilen.length; i++) {
      const z = zeilen[i];
      if (!z.objektId) {
        setError(`Zeile ${i + 1}: Bitte ein Objekt auswählen.`);
        return;
      }
      const betrag = zeileBetragCent(z);
      if (betrag === 0) {
        setError(`Zeile ${i + 1}: Betrag darf nicht 0,00 € sein.`);
        return;
      }
      const lohn35a = parseEuroToCent(z.lohn35aText) ?? 0;
      if (lohn35a < 0) {
        setError(`Zeile ${i + 1}: §-35a-Lohnanteil darf nicht negativ sein.`);
        return;
      }

      buchungsInputs.push({
        objekt_id: z.objektId,
        einheit_id: z.einheitId,
        vertrag_id: null,
        buchungsart: z.buchungsart,
        zahlungsstatus,
        kostenart: z.kostenart || null,
        aussteller: aussteller.trim(),
        empfaenger_iban: normalizeIban(empfaengerIban) || null,
        verwendungszweck: verwendungszweck.trim() || null,
        beschreibung: z.beschreibung.trim() || null,
        zahlungsdatum: zahlungsstatus === "bezahlt" ? zahlungsdatum : null,
        leistungszeitraum_von: z.leistungsVon || null,
        leistungszeitraum_bis: z.leistungsBis || null,
        betrag_brutto_cent: betrag,
        lohnanteil_35a_cent: lohn35a,
      });
    }

    setSaving(true);
    try {
      const res = await beleg_und_buchungen_speichern({
        quell_pfad: datei.quellPfad,
        datei_base64: datei.base64,
        original_dateiname: datei.dateiname,
        mime_type: datei.mimeType,
        belegdatum: rechnungsdatum || null,
        aussteller: aussteller.trim(),
        gesamtbetrag_cent: gesamtbetragCent,
        objekt_id: zeilen[0].objektId,
        buchungen: buchungsInputs,
      });
      setSavedBuchungen(res.buchungen);
      onGespeichert(res.buchungen);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Beleg konnte nicht archiviert und gespeichert werden.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Kopfleiste */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onAbbrechen} className="btn-secondary">
          <ArrowLeft className="h-4 w-4" />
          Zurück zur Belegauswahl
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleKiAuslesen()}
            disabled={kiLoading || Boolean(savedBuchungen)}
            className="btn-secondary border-[var(--accent)]/45 text-[var(--accent-text)] hover:bg-[var(--accent-soft)]"
          >
            <Sparkles className="h-4 w-4 text-[var(--accent-text)]" />
            {kiLoading ? "KI liest Beleg aus …" : "Per KI vorausfüllen"}
          </button>
        </div>
      </div>

      {/* Erfolgsbanner nach Archivierung */}
      {savedBuchungen && (
        <div className="card border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-emerald-950 dark:text-emerald-100">
                Beleg SHA-256-geprüft archiviert &amp; {savedBuchungen.length}{" "}
                {savedBuchungen.length === 1 ? "Buchung" : "Buchungen"} gespeichert
              </div>
              <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                Die Originaldatei liegt unverändert im lokalen Belegarchiv.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {savedBuchungen[0]?.zahlungsstatus === "offen" &&
              savedBuchungen[0]?.empfaenger_iban && (
                <button
                  type="button"
                  onClick={() => onOpenGiroCode(savedBuchungen[0])}
                  className="btn-primary text-xs px-3 py-1.5"
                >
                  <QrCode className="h-4 w-4" />
                  GiroCode anzeigen
                </button>
              )}
            <button
              type="button"
              onClick={onAbbrechen}
              className="btn-secondary text-xs px-3 py-1.5"
            >
              Nächsten Beleg erfassen
            </button>
          </div>
        </div>
      )}

      {/* Zweigeteilte Oberfläche: LINKS Originalbeleg, RECHTS Formular */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 items-start">
        <PdfPreview
          bytes={datei.bytes}
          base64Daten={datei.base64}
          mimeType={datei.mimeType}
          dateiname={datei.dateiname}
          className="h-[45rem] sticky top-4"
        />

        <form
          onSubmit={(e) => void handleArchivierenUndSpeichern(e)}
          className="card p-5 space-y-5"
        >
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Beleg einsortieren &amp; ablegen
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Erst beim Klick auf „Ablegen &amp; speichern“ wird der Beleg archiviert und die Buchung gespeichert.
            </p>
          </div>

          {kiHinweis && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900/70 dark:bg-amber-950/50 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">KI-Hinweis: </span>
                {kiHinweis}
              </div>
            </div>
          )}

          {kiError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
              {kiError}
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-3.5 py-2.5 text-sm text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}

          {/* Aussteller + Rechnungsdatum */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Aussteller *
              </label>
              <input
                type="text"
                required
                placeholder="z. B. Sanitär Becker GmbH"
                value={aussteller}
                onChange={(e) => setAussteller(e.target.value)}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Belegdatum
              </label>
              <input
                type="date"
                value={rechnungsdatum}
                onChange={(e) => setRechnungsdatum(e.target.value)}
                className="input-field"
              />
            </div>
          </div>

          {/* Aussteller-Gedächtnis */}
          {gedaechtnis && (
            <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-[var(--text-primary)] min-w-0">
                <History className="h-4 w-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Aussteller-Gedächtnis („{gedaechtnis.aussteller}“)
                  </div>
                  <div className="text-[var(--accent-text)] mt-0.5">
                    Letztes Mal so verbucht:{" "}
                    <strong>
                      {getKostenartInfo(gedaechtnis.kostenart)?.bezeichnung ??
                        "Ohne Kostenart"}
                    </strong>
                    ,{" "}
                    {objekte.find((o) => o.id === gedaechtnis.objekt_id)
                      ?.bezeichnung ?? `Objekt #${gedaechtnis.objekt_id}`}
                    {gedaechtnis.einheit_id
                      ? ` / ${
                          einheiten.find((e) => e.id === gedaechtnis.einheit_id)
                            ?.bezeichnung ?? ""
                        }`
                      : " (Gesamtobjekt)"}
                    {gedaechtnis.beschreibung
                      ? ` · „${gedaechtnis.beschreibung}“`
                      : ""}
                    {gedaechtnis.letztes_datum
                      ? ` (${formatDatum(gedaechtnis.letztes_datum)})`
                      : ""}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={applyGedaechtnis}
                className="btn-secondary text-xs px-3 py-1.5 border-[var(--accent)]/45 text-[var(--accent-text)] shrink-0"
              >
                Übernehmen
              </button>
            </div>
          )}

          {/* Gesamtbetrag, Richtung & Überweisungsdaten */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Vorgangstyp
              </label>
              <div className="grid grid-cols-2 rounded-lg border border-[var(--border-strong)] overflow-hidden text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setIstGutschrift(false);
                    setZeilen((prev) =>
                      prev.map((z) =>
                        z.buchungsart === "gutschrift"
                          ? { ...z, buchungsart: "ausgabe" }
                          : z,
                      ),
                    );
                  }}
                  className={`py-2 ${
                    !istGutschrift
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  Ausgabe (−)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIstGutschrift(true);
                    setZeilen((prev) =>
                      prev.map((z) =>
                        z.buchungsart === "ausgabe"
                          ? { ...z, buchungsart: "gutschrift" }
                          : z,
                      ),
                    );
                  }}
                  className={`py-2 ${
                    istGutschrift
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  Gutschrift (+)
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Gesamtbetrag brutto (€) *
              </label>
              <input
                type="text"
                required
                placeholder="z. B. 249,00"
                value={gesamtbetragText}
                onChange={(e) => {
                  const val = e.target.value;
                  setGesamtbetragText(val);
                  if (zeilen.length === 1) {
                    updateZeile(zeilen[0].key, { betragText: val });
                  }
                }}
                className="input-field tabular-nums font-semibold"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Bezahlstatus
              </label>
              <select
                value={zahlungsstatus}
                onChange={(e) =>
                  setZahlungsstatus(e.target.value as Zahlungsstatus)
                }
                className="input-field"
              >
                <option value="offen">Offen (noch überweisen)</option>
                <option value="bezahlt">Bezahlt (Zahlungsdatum)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Empfänger-IBAN (für GiroCode)
              </label>
              <input
                type="text"
                placeholder="DE89 3704 0044 …"
                value={empfaengerIban}
                onChange={(e) => setEmpfaengerIban(e.target.value)}
                className="input-field font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Verwendungszweck (für Überweisung)
              </label>
              <input
                type="text"
                placeholder="z. B. RE-2026-0412"
                value={verwendungszweck}
                onChange={(e) => setVerwendungszweck(e.target.value)}
                className="input-field"
              />
            </div>
          </div>

          {zahlungsstatus === "bezahlt" ? (
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Zahlungsdatum * (maßgeblich für das Steuerjahr)
              </label>
              <input
                type="date"
                required
                value={zahlungsdatum}
                onChange={(e) => setZahlungsdatum(e.target.value)}
                className="input-field max-w-[14rem]"
              />
            </div>
          ) : (
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2 text-xs text-[var(--text-secondary)] flex items-center gap-2">
              <QrCode className="h-4 w-4 text-[var(--accent-text)] shrink-0" />
              <span>
                Status <strong>Offen</strong>: Das Zahlungsdatum bleibt leer. Nach dem Speichern steht der lokale GiroCode zum Überweisen bereit.
              </span>
            </div>
          )}

          {/* Beleg-Aufteilung (Buchungszeilen) */}
          <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Split className="h-4 w-4 text-[var(--accent-text)]" />
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Buchungszeilen ({zeilen.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={addSplitZeile}
                className="btn-secondary text-xs px-2.5 py-1"
              >
                <Plus className="h-3.5 w-3.5" />
                Aufteilen (+ Zeile)
              </button>
            </div>

            {zeilen.map((z, idx) => {
              const objektEinheiten = einheiten.filter(
                (e) => e.objekt_id === z.objektId,
              );
              const kInfo = getKostenartInfo(z.kostenart);
              return (
                <div
                  key={z.key}
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Position {idx + 1}
                    </span>
                    <div className="flex items-center gap-2">
                      {zeilen.length > 1 && gesamtbetragCent !== null && (
                        <button
                          type="button"
                          onClick={() => applyRestToZeile(z.key)}
                          className="text-xs text-[var(--accent-text)] hover:underline font-medium"
                        >
                          Restbetrag einsetzen
                        </button>
                      )}
                      {zeilen.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeSplitZeile(z.key)}
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                          title="Zeile entfernen"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Objekt *
                      </label>
                      <select
                        value={z.objektId}
                        onChange={(e) =>
                          updateZeile(z.key, {
                            objektId: Number(e.target.value),
                            einheitId: null,
                          })
                        }
                        className="input-field"
                      >
                        {objekte.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.bezeichnung}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Einheit (optional)
                      </label>
                      <select
                        value={z.einheitId ?? ""}
                        onChange={(e) =>
                          updateZeile(z.key, {
                            einheitId: e.target.value
                              ? Number(e.target.value)
                              : null,
                          })
                        }
                        className="input-field"
                      >
                        <option value="">
                          Gesamtobjekt (nach Wohnfläche)
                        </option>
                        {objektEinheiten.map((einh) => (
                          <option key={einh.id} value={einh.id}>
                            {einh.bezeichnung}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Kostenart (fester Katalog)
                      </label>
                      <select
                        value={z.kostenart}
                        onChange={(e) =>
                          updateZeile(z.key, {
                            kostenart: e.target.value as
                              | KostenartSchluessel
                              | "",
                          })
                        }
                        className="input-field"
                      >
                        <option value="">— Ohne Kostenart —</option>
                        {KOSTENARTEN_KATALOG.map((k) => (
                          <option key={k.schluessel} value={k.schluessel}>
                            {k.bezeichnung} ({k.umlagefaehig ? "umlagefähig" : "nicht uml."})
                          </option>
                        ))}
                      </select>
                      {kInfo && (
                        <div className="mt-1 text-xs text-[var(--text-muted)]">
                          BetrKV: {kInfo.betrkv_hinweis} · {kInfo.anlage_v_gruppe}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Buchungsart
                      </label>
                      <select
                        value={z.buchungsart}
                        onChange={(e) =>
                          updateZeile(z.key, {
                            buchungsart: e.target.value as Buchungsart,
                          })
                        }
                        className="input-field"
                      >
                        <option value="ausgabe">Ausgabe</option>
                        <option value="gutschrift">Gutschrift</option>
                        <option value="nk_abrechnung_vorjahr">
                          Nebenkostenabrechnung Vorjahr
                        </option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Leistungsbeschreibung
                    </label>
                    <input
                      type="text"
                      placeholder="z. B. Reparatur Armatur Küche"
                      value={z.beschreibung}
                      onChange={(e) =>
                        updateZeile(z.key, { beschreibung: e.target.value })
                      }
                      className="input-field"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Leistung von
                      </label>
                      <input
                        type="date"
                        value={z.leistungsVon}
                        onChange={(e) =>
                          updateZeile(z.key, { leistungsVon: e.target.value })
                        }
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Leistung bis
                      </label>
                      <input
                        type="date"
                        value={z.leistungsBis}
                        onChange={(e) =>
                          updateZeile(z.key, { leistungsBis: e.target.value })
                        }
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Teilbetrag (€) *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="0,00"
                        value={z.betragText}
                        onChange={(e) =>
                          updateZeile(z.key, { betragText: e.target.value })
                        }
                        className="input-field tabular-nums font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        § 35a Lohn (€)
                      </label>
                      <input
                        type="text"
                        placeholder="0,00"
                        value={z.lohn35aText}
                        onChange={(e) =>
                          updateZeile(z.key, { lohn35aText: e.target.value })
                        }
                        className="input-field tabular-nums"
                        title="Nur Arbeits-, Fahrt- und Maschinenkosten brutto (kein Material)"
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Live-Summenabgleich */}
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums ${
                summenPassen
                  ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200"
                  : "border-amber-200 bg-amber-50 dark:border-amber-900/70 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200"
              }`}
            >
              <span>
                Summe Buchungszeilen:{" "}
                <strong>{formatCent(summeZeilenCent)}</strong> / Beleg:{" "}
                <strong>
                  {gesamtbetragCent === null
                    ? "—"
                    : formatCent(gesamtbetragCent)}
                </strong>
              </span>
              <span className="font-semibold">
                {summenPassen
                  ? "Summenabgleich OK"
                  : `Differenz: ${formatCent(differenzCent)}`}
              </span>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={onAbbrechen}
              className="btn-secondary"
            >
              Abbrechen
            </button>
            <button
              type="submit"
              disabled={
                saving || !summenPassen || objekte.length === 0 || Boolean(savedBuchungen)
              }
              className="btn-primary"
            >
              <Save className="h-4 w-4" />
              {saving ? "Legt ab & speichert …" : "Ablegen & speichern"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
