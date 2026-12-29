import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { KiFormular } from "./KiFormular";
import * as api from "../lib/tauri";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each(["vertrag", "darlehen", "buchung"] as const)("füllt %s nur nach Übernahme aus", async art => {
  const uebernehmen = vi.fn();
  render(<KiFormular art={art} uebernehmen={uebernehmen} />);
  fireEvent.click(screen.getByText(/Mit KI ausfüllen/));
  fireEvent.change(screen.getByLabelText(/Angaben einfügen/), { target: { value: "Beispiel" } });
  fireEvent.click(screen.getByText("Vorschlag erstellen"));
  const knopf = await screen.findByText("Ins Formular übernehmen");
  expect(uebernehmen).not.toHaveBeenCalled();
  fireEvent.click(knopf);
  expect(uebernehmen).toHaveBeenCalledOnce();
  const felder = uebernehmen.mock.calls[0][0];
  if (art === "vertrag") expect(felder.kaltmiete).toBe("780,00");
  if (art === "darlehen") expect(felder.sollzins).toBe("2,50");
  if (art === "buchung") expect(felder.status).toBe("offen");
});

it("verwirft alte Vorschläge nach einer Änderung am Diktat und begrenzt Anhänge", async () => {
  const auftrag = vi.spyOn(api, "ki_formular");
  render(<KiFormular art="objekt" uebernehmen={vi.fn()} />);
  fireEvent.click(screen.getByText(/Mit KI ausfüllen/));
  const text = screen.getByLabelText(/Angaben einfügen/);
  fireEvent.change(text, { target: { value: "Haus A" } });
  fireEvent.click(screen.getByText("Vorschlag erstellen"));
  await screen.findByText("Ins Formular übernehmen");
  expect(auftrag).toHaveBeenCalledWith("objekt", expect.objectContaining({ pdf_text: "Haus A" }));
  fireEvent.change(text, { target: { value: "Haus B" } });
  expect(screen.queryByText("Ins Formular übernehmen")).toBeNull();
  fireEvent.change(screen.getByLabelText(/Unterlagen auswählen/), {
    target: { files: Array(4).fill(new File(["x"], "plan.png", { type: "image/png" })) },
  });
  fireEvent.click(screen.getByText("Vorschlag erstellen"));
  await screen.findByRole("alert");
  expect(auftrag).toHaveBeenCalledOnce();
});
