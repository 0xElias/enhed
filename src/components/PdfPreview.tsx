import { useEffect, useMemo, useRef, useState } from "react";
import type * as PdfJsLib from "pdfjs-dist";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

let pdfjsPromise: Promise<typeof PdfJsLib> | null = null;
async function loadPdfJs(): Promise<typeof PdfJsLib> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((mod) => {
      try {
        mod.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
      } catch {
        // Fallback, falls URL-Auflösung in Testumgebung nicht unterstützt wird
      }
      return mod;
    });
  }
  return pdfjsPromise;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.includes(",") ? base64.split(",")[1] : base64;
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function fileToBytesAndBase64(file: File): Promise<{
  bytes: Uint8Array;
  base64: string;
}> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  return {
    bytes,
    base64: uint8ArrayToBase64(bytes),
  };
}

/**
 * Rendert bis zu `maxPages` PDF-Seiten in PNG-Data-URLs für KI-Vision-Modelle,
 * damit auch gescannte PDFs zuverlässig ausgelesen werden können.
 */
export async function renderPdfToPngBase64(
  bytes: Uint8Array,
  maxPages = 4,
  scale = 1.6,
): Promise<string[]> {
  const pdfjsLib = await loadPdfJs();
  const copy = new Uint8Array(bytes);
  const doc = await pdfjsLib.getDocument({ data: copy }).promise;
  try {
    const count = Math.min(doc.numPages, maxPages);
    const images: string[] = [];

    for (let pageNum = 1; pageNum <= count; pageNum++) {
      const page = await doc.getPage(pageNum);
      const canvas = document.createElement("canvas");
      try {
        const viewport = page.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;

        await page.render({ canvasContext: ctx, viewport }).promise;
        images.push(canvas.toDataURL("image/png"));
      } finally {
        page.cleanup();
        canvas.width = 0;
        canvas.height = 0;
      }
    }

    return images;
  } finally {
    await doc.destroy();
  }
}

/**
 * Extrahiert eingebetteten Text aus bis zu `maxPages` PDF-Seiten.
 */
export async function extractPdfText(
  bytes: Uint8Array,
  maxPages = 6,
): Promise<string> {
  const pdfjsLib = await loadPdfJs();
  const copy = new Uint8Array(bytes);
  const doc = await pdfjsLib.getDocument({ data: copy }).promise;
  try {
    const count = Math.min(doc.numPages, maxPages);
    const parts: string[] = [];

    for (let pageNum = 1; pageNum <= count; pageNum++) {
      const page = await doc.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        const pageText = textContent.items
          .map((item) =>
            "str" in item && typeof item.str === "string" ? item.str : "",
          )
          .filter(Boolean)
          .join(" ");
        if (pageText.trim()) {
          parts.push(`--- Seite ${pageNum} ---\n${pageText.trim()}`);
        }
      } finally {
        page.cleanup();
      }
    }

    return parts.join("\n\n");
  } finally {
    await doc.destroy();
  }
}

interface PdfPreviewProps {
  base64Daten?: string | null;
  bytes?: Uint8Array | null;
  mimeType: string;
  dateiname?: string;
  className?: string;
}

