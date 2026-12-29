import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2, X } from "lucide-react";
import { base64ToUint8Array } from "../lib/binary";
import { medium_datei_lesen } from "../lib/tauri";
import { useEscapeKey } from "../lib/useEscapeKey";
import type { Medium } from "../types/domain";

export interface Seite {
  id: number;
  nummer: number;
  bild: string;
  titel: string;
}

interface Vorlage {
  anzahl: number;
  laden: (nummer: number) => Promise<string>;
  schliessen?: () => void;
}

const maxKante = 2200;

async function vorlageLaden(id: number): Promise<Vorlage> {
  const { mime_type, dateiname, base64_daten } = await medium_datei_lesen(id);
  if (!mime_type.includes("pdf") && !/\.pdf$/i.test(dateiname)) {
    if (!/^image\/(?:png|jpeg|webp)$/i.test(mime_type)) throw new Error("Unbekanntes Bildformat.");
    const url = "data:" + mime_type + ";base64," + base64_daten;
    return { anzahl: 1, laden: async () => url };
  }

  // Nur die angezeigte Seite rendern. Die Seitenzahl ist auch bei alten Sammelmappen beliebig.
  const pdf = await import("pdfjs-dist");
  if (!pdf.GlobalWorkerOptions.workerSrc) {
    pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  }
  const doc = await pdf.getDocument({ data: base64ToUint8Array(base64_daten) }).promise;
  return {
    anzahl: doc.numPages,
    schliessen: () => { void doc.destroy(); },
    async laden(nummer) {
      const seite = await doc.getPage(nummer);
      const canvas = document.createElement("canvas");
      try {
        const { width, height } = seite.getViewport({ scale: 1 });
        const viewport = seite.getViewport({ scale: Math.min(2.5, maxKante / Math.max(width, height)) });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Keine Bildvorschau verfügbar.");
        await seite.render({ canvasContext: ctx, viewport }).promise;
        return canvas.toDataURL("image/png");
      } finally {
        seite.cleanup();
        canvas.width = canvas.height = 0;
      }
    },
  };
}

// Fotos ohne EXIF-Daten und mit begrenzter Auflösung weitergeben.
export async function fotoFuerKi(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const faktor = Math.min(1, maxKante / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * faktor));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * faktor));
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Das Bild konnte nicht vorbereitet werden.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.94);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export function PlanVorschau({ bild, titel }: { bild: string; titel: string }) {
  const [gross, setGross] = useState(false);
  useEscapeKey(gross, () => setGross(false));
  const btn = (
    <button
      type="button" aria-label={titel + (gross ? " verkleinern" : " vergrößern")}
      aria-pressed={gross}
      className={gross
        ? "flex size-full cursor-zoom-out items-center justify-center"
        : "relative block h-[clamp(11rem,31vh,24rem)] w-full cursor-zoom-in overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-white"}
      onClick={() => setGross(!gross)}>
      <img src={bild} alt={titel} className="size-full object-contain" />
      <span className="absolute right-2 top-2 rounded-md border border-gray-200 bg-white p-2 text-black">
        {gross ? <X className="size-4" /> : <Maximize2 className="size-4" />}
      </span>
    </button>
  );
  if (gross) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titel}
        className="fixed inset-0 z-[80] flex size-full items-center justify-center bg-black/80 p-6"
      >
        {btn}
      </div>
    );
  }
  return btn;
}

interface VorlagenProps {
  medium: Medium;
  vorlagen: Medium[];
  auswahl: Seite[];
  onChange: (neu: Seite[]) => void;
}

