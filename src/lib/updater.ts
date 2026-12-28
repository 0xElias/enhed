import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { isTauriRuntime } from "./tauri";

export interface UpdateFortschritt {
  phase: "laedt" | "installiert";
  prozent: number | null;
}

export interface AppUpdateVerfuegbar {
  verfuegbar: true;
  version: string;
  notes: string | null;
  installieren: (onProgress?: (f: UpdateFortschritt) => void) => Promise<void>;
}

export type ManuelleUpdatePruefung =
  | { status: "verfuegbar"; update: AppUpdateVerfuegbar }
  | { status: "aktuell" }
  | { status: "fehler"; meldung: string };

function baueUpdateHandle(update: Update): AppUpdateVerfuegbar {
  return {
    verfuegbar: true,
    version: update.version,
    notes: update.body ?? null,
    installieren: async (onProgress) => {
      let totalBytes = 0;
      let loadedBytes = 0;
      await update.downloadAndInstall((event: DownloadEvent) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          loadedBytes = 0;
          onProgress?.({
            phase: "laedt",
            prozent: totalBytes > 0 ? 0 : null,
          });
        } else if (event.event === "Progress") {
          loadedBytes += event.data.chunkLength;
          onProgress?.({
            phase: "laedt",
            prozent:
              totalBytes > 0
                ? Math.min(100, Math.round((loadedBytes * 100) / totalBytes))
                : null,
          });
        } else if (event.event === "Finished") {
          onProgress?.({ phase: "installiert", prozent: 100 });
        }
      });
      await relaunch();
    },
  };
}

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
    return baueUpdateHandle(update);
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
      update: baueUpdateHandle(update),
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
