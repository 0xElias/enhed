import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import type {
  GrundrissPlan,
  Medium,
  MediumDateiInhalt,
} from "../types/domain";
import { formatWohnflaeche } from "../lib/format";
import {
  grundriss_als_inserat_speichern,
  grundriss_plan_rendern,
  ki_grundriss_plan_erstellen,
  medium_datei_lesen,
} from "../lib/tauri";
import { useEscapeKey } from "../lib/useEscapeKey";
import { base64ToUint8Array } from "../lib/binary";

const LazyPdfPreview = lazy(() =>
  import("./PdfPreview").then((m) => ({ default: m.PdfPreview })),
);

export interface GrundrissOptimiererModalProps {
  open: boolean;
  medium: Medium | null;
  objektId: number;
  einheitId?: number | null;
  defaultTitel: string;
  flaecheQmText?: string | null;
  onClose: () => void;
  onSaved: (neuesMedium: Medium) => void;
}

function istPdfMedium(mimeType: string, dateiname?: string): boolean {
  return (
    mimeType.toLowerCase().includes("pdf") ||
    (dateiname?.toLowerCase().endsWith(".pdf") ?? false)
  );
}

function istBildMedium(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith("image/");
}

function ensureSvgXmlns(svg: string): string {
  const trimmed = svg.trim();
  if (!trimmed) return "";
  if (/<svg\b[^>]*\bxmlns=/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

function erstelleStandardTitel(defaultTitel: string): string {
  const basis = defaultTitel.trim();
  if (!basis) return "Grundriss";
  if (basis.toLowerCase().includes("grundriss")) {
    return basis;
  }
  return `${basis} – Grundriss`;
}

async function svgZuPngBase64(svg: string): Promise<string> {
  const safeSvg = ensureSvgXmlns(svg);
  if (!safeSvg) {
    throw new Error("Kein gerenderter Vektor-Grundriss vorhanden.");
  }

  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safeSvg)}`;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("SVG konnte nicht in eine Bilddatei umgewandelt werden."));
    image.src = svgUrl;
  });

  const targetWidth = 2000;
  const targetHeight = 1500;
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas-Kontext für PNG-Export nicht verfügbar.");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, targetWidth, targetHeight);

    const iw = img.naturalWidth || 1200;
    const ih = img.naturalHeight || 900;
    const scale = Math.min(targetWidth / iw, targetHeight / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (targetWidth - dw) / 2;
    const dy = (targetHeight - dh) / 2;

    ctx.drawImage(img, dx, dy, dw, dh);

    const dataUrl = canvas.toDataURL("image/png");
    const base64 = dataUrl.split(",")[1] ?? "";
    if (!base64) {
      throw new Error("PNG-Export lieferte keine Bilddaten.");
    }
    return base64;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function GrundrissOptimiererModal({
  open,
  medium,
  objektId,
  einheitId = null,
  defaultTitel,
  flaecheQmText = null,
  onClose,
  onSaved,
}: GrundrissOptimiererModalProps) {
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceContent, setSourceContent] = useState<MediumDateiInhalt | null>(
    null,
  );
  const [pdfSeitenBilder, setPdfSeitenBilder] = useState<string[] | null>(null);

  const [generating, setGenerating] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [plan, setPlan] = useState<GrundrissPlan | null>(null);
  const [planJson, setPlanJson] = useState("");
  const [svg, setSvg] = useState("");

  const [korrekturHinweis, setKorrekturHinweis] = useState("");
  const [jsonOpen, setJsonOpen] = useState(false);
  const [titel, setTitel] = useState("");

  const seqRef = useRef(0);
  const busy = sourceLoading || generating || rendering || saving;

  useEscapeKey(open && !busy, onClose);

  const starteInitialAnalyse = useCallback(
    async (
      targetMedium: Medium,
      seitenBilder: string[] | null,
      seq: number,
    ) => {
      setGenerating(true);
      setError(null);
      try {
        const ergebnis = await ki_grundriss_plan_erstellen({
          medium_id: targetMedium.id,
          einheit_name: defaultTitel || targetMedium.titel,
          flaeche_qm_text: flaecheQmText ?? null,
          seiten_bilder_base64: seitenBilder,
        });
        if (seq !== seqRef.current) return;
        setPlan(ergebnis.plan);
        setPlanJson(JSON.stringify(ergebnis.plan, null, 2));
        setSvg(ergebnis.svg);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "KI-Grundriss-Analyse konnte nicht durchgeführt werden.",
        );
      } finally {
        if (seq === seqRef.current) {
          setGenerating(false);
        }
      }
    },
    [defaultTitel, flaecheQmText],
  );

  useEffect(() => {
    if (!open || !medium) {
      seqRef.current += 1;
      setSourceLoading(false);
      setSourceContent(null);
      setPdfSeitenBilder(null);
      setGenerating(false);
      setRendering(false);
      setSaving(false);
      setError(null);
      setPlan(null);
      setPlanJson("");
      setSvg("");
      setKorrekturHinweis("");
      setJsonOpen(false);
      return;
    }

    const seq = ++seqRef.current;
    setSourceLoading(true);
    setSourceContent(null);
    setPdfSeitenBilder(null);
    setPlan(null);
    setPlanJson("");
    setSvg("");
    setKorrekturHinweis("");
    setJsonOpen(false);
    setError(null);
    setTitel(erstelleStandardTitel(defaultTitel || medium.titel));

    async function ladeUndAnalysiere() {
      if (!medium) return;
      try {
        const inhalt = await medium_datei_lesen(medium.id);
        if (seq !== seqRef.current) return;
        setSourceContent(inhalt);

        let seitenBilder: string[] | null = null;
        if (istPdfMedium(inhalt.mime_type, inhalt.dateiname)) {
          try {
            const { renderPdfToPngBase64 } = await import("./PdfPreview");
            seitenBilder = await renderPdfToPngBase64(
              base64ToUint8Array(inhalt.base64_daten),
              2,
              1.8,
            );
          } catch {
            seitenBilder = null;
          }
        }
        if (seq !== seqRef.current) return;
        setPdfSeitenBilder(seitenBilder);
        setSourceLoading(false);

        await starteInitialAnalyse(medium, seitenBilder, seq);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setSourceLoading(false);
        setError(
          err instanceof Error
            ? err.message
            : "Original-Grundriss konnte nicht geladen werden.",
        );
      }
    }

    void ladeUndAnalysiere();
  }, [open, medium, defaultTitel, starteInitialAnalyse]);

  const svgDataUrl = useMemo(() => {
    const safeSvg = ensureSvgXmlns(svg);
    if (!safeSvg) return null;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safeSvg)}`;
  }, [svg]);

  if (!open || !medium) return null;

  const isPdf = sourceContent
    ? istPdfMedium(sourceContent.mime_type, sourceContent.dateiname)
    : istPdfMedium(medium.mime_type, medium.original_dateiname);
  const isImage = sourceContent
    ? istBildMedium(sourceContent.mime_type)
    : istBildMedium(medium.mime_type);

  async function handleNeuAnalysieren() {
    if (!medium || busy) return;
    const seq = ++seqRef.current;
    await starteInitialAnalyse(medium, pdfSeitenBilder, seq);
  }

  async function handleAnpassen(e: React.FormEvent) {
    e.preventDefault();
    if (!medium || busy || !korrekturHinweis.trim() || !planJson.trim()) return;

    const seq = ++seqRef.current;
    setGenerating(true);
    setError(null);
    try {
      const ergebnis = await ki_grundriss_plan_erstellen({
        medium_id: medium.id,
        einheit_name: defaultTitel || medium.titel,
        flaeche_qm_text: flaecheQmText ?? null,
        korrektur_hinweis: korrekturHinweis.trim(),
        vorheriger_plan_json: planJson,
        seiten_bilder_base64: pdfSeitenBilder,
      });
      if (seq !== seqRef.current) return;
      setPlan(ergebnis.plan);
      setPlanJson(JSON.stringify(ergebnis.plan, null, 2));
      setSvg(ergebnis.svg);
      setKorrekturHinweis("");
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Grundriss konnte nicht angepasst werden.",
      );
    } finally {
      if (seq === seqRef.current) {
        setGenerating(false);
      }
    }
  }

  async function handleJsonNeuRendern() {
    if (busy || !planJson.trim()) return;
    let parsed: GrundrissPlan;
    try {
      parsed = JSON.parse(planJson) as GrundrissPlan;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        !Array.isArray(parsed.raeume) ||
        !Array.isArray(parsed.waende)
      ) {
        throw new Error(
          "Der JSON-Bauplan muss mindestens die Felder „raeume“ und „waende“ enthalten.",
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `Ungültiger JSON-Bauplan: ${err.message}`
          : "Ungültiger JSON-Bauplan.",
      );
      return;
    }

    const seq = ++seqRef.current;
    setRendering(true);
    setError(null);
    try {
      const neuesSvg = await grundriss_plan_rendern(parsed);
      if (seq !== seqRef.current) return;
      setPlan(parsed);
      setSvg(neuesSvg);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "JSON-Bauplan konnte nicht gerendert werden.",
      );
    } finally {
      if (seq === seqRef.current) {
        setRendering(false);
      }
    }
  }

  async function handleSpeichern() {
    if (busy || !svg || !titel.trim()) return;
    if (objektId <= 0) {
      setError("Kein gültiges Objekt zum Speichern des Grundrisses zugeordnet.");
      return;
    }

    const seq = ++seqRef.current;
    setSaving(true);
    setError(null);
    try {
      const pngBase64 = await svgZuPngBase64(svg);
      if (seq !== seqRef.current) return;

      const neuesMedium = await grundriss_als_inserat_speichern({
        objekt_id: objektId,
        einheit_id: einheitId ?? null,
        titel: titel.trim(),
        png_base64: pngBase64,
      });
      if (seq !== seqRef.current) return;

      onSaved(neuesMedium);
      onClose();
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Vektor-Grundriss konnte nicht gespeichert werden.",
      );
    } finally {
      if (seq === seqRef.current) {
        setSaving(false);
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="grundriss-optimierer-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div className="card w-full max-w-[76rem] max-h-[90vh] flex flex-col overflow-hidden">
        {/* Kopfzeile */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
          <div className="min-w-0 flex-1">
            <h2
              id="grundriss-optimierer-title"
              className="text-lg font-semibold text-[var(--text-primary)] truncate"
            >
              Grundriss als Vektor neu zeichnen
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate tabular-nums">
              {medium.titel}
              {flaecheQmText ? ` · Vorgabe ${flaecheQmText}` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busy || !sourceContent}
              onClick={() => void handleNeuAnalysieren()}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${generating ? "animate-spin" : ""}`}
              />
              Neu analysieren
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
              aria-label="Schließen"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Inhalt */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
              {error}
            </div>
          )}

          {/* Side-by-Side Vergleich */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Links: Original-Grundriss */}
            <div className="min-w-0 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Original-Grundriss
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)] truncate max-w-[18rem]">
                  {medium.original_dateiname}
                </span>
              </div>

              {!sourceLoading && sourceContent && isPdf ? (
                <Suspense fallback={null}>
                  <LazyPdfPreview
                    base64Daten={sourceContent.base64_daten}
                    mimeType={sourceContent.mime_type}
                    dateiname={sourceContent.dateiname}
                    className="h-[26rem] w-full"
                  />
                </Suspense>
              ) : (
                <div className="surface-panel h-[26rem] w-full overflow-hidden flex items-center justify-center bg-[var(--bg-subtle)]/40">
                  {sourceLoading ? (
                    <div className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Original-Grundriss wird geladen …
                    </div>
                  ) : sourceContent && isImage ? (
                    <img
                      src={`data:${sourceContent.mime_type};base64,${sourceContent.base64_daten}`}
                      alt={medium.titel}
                      className="h-full w-full object-contain p-2"
                    />
                  ) : (
                    <span className="text-sm text-[var(--text-muted)] px-4 text-center">
                      Keine visuelle Vorschau verfügbar.
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Rechts: Gerenderter Vektor-Grundriss */}
            <div className="min-w-0 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Vektor-Grundriss (Inserat-Vorschau)
                </span>
                {plan && (
                  <span className="text-xs text-[var(--text-muted)] tabular-nums">
                    {plan.raeume.length}{" "}
                    {plan.raeume.length === 1 ? "Raum" : "Räume"}
                    {plan.gesamtflaeche_hundertstel_qm != null
                      ? ` · ${formatWohnflaeche(plan.gesamtflaeche_hundertstel_qm)}`
                      : ""}
                  </span>
                )}
              </div>

              <div className="surface-panel h-[26rem] w-full overflow-hidden flex items-center justify-center bg-[var(--bg-subtle)]/40 relative">
                {generating || rendering ? (
                  <div className="flex flex-col items-center gap-2 text-sm text-[var(--text-secondary)] px-4 text-center">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--accent-text)]" />
                    <span>
                      {generating
                        ? "KI analysiert Grundriss und erstellt Bauplan …"
                        : "Vektor-Grundriss wird neu gerendert …"}
                    </span>
                  </div>
                ) : svgDataUrl ? (
                  <img
                    src={svgDataUrl}
                    alt={titel || "Gerenderter Vektor-Grundriss"}
                    className="h-full w-full object-contain bg-white"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-3 px-4 text-center">
                    <span className="text-sm text-[var(--text-muted)]">
                      Noch kein Vektor-Grundriss erzeugt.
                    </span>
                    <button
                      type="button"
                      disabled={busy || !sourceContent}
                      onClick={() => void handleNeuAnalysieren()}
                      className="btn-secondary text-xs py-1.5 px-3"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                      KI-Bauplan erstellen
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Korrektur-Eingabe */}
          <form
            onSubmit={(e) => void handleAnpassen(e)}
            className="border-t border-[var(--border-hairline)] pt-4 space-y-2"
          >
            <label
              htmlFor="grundriss-korrektur-input"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Korrekturhinweis für die KI
            </label>
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                id="grundriss-korrektur-input"
                type="text"
                value={korrekturHinweis}
                onChange={(e) => setKorrekturHinweis(e.target.value)}
                disabled={busy || !planJson.trim()}
                placeholder="z. B. Bad-Tür nach innen, Küche 9,8 m²"
                className="input-field flex-1 min-w-[14rem]"
              />
              <button
                type="submit"
                disabled={busy || !korrekturHinweis.trim() || !planJson.trim()}
                className="btn-secondary shrink-0"
              >
                <Sparkles className="h-4 w-4 text-[var(--accent-text)]" />
                Anpassen
              </button>
            </div>
          </form>

          {/* Aufklappbarer JSON-Editor */}
          <div className="border-t border-[var(--border-hairline)] pt-3 space-y-3">
            <button
              type="button"
              onClick={() => setJsonOpen((prev) => !prev)}
              className="btn-ghost -ml-2 text-xs font-medium text-[var(--text-secondary)]"
              aria-expanded={jsonOpen}
            >
              {jsonOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              JSON-Bauplan bearbeiten
            </button>

            {jsonOpen && (
              <div className="space-y-2.5">
                <textarea
                  value={planJson}
                  onChange={(e) => setPlanJson(e.target.value)}
                  disabled={busy}
                  rows={10}
                  spellCheck={false}
                  aria-label="JSON-Bauplan"
                  className="input-field font-mono text-xs min-h-[12rem] resize-y"
                  placeholder="{ ... }"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[var(--text-muted)]">
                    Koordinaten in Zentimetern, Flächen in Hundertstel-m² (z. B.
                    980 = 9,80 m²).
                  </span>
                  <button
                    type="button"
                    disabled={busy || !planJson.trim()}
                    onClick={() => void handleJsonNeuRendern()}
                    className="btn-secondary text-xs py-1.5 px-3"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${rendering ? "animate-spin" : ""}`}
                    />
                    Neu rendern
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Fußzeile: Titel & Speichern */}
        <div className="border-t border-[var(--border-hairline)] px-6 py-4 shrink-0 bg-[var(--bg-subtle)]/40 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[14rem] flex-1 max-w-[32rem]">
            <label
              htmlFor="grundriss-inserat-titel"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
            >
              Titel für das Inserat-Medium
            </label>
            <input
              id="grundriss-inserat-titel"
              type="text"
              value={titel}
              onChange={(e) => setTitel(e.target.value)}
              disabled={busy}
              placeholder="z. B. EG links – Grundriss"
              className="input-field"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="btn-secondary"
            >
              Abbrechen
            </button>
            <button
              type="button"
              disabled={busy || !svgDataUrl || !titel.trim()}
              onClick={() => void handleSpeichern()}
              className="btn-primary"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Für Inserat speichern
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
