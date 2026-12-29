import { useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2, X } from "lucide-react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { formatCentInput, formatWohnflaeche, parseWohnflaecheToHundertstel } from "../lib/format";
import { kiInfo } from "../lib/ki";
import {
  grundriss_entwurf_laden,
  grundriss_entwurf_speichern,
  grundriss_plan_rendern,
  grundriss_svg_exportieren,
  isTauriRuntime,
  ki_grundriss_plan_erstellen,
} from "../lib/tauri";
import { useEscapeKey } from "../lib/useEscapeKey";
import type { GrundrissPlan, GrundrissRenderErgebnis, GrundrissStil, Medium } from "../types/domain";
import { ConfirmDialog } from "./ConfirmDialog";
import { fotoFuerKi, GrundrissVorlagen, PlanVorschau, type Seite } from "./GrundrissVorlagen";
import { SegmentedControl, ToggleSwitch } from "./ui/ActionControls";

export interface GrundrissOptimiererModalProps {
  open: boolean;
  medium: Medium | null;
  vorlagen?: Medium[];
  objektId: number;
  einheitId?: number | null;
  defaultTitel: string;
  flaecheQmText?: string | null;
  onClose: () => void;
  onSaved: (neuesMedium: Medium) => void;
}

function bildUrl(svg: string) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

