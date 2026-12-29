import { invoke } from "@tauri-apps/api/core";
import { einstellungen_laden, isTauriRuntime } from "./tauri";
import type { KiAnbieter } from "../types/domain";

export const namen = {
  aus: "Ohne KI",
  codex: "ChatGPT · Codex",
  agy: "Google Gemini · Antigravity",
  claude: "Claude · Claude Code",
  manuell: "Anderes KI-Abo · Dateien übergeben",
  api: "Eigener API-Schlüssel",
} satisfies Record<KiAnbieter, string>;

export interface KiStatus {
  installiert: boolean;
  angemeldet: boolean | null;
  hinweis: string;
  installation: boolean;
  anmeldung: boolean;
}

export const pruefen = (anbieter: KiAnbieter) =>
  invoke<KiStatus>("ki_status", { anbieter });

export async function kiInfo() {
  const { ki_konfiguration: config, hat_api_schluessel } = await einstellungen_laden();
  const anbieter = config.anbieter ?? "aus";
  if (!isTauriRuntime()) {
    return { anbieter, name: "Browser-Demo", bereit: true, hinweis: "Die Demo zeigt ein Beispiel. Es werden keine Daten gesendet." };
  }
  const modell = anbieter === "api" ? config.modell : config.abo_modelle?.[anbieter];
  const name = namen[anbieter] + (modell ? " · " + modell : "");
  const bereit = anbieter !== "aus" && (anbieter !== "api" || hat_api_schluessel);
  const hinweis = !bereit ? "Bitte zuerst unter „Einstellungen → KI einrichten“ einen Zugang auswählen."
    : anbieter === "api" ? "Der Aufruf bei " + config.base_url + " kann zusätzliche Kosten verursachen."
    : anbieter === "manuell" || anbieter === "claude" ? "Sie entscheiden, welche Dateien Sie an Ihre KI übergeben."
    : "Für die ausgewählten Daten gelten die Bedingungen und Nutzungslimits Ihres Kontos.";
  return { anbieter, name, bereit, hinweis };
}

export const aufgaben = {
  objekt: "Objekt ausfüllen", einheit: "Einheiten erkennen",
  darlehen: "Darlehen ausfüllen", buchung: "Buchung ausfüllen",
  grundriss: "Grundriss zeichnen", inserat: "Inserat formulieren",
  vertrag: "Vertrag auslesen", beleg: "Beleg auslesen",
};
export type Aufgabe = keyof typeof aufgaben;

export async function kiAuftrag<T>(art: Aufgabe, input: unknown): Promise<T> {
  const info = await kiInfo();
  if (!info.bereit) throw new Error(info.hinweis);
  const { frage } = await import("../components/KiAuftrag");
  return frage<T>(art, input, info);
}

