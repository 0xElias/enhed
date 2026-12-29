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
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Edit3,
  Eye,
  FileText,
  Image as ImageIcon,
  Plus,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  Darlehen,
  Einheit,
  MedienKategorie,
  Medium,
  Objekt,
} from "../types/domain";
import {
  formatDateigroesse,
  formatDatum,
  formatWohnflaeche,
  getHeuteIso,
} from "../lib/format";
import { addDaysIso, diffDaysInclusive } from "../lib/belegung";
import {
  dialog_medien_waehlen,
  isTauriRuntime,
  medien_auflisten,
  medium_aktualisieren,
  medium_datei_lesen,
  medium_hinzufuegen,
  medium_loeschen,
} from "../lib/tauri";
import { useEscapeKey } from "../lib/useEscapeKey";
import { ConfirmDialog } from "./ConfirmDialog";
import { SegmentedControl, ToggleSwitch } from "./ui/ActionControls";

const LazyPdfPreview = lazy(() =>
  import("./PdfPreview").then((m) => ({ default: m.PdfPreview })),
);
const LazyGrundrissOptimiererModal = lazy(() =>
  import("./GrundrissOptimiererModal").then((m) => ({
    default: m.GrundrissOptimiererModal,
  })),
);

const MAX_BYTES = 25 * 1024 * 1024;

const KATEGORIE_META: Record<
  MedienKategorie,
  { label: string; gruppe: "grundrisse" | "fotos" | "dokumente" }
> = {
  grundriss_inserat: { label: "Gezeichneter Grundriss", gruppe: "grundrisse" },
  grundriss_original: {
    label: "Grundriss (Original / Bestand)",
    gruppe: "grundrisse",
  },
  foto: { label: "Foto", gruppe: "fotos" },
  energieausweis: { label: "Energieausweis", gruppe: "dokumente" },
  flaechenberechnung: { label: "Flächenberechnung", gruppe: "dokumente" },
  vertrag: { label: "Vertrag", gruppe: "dokumente" },
  uebergabe: { label: "Übergabeprotokoll", gruppe: "dokumente" },
  sonstiges: { label: "Sonstiges Dokument", gruppe: "dokumente" },
};

const KATEGORIE_ORDER: readonly MedienKategorie[] = [
  "foto",
  "grundriss_inserat",
  "grundriss_original",
  "energieausweis",
  "flaechenberechnung",
  "vertrag",
  "uebergabe",
  "sonstiges",
];

type MedienFilterTab = "alle" | "grundrisse" | "fotos" | "dokumente";

export interface MedienAkteProps {
  open: boolean;
  objekt?: Objekt | null;
  einheit?: Einheit | null;
  darlehen?: Darlehen | null;
  onClose: () => void;
  onChanged?: () => void;
}

function istBildMime(mimeType: string): boolean {
  return (
    mimeType === "image/jpeg" ||
    mimeType === "image/png" ||
    mimeType === "image/webp"
  );
}

function istErlaubterDateiname(name: string): boolean {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return ["jpg", "jpeg", "png", "webp", "pdf"].includes(ext);
}

function dateiZuBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const b64 = res.split(",").pop() ?? "";
      if (!b64) {
        reject(new Error(`Datei "${file.name}" konnte nicht gelesen werden.`));
      } else {
        resolve(b64);
      }
    };
    reader.onerror = () =>
      reject(new Error(`Datei "${file.name}" konnte nicht gelesen werden.`));
    reader.readAsDataURL(file);
  });
}

function dateinameAusPfad(pfad: string): string {
  return pfad.split(/[\\/]/).pop() ?? pfad;
}

function pruefeEnergieAblauf(
  datumIso: string | null | undefined,
  heuteIso: string,
): "abgelaufen" | "bald" | null {
  if (!datumIso) return null;
  if (datumIso < heuteIso) return "abgelaufen";
  const grenzIso = addDaysIso(heuteIso, 183);
  if (datumIso <= grenzIso) {
    const restTage = diffDaysInclusive(heuteIso, datumIso) - 1;
    if (restTage >= 0) return "bald";
  }
  return null;
}

