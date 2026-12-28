import { beforeEach, describe, expect, it, vi } from "vitest";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import {
  sucheNachUpdateLeise,
  sucheNachUpdateManuell,
  type UpdateFortschritt,
} from "./updater";

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: vi.fn(),
}));

describe("Auto-Updater", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("gibt im Browser-Modus ohne Fehler null bzw. aktuell zurück", async () => {
    expect(await sucheNachUpdateLeise()).toBeNull();
    expect(await sucheNachUpdateManuell()).toEqual({ status: "aktuell" });
    expect(check).not.toHaveBeenCalled();
  });

  it("fängt Offline-/Netzwerkfehler beim stillen Start-Check lautlos ab", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.mocked(check).mockRejectedValueOnce(new Error("network offline"));

    await expect(sucheNachUpdateLeise()).resolves.toBeNull();

    vi.mocked(check).mockRejectedValueOnce(new Error("network offline"));
    const manuell = await sucheNachUpdateManuell();
    expect(manuell).toEqual({ status: "fehler", meldung: "network offline" });
  });

  it("meldet verfügbare Updates sauber inkl. Version und Fortschritt", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const downloadAndInstall = vi.fn(
      async (cb?: (ev: unknown) => void) => {
        cb?.({ event: "Started", data: { contentLength: 200 } });
        cb?.({ event: "Progress", data: { chunkLength: 100 } });
        cb?.({ event: "Progress", data: { chunkLength: 100 } });
        cb?.({ event: "Finished" });
      },
    );
    vi.mocked(check).mockResolvedValueOnce({
      version: "0.2.0",
      body: "Fehlerkorrekturen",
      downloadAndInstall,
    } as unknown as Awaited<ReturnType<typeof check>>);

    const res = await sucheNachUpdateLeise();
    expect(res?.verfuegbar).toBe(true);
    expect(res?.version).toBe("0.2.0");

    const fortschritte: UpdateFortschritt[] = [];
    await res!.installieren((f) => fortschritte.push(f));
    expect(fortschritte).toEqual([
      { phase: "laedt", prozent: 0 },
      { phase: "laedt", prozent: 50 },
      { phase: "laedt", prozent: 100 },
      { phase: "installiert", prozent: 100 },
    ]);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });
});