export function PdfPreview({
  base64Daten,
  bytes,
  mimeType,
  dateiname,
  className = "",
}: PdfPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PdfJsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [zoom, setZoom] = useState(1.0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPdf =
    mimeType.toLowerCase().includes("pdf") ||
    (dateiname?.toLowerCase().endsWith(".pdf") ?? false);
  const isImage = mimeType.toLowerCase().startsWith("image/");

  // PDF-Dokument laden
  useEffect(() => {
    if (!isPdf) {
      setPdfDoc(null);
      setNumPages(0);
      setPageNum(1);
      return;
    }

    let cancelled = false;
    let loadingTask: PdfJsLib.PDFDocumentLoadingTask | null = null;
    let loadedDoc: PdfJsLib.PDFDocumentProxy | null = null;

    async function loadPdf() {
      setLoading(true);
      setError(null);
      try {
        const pdfjsLib = await loadPdfJs();
        if (cancelled) return;
        let rawBytes: Uint8Array | null = null;
        if (bytes && bytes.length > 0) {
          rawBytes = new Uint8Array(bytes);
        } else if (base64Daten) {
          rawBytes = base64ToUint8Array(base64Daten);
        }
        if (!rawBytes || rawBytes.length === 0) {
          throw new Error("Keine PDF-Daten vorhanden.");
        }

        loadingTask = pdfjsLib.getDocument({ data: rawBytes });
        loadedDoc = await loadingTask.promise;
        if (cancelled) {
          await loadedDoc.destroy();
          return;
        }
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        setPageNum(1);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "PDF konnte nicht geladen werden.",
          );
          setPdfDoc(null);
          setNumPages(0);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadPdf();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        void loadedDoc.destroy();
      } else if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [isPdf, base64Daten, bytes]);

  // Aktuelle PDF-Seite auf Canvas rendern
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: PdfJsLib.RenderTask | null = null;

    async function renderPage() {
      if (!pdfDoc || !canvasRef.current) return;
      let page: PdfJsLib.PDFPageProxy | null = null;
      try {
        page = await pdfDoc.getPage(pageNum);
        if (cancelled || !canvasRef.current) return;

        const dpr = window.devicePixelRatio || 1;
        const viewport = page.getViewport({ scale: zoom });
        const canvas = canvasRef.current;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
        });
        await renderTask.promise;
      } catch (err) {
        if (
          !cancelled &&
          err instanceof Error &&
          err.name !== "RenderingCancelledException"
        ) {
          setError(err.message);
        }
      } finally {
        page?.cleanup();
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [pdfDoc, pageNum, zoom]);

  const imageSrc = useMemo(() => {
    if (!isImage) return null;
    if (base64Daten) {
      return base64Daten.startsWith("data:")
        ? base64Daten
        : `data:${mimeType};base64,${base64Daten}`;
    }
    if (bytes) {
      return `data:${mimeType};base64,${uint8ArrayToBase64(bytes)}`;
    }
    return null;
  }, [isImage, base64Daten, bytes, mimeType]);

  return (
    <div
      className={`flex flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] overflow-hidden ${className}`}
    >
      {/* Werkzeugleiste */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
          <span className="truncate font-medium text-[var(--text-primary)]">
            {dateiname ?? "Dokumentvorschau"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {isPdf && numPages > 0 && (
            <div className="flex items-center gap-1 mr-2 border-r border-[var(--border-hairline)] pr-2">
              <button
                type="button"
                onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                disabled={pageNum <= 1}
                className="rounded p-1 hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
                aria-label="Vorherige Seite"
                title="Vorherige Seite"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="tabular-nums px-1 font-medium text-[var(--text-primary)]">
                Seite {pageNum} / {numPages}
              </span>
              <button
                type="button"
                onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
                disabled={pageNum >= numPages}
                className="rounded p-1 hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
                aria-label="Nächste Seite"
                title="Nächste Seite"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
            disabled={zoom <= 0.5}
            className="rounded p-1 hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            aria-label="Verkleinern"
            title="Verkleinern"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="tabular-nums w-11 text-center font-medium text-[var(--text-primary)]">
            {Math.round(zoom * 100)} %
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
            disabled={zoom >= 2.6}
            className="rounded p-1 hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            aria-label="Vergrößern"
            title="Vergrößern"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1.0)}
            className="rounded p-1 hover:bg-[var(--bg-hover)] cursor-pointer"
            aria-label="Zoom zurücksetzen (100 %)"
            title="Zoom zurücksetzen (100 %)"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Vorschaufläche */}
      <div className="flex-1 overflow-auto p-4 flex items-start justify-center min-h-[24rem]">
        {loading && (
          <div className="self-center text-sm text-[var(--text-secondary)]">
            Dokument wird geladen …
          </div>
        )}

        {error && (
          <div className="self-center max-w-md rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            Vorschau nicht verfügbar: {error}
          </div>
        )}

        {!loading && !error && isPdf && pdfDoc && (
          <div className="shadow-md bg-white rounded">
            <canvas ref={canvasRef} className="block rounded" />
          </div>
        )}

        {!loading && !error && isImage && imageSrc && (
          <div
            className="shadow-md bg-white rounded p-1 transition-transform origin-top"
            style={{
              width: `${Math.round(zoom * 100)}%`,
              maxWidth: zoom <= 1 ? "100%" : "none",
            }}
          >
            <img
              src={imageSrc}
              alt={dateiname ?? "Belegvorschau"}
              className="w-full h-auto block rounded"
            />
          </div>
        )}

        {!loading && !error && !isPdf && (!isImage || !imageSrc) && (
          <div className="self-center text-center text-sm text-[var(--text-secondary)]">
            Keine visuelle Vorschau für diesen Dateityp ({mimeType || "unbekannt"}).
          </div>
        )}
      </div>
    </div>
  );
}