async function pngErstellen(svg: string): Promise<string> {
  const img = new Image();
  img.src = bildUrl(svg);
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 2000;
  canvas.height = 1500;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Bild konnte nicht erstellt werden.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png").split(",")[1];
    if (!png) throw new Error("Das Bild ist leer.");
    return png;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function meldung(err: unknown) {
  return err instanceof Error ? err.message : typeof err === "string" ? err : "Das hat nicht geklappt. Bitte erneut versuchen.";
}

function FlaechenPruefung({ plan, flaeche }: { plan: GrundrissPlan; flaeche?: string | null }) {
  const soll = flaeche ? parseWohnflaecheToHundertstel(flaeche) : null;
  const gesamt = plan.gesamtflaeche_hundertstel_qm;
  const summe = plan.raeume.every(r => r.flaeche_hundertstel_qm != null)
    ? plan.raeume.reduce((n, r) => n + (r.flaeche_hundertstel_qm ?? 0), 0) : null;
  const abweichung = (soll != null && gesamt != null && soll !== gesamt) ||
    (summe != null && (gesamt ?? soll) != null && summe !== (gesamt ?? soll));
  const werte = [
    flaeche && "Akte " + flaeche,
    gesamt != null && "Plan " + formatWohnflaeche(gesamt),
    summe != null && "Räume zusammen " + formatWohnflaeche(summe),
  ].filter(Boolean);
  return (
    <div className="space-y-1 text-sm tabular-nums">
      {werte.length > 0 && <p>{werte.join(" · ")}</p>}
      {abweichung && <p className="font-medium text-amber-800 dark:text-amber-300">Die Flächen weichen voneinander ab. Bitte mit den Unterlagen vergleichen.</p>}
      <p className="text-[var(--text-secondary)]">
        {plan.massstab_bekannt ? "Maße und Flächen sind Näherungswerte." : "Skizze ohne gesicherten Maßstab."} Prüfen Sie Türen, Fenster und Zimmer vor der Freigabe.
      </p>
    </div>
  );
}

export function GrundrissOptimiererModal(props: GrundrissOptimiererModalProps) {
  if (!props.open || !props.medium) return null;
  return <Editor key={props.medium.id} {...props} medium={props.medium} />;
}

function Editor({
  medium, vorlagen = [medium], defaultTitel, flaecheQmText, objektId, einheitId, onSaved, onClose,
}: GrundrissOptimiererModalProps & { medium: Medium }) {
  const [auswahl, setAuswahl] = useState<Seite[]>([]);
  const [ki, setKi] = useState<Awaited<ReturnType<typeof kiInfo>>>();
  const [plan, setPlan] = useState<GrundrissPlan>();
  const [vorschau, setVorschau] = useState<GrundrissRenderErgebnis>();
  const [korrektur, setKorrektur] = useState("");
  const [fuerInserat, setFuerInserat] = useState(false);
  const [geaendert, setGeaendert] = useState(false);
  const [verwerfen, setVerwerfen] = useState(false);
  const [json, setJson] = useState<string>();
  const [status, setStatus] = useState("Akte wird geöffnet …");
  const [fehler, setFehler] = useState("");
  const [renderFehler, setRenderFehler] = useState("");
  const [hinweis, setHinweis] = useState("");
  const [flaechen, setFlaechen] = useState<Record<number, string>>({});
  const schliessen = useRef<HTMLButtonElement>(null);
  const inhalt = useRef<HTMLDivElement>(null);
  const flaechenFehler = Object.values(flaechen).some(wert =>
    wert.trim() && (!/^\d+(?:[,.]\d{0,2})?$/.test(wert.trim()) || !parseWohnflaecheToHundertstel(wert)));
  const bereit = !!plan && plan === vorschau?.plan && json === undefined && !flaechenFehler;
  const busy = !!status;

  function beenden() {
    if (busy) return;
    if (geaendert || json !== undefined || fuerInserat || korrektur.trim()) setVerwerfen(true);
    else onClose();
  }

  useDialogFocus(true, schliessen);
  useEscapeKey(true, beenden);

  useEffect(() => {
    let aktiv = true;
    kiInfo().then(info => { if (aktiv) setKi(info); }).catch(() => {
      if (aktiv) setKi({ anbieter: "aus", bereit: false, name: "KI", hinweis: "Bitte die Verbindung in den Einstellungen prüfen." });
    });
    async function oeffnen() {
      if (medium.kategorie !== "grundriss_inserat") return;
      const gespeichert = await grundriss_entwurf_laden(medium.id);
      if (aktiv && gespeichert) {
        setPlan(gespeichert.plan);
        setVorschau(gespeichert);
      }
    }
    oeffnen().catch(err => { if (aktiv) setFehler(meldung(err)); })
      .finally(() => { if (aktiv) setStatus(""); });
    return () => { aktiv = false; };
  }, [medium.id, medium.kategorie]);

  // Beim Tippen nur lokal neu zeichnen. Veraltete Vorschauen dürfen nie gespeichert werden.
  useEffect(() => {
    if (!plan || plan === vorschau?.plan) return;
    let aktiv = true;
    const timer = window.setTimeout(() => {
      grundriss_plan_rendern(plan)
        .then(svg => { if (aktiv) setVorschau({ plan, svg }); })
        .catch(err => { if (aktiv) setRenderFehler(meldung(err)); });
    }, 170);
    return () => { aktiv = false; window.clearTimeout(timer); };
  }, [plan, vorschau]);

  function bearbeiten(neu: GrundrissPlan) {
    setFehler("");
    setRenderFehler("");
    setHinweis("");
    setGeaendert(true);
    setFuerInserat(false);
    setPlan(neu);
  }

  async function arbeiten(text: string, aufgabe: () => Promise<void>) {
    if (busy) return;
    setStatus(text);
    setFehler("");
    setHinweis("");
    try {
      await aufgabe();
    } catch (err) {
      setFehler(meldung(err));
    } finally {
      setStatus("");
    }
  }

  function analysieren() {
    if (!ki?.bereit || !auswahl.length || (plan && (!bereit || !korrektur.trim()))) return;
    void arbeiten("Grundriss wird vorbereitet …", async () => {
      const bilder: string[] = [];
      let groesse = 0;
      for (const seite of auswahl) {
        const bild = await fotoFuerKi(seite.bild);
        groesse += bild.length;
        if (groesse > 25 * 1024 * 1024) throw new Error("Bitte weniger Seiten wählen. Die Auswahl ist größer als 25 MB.");
        bilder.push(bild);
      }
      const { plan: neu } = await ki_grundriss_plan_erstellen({
        medium_id: auswahl[0].id,
        einheit_name: defaultTitel || "Wohnung",
        flaeche_qm_text: flaecheQmText,
        seiten_bilder_base64: bilder,
        vorheriger_plan_json: plan ? JSON.stringify(plan) : null,
        korrektur_hinweis: korrektur.trim() || null,
      });
      setFlaechen({});
      bearbeiten({
        ...neu,
        titel: plan?.titel ?? neu.titel,
        stil: plan?.stil ?? "modern",
        massstab_bekannt: false,
      });
      if (inhalt.current) inhalt.current.scrollTop = 0;
      setKorrektur("");
    });
  }

  function jsonUebernehmen() {
    if (!json) return;
    void arbeiten("Bauplan wird geprüft …", async () => {
      const neu = JSON.parse(json) as GrundrissPlan;
      if (!neu?.titel?.trim() || !Array.isArray(neu.raeume) || !neu.raeume.length || !Array.isArray(neu.waende)) {
        throw new Error("Bitte einen Bauplan mit Titel, Räumen und Wänden einfügen.");
      }
      neu.massstab_bekannt = false;
      const svg = await grundriss_plan_rendern(neu);
      setFlaechen({});
      bearbeiten(neu);
      setVorschau({ plan: neu, svg });
      setJson(undefined);
    });
  }

  function speichern() {
    if (!bereit || !vorschau || !objektId) return;
    void arbeiten("Grundriss wird gespeichert …", async () => {
      const medium = await grundriss_entwurf_speichern({
        objekt_id: objektId, einheit_id: einheitId, plan, titel: plan.titel.trim(),
        png_base64: await pngErstellen(vorschau.svg), fuer_inserat: fuerInserat,
      });
      onSaved(medium);
      onClose();
    });
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="plan-titel"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onMouseDown={e => { if (e.target === e.currentTarget) beenden(); }}>
      <div className="card @container flex max-h-[90vh] w-full max-w-[80rem] flex-col overflow-hidden shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-6 py-4">
          <div className="min-w-0">
            <h2 id="plan-titel" className="text-xl font-semibold">Grundriss für die Anzeige</h2>
            <p className="truncate text-sm text-[var(--text-secondary)]">{defaultTitel} · Das Original bleibt erhalten.</p>
          </div>
          <button ref={schliessen} type="button" className="btn-ghost" onClick={beenden}
            aria-label="Grundriss schließen" aria-disabled={busy}><X className="size-5" /></button>
        </header>
        <div ref={inhalt} className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-6 @min-[46rem]:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <GrundrissVorlagen medium={medium} vorlagen={vorlagen} auswahl={auswahl}
                onChange={neu => { setAuswahl(neu); setFehler(""); }} />
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                {ki?.bereit && (
                  <label className="block text-sm font-medium">
                    {plan ? "Was soll die KI ändern?" : "Hinweis für die KI (optional)"}
                    <textarea rows={2} className="input-field mt-1 w-full resize-y" value={korrektur}
                      placeholder="Zum Beispiel „Die Küche liegt links neben dem Bad.“"
                      onChange={e => setKorrektur(e.target.value)} />
                  </label>
                )}
                <p className="text-sm text-[var(--text-secondary)]">
                  {!ki ? "KI-Verbindung wird geprüft …" : !ki.bereit ? ki.hinweis :
                    !isTauriRuntime() ? "Browser-Demo · Sie erhalten einen Beispielplan. Es werden keine Daten gesendet." :
                    "Für " + ki.name + " wählt Enhed die markierten Seiten, die Bezeichnung, die Wohnfläche und Ihre Hinweise" +
                      (plan ? " sowie den bisherigen Entwurf aus." : " aus.")}
                </p>
                {ki?.bereit && plan && <button type="button" onClick={analysieren}
                  disabled={!auswahl.length || !bereit || !korrektur.trim()}
                  className="btn-secondary">Mit KI anpassen
                </button>}
                {plan && ki?.bereit && !auswahl.length && <p className="text-xs text-[var(--text-secondary)]">
                  Für eine KI-Korrektur wählen Sie oben eine Vorlage aus. Namen und Darstellung können Sie hier ohne KI ändern.
                </p>}
              </div>

              <details className="text-sm">
                <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">Erweitert · Bauplan als JSON</summary>
                <textarea rows={7} aria-label="JSON-Bauplan" spellCheck={false}
                  className="input-field my-2 w-full resize-y font-mono text-xs"
                  value={json ?? (plan ? JSON.stringify(plan, null, 2) : "")}
                  onChange={e => setJson(e.target.value)} />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary" disabled={!json?.trim()}
                    onClick={jsonUebernehmen}>Bauplan übernehmen</button>
                  {json !== undefined && <button type="button" className="btn-ghost"
                    onClick={() => { setJson(undefined); setFehler(""); }}>Zurücksetzen</button>}
                </div>
              </details>
            </div>

            <section className="min-w-0 space-y-3">
              <h3 className="section-heading">2 · Entwurf prüfen</h3>
              {!plan ? (
                <div className="surface-panel flex min-h-56 flex-col items-center justify-center gap-2 p-6 text-center">
                  <p className="font-medium">Hier erscheint Ihr Grundriss</p>
                  <p className="max-w-sm text-sm text-[var(--text-secondary)]">
                    {ki && !ki.bereit
                      ? "Sie können einen vorhandenen Bauplan unter „Erweitert“ einfügen oder zuerst in den Einstellungen die KI einrichten."
                      : "Wählen Sie eine oder mehrere Vorlagen aus. Vergleichen Sie den Entwurf anschließend mit dem Original."}
                  </p>
                </div>
              ) : (
                <>
                  <fieldset className="min-w-0 space-y-3" disabled={json !== undefined}>
                    <SegmentedControl<GrundrissStil> ariaLabel="Darstellung" value={plan.stil ?? "modern"}
                      options={[{ value: "klassisch", label: "Klassisch" }, { value: "modern", label: "Modern" }, { value: "moebliert", label: "Möbliert" }]}
                      onChange={stil => bearbeiten({ ...plan, stil })} />
                    {vorschau && <PlanVorschau bild={bildUrl(vorschau.svg)} titel="Entwurf" />}
                    {plan.stil === "moebliert" && <p className="text-sm">Die Möbel zeigen ein Einrichtungsbeispiel.</p>}
                    <FlaechenPruefung plan={plan} flaeche={flaecheQmText} />
                    <label className="block text-sm font-medium">Titel
                      <input className="input-field mt-1 w-full" value={plan.titel} maxLength={120}
                        onChange={e => bearbeiten({ ...plan, titel: e.target.value })} />
                    </label>
                    <details>
                      <summary className="cursor-pointer text-sm font-medium text-[var(--accent-text)]">
                        Räume und Beschriftung ändern
                      </summary>
                      <label className="mt-3 block text-sm">Untertitel
                        <input className="input-field mt-1 w-full" value={plan.untertitel ?? ""}
                          onChange={e => bearbeiten({ ...plan, untertitel: e.target.value || null })} />
                      </label>
                      <p className="mt-3 text-xs text-[var(--text-secondary)]">
                        Geben Sie nur bekannte Raumflächen ein. Für ungeprüfte Skizzen werden die Angaben im Bild ausgeblendet.
                      </p>
                      {plan.raeume.map((raum, i) => <div key={i} className="mt-3 flex items-center gap-2 text-sm">
                        <label htmlFor={"plan-raum-" + i} className="w-16 shrink-0">Raum {i + 1}</label>
                        <input id={"plan-raum-" + i} className="input-field min-w-0 flex-1" value={raum.name}
                          onChange={e => bearbeiten({ ...plan, raeume: plan.raeume.map((r, n) =>
                            i === n ? { ...r, name: e.target.value } : r) })} />
                        <input aria-label={"Fläche Raum " + (i + 1)} inputMode="decimal" placeholder="–"
                          className="input-field max-w-24 text-right tabular-nums"
                          value={flaechen[i] ?? (raum.flaeche_hundertstel_qm == null ? "" : formatCentInput(raum.flaeche_hundertstel_qm))}
                          onChange={e => {
                            const wert = e.target.value;
                            setFlaechen({ ...flaechen, [i]: wert });
                            bearbeiten({ ...plan, massstab_bekannt: false, raeume: plan.raeume.map((r, n) =>
                              i === n ? { ...r, flaeche_hundertstel_qm: parseWohnflaecheToHundertstel(wert) } : r) });
                          }} />
                        <span>m²</span>
                      </div>)}
                    </details>
                    <ToggleSwitch label="Maßstab und Flächen geprüft" checked={!!plan.massstab_bekannt}
                      onChange={wert => bearbeiten({ ...plan, massstab_bekannt: wert })}
                      description="Nur nach Abgleich mit den Originalmaßen einschalten." />
                  </fieldset>
                  <div className="border-t border-[var(--border-hairline)] pt-3">
                    <ToggleSwitch label="Für Inserat freigeben" checked={fuerInserat} disabled={!bereit}
                      onChange={setFuerInserat} description="Ohne Freigabe bleibt die neue Fassung in der Akte." />
                  </div>
                </>
              )}
            </section>
          </fieldset>
        </div>

        <footer className="space-y-2 border-t border-[var(--border-hairline)] px-6 py-3">
          {(fehler || renderFehler || flaechenFehler) && <p role="alert" className="max-h-20 overflow-y-auto break-words text-sm text-rose-700 dark:text-rose-300">
            {fehler || renderFehler || "Bitte die Raumfläche als positive Zahl eingeben, etwa 12,50. Unbekannte Flächen leer lassen."}
          </p>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p role="status" className="mr-auto flex items-center gap-2 text-sm text-[var(--text-secondary)]">
              {busy && <Loader2 className="size-4 animate-spin" />}
              {status || hinweis || (json !== undefined ? "JSON übernehmen oder zurücksetzen." :
                plan ? "Beim Speichern entsteht eine neue Fassung." : auswahl.length
                  ? "Die Auswahl bleibt bis zum Start lokal." : "Bitte zuerst die passende Vorlage auswählen.")}
            </p>
            <button type="button" className="btn-ghost" disabled={busy} onClick={beenden}>Schließen</button>
            {!plan && ki?.bereit && <button type="button" className="btn-primary"
              onClick={analysieren} disabled={busy || !auswahl.length || json !== undefined}>
              Grundriss erstellen
              {auswahl.length > 0 && <span className="tabular-nums"> ({auswahl.length})</span>}
              <ArrowRight className="size-4" />
            </button>}
            {plan && <>
              <button type="button" className="btn-secondary" disabled={!bereit || busy}
                onClick={() => void arbeiten("Export …", async () => {
                  if (await grundriss_svg_exportieren(plan)) setHinweis("SVG-Datei exportiert.");
                })}>SVG exportieren</button>
              <button type="button" className="btn-primary" onClick={speichern} disabled={busy || !bereit}>
                {fuerInserat ? "Für Inserat speichern" : "In Akte speichern"}
              </button>
            </>}
          </div>
        </footer>
      </div>
      <ConfirmDialog open={verwerfen} title="Entwurf verwerfen?"
        message="Änderungen an diesem Grundriss sind noch nicht in der Akte gespeichert."
        confirmLabel="Verwerfen" cancelLabel="Weiter bearbeiten"
        onCancel={() => setVerwerfen(false)} onConfirm={onClose} />
    </div>
  );
}
