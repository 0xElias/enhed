import { useEffect, useRef, useState } from "react";
import { isTauriRuntime, ki_formular, ki_vertrag_auslesen, type FormularArt, type Vorschlag } from "../lib/tauri";
import { formatCentInput } from "../lib/format";
import type { KiDateiInput } from "../types/domain";

type Art = FormularArt | "vertrag";
const beispiel: Record<Art, string> = {
  objekt: "Lindenstraße 14 in 80331 München. Oben links drei Zimmer mit 65,5 Quadratmetern, im Dachgeschoss zwei Zimmer.",
  einheit: "OG links, 65,5 Quadratmeter, drei Zimmer und Südbalkon. Im Dachgeschoss eine zweite Wohnung mit 42 Quadratmetern.",
  vertrag: "Mieterin Anna Beispiel, Mietbeginn 1. April 2026, Kaltmiete 750 Euro, Nebenkosten 150 Euro.",
  darlehen: "Darlehen über 180000 Euro, Sollzins 2,5 Prozent, monatliche Rate 850 Euro.",
  buchung: "Offene Rechnung für die Heizungswartung, 189 Euro.",
};

async function vorbereiten(dateien: File[], text: string): Promise<KiDateiInput> {
  const bilder: string[] = [];
  const texte = [text.trim()];
  if (dateien.length > 3 || dateien.reduce((sum, f) => sum + f.size, 0) > 25 * 1024 ** 2)
    throw new Error("Bitte höchstens drei Dateien mit zusammen bis zu 25 MB wählen.");
  for (const datei of dateien) {
    const pdf = await import("./PdfPreview");
    const { bytes, base64 } = await pdf.fileToBytesAndBase64(datei);
    if (datei.type === "application/pdf" || /\.pdf$/i.test(datei.name)) {
      const inhalt = await pdf.extractPdfText(bytes, 6).catch(() => "");
      const seiten = await pdf.renderPdfToPngBase64(bytes, 3, 1.4).catch(() => []);
      if (!inhalt.trim() && !seiten.length) throw new Error("Die PDF lässt sich nicht lesen. Bitte ein Foto verwenden.");
      texte.push(inhalt);
      bilder.push(...seiten);
    } else if (["image/jpeg", "image/png", "image/webp"].includes(datei.type)) {
      bilder.push(`data:${datei.type};base64,${base64}`);
    } else throw new Error("Bitte PDF, JPG, PNG oder WebP wählen.");
  }
  const pdf_text = texte.filter(Boolean).join("\n\n");
  if (pdf_text.length > 16000) throw new Error("Zu viel Text. Bitte weniger Seiten oder Dateien verwenden.");
  return { datei_pfad: null, seiten_bilder_base64: bilder, pdf_text: pdf_text || null };
}

async function vertrag(input: KiDateiInput) {
  const v = await ki_vertrag_auslesen(input);
  const felder: Vorschlag = {};
  for (const [k, wert] of Object.entries(v)) {
    if (wert != null && wert !== "") felder[k.replace(/_cent$/, "")] = typeof wert === "number" ? formatCentInput(wert) : wert;
  }
  return { vorschlaege: [felder], einheiten: [] as Vorschlag[] };
}

const namen: Record<string, string> = {
  wohnflaeche: "Wohnfläche (m²)", strasse: "Straße", plz: "PLZ", nk_vorauszahlung: "Nebenkosten (€)",
  kaution_soll: "Kaution (€)", kaltmiete: "Kaltmiete (€)", betrag: "Betrag (€)", sollzins: "Sollzins (%)",
  gueltig_bis: "Gültig bis", mieter_iban: "IBAN", energieausweis_typ: "Energieausweis",
};

