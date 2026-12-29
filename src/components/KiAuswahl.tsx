import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../lib/tauri";
import { namen, pruefen, type KiStatus } from "../lib/ki";
import type { Einstellungen, KiAnbieter } from "../types/domain";

const dienste = ["codex", "agy", "claude"] as const;

export function konfiguration(form: FormData, einstellungen: Einstellungen) {
  const alt = einstellungen.ki_konfiguration;
  if (!form.has("anbieter")) throw new Error("Bitte warten Sie, bis die Einrichtung abgeschlossen ist.");
  const anbieter = form.get("anbieter") as KiAnbieter;
  if (form.has("aboModell")) {
    const modell = String(form.get("aboModell")).trim();
    if (modell && !/^[a-z0-9][a-z0-9._:/-]{0,99}$/i.test(modell)) throw new Error("Bitte eine gültige Modellkennung eintragen oder das Feld leer lassen.");
    return { ...alt, anbieter, abo_modelle: { ...alt.abo_modelle, [anbieter]: modell } };
  }
  if (anbieter !== "api") return { ...alt, anbieter };
  const base_url = String(form.get("endpunkt") ?? "").trim();
  const modell = String(form.get("modell") ?? "").trim();
  if (!base_url || !modell) throw new Error("Bitte Endpunkt und Modell angeben.");
  const url = new URL(base_url);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("Verwenden Sie eine HTTPS-Adresse ohne Zugangsdaten oder einen lokalen Endpunkt.");
  }
  if (einstellungen.hat_api_schluessel && base_url !== alt.base_url) {
    throw new Error("Bitte vor einem Anbieterwechsel den gespeicherten API-Schlüssel entfernen. Der bisherige Schlüssel bleibt so beim bisherigen Anbieter.");
  }
  if ((!einstellungen.hat_api_schluessel || base_url !== alt.base_url) && !String(form.get("schluessel") ?? "").trim()) {
    throw new Error("Bitte für diesen Endpunkt einen eigenen API-Schlüssel angeben.");
  }
  return { ...alt, anbieter, base_url, modell };
}

export function KiAuswahl({ einstellungen, entfernen }: {
  einstellungen: Einstellungen;
  entfernen?: () => void;
}) {
  const alt = einstellungen.ki_konfiguration;
  const [id, setId] = useState<KiAnbieter>(alt.anbieter ?? "aus");
  const demo = !isTauriRuntime();
  const [busy, setBusy] = useState(false);
  return <div className="space-y-4 text-sm">
    <label className="block font-medium">Welchen Zugang möchten Sie nutzen?
      <select className="input-field mt-1.5" name="anbieter" disabled={busy} value={id} onChange={e => setId(e.target.value as KiAnbieter)}>
        {(["aus", ...dienste, "manuell", "api"] as const).map(key =>
          <option value={key} key={key}>{namen[key]}</option>)}
      </select>
    </label>
    {demo && <p role="status">Browser-Demo · Installation, Anmeldung und KI-Ergebnisse werden simuliert. Bitte keine echten Schlüssel eingeben.</p>}
    {id === "aus" ? <p>Alle Angaben lassen sich von Hand erfassen. Ihre Zugangsdaten bleiben gespeichert.</p>
      : id === "manuell" ? <p>Enhed stellt die ausgewählten Seiten und den Auftrag in einem eigenen Ordner bereit. Sie öffnen Ihren KI-Chat und fügen die Antwort anschließend hier ein.</p>
      : id === "api" ? <>
        <p>Nur für einen eigenen, separat abgerechneten API-Zugang. Der Schlüssel wird in der Desktop-App im Systemschlüsselbund gespeichert.</p>
        <div className="grid gap-3 @min-[32rem]:grid-cols-2">
          <label>API-Endpunkt (OpenAI-kompatibel)
            <input className="input-field mt-1" type="url" required name="endpunkt" defaultValue={alt.base_url} />
          </label>
          <label>Modell
            <input className="input-field mt-1" required name="modell" defaultValue={alt.modell} />
          </label>
        </div>
        <label className="block">API-Schlüssel
          <input className="input-field mt-1" type="password" autoComplete="off" name="schluessel"
            placeholder={einstellungen.hat_api_schluessel ? "Bereits gespeichert" : "Schlüssel einfügen"} />
        </label>
      </> : <Verbindung key={id} id={id} demo={demo} setBusy={setBusy} />}
    {(id === "codex" || id === "agy" || id === "claude") && <details key={"modell-" + id}>
      <summary className="cursor-pointer font-medium">Modell · {alt.abo_modelle?.[id] || "Automatisch"}</summary>
      <label className="mt-3 block">Modellkennung für {namen[id]}
        <input className="input-field mt-1" name="aboModell" maxLength={100}
          defaultValue={alt.abo_modelle?.[id] ?? ""} placeholder="Automatisch" />
      </label>
      <p className="mt-2 text-[var(--text-secondary)]">Leer lassen für die Standardauswahl des Anbieters. Für ein bestimmtes Modell die genaue Kennung aus Ihrem KI-Programm eintragen. Verfügbarkeit und Verbrauch hängen vom Abo ab.</p>
    </details>}
    {entfernen && einstellungen.hat_api_schluessel && <button className="btn-destructive-outline" type="button" onClick={entfernen}>Gespeicherten API-Schlüssel entfernen</button>}
  </div>;
}

