import { beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { frage } from "./KiAuftrag";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const ipc = vi.mocked(invoke);
const info = { name: "Test", bereit: true, hinweis: "" };

beforeEach(() => {
  ipc.mockReset();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; },
  });
});

function starten(anbieter: "codex" | "agy" | "manuell" | "claude") {
  let result!: Promise<unknown>;
  act(() => { result = frage("inserat", {}, { ...info, anbieter }); });
  return result;
}

async function klicken(text: string) {
  await act(async () => { fireEvent.click(screen.getByText(text)); });
}

it.each(["codex", "agy"] as const)("sendet erst nach Bestätigung an %s", async anbieter => {
  ipc.mockResolvedValueOnce({ wert: "Text" });
  const result = starten(anbieter);
  expect(ipc).not.toHaveBeenCalled();
  await klicken("Jetzt senden");
  expect(await result).toBe("Text");
  expect(ipc).toHaveBeenCalledWith("ki_start", { anbieter, art: "inserat", input: {} });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each(["manuell", "claude"] as const)("räumt die Übergabe für %s nach der Übernahme auf", async anbieter => {
  ipc.mockResolvedValueOnce({ ordner: "test", bilder: 0, text: "Auftrag" })
    .mockRejectedValueOnce("Ungültige Antwort").mockResolvedValueOnce("Text");
  const result = starten(anbieter);
  await klicken("Übergabe vorbereiten");
  await klicken("Antwort übernehmen");
  await screen.findByText("Ungültige Antwort");
  expect(ipc).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Korrektur" } });
  await klicken("Antwort übernehmen");
  expect(await result).toBe("Text");
  expect(ipc.mock.calls.slice(2)).toEqual([
    ["ki_uebergabe", { ordner: "test", aktion: "lesen", antwort: "Korrektur" }],
    ["ki_uebergabe", { ordner: "test", aktion: "ende", antwort: null }],
  ]);
});
