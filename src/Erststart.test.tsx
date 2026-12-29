import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import * as api from "./lib/tauri";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("kehrt aus dem Beispiel zurück, ohne einen Bestand anzulegen oder das Beispiel neu zu laden", async () => {
  const neu = vi.spyOn(api, "bestand_neu_anlegen");
  const demo = vi.spyOn(api, "beispielbestand_laden");
  const klicken = async (name: string) => {
    const button = await screen.findByRole("button", { name }, { timeout: 5000 });
    await act(async () => { fireEvent.click(button); });
  };
  render(<App />);
  await klicken("Beispiel ansehen");
  await klicken("Zur Einrichtung");
  expect(screen.queryByText("Ordner öffnen")).toBeNull();
  await klicken("Zurück zum Beispiel");
  expect(demo).toHaveBeenCalledTimes(1);
  await klicken("In eigenen Bestand wechseln");
  expect(neu).not.toHaveBeenCalled();
  await klicken("Mit eigenem Bestand starten");
  await screen.findByLabelText("Startdatum");
  await klicken("Enhed starten");
  await screen.findByText("Erstes Objekt anlegen");
  expect(neu).toHaveBeenCalledTimes(1);
  expect(await api.objekte_liste()).toHaveLength(0);
}, 15000);

it("trennt den Beispielabsender von echten Einstellungen und älteren Cache-Einträgen", async () => {
  const beispiel = await api.beispielbestand_laden();
  const einstellungen = await api.einstellungen_laden();
  const privat = { ...einstellungen.vermieter_absender!, vorname: "Erika", nachname: "Musterfrau", name: "Erika Musterfrau" };
  await api.einstellungen_speichern({ ...einstellungen, vermieter_absender: privat });
  localStorage.setItem("enhed.absender::" + beispiel.datenordner!.toLowerCase(), JSON.stringify(privat));
  render(<App />);
  for (const name of ["Einstellungen", "Vermieter & Bank"]) {
    const button = await screen.findByRole("button", { name }, { timeout: 5000 });
    await act(async () => { fireEvent.click(button); });
  }
  const vorname = await screen.findByLabelText<HTMLInputElement>("Vorname");
  expect(vorname.value).toBe("");
  fireEvent.change(vorname, { target: { value: "Test" } });
  expect(screen.getByRole("status").textContent).toBe("Noch nicht gespeichert");
  fireEvent.click(screen.getByText("Im Beispiel speichern"));
  await screen.findByText("Im Beispiel gespeichert");
  expect((await api.einstellungen_laden()).vermieter_absender).toEqual(privat);
}, 15000);