export function MedienAkte({
  open,
  objekt = null,
  einheit = null,
  darlehen = null,
  onClose,
  onChanged,
}: MedienAkteProps) {
  const [medien, setMedien] = useState<Medium[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<MedienFilterTab>("alle");
  const [uploadKategorie, setUploadKategorie] = useState<MedienKategorie>(
    darlehen ? "vertrag" : einheit ? "grundriss_original" : "energieausweis",
  );
  const [dragActive, setDragActive] = useState(false);

  // Thumbnails & Vorschau
  const [thumbCache, setThumbCache] = useState<Record<number, string>>({});
  const thumbCacheRef = useRef<Record<number, string>>({});
  const [previewMedium, setPreviewMedium] = useState<{
    medium: Medium;
    base64: string;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [optimiererMedium, setOptimiererMedium] = useState<Medium | null>(null);
  const [gespeichert, setGespeichert] = useState("");
  useEffect(() => {
    if (!gespeichert) return;
    const timer = window.setTimeout(() => setGespeichert(""), 5000);
    return () => window.clearTimeout(timer);
  }, [gespeichert]);

  // Bearbeitung und Löschbestätigung
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitel, setEditTitel] = useState("");
  const [editKategorie, setEditKategorie] = useState<MedienKategorie>("foto");
  const [editGueltigBis, setEditGueltigBis] = useState("");
  const [loeschen, setLoeschen] = useState<Medium | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogBusyRef = useRef(false);
  const loadSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const heuteIso = useMemo(() => getHeuteIso(), []);

  useEscapeKey(previewLoading || previewMedium !== null, () => {
    previewSeqRef.current += 1;
    setPreviewLoading(false);
    setPreviewMedium(null);
  });
  useEscapeKey(
    open &&
      !previewLoading &&
      previewMedium === null &&
      optimiererMedium === null &&
      loeschen === null &&
      !busy,
    onClose,
  );

  const ladeMedien = useCallback(async () => {
    if (!open) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const alle = darlehen
        ? await medien_auflisten(null, null, null, darlehen.id)
        : await medien_auflisten(
            objekt ? objekt.id : null,
            einheit ? einheit.id : null,
            null,
          );
      if (seq !== loadSeqRef.current) return;
      const gefiltert = darlehen
        ? alle.filter((m) => m.darlehen_id === darlehen.id)
        : einheit
          ? alle
          : alle.filter(
              (m) => m.einheit_id === null && (m.darlehen_id ?? null) === null,
            );
      setMedien(gefiltert);

      // Bild-Thumbnails nur für noch nicht gecachte Bilder nachladen
      const fehlendeBilder = gefiltert.filter(
        (m) => istBildMime(m.mime_type) && !thumbCacheRef.current[m.id],
      );
      if (fehlendeBilder.length > 0) {
        const eintraege = await Promise.all(
          fehlendeBilder.map(async (m) => {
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
        setThumbCache((prev) => {
          const next = { ...prev };
          for (const item of eintraege) {
            if (item) next[item[0]] = item[1];
          }
          thumbCacheRef.current = next;
          return next;
        });
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Medien der Akte konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [open, objekt?.id, einheit, darlehen]);

  useEffect(() => {
    if (!open) return;
    setFilterTab("alle");
    setUploadKategorie(
      darlehen ? "vertrag" : einheit ? "grundriss_original" : "energieausweis",
    );
    setEditingId(null);
    setLoeschen(null);
    setPreviewMedium(null);
    setOptimiererMedium(null);
    setGespeichert("");
    void ladeMedien();
  }, [open, einheit, darlehen, ladeMedien]);

  const sichtbareMedien = useMemo(() => {
    if (filterTab === "alle") return medien;
    return medien.filter(
      (m) => KATEGORIE_META[m.kategorie]?.gruppe === filterTab,
    );
  }, [medien, filterTab]);

  const tabCounts = useMemo(() => {
    const counts = { alle: medien.length, grundrisse: 0, fotos: 0, dokumente: 0 };
    for (const m of medien) {
      const grp = KATEGORIE_META[m.kategorie]?.gruppe ?? "dokumente";
      counts[grp] += 1;
    }
    return counts;
  }, [medien]);

  const energieWarnung = useMemo(() => {
    const warnungen: { titel: string; status: "abgelaufen" | "bald"; datum: string }[] = [];
    if (!einheit && !darlehen && objekt?.energie_gueltig_bis) {
      const st = pruefeEnergieAblauf(objekt.energie_gueltig_bis, heuteIso);
      if (st) {
        warnungen.push({
          titel: "Objekt-Energieausweis (GEG-Stammdaten)",
          status: st,
          datum: objekt.energie_gueltig_bis,
        });
      }
    }
    for (const m of medien) {
      if (m.kategorie === "energieausweis" && m.gueltig_bis) {
        const st = pruefeEnergieAblauf(m.gueltig_bis, heuteIso);
        if (st) {
          warnungen.push({
            titel: m.titel,
            status: st,
            datum: m.gueltig_bis,
          });
        }
      }
    }
    return warnungen;
  }, [einheit, darlehen, objekt?.energie_gueltig_bis, medien, heuteIso]);

  if (!open) return null;

  async function verarbeiteBrowserDateien(files: FileList | File[]) {
    const liste = Array.from(files);
    if (liste.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of liste) {
        if (!istErlaubterDateiname(file.name)) {
          throw new Error(
            `„${file.name}“ hat ein nicht unterstütztes Format (erlaubt: JPG, PNG, WebP, PDF).`,
          );
        }
        if (file.size <= 0 || file.size > MAX_BYTES) {
          throw new Error(
            `„${file.name}“ überschreitet die maximale Dateigröße von 25 MB.`,
          );
        }
        const b64 = await dateiZuBase64(file);
        await medium_hinzufuegen({
          objekt_id: darlehen ? null : (objekt?.id ?? null),
          einheit_id: einheit ? einheit.id : null,
          darlehen_id: darlehen ? darlehen.id : null,
          kategorie: uploadKategorie,
          fuer_inserat: false,
          original_dateiname: file.name,
          mime_type: file.type || null,
          datei_base64: b64,
        });
      }
      await ladeMedien();
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Datei konnte nicht hinzugefügt werden.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleAddFilesClick() {
    if (busy || dialogBusyRef.current) return;
    if (isTauriRuntime()) {
      dialogBusyRef.current = true;
      setError(null);
      try {
        const pfade = await dialog_medien_waehlen();
        if (pfade.length === 0) return;
        setBusy(true);
        for (const pfad of pfade) {
          const origName = dateinameAusPfad(pfad);
          if (!istErlaubterDateiname(origName)) {
            throw new Error(
              `„${origName}“ hat ein nicht unterstütztes Format (erlaubt: JPG, PNG, WebP, PDF).`,
            );
          }
          await medium_hinzufuegen({
            objekt_id: darlehen ? null : (objekt?.id ?? null),
            einheit_id: einheit ? einheit.id : null,
            darlehen_id: darlehen ? darlehen.id : null,
            kategorie: uploadKategorie,
            fuer_inserat: false,
            quell_pfad: pfad,
            original_dateiname: origName,
          });
        }
        await ladeMedien();
        onChanged?.();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Datei konnte nicht hinzugefügt werden.",
        );
      } finally {
        dialogBusyRef.current = false;
        setBusy(false);
      }
    } else {
      fileInputRef.current?.click();
    }
  }

  async function handleToggleInserat(m: Medium) {
    if (busy || m.kategorie === "grundriss_original") return;
    setBusy(true);
    setError(null);
    try {
      await medium_aktualisieren(m.id, {
        titel: m.titel,
        kategorie: m.kategorie,
        fuer_inserat: !m.fuer_inserat,
        ist_titelbild: false,
        sortierung: m.sortierung,
        gueltig_bis: m.gueltig_bis,
      });
      await ladeMedien();
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Änderung konnte nicht gespeichert werden.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSetTitelbild(m: Medium) {
    if (
      busy ||
      m.kategorie === "grundriss_original" ||
      !istBildMime(m.mime_type)
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await medium_aktualisieren(m.id, {
        titel: m.titel,
        kategorie: m.kategorie,
        fuer_inserat: m.fuer_inserat,
        ist_titelbild: !m.ist_titelbild,
        sortierung: m.sortierung,
        gueltig_bis: m.gueltig_bis,
      });
      await ladeMedien();
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Titelbild konnte nicht gesetzt werden.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleMove(index: number, delta: -1 | 1) {
    const targetIdx = index + delta;
    if (busy || targetIdx < 0 || targetIdx >= sichtbareMedien.length) {
      return;
    }
    const a = sichtbareMedien[index];
    const b = sichtbareMedien[targetIdx];
    const fullAIdx = medien.findIndex((m) => m.id === a.id);
    const fullBIdx = medien.findIndex((m) => m.id === b.id);
    if (fullAIdx < 0 || fullBIdx < 0) return;

    const nextList = [...medien];
    nextList[fullAIdx] = medien[fullBIdx];
    nextList[fullBIdx] = medien[fullAIdx];

    const updates = nextList
      .map((item, normIdx) => ({ item, normIdx }))
      .filter(({ item, normIdx }) => item.sortierung !== normIdx);

    setBusy(true);
    setError(null);
    try {
      await Promise.all(
        updates.map(({ item, normIdx }) =>
          medium_aktualisieren(item.id, {
            titel: item.titel,
            kategorie: item.kategorie,
            fuer_inserat: item.fuer_inserat,
            ist_titelbild: item.ist_titelbild,
            sortierung: normIdx,
            gueltig_bis: item.gueltig_bis,
          }),
        ),
      );
      await ladeMedien();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Reihenfolge konnte nicht geändert werden.",
      );
    } finally {
      setBusy(false);
    }
  }

  function startEdit(m: Medium) {
    setLoeschen(null);
    setEditingId(m.id);
    setEditTitel(m.titel);
    setEditKategorie(m.kategorie);
    setEditGueltigBis(m.gueltig_bis ?? "");
  }

  async function saveEdit(m: Medium) {
    if (busy) return;
    if (!editTitel.trim()) {
      setError("Der Titel darf nicht leer sein.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await medium_aktualisieren(m.id, {
        titel: editTitel.trim(),
        kategorie: editKategorie,
        fuer_inserat:
          editKategorie === m.kategorie && m.fuer_inserat,
        ist_titelbild:
          editKategorie === m.kategorie && m.ist_titelbild,
        sortierung: m.sortierung,
        gueltig_bis: editGueltigBis.trim() || null,
      });
      setEditingId(null);
      await ladeMedien();
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Medium konnte nicht aktualisiert werden.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function executeDelete(id: number) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await medium_loeschen(id);
      delete thumbCacheRef.current[id];
      setThumbCache((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setLoeschen(null);
      await ladeMedien();
      onChanged?.();
    } catch (err) {
      setLoeschen(null);
      setError(
        err instanceof Error ? err.message : "Medium konnte nicht gelöscht werden.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function openPreview(m: Medium) {
    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    setError(null);
    try {
      const inhalt = await medium_datei_lesen(m.id);
      if (seq !== previewSeqRef.current) return;
      setPreviewMedium({ medium: m, base64: inhalt.base64_daten });
    } catch (err) {
      if (seq !== previewSeqRef.current) return;
      setError(
        err instanceof Error ? err.message : "Vorschau konnte nicht geladen werden.",
      );
    } finally {
      if (seq === previewSeqRef.current) {
        setPreviewLoading(false);
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="medien-akte-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy && !optimiererMedium) {
          onClose();
        }
      }}
    >
      <div inert={!!optimiererMedium || !!previewMedium || !!loeschen}
        className="card w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Kopfzeile */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="medien-akte-title"
              className="text-lg font-semibold text-[var(--text-primary)] truncate"
            >
              {darlehen
                ? `Darlehens-Dokumente: ${darlehen.bezeichnung}`
                : einheit
                  ? `Einheits-Akte: ${einheit.bezeichnung}`
                  : `Objekt-Akte: ${objekt?.bezeichnung ?? ""}`}
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
              {darlehen
                ? `${darlehen.bank} · Kreditverträge, Tilgungspläne & Zinsbescheinigungen`
                : einheit
                  ? `${objekt?.bezeichnung ?? ""} · Grundrisse, Fotos & Dokumente`
                  : "Gebäude-Dokumente, Energieausweis, Fotos & Original-Grundrisse"}
            </p>
          </div>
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

        {/* Inhalt */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {energieWarnung.length > 0 && (
            <div className="surface-panel px-4 py-3 flex items-start gap-2.5 bg-amber-50/70 border-amber-300 dark:bg-amber-950/40 dark:border-amber-800/70">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
              <div className="text-xs text-amber-900 dark:text-amber-200 space-y-0.5">
                {energieWarnung.map((w, idx) => (
                  <div key={`${w.titel}:${idx}`}>
                    <strong>{w.titel}:</strong>{" "}
                    {w.status === "abgelaufen"
                      ? `seit ${formatDatum(w.datum)} abgelaufen — rechtzeitig erneuern.`
                      : `läuft am ${formatDatum(w.datum)} ab (in weniger als 6 Monaten).`}
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
              {error}
            </div>
          )}

          {/* Filter-Tabs & Upload-Steuerung */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3 min-h-[2.75rem]">
            <SegmentedControl
              size="sm"
              ariaLabel="Medien filtern"
              options={[
                { value: "alle", label: "Alle", badge: tabCounts.alle },
                {
                  value: "grundrisse",
                  label: "Grundrisse",
                  badge: tabCounts.grundrisse,
                },
                { value: "fotos", label: "Fotos", badge: tabCounts.fotos },
                {
                  value: "dokumente",
                  label: "Dokumente",
                  badge: tabCounts.dokumente,
                },
              ]}
              value={filterTab}
              onChange={(tab) => {
                setFilterTab(tab);
                if (tab === "grundrisse") setUploadKategorie("grundriss_original");
                if (tab === "fotos") setUploadKategorie("foto");
                if (tab === "dokumente") setUploadKategorie(darlehen ? "vertrag" : "sonstiges");
              }}
            />

            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="medien-upload-kategorie">
                Kategorie für neue Dateien
              </label>
              <select
                id="medien-upload-kategorie"
                value={uploadKategorie}
                onChange={(e) => {
                  const kategorie = e.target.value as MedienKategorie;
                  setUploadKategorie(kategorie);
                  if (filterTab !== "alle") setFilterTab(KATEGORIE_META[kategorie].gruppe);
                }}
                disabled={busy}
                className="input-field w-auto text-xs py-1.5"
              >
                {KATEGORIE_ORDER.map((kat) => (
                  <option key={kat} value={kat}>
                    {KATEGORIE_META[kat].label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAddFilesClick()}
                className="btn-primary text-xs py-1.5 px-3"
              >
                <Plus className="h-3.5 w-3.5" />
                Datei hinzufügen
              </button>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    void verarbeiteBrowserDateien(e.target.files);
                    e.target.value = "";
                  }
                }}
              />
            </div>
          </div>

          {/* Drag-and-Drop-Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (e.dataTransfer.files?.length) {
                void verarbeiteBrowserDateien(e.dataTransfer.files);
              }
            }}
            className={`surface-panel px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 border-dashed transition-colors ${
              dragActive
                ? "border-[var(--accent)] bg-[var(--accent-soft)]/50"
                : "bg-[var(--bg-subtle)]/45"
            }`}
          >
            <div className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
              <Upload className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <span>
                Dateien hierher ziehen oder über{" "}
                <strong>+ Datei hinzufügen</strong> hochladen (JPG, PNG, WebP,
                PDF · max. 25 MB). Kategorie:{" "}
                <strong>{KATEGORIE_META[uploadKategorie].label}</strong>.
              </span>
            </div>
            {!darlehen && (
              <span className="text-xs text-[var(--text-secondary)]">
                {uploadKategorie === "grundriss_original"
                  ? "Originale bleiben intern. Wählen Sie nach dem Hochladen „Grundriss erstellen“."
                  : "Neue Dateien bleiben intern, bis Sie „Für Inserat“ einschalten."}
              </span>
            )}
          </div>

          {/* Liste der Medien */}
          {loading ? (
            <div className="surface-panel p-8 text-sm text-[var(--text-muted)]">
              Akte wird geladen …
            </div>
          ) : sichtbareMedien.length === 0 ? (
            <div className="surface-panel p-8 text-center text-sm text-[var(--text-muted)]">
              {medien.length === 0
                ? "Noch keine Dateien in dieser Akte hinterlegt."
                : "Keine Dateien in diesem Filterbereich."}
            </div>
          ) : (
            <div className="surface-panel divide-y divide-[var(--border-hairline)] overflow-hidden">
              {sichtbareMedien.map((m, idx) => {
                const istBild = istBildMime(m.mime_type);
                const thumbUrl = thumbCache[m.id];
                const isEditing = editingId === m.id;
                const istOriginalGrundriss =
                  m.kategorie === "grundriss_original";
                const istGrundriss =
                  m.kategorie === "grundriss_original" ||
                  m.kategorie === "grundriss_inserat";
                const resolvedObjektId =
                  m.objekt_id ??
                  objekt?.id ??
                  einheit?.objekt_id ??
                  darlehen?.objekte[0]?.objekt_id ??
                  0;

                return (
                  <div
                    key={m.id}
                    className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-[var(--bg-subtle)]/35 transition-colors"
                  >
                    {/* Links: Thumbnail + Metadaten */}
                    <div className="flex min-w-0 flex-[1_1_21rem] items-start gap-3.5">
                      <button
                        type="button"
                        onClick={() => void openPreview(m)}
                        className="h-16 w-20 shrink-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] overflow-hidden flex items-center justify-center hover:border-[var(--accent)] transition-colors"
                        title="Vorschau öffnen"
                      >
                        {istBild && thumbUrl ? (
                          <img
                            src={thumbUrl}
                            alt={m.titel}
                            className="h-full w-full object-cover"
                          />
                        ) : istBild ? (
                          <ImageIcon className="h-5 w-5 text-[var(--text-muted)]" />
                        ) : (
                          <FileText className="h-5 w-5 text-[var(--text-muted)]" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        {isEditing ? (
                          <div className="grid min-w-0 grid-cols-1 gap-2">
                            <input
                              type="text"
                              aria-label="Titel"
                              value={editTitel}
                              onChange={(e) => setEditTitel(e.target.value)}
                              className="input-field text-xs py-1.5"
                              placeholder="Titel"
                            />
                            <select
                              aria-label="Kategorie"
                              value={editKategorie}
                              onChange={(e) =>
                                setEditKategorie(
                                  e.target.value as MedienKategorie,
                                )
                              }
                              className="input-field text-xs py-1.5"
                            >
                              {KATEGORIE_ORDER.map((kat) => (
                                <option key={kat} value={kat}>
                                  {KATEGORIE_META[kat].label}
                                </option>
                              ))}
                            </select>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="date"
                                value={editGueltigBis}
                                onChange={(e) =>
                                  setEditGueltigBis(e.target.value)
                                }
                                title="Gültig bis (optional)"
                                className="input-field text-xs py-1.5 tabular-nums"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void saveEdit(m)}
                                className="btn-secondary text-xs py-1.5 px-2.5 text-[var(--accent-text)]"
                                title="Speichern"
                                aria-label="Änderungen speichern"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setEditingId(null)}
                                className="btn-secondary text-xs py-1.5 px-2"
                                title="Abbrechen"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                                {m.titel}
                              </span>

                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                                  m.kategorie === "grundriss_inserat"
                                    ? "bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent)]/30"
                                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-strong)]"
                                }`}
                              >
                                {KATEGORIE_META[m.kategorie]?.label ??
                                  m.kategorie}
                              </span>

                              {!darlehen && (
                                <>
                                  {istOriginalGrundriss ? (
                                    <span className="inline-flex items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                                      Intern
                                    </span>
                                  ) : m.fuer_inserat ? (
                                    <span className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
                                      Für Inserat
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center rounded-full border border-[var(--border-hairline)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                                      Intern
                                    </span>
                                  )}

                                  {m.ist_titelbild && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-fg)]">
                                      <Star className="h-3 w-3 fill-current" />
                                      Titelbild
                                    </span>
                                  )}
                                </>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                              <span className="font-mono text-[11px] truncate max-w-[16rem]">
                                {m.original_dateiname}
                              </span>
                              <span>{formatDateigroesse(m.groesse_bytes)}</span>
                              {m.gueltig_bis && (
                                <span>
                                  Gültig bis {formatDatum(m.gueltig_bis)}
                                </span>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Rechts: Direkt-Aktionen */}
                    <div className="flex max-w-full flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void openPreview(m)}
                        className="btn-ghost text-xs px-2 py-1"
                        title="Vorschau"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Ansehen
                      </button>

                      {!darlehen && istGrundriss && resolvedObjektId > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setOptimiererMedium(m)}
                          className="btn-ghost text-xs px-2 py-1 text-[var(--accent-text)]"
                          title="Vorlage prüfen und Grundriss bearbeiten"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          {istOriginalGrundriss ? "Grundriss erstellen" : "Grundriss bearbeiten"}
                        </button>
                      )}

                      {!darlehen && !istOriginalGrundriss && (
                        <ToggleSwitch
                          size="sm"
                          checked={m.fuer_inserat}
                          disabled={busy}
                          onChange={() => void handleToggleInserat(m)}
                          label="Für Inserat"
                        />
                      )}

                      {!darlehen && istBild && !istOriginalGrundriss && m.fuer_inserat && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSetTitelbild(m)}
                          className={`btn-ghost text-xs px-2 py-1 ${
                            m.ist_titelbild
                              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                              : ""
                          }`}
                          title="Als Titelbild festlegen"
                          aria-pressed={m.ist_titelbild}
                        >
                          <Star
                            className={`h-3 w-3 ${
                              m.ist_titelbild ? "fill-current" : ""
                            }`}
                          />
                          Titelbild
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busy || idx === 0}
                        onClick={() => void handleMove(idx, -1)}
                        className="btn-ghost px-1.5 py-1"
                        title="Nach oben"
                        aria-label="Nach oben verschieben"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy || idx === sichtbareMedien.length - 1}
                        onClick={() => void handleMove(idx, 1)}
                        className="btn-ghost px-1.5 py-1"
                        title="Nach unten"
                        aria-label="Nach unten verschieben"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>

                      {!isEditing && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => startEdit(m)}
                          className="btn-ghost px-1.5 py-1"
                          title="Titel / Kategorie bearbeiten"
                          aria-label="Medium bearbeiten"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(null);
                          setLoeschen(m);
                        }}
                        className="btn-destructive-outline text-xs px-2 py-1"
                        title="Medium löschen"
                        aria-label="Medium löschen"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Fußzeile */}
        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-6 py-3 shrink-0 bg-[var(--bg-subtle)]/40 text-xs text-[var(--text-muted)]">
          <span role="status" className="min-w-0 break-words">
            {gespeichert || (isTauriRuntime()
              ? "Die Dateien sind in der vollständigen Sicherung (ZIP) enthalten."
              : "Browser-Demo · Beim Neuladen gehen die Änderungen verloren.")}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="btn-secondary text-xs py-1.5 px-3"
          >
            Schließen
          </button>
        </div>
      </div>

      {/* Vorschau-Modal (Bild oder PDF) */}
      {(previewLoading || previewMedium) && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="medium-preview-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              previewSeqRef.current += 1;
              setPreviewLoading(false);
              setPreviewMedium(null);
            }
          }}
        >
          <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
              <div className="min-w-0">
                <h3
                  id="medium-preview-title"
                  className="text-base font-semibold text-[var(--text-primary)] truncate"
                >
                  {previewMedium?.medium.titel ?? "Vorschau"}
                </h3>
                {previewMedium && (
                  <p className="text-xs text-[var(--text-muted)] truncate">
                    {KATEGORIE_META[previewMedium.medium.kategorie]?.label} ·{" "}
                    {previewMedium.medium.original_dateiname}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  previewSeqRef.current += 1;
                  setPreviewLoading(false);
                  setPreviewMedium(null);
                }}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-auto flex items-center justify-center bg-[var(--bg-subtle)]/35">
              {previewLoading ? (
                <div className="py-16 text-sm text-[var(--text-muted)]">
                  Datei wird geladen …
                </div>
              ) : previewMedium ? (
                istBildMime(previewMedium.medium.mime_type) ? (
                  <img
                    src={`data:${previewMedium.medium.mime_type};base64,${previewMedium.base64}`}
                    alt={previewMedium.medium.titel}
                    className="max-h-[70vh] max-w-full rounded-lg object-contain"
                  />
                ) : (
                  <Suspense fallback={null}>
                    <LazyPdfPreview
                      base64Daten={previewMedium.base64}
                      mimeType={previewMedium.medium.mime_type}
                      dateiname={previewMedium.medium.original_dateiname}
                      className="h-[38rem] w-full"
                    />
                  </Suspense>
                )
              ) : null}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog open={!!loeschen} busy={busy} title="Datei aus der Akte löschen?"
        message={"„" + loeschen?.titel + "“ wird gelöscht." +
          (loeschen?.kategorie === "grundriss_inserat" ? " Das betrifft auch den zugehörigen bearbeitbaren Entwurf. Andere Fassungen bleiben erhalten." : "")}
        onCancel={() => setLoeschen(null)}
        onConfirm={() => { if (loeschen) void executeDelete(loeschen.id); }} />
      {optimiererMedium !== null && (
        <Suspense fallback={null}>
          <LazyGrundrissOptimiererModal
            open
            medium={optimiererMedium}
            vorlagen={medien.filter((m) =>
              m.id === optimiererMedium.id ||
              (m.einheit_id === optimiererMedium.einheit_id &&
                m.objekt_id === optimiererMedium.objekt_id &&
                m.kategorie === "grundriss_original"))}
            objektId={
              optimiererMedium?.objekt_id ??
              objekt?.id ??
              einheit?.objekt_id ??
              darlehen?.objekte[0]?.objekt_id ??
              0
            }
            einheitId={optimiererMedium?.einheit_id ?? einheit?.id ?? null}
            defaultTitel={
              einheit?.bezeichnung ||
              objekt?.bezeichnung ||
              optimiererMedium?.titel ||
              "Grundriss"
            }
            flaecheQmText={
              einheit && einheit.wohnflaeche_hundertstel > 0
                ? formatWohnflaeche(einheit.wohnflaeche_hundertstel)
                : null
            }
            onClose={() => setOptimiererMedium(null)}
            onSaved={(neu) => {
              setGespeichert("„" + neu.titel + "“ " + (neu.fuer_inserat
                ? "gespeichert und für das Inserat freigegeben." : "intern in der Akte gespeichert."));
              void ladeMedien();
              onChanged?.();
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
