import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { VertraegeView } from "./VertraegeView";

const api = vi.hoisted(() => ({
  isTauriRuntime: () => false,
  vertrag_speichern: vi.fn(),
  mietkondition_loeschen: vi.fn(),
  mietkondition_speichern: vi.fn(),
  einstellungen_laden: async () => ({ stichtag_standard: "2023-08-01" }),
  objekte_liste: async () => [{ id: 1, bezeichnung: "Hof" }],
  einheiten_liste: async () => [{ id: 1, objekt_id: 1, bezeichnung: "EG", nutzungsart: "vermietet" }],
  vertraege_liste: async () => [{
    id: 1, einheit_id: 1, mietername: "Anna", vertragsbeginn: "2020-01-01",
    vertragsende: null, mietkonto_ab: "2020-01-01",
  }],
  mietkonditionen_nach_vertrag: async () => ({ 1: [
    { id: 1, gueltig_ab: "2020-01-01", kaltmiete_cent: 80000, nk_vorauszahlung_cent: 10000 },
    { id: 2, gueltig_ab: "2199-01-01", kaltmiete_cent: 99000, nk_vorauszahlung_cent: 10000 },
  ] }),
}));

vi.mock("../lib/tauri", () => api);
vi.mock("./PdfPreview", () => ({}));
beforeEach(() => vi.clearAllMocks());

it("zeigt die gültige Miete und fragt vor dem Ersetzen und Löschen nach", async () => {
  render(<VertraegeView />);
  expect(await screen.findByText("900,00 €")).toBeTruthy();
  expect(screen.queryByText("1.090,00 €")).toBeNull();
  fireEvent.click(screen.getByText(/Miete \(2\)/));
  fireEvent.change(screen.getByLabelText(/Gültig ab/), { target: { value: "2020-01-01" } });
  fireEvent.click(screen.getByText("Kondition hinzufügen"));
  expect(api.mietkondition_speichern).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Abbrechen"));
  fireEvent.click(screen.getAllByLabelText("Mietkondition löschen")[0]);
  expect(api.mietkondition_loeschen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Löschen"));
  await waitFor(() => expect(api.mietkondition_loeschen).toHaveBeenCalledWith(2));
});

it("öffnet die Neuanlage aus der Suche und verhindert ungültige Beträge vor dem Schreiben", async () => {
  const erledigt = vi.fn();
  render(<VertraegeView openNewVertragRequest onOpenNewVertragHandled={erledigt} />);
  const modal = within(await screen.findByRole("dialog"));
  expect(erledigt).toHaveBeenCalledOnce();
  fireEvent.change(modal.getByLabelText(/Mietername/), { target: { value: "Beate" } });
  fireEvent.click(modal.getByText("Weiter"));
  fireEvent.change(modal.getByLabelText(/Kaltmiete/), { target: { value: "abc" } });
  fireEvent.click(modal.getByText("Weiter"));
  expect(modal.getByRole("alert").textContent).toContain("Eurobeträge");
  expect(api.vertrag_speichern).not.toHaveBeenCalled();
});

it("übernimmt den hinterlegten Stichtag und speichert Vertrag und erste Miete in einem Aufruf", async () => {
  render(<VertraegeView />);
  fireEvent.click(await screen.findByText("Neuer Mietvertrag"));
  const modal = within(screen.getByRole("dialog"));
  fireEvent.change(modal.getByLabelText(/Mietername/), { target: { value: "Beate" } });
  fireEvent.click(modal.getByText("Weiter"));
  fireEvent.change(modal.getByLabelText(/Vertragsbeginn/), { target: { value: "2020-03-01" } });
  fireEvent.change(modal.getByLabelText(/Kaltmiete/), { target: { value: "820,00" } });
  fireEvent.change(modal.getByLabelText(/Nebenkosten/), { target: { value: "95,00" } });
  fireEvent.click(modal.getByText("Weiter"));
  expect((modal.getByLabelText(/Mietkonto führen ab/) as HTMLInputElement).value).toBe("2023-08-01");
  fireEvent.click(modal.getByText("Vertrag speichern"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.vertrag_speichern).toHaveBeenCalledWith(null, expect.objectContaining({
    mietkonto_ab: "2023-08-01",
    vertragsbeginn: "2020-03-01",
    erste_miete: { gueltig_ab: "2020-03-01", kaltmiete_cent: 82000, nk_vorauszahlung_cent: 9500 },
  }));
  expect(api.mietkondition_speichern).not.toHaveBeenCalled();
});
