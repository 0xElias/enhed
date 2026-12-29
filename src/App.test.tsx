import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import * as api from "./lib/tauri";

vi.mock("./components/PdfPreview", () => ({ PdfPreview: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function klicken(name: string, role: "button" | "tab" = "button") {
  const element = await screen.findByRole(role, { name }, { timeout: 4000 });
  await act(async () => { fireEvent.click(element); });
}

it("lässt beim Verlassen des Beispiels zwischen mehreren eigenen Beständen wählen", async () => {
  await api.bestand_neu_anlegen("Nord");
  const sued = await api.bestand_neu_anlegen("Süd");
  const beispiel = await api.beispielbestand_laden();
  render(<App />);

  await klicken("In eigenen Bestand wechseln");
  await screen.findByRole("group", { name: "Bestand auswählen" }, { timeout: 4000 });
  expect((await api.datenordner_status()).datenordner).toBe(beispiel.datenordner);
  await klicken("Wechseln zu Süd");
  await screen.findByRole("button", { name: "Erstes Objekt anlegen" });
  expect((await api.datenordner_status()).datenordner).toBe(sued.datenordner);
  expect(screen.getByRole("button", { name: "Zurück" }).hasAttribute("disabled")).toBe(true);

  await klicken("Einstellungen");
  await klicken("Daten & Sicherung");
  await klicken("Beispielbestand ansehen");
  await screen.findByRole("heading", { name: "Zahlungsverlauf" });
  expect((await api.datenordner_status()).datenordner).toBe(beispiel.datenordner);
});

it("sperrt die alte Ansicht, wenn der Ordner trotz Fehlermeldung gewechselt hat", async () => {
  await api.bestand_neu_anlegen("Privat");
  render(<App />);
  await klicken("Einstellungen");
  await klicken("Daten & Sicherung");
  const oeffnen = api.datenordner_waehlen_und_oeffnen;
  vi.spyOn(api, "datenordner_waehlen_und_oeffnen").mockImplementationOnce(async pfad => {
    await oeffnen(pfad);
    throw new Error("Fehler nach dem Öffnen.");
  });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "C:\\Demo\\Testordner" } });
  await klicken("Öffnen");
  await screen.findByText(/Fehler nach dem Öffnen/);
  expect(screen.queryByRole("navigation", { name: "Hauptnavigation" })).toBeNull();
});
