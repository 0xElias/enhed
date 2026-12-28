import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { formatCent, getHeuteIso } from "../lib/format";
import { beispielbestand_laden, finanzierungen_uebersicht } from "../lib/tauri";
import { FinanzierungenView } from "./FinanzierungenView";

it("zeigt den Stichtag genau einmal und macht Prognosewerte ohne Maus zugänglich", async () => {
  await beispielbestand_laden("C:\\Demo\\Enhed");
  const daten = await finanzierungen_uebersicht(getHeuteIso(), null);
  render(<FinanzierungenView />);
  const diagramm = within(await screen.findByRole("region", { name: "Restschuld im Zeitverlauf" }));
  const auswahl = diagramm.getByRole("combobox") as HTMLSelectElement;
  expect(auswahl.value).toBe(daten.stichtag);
  expect(Array.from(auswahl.options).filter((o) => o.value === daten.stichtag)).toHaveLength(1);
  expect(diagramm.getByRole("status").textContent).toBe(formatCent(daten.gesamt_restschuld_cent));
  const ende = daten.verlauf.at(-1)!;
  fireEvent.change(auswahl, { target: { value: ende.datum } });
  expect(diagramm.getByRole("status").textContent).toBe(formatCent(ende.gesamt_restschuld_cent));
});
