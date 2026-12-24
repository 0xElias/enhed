import { beforeEach, describe, expect, it, vi } from "vitest";
import { check } from "@tauri-apps/plugin-updater";
import { sucheNachUpdateLeise, sucheNachUpdateManuell } from "./updater";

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

  it("meldet verfügbare Updates sauber inkl. Version", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.mocked(check).mockResolvedValueOnce({
      version: "0.2.0",
      body: "Fehlerkorrekturen",
      downloadAndInstall: vi.fn(),
    } as unknown as Awaited<ReturnType<typeof check>>);

    const res = await sucheNachUpdateLeise();
    expect(res?.verfuegbar).toBe(true);
    expect(res?.version).toBe("0.2.0");
  });
});
