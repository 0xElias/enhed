import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import * as api from "../lib/tauri";
import { KiAuswahl } from "./KiAuswahl";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const ipc = vi.mocked(invoke);
afterEach(() => { cleanup(); ipc.mockReset(); vi.restoreAllMocks(); });

async function auswahl(anbieter: string) {
  const einstellungen = await api.einstellungen_laden();
  vi.spyOn(api, "isTauriRuntime").mockReturnValue(true);
  render(<KiAuswahl einstellungen={einstellungen} />);
  await act(async () => { fireEvent.change(screen.getByRole("combobox"), { target: { value: anbieter } }); });
}

it("startet beim Öffnen mit gespeichertem Anbieter kein Programm", async () => {
  const e = await api.einstellungen_laden();
  vi.spyOn(api, "isTauriRuntime").mockReturnValue(true);
  render(<KiAuswahl einstellungen={{ ...e, ki_konfiguration: { ...e.ki_konfiguration, anbieter: "codex" } }} />);
  expect(screen.getByText("Verbindung prüfen")).toBeTruthy();
  expect(ipc).not.toHaveBeenCalled();
});

it.each(["codex", "claude", "agy"])("prüft %s erst auf Klick und ohne Installation oder erneute Anmeldung", async id => {
  ipc.mockResolvedValue({ installiert: true, angemeldet: true, installation: false, anmeldung: false });
  await auswahl(id);
  expect(ipc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Verbindung prüfen"));
  await screen.findByText(/ist verbunden/);
  expect(screen.queryByText("Installieren und anmelden")).toBeNull();
  expect(ipc.mock.calls).toEqual([["ki_status", { anbieter: id }]]);
});

it("entfernt ein veraltetes Installationsangebot bei unklarer Prüfung", async () => {
  ipc.mockResolvedValueOnce({ installation: true }).mockRejectedValueOnce("Paket bereits installiert");
  await auswahl("codex");
  fireEvent.click(screen.getByText("Verbindung prüfen"));
  fireEvent.click(await screen.findByText("Installieren und anmelden"));
  await screen.findByRole("alert");
  expect(screen.queryByText("Installieren und anmelden")).toBeNull();
  ipc.mockResolvedValueOnce({ installiert: true, angemeldet: false, anmeldung: true });
  fireEvent.click(screen.getByText("Erneut prüfen"));
  await screen.findByText("Beim Anbieter anmelden");
  expect(screen.queryByRole("alert")).toBeNull();
});
