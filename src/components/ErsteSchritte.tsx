import { useEffect, useRef, useState } from "react";
import { CirclePlay } from "lucide-react";
import kapitel from "../lib/ersteSchritte.json";
import { useEscapeKey } from "../lib/useEscapeKey";

const zeiten = kapitel.map(([s]) => Number(s)).reverse();

export function ErsteSchritte() {
  const dialog = useRef<HTMLDialogElement>(null);
  const film = useRef<HTMLVideoElement>(null);
  const [offen, setOffen] = useState(false);
  const [position, setPosition] = useState(0);
  const [fehler, setFehler] = useState(false);
  useEscapeKey(offen, () => dialog.current?.close());
  // Der Tauri-Server liefert die ganze Datei. Ein Blob erlaubt auch in WebView2 Kapitelsprünge.
  useEffect(() => {
    if (!offen) return;
    const video = film.current!;
    const controller = new AbortController();
    let url = "";
    setFehler(false);
    fetch("/Enhed-Erste-Schritte.mp4", { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error();
        return response.blob();
      })
      .then(blob => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        video.src = url;
      })
      .catch(() => { if (!controller.signal.aborted) setFehler(true); });
    return () => {
      controller.abort();
      video.removeAttribute("src");
      video.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [offen]);
  function abspielen(sekunde: number) {
    const video = film.current!;
    if (!video.readyState) return;
    video.currentTime = sekunde;
    void video.play().catch(() => { if (video.error) setFehler(true); });
  }
  return <>
    <button type="button" className="btn-secondary" onClick={() => {
      dialog.current!.showModal();
      setOffen(true);
    }}>
      <CirclePlay className="size-5" /> Erklärvideo ansehen · 3:28 Min.
    </button>
    <dialog ref={dialog} aria-label="Erste Schritte mit Enhed"
      className="card m-auto max-h-[92vh] w-[min(56rem,94vw)] overflow-auto p-0 text-[var(--text-primary)] backdrop:bg-black/50"
      onClose={() => { film.current?.pause(); setOffen(false); }}>
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-canvas)] p-3">
        <select aria-label="Kapitel auswählen" className="input-field max-w-full sm:w-auto"
          value={position} onChange={e => { setPosition(+e.target.value); abspielen(+e.target.value); }}>
          {kapitel.map(([zeit, titel], i) => <option key={zeit} value={zeit}>{i + 1}. {titel}</option>)}
        </select>
        <button type="button" className="btn-secondary" onClick={() => dialog.current?.close()}>Schließen</button>
      </div>
      <video ref={film} className="max-h-[62vh] w-full bg-black" controls playsInline preload="metadata"
        aria-label="Erklärvideo mit gesprochenem und eingeblendetem Text"
        onLoadedMetadata={() => abspielen(position)}
        onEnded={() => setPosition(0)}
        onError={() => setFehler(true)}
        onTimeUpdate={e => {
          if (!e.currentTarget.readyState || e.currentTarget.ended) return;
          const zeit = e.currentTarget.currentTime;
          setPosition(zeiten.find(s => s <= zeit) ?? 0);
        }} />
      {fehler && <p role="alert" className="p-3">Das Video lässt sich hier nicht abspielen. Die Anleitung steht unten.</p>}
      <details className="p-4" open={fehler || undefined}>
        <summary className="cursor-pointer font-semibold">Schritt für Schritt nachlesen</summary>
        <ol className="mt-4 list-decimal space-y-3 pl-5 text-base">
          {kapitel.map(([zeit, titel, text]) => <li key={zeit}><strong>{titel}</strong><p>{text}</p></li>)}
        </ol>
      </details>
    </dialog>
  </>;
}
