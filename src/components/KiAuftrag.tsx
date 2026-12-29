import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { aufgaben, type Aufgabe, type kiInfo } from "../lib/ki";
import { useEscapeKey } from "../lib/useEscapeKey";
import { CopyButton } from "./ui/CopyButton";

type Info = Awaited<ReturnType<typeof kiInfo>>;
interface Paket { ordner: string; bilder: number; text: string }
interface Props {
  art: Aufgabe;
  input: unknown;
  info: Info;
  fertig: (wert: unknown) => void;
  abbrechen: (err: Error) => void;
}

export function frage<T>(art: Aufgabe, input: unknown, info: Info) {
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  return new Promise<T>((resolve, reject) => {
    root.render(<KiDialog art={art} input={input} info={info}
      fertig={wert => resolve(wert as T)} abbrechen={reject} />);
  }).finally(() => { root.unmount(); box.remove(); });
}

function KiDialog({ art, input, info, fertig, abbrechen }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [paket, setPaket] = useState<Paket>();
  const [antwort, setAntwort] = useState("");
  const [fehler, setFehler] = useState("");
  const [busy, setBusy] = useState(false);
  const [gestartet, setGestartet] = useState(false);
  const { anbieter, name } = info;
  const manuell = anbieter === "manuell" || anbieter === "claude";
  const daten = input as { seiten_bilder_base64?: string[]; pdf_text?: string };
  const seiten = daten.seiten_bilder_base64?.length ?? 0;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const aktion = (aktion: string) => invoke("ki_uebergabe", {
    ordner: paket?.ordner, aktion, antwort: aktion === "lesen" ? antwort : null,
  });
  async function ausfuehren(schritt: string) {
    if (busy) return;
    setBusy(true);
    setFehler("");
    try {
      if (schritt === "start") {
        const res = await invoke<Paket | { wert: unknown }>("ki_start", { anbieter, art, input });
        if ("wert" in res) fertig(res.wert);
        else setPaket(res);
      } else if (schritt === "abbruch" || schritt === "lesen") {
        const wert = schritt === "lesen" ? await aktion("lesen") : undefined;
        if (paket) await aktion("ende");
        if (schritt === "lesen") fertig(wert);
        else abbrechen(new Error("KI-Auftrag abgebrochen. Sie können von Hand fortfahren."));
      } else {
        await aktion(schritt);
        if (schritt === "claude") setGestartet(true);
      }
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }
  useEscapeKey(true, () => void ausfuehren("abbruch"));
  return <dialog ref={ref} aria-labelledby="ki-titel" aria-modal="true"
    onCancel={e => e.preventDefault()} onClick={e => { if (e.target === ref.current) void ausfuehren("abbruch"); }}
    className="card m-auto max-h-[90vh] w-[min(34rem,92vw)] overflow-auto p-0 text-[var(--text-primary)] backdrop:bg-black/50">
    <div className="space-y-4 p-6 text-sm">
      <h2 className="text-xl font-bold" id="ki-titel">{aufgaben[art]}</h2>
      <p className="font-semibold">{name}</p>
      {!paket ? <>
        <p>{manuell ? "Die vorübergehende Kopie enthält " : "An den Anbieter gehen "}
          {art === "inserat" ? "die Angaben im Textfeld, einschließlich enthaltener Adressen." :
            (seiten ? seiten + (seiten === 1 ? " Bild" : " Bilder") : daten.pdf_text ? "Ihre Textangaben" : "die ausgewählte Datei") +
            (seiten && daten.pdf_text ? " und Ihre Textangaben einschließlich ausgelesener Dokumenttexte" : "") +
            (art === "grundriss" ? " sowie Wohnungsangaben und gegebenenfalls eine Kopie des bisherigen Entwurfs." : ".")}
        </p>
        <p>{info.hinweis} Bitte prüfen Sie vorher, ob persönliche Angaben enthalten sind.</p>
      </> : <>
        <p>Der Auftrag enthält die Anleitung{paket.bilder > 0 && (paket.bilder === 1 ? " und ein Bild" : ` und ${paket.bilder} Bilder`)}. Der Ordner bleibt bis zum Abschluss dieser Übergabe verfügbar.</p>
        {anbieter === "claude" && <button className="btn-secondary" disabled={gestartet || busy}
          onClick={() => void ausfuehren("claude")}>{gestartet ? "Claude Code wurde geöffnet" : "In Claude Code öffnen"}</button>}
        <p>{anbieter === "claude" ? "Bestätigen Sie den Auftrag in Claude Code. Sobald Antwort.json bereitliegt, wählen Sie „Antwort übernehmen“." :
          `Kopieren Sie den Auftrag in Ihren KI-Chat.${paket.bilder ? " Fügen Sie die Bilder aus dem Ordner hinzu." : ""} Kopieren Sie die Antwort anschließend hierher.`}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" disabled={busy} onClick={() => void ausfuehren("ordner")}>Ordner öffnen</button>
          <CopyButton variant="secondary" value={paket.text} label="Auftrag kopieren" ariaLabel="Auftrag kopieren" />
        </div>
        <label className="block">Antwort einfügen oder Antwort.json im Ordner ablegen
          <textarea className="input-field mt-1" rows={4} value={antwort} onChange={e => setAntwort(e.target.value)} />
        </label>
      </>}
      {fehler && <p role="alert" className="break-words text-rose-700 dark:text-rose-300">{fehler}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button className="btn-secondary" disabled={busy} onClick={() => void ausfuehren("abbruch")}>Abbrechen</button>
        <button className="btn-primary" disabled={busy} onClick={() => void ausfuehren(paket ? "lesen" : "start")}>
          {busy ? "Bitte warten …" : paket ? "Antwort übernehmen" : manuell ? "Übergabe vorbereiten" : "Jetzt senden"}
        </button>
      </div>
    </div>
  </dialog>;
}
