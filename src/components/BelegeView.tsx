import { useCallback, useEffect, useState } from "react";
import {
  Eye,
  FolderOpen,
  Receipt,
  Search,
  X,
} from "lucide-react";
import type {
  Beleg,
  BelegDateiInhalt,
  Buchung,
  Einheit,
  Objekt,
} from "../types/domain";
import { formatCent } from "../lib/format";
import {
  beleg_datei_lesen,
  belege_liste,
  buchungen_liste,
  einheiten_liste,
  objekte_liste,
} from "../lib/tauri";
import { BelegSplitPruefung, type GeladenerBeleg } from "./BelegSplitPruefung";
import { GiroCodeModal } from "./GiroCodeModal";
import { fileToBytesAndBase64, PdfPreview } from "./PdfPreview";

interface BelegeViewProps {
  embedded?: boolean;
  initialFile?: File | null;
  onInitialFileHandled?: () => void;
}

export function BelegeView({
  embedded = false,
  initialFile,
  onInitialFileHandled,
}: BelegeViewProps) {
  const [belege, setBelege] = useState<Beleg[]>([]);
  const [buchungen, setBuchungen] = useState<Buchung[]>([]);
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [aktiveDatei, setAktiveDatei] = useState<GeladenerBeleg | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [suchtext, setSuchtext] = useState("");

  // Vorschau-Modal für archivierte Belege
  const [previewBeleg, setPreviewBeleg] = useState<Beleg | null>(null);
  const [previewInhalt, setPreviewInhalt] = useState<BelegDateiInhalt | null>(
    null,
  );
  const [previewLoading, setPreviewLoading] = useState(false);

  // GiroCode-Modal direkt nach dem Speichern einer offenen Ausgabe
  const [giroBuchung, setGiroBuchung] = useState<Buchung | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [belList, buchList, objList, einhList] = await Promise.all([
        belege_liste(),
        buchungen_liste(),
        objekte_liste(),
        einheiten_liste(),
      ]);
      setBelege(belList);
      setBuchungen(buchList);
      setObjekte(objList);
      setEinheiten(einhList);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Belegarchiv konnte nicht geladen werden.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleFileSelect = useCallback(async (file: File) => {
    setError(null);
    try {
      const { bytes, base64 } = await fileToBytesAndBase64(file);
      const mimeType =
        file.type ||
        (file.name.toLowerCase().endsWith(".pdf")
          ? "application/pdf"
          : "image/jpeg");
      setAktiveDatei({
        dateiname: file.name,
        mimeType,
        bytes,
        base64,
        quellPfad: null,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Datei konnte nicht eingelesen werden.",
      );
    }
  }, []);

  useEffect(() => {
    if (!initialFile) return;
    void handleFileSelect(initialFile).finally(() => {
      onInitialFileHandled?.();
    });
  }, [initialFile, handleFileSelect, onInitialFileHandled]);

  async function openArchivedPreview(beleg: Beleg) {
    setPreviewBeleg(beleg);
    setPreviewInhalt(null);
    setPreviewLoading(true);
    try {
      const inhalt = await beleg_datei_lesen(beleg.id);
      setPreviewInhalt(inhalt);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Belegdatei konnte nicht geladen werden.",
      );
      setPreviewBeleg(null);
    } finally {
      setPreviewLoading(false);
    }
  }

  const gefilterteBelege = belege.filter((b) => {
    if (!suchtext.trim()) return true;
    const q = suchtext.toLowerCase();
    const rel = buchungen
      .filter((bu) => bu.beleg_id === b.id)
      .map((bu) => `${bu.aussteller ?? ""} ${bu.beschreibung ?? ""}`)
      .join(" ");
    return (
      b.original_dateiname.toLowerCase().includes(q) ||
      b.relativer_pfad.toLowerCase().includes(q) ||
      rel.toLowerCase().includes(q)
    );
  });

  if (aktiveDatei) {
    return (
      <>
        <BelegSplitPruefung
          datei={aktiveDatei}
          objekte={objekte}
          einheiten={einheiten}
          onAbbrechen={() => setAktiveDatei(null)}
          onGespeichert={() => {
            void loadAll();
          }}
          onOpenGiroCode={(b) => setGiroBuchung(b)}
        />
        {giroBuchung && (
          <GiroCodeModal
            buchung={giroBuchung}
            onClose={() => setGiroBuchung(null)}
            onBezahlt={() => {
              void loadAll();
            }}
          />
        )}
      </>
    );
  }

  return (
    <div className="w-full space-y-6">
      {!embedded && (
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Belege
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            PDFs oder Handyfotos hochladen, optional per KI vorausfüllen, aufteilen und SHA-256-geprüft ablegen.
          </p>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Upload / Drag & Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void handleFileSelect(file);
        }}
        className={`card border border-dashed p-5 transition-colors ${
          dragOver
            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
            : "border-[var(--border-strong)] hover:border-[var(--accent)]"
        }`}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Neuen Beleg hochladen
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Rechnung (PDF, JPEG, PNG oder WebP) hierher ziehen oder Datei auswählen zum Einsortieren und Ablegen.
            </p>
            {objekte.length === 0 && (
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                Hinweis: Bitte legen Sie zuerst unter „Objekte &amp; Einheiten“ mindestens ein Objekt an, um Belege verbuchen zu können.
              </p>
            )}
          </div>
          <label className="btn-primary cursor-pointer shrink-0">
            <FolderOpen className="h-4 w-4" />
            Belegdatei auswählen
            <input
              type="file"
              accept=".pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelect(file);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {/* Belegarchiv */}
      <section className="card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Abgelegte Originalbelege ({belege.length})
          </h2>

          <div className="relative w-full sm:w-72">
            <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Belege durchsuchen …"
              value={suchtext}
              onChange={(e) => setSuchtext(e.target.value)}
              className="input-field pl-9"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
            Belege werden geladen …
          </div>
        ) : gefilterteBelege.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
            <Receipt className="h-8 w-8 text-[var(--text-muted)] mx-auto mb-2" />
            Keine abgelegten Belege gefunden.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  <th className="py-2.5 px-4">Originaldatei</th>
                  <th className="py-2.5 px-3">Archivpfad</th>
                  <th className="py-2.5 px-3">Verknüpfte Buchungen</th>
                  <th className="py-2.5 px-3">SHA-256</th>
                  <th className="py-2.5 px-4 text-right">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {gefilterteBelege.map((beleg) => {
                  const linked = buchungen.filter(
                    (b) => b.beleg_id === beleg.id,
                  );
                  const summe = linked.reduce(
                    (acc, b) => acc + b.betrag_brutto_cent,
                    0,
                  );
                  return (
                    <tr key={beleg.id} className="hover:bg-[var(--bg-subtle)]">
                      <td className="py-3 px-4 font-medium text-[var(--text-primary)]">
                        {beleg.original_dateiname}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-[var(--text-secondary)]">
                        {beleg.relativer_pfad}
                      </td>
                      <td className="py-3 px-3 text-xs text-[var(--text-secondary)]">
                        {linked.length > 0 ? (
                          <span>
                            {linked.length}{" "}
                            {linked.length === 1 ? "Buchung" : "Buchungen"} ·{" "}
                            <strong className="tabular-nums text-[var(--text-primary)]">
                              {formatCent(summe)}
                            </strong>
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">Keine</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-[var(--text-muted)]">
                        {beleg.sha256.slice(0, 12)}…
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void openArchivedPreview(beleg)}
                          className="btn-secondary text-xs px-2.5 py-1"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Ansehen
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modal: Archivierten Beleg ansehen */}
      {previewBeleg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
          <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[var(--text-primary)] truncate">
                  {previewBeleg.original_dateiname}
                </h3>
                <p className="font-mono text-xs text-[var(--text-secondary)] truncate">
                  {previewBeleg.relativer_pfad} · SHA-256:{" "}
                  {previewBeleg.sha256}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPreviewBeleg(null);
                  setPreviewInhalt(null);
                }}
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-auto">
              {previewLoading ? (
                <div className="py-16 text-center text-sm text-[var(--text-secondary)]">
                  Belegdatei wird geladen …
                </div>
              ) : previewInhalt ? (
                <PdfPreview
                  base64Daten={previewInhalt.base64_daten}
                  mimeType={previewInhalt.mime_type}
                  dateiname={previewInhalt.dateiname}
                  className="h-[620px]"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