export function GrundrissVorlagen({ medium, vorlagen, auswahl, onChange }: VorlagenProps) {
  const [id, setId] = useState(medium.id);
  const [nummer, setNummer] = useState(1);
  const [quelle, setQuelle] = useState<Vorlage>();
  const [bild, setBild] = useState<string>();
  const [fehler, setFehler] = useState("");
  const aktiv = vorlagen.find(m => m.id === id) ?? medium;
  const name = aktiv.titel || aktiv.original_dateiname;
  const seiten = quelle?.anzahl ?? 1;
  const enthalten = auswahl.some(s => s.id === id && s.nummer === nummer);

  useEffect(() => {
    let schliessen: (() => void) | undefined;
    let aktiv = true;
    vorlageLaden(id).then(v => {
      if (!aktiv) return v.schliessen?.();
      schliessen = v.schliessen;
      setQuelle(v);
    }).catch(() => {
      if (aktiv) setFehler("Die Vorlage lässt sich nicht öffnen. Prüfen Sie die Datei in der Akte.");
    });
    return () => { aktiv = false; schliessen?.(); };
  }, [id]);

  useEffect(() => {
    if (!quelle) return;
    let aktiv = true;
    quelle.laden(nummer).then(url => {
      if (aktiv) setBild(url);
    }).catch(() => {
      if (aktiv) setFehler("Seite kann nicht angezeigt werden. Wählen Sie eine andere Seite.");
    });
    return () => { aktiv = false; };
  }, [nummer, quelle]);

  function wechseln(zielId: number, zielSeite: number) {
    if (id === zielId && nummer === zielSeite) return;
    setBild(undefined);
    setFehler("");
    if (id !== zielId) setQuelle(undefined);
    setId(zielId);
    setNummer(zielSeite);
  }

  function entfernen(s: Seite) {
    onChange(auswahl.filter(e => e.id !== s.id || e.nummer !== s.nummer));
  }

  return (
    <section className="min-w-0 space-y-3">
      <h3 className="section-heading">1 · Unterlagen auswählen</h3>
      <select aria-label="Vorlage aus der Akte" className="input-field w-full" value={id}
        onChange={event => wechseln(Number(event.target.value), 1)}>
        {vorlagen.map(m => <option key={m.id} value={m.id}>{m.titel} · {m.original_dateiname}</option>)}
      </select>
      {bild ? <PlanVorschau bild={bild} titel="Vorlage" /> :
        <p role={fehler ? "alert" : "status"} className="surface-panel p-4">{fehler || "Vorlage wird geladen …"}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {seiten > 1 && <div className="flex items-center gap-1">
          <button type="button" className="btn-ghost" disabled={nummer === 1}
            onClick={() => wechseln(id, nummer - 1)} aria-label="Vorige Seite"><ChevronLeft className="size-4" /></button>
          <select aria-label="PDF-Seite" className="input-field w-auto tabular-nums" value={nummer}
            onChange={e => wechseln(id, Number(e.target.value))}>
            {Array.from({ length: seiten }, (_, i) =>
              <option key={i} value={i + 1}>{i + 1} von {seiten}</option>)}
          </select>
          <button type="button" className="btn-ghost" disabled={nummer === seiten}
            onClick={() => wechseln(id, nummer + 1)} aria-label="Nächste Seite"><ChevronRight className="size-4" /></button>
        </div>}
        <button type="button" className="btn-secondary" disabled={!bild || enthalten}
          onClick={() => {
            if (bild && !enthalten) onChange([...auswahl, { id, nummer, bild, titel: name + (seiten > 1 ? " · S. " + nummer : "") }]);
          }}>
          {enthalten ? "Ausgewählt" : seiten > 1 ? "Seite auswählen" : "Vorlage auswählen"}
        </button>
      </div>
      {auswahl.length === 0
        ? <p className="text-sm text-[var(--text-secondary)]">Wählen Sie nur die Seiten mit dem Wohnungsplan. Prüfen Sie vorher, ob persönliche Angaben sichtbar sind.</p>
        : <ul aria-label="Ausgewählte Seiten" className="divide-y divide-[var(--border-hairline)]">
          {auswahl.map(s => <li key={s.id + "-" + s.nummer} className="flex items-center justify-between gap-2">
            <button type="button" className="min-w-0 truncate py-2 text-left text-sm hover:underline"
              onClick={() => wechseln(s.id, s.nummer)}>{s.titel}</button>
            <button type="button" className="btn-ghost" aria-label={"Auswahl entfernen " + s.titel}
              onClick={() => entfernen(s)}><X className="size-4" /></button>
          </li>)}
        </ul>}
    </section>
  );
}