export function KiFormular({ art, uebernehmen, serie = false }: {
  art: Art; uebernehmen: (v: Vorschlag, weitere: Vorschlag[]) => void; serie?: boolean;
}) {
  const [text, setText] = useState("");
  const [dateien, setDateien] = useState<File[]>([]);
  const [wohnungen, setWohnungen] = useState<Vorschlag[]>([]);
  const [liste, setListe] = useState<Vorschlag[]>([]);
  const [meldung, setMeldung] = useState("");
  const [fehler, setFehler] = useState("");
  const [busy, setBusy] = useState(false);
  const aktiv = useRef(true);
  useEffect(() => { aktiv.current = true; return () => { aktiv.current = false; }; }, []);
  function leeren() { setListe([]); setMeldung(""); setFehler(""); }
  async function lesen() {
    if (busy) return;
    leeren();
    setBusy(true);
    try {
      const input = await vorbereiten(dateien, text);
      if (!aktiv.current) return;
      const daten = art === "vertrag" ? await vertrag(input) : await ki_formular(art, input);
      if (aktiv.current) { setListe(daten.vorschlaege); setWohnungen(daten.einheiten); }
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }
  return <details className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-sm">
    <summary className="cursor-pointer font-semibold text-[var(--accent-text)]">Mit KI ausfüllen · Datei oder Diktat</summary>
    <fieldset className="mt-3 min-w-0 space-y-3" disabled={busy}>
      {!isTauriRuntime() && <p>Browser-Demo mit festen Beispielwerten. Es werden keine Daten gesendet.</p>}
      <label className="block">Angaben einfügen, tippen oder diktieren
        <textarea className="input-field mt-1" rows={3} maxLength={16000} placeholder={beispiel[art]} value={text}
          onChange={e => { leeren(); setText(e.target.value); }} />
      </label>
      <p>Zum Diktieren ins Textfeld klicken und <strong>Windows-Taste + H</strong> drücken. Windows nutzt dafür die Online-Spracherkennung von Microsoft.</p>
      <label className="block">Unterlagen auswählen (optional)
        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" className="input-field mt-1 max-w-full"
          onChange={e => { leeren(); setDateien(Array.from(e.target.files ?? [])); }} />
      </label>
      <p className="text-xs">Bis zu 3 Dateien, zusammen 25 MB. Pro PDF werden die ersten 3 Seiten als Bilder und Text aus bis zu 6 Seiten verwendet. Die Dateien werden hier nicht archiviert.</p>
      <button type="button" className="btn-secondary" disabled={!text.trim() && !dateien.length} onClick={lesen}>
        {busy ? "Wird vorbereitet …" : "Vorschlag erstellen"}
      </button>
      {liste.length > 0 && <p>Bitte prüfen. Beim Übernehmen werden die angezeigten Felder ersetzt. Gespeichert wird erst unten im Formular.</p>}
      {liste.map((v, i) => <div key={i} className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
        <dl>{Object.entries(v).map(([k, wert]) => <div key={k} className="grid grid-cols-[2fr_3fr] gap-2 py-0.5">
          <dt className="first-letter:uppercase">{namen[k] ?? k.replaceAll("_", " ")}</dt>
          <dd className="break-words font-medium tabular-nums">{wert}</dd>
        </div>)}</dl>
        <button type="button" className="btn-secondary" onClick={() => {
          uebernehmen(v, []); setListe([]); setMeldung("Übernommen. Bitte alle Angaben prüfen und fehlende Werte ergänzen.");
        }}>{liste.length > 1 ? `Vorschlag ${i+1} übernehmen` : "Ins Formular übernehmen"}</button>
      </div>)}
      {serie && art === "objekt" && liste.length === 1 && wohnungen.length > 0 && <>
        <ul className="list-disc space-y-1 pl-5">
          {wohnungen.map((w, i) => <li key={i}>{w.bezeichnung ?? w.etage ?? "Ohne Bezeichnung"} · {w.wohnflaeche ? w.wohnflaeche + " m²" : "Fläche ergänzen"}</li>)}
        </ul>
        <button type="button" className="btn-primary" onClick={() => {
          uebernehmen(liste[0], wohnungen); setListe([]); setMeldung("Bitte zuerst das Haus prüfen. Nach dem Speichern folgt jede Wohnung einzeln.");
        }}>Haus und {wohnungen.length} {wohnungen.length === 1 ? "Einheit" : "Einheiten"} prüfen</button></>}
      {serie && liste.length > 1 && <button type="button" className="btn-primary" onClick={() => {
        uebernehmen(liste[0], liste.slice(1)); setListe([]);
      }}>Alle {liste.length} Einheiten einzeln prüfen</button>}
      {meldung && <p role="status">{meldung}</p>}
    </fieldset>
    {fehler && <p role="alert" className="mt-2 text-rose-700 dark:text-rose-300">{fehler}</p>}
  </details>;
}