function Verbindung({ id, demo, setBusy }: { id: KiAnbieter; demo: boolean; setBusy: (v: boolean) => void }) {
  const [status, setStatus] = useState<KiStatus>();
  const [fehler, setFehler] = useState("");
  const [wartet, setWartet] = useState(false);
  const [aktion, setAktion] = useState("");
  const [lauf, setLauf] = useState(0);
  useEffect(() => {
    // Die Statusprüfung startet das Anbieterprogramm. Erst auf ausdrücklichen Klick.
    if (demo || lauf === 0) return;
    let aktiv = true;
    let timer: number | undefined;
    const ende = Date.now() + 120000;
    async function laden() {
      try {
        const s = await pruefen(id);
        if (!aktiv) return;
        setFehler("");
        setStatus(s);
        if (wartet && !s.angemeldet && Date.now() < ende) timer = window.setTimeout(laden, 3500);
        else if (wartet) setWartet(false);
      } catch (e) {
        if (aktiv) {
          setStatus(undefined);
          setWartet(false);
          setFehler(String(e));
        }
      }
    }
    void laden();
    return () => { aktiv = false; window.clearTimeout(timer); };
  }, [demo, id, lauf, wartet]);

  async function starten(installieren: boolean) {
    setBusy(true);
    setFehler("");
    setAktion(installieren ? "Installation läuft …" : "Anmeldung wird geöffnet …");
    try {
      if (installieren) await invoke("ki_einrichten", { anbieter: id, aktion: "installieren" });
      const aktuell = await pruefen(id);
      setStatus(aktuell);
      if (aktuell.anmeldung && !aktuell.angemeldet) {
        await invoke("ki_einrichten", { anbieter: id, aktion: "anmelden" });
        setWartet(true);
      }
    } catch (e) { setStatus(undefined); setFehler(String(e)); }
    finally { setBusy(false); setAktion(""); }
  }

  return <div className="space-y-3">
    <p>{id === "claude" ? "Sie öffnen jeden Auftrag in Claude Code und bestätigen ihn dort. Enhed übernimmt anschließend die Antwort."
      : id === "agy" ? "Für Google AI Pro wird Antigravity verwendet. Melden Sie sich mit Ihrem Google-Konto an."
      : "Verwenden Sie Ihr ChatGPT-Konto für Codex. Sie benötigen keinen API-Schlüssel."}</p>
    {!demo && <>
      <p role="status" className={status?.angemeldet ? "font-semibold text-[var(--accent-text)]" : ""}>
        {aktion || (wartet ? "Schließen Sie die Anmeldung beim Anbieter ab. Enhed prüft die Verbindung automatisch."
          : status?.angemeldet ? `${namen[id]} ist verbunden. Es wurde keine KI-Anfrage gesendet.`
          : status?.hinweis ?? (fehler ? "" : lauf === 0
            ? "Das KI-Programm startet erst, wenn Sie die Verbindung prüfen oder einen Auftrag bestätigen."
            : "Verbindung wird geprüft …"))}
      </p>
      <div className="flex flex-wrap gap-2">
        {!wartet && status && (status.installation || status.anmeldung) &&
          <button type="button" className="btn-secondary" disabled={!!aktion} onClick={() => void starten(status.installation)}>
            {status.installation ? "Installieren und anmelden" : "Beim Anbieter anmelden"}
          </button>}
        <button type="button" className={lauf === 0 ? "btn-secondary" : "btn-ghost"} disabled={!!aktion} onClick={() => {
          setWartet(false); setFehler(""); setStatus(undefined); setLauf(n => n + 1);
        }}>{lauf === 0 ? "Verbindung prüfen" : "Erneut prüfen"}</button>
      </div>
      {fehler && <p className="text-rose-700 dark:text-rose-300" role="alert">{fehler}</p>}
    </>}
    <p className="text-[var(--text-secondary)]">Nutzung nach Ihrem Tarif. Enhed wechselt bei einem Limit nicht zur API.</p>
  </div>;
}
