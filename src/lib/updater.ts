import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { isTauriRuntime } from "./tauri";

export interface AppUpdateVerfuegbar {
  verfuegbar: true;
  version: string;
  notes: string | null;
  installieren: () => Promise<void>;
}

export type ManuelleUpdatePruefung =
  | { status: "verfuegbar"; update: AppUpdateVerfuegbar }
  | { status: "aktuell" }
  | { status: "fehler"; meldung: string };

/**
 * Stille Update-Prüfung beim App-Start: wirft niemals Fehler und blockiert
 * den Start bei fehlender Internetverbindung oder lokalem Dev-Build nicht.
 */
export async function sucheNachUpdateLeise(): Promise<AppUpdateVerfuegbar | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    const update = await check();
    if (!update) {
      return null;
    }
    return {
      verfuegbar: true,
      version: update.version,
      notes: update.body ?? null,
      installieren: async () => {
        await update.downloadAndInstall();
        await relaunch();
      },
    };
  } catch {
    return null;
  }
}

/**
 * Manuelle Update-Prüfung aus den Einstellungen (meldet Status nach Benutzerklick).
 */
export async function sucheNachUpdateManuell(): Promise<ManuelleUpdatePruefung> {
  if (!isTauriRuntime()) {
    return { status: "aktuell" };
  }
  try {
    const update = await check();
    if (!update) {
      return { status: "aktuell" };
    }
    return {
      status: "verfuegbar",
      update: {
        verfuegbar: true,
        version: update.version,
        notes: update.body ?? null,
        installieren: async () => {
          await update.downloadAndInstall();
          await relaunch();
        },
      },
    };
  } catch (err) {
    return {
      status: "fehler",
      meldung:
        err instanceof Error
          ? err.message
          : "Update-Prüfung derzeit nicht möglich (keine Verbindung).",
    };
  }
}
