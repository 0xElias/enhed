import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../lib/tauri";
import { BankImportView } from "./BankImportView";
import { BelegeImportView } from "./BelegeImportView";
import { BuchungenView } from "./BuchungenView";

vi.mock("./PdfPreview", () => ({ PdfPreview: () => null }));

beforeEach(async () => {
  await api.beispielbestand_laden("C:\\Demo\\Enhed");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("öffnet die neue Buchung erst mit Daten und verhindert falsche Vertragszuordnungen", async () => {
  const handled = vi.fn();
  render(<BuchungenView openNewBuchungRequest onOpenNewBuchungHandled={handled} />);
  const form = within(await screen.findByRole("dialog"));
  expect(handled).toHaveBeenCalledOnce();
  const contract = form.getByLabelText("Vertrag (optional)") as HTMLSelectElement;
  const unit = form.getByLabelText("Einheit (optional)") as HTMLSelectElement;
  const property = form.getByLabelText("Objekt *") as HTMLSelectElement;
  fireEvent.change(contract, { target: { value: contract.options[1].value } });
  expect(unit.value).not.toBe("");
  fireEvent.change(property, { target: { value: property.options[1].value } });
  expect(unit.value).toBe("");
  expect(contract.value).toBe("");
  fireEvent.change(form.getByLabelText(/Betrag brutto/), { target: { value: "25,00" } });
  fireEvent.change(form.getByLabelText(/Lohn/), { target: { value: "abc" } });
  fireEvent.click(form.getByRole("button", { name: "Speichern" }));
  expect(form.getByRole("alert").textContent).toContain("Lohnanteil");
});

it("erkennt widersprüchliche Betragsfilter und gibt den Fokus mit Escape zurück", async () => {
  render(<BuchungenView />);
  await screen.findAllByLabelText("Buchung bearbeiten");
  const trigger = screen.getByRole("button", { name: "Betrag" });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByText("Ab 100 €"));
  fireEvent.change(screen.getByLabelText("Höchstbetrag (€)"), { target: { value: "50" } });
  expect(screen.getByRole("alert").textContent).toContain("größer");
  expect(screen.getByText("0 Treffer")).toBeTruthy();
  fireEvent.click(screen.getByText("Zurücksetzen"));
  expect(screen.queryByText("0 Treffer")).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("behält beim Bearbeiten das Vorzeichen einer Kautionsrückzahlung bei", async () => {
  const [base] = await api.buchungen_liste();
  const refund = {
    ...base, buchungsart: "kaution" as const, betrag_brutto_cent: -150000,
    lohnanteil_35a_cent: 0, vertrag_id: null,
  };
  vi.spyOn(api, "buchungen_liste").mockResolvedValue([refund]);
  const save = vi.spyOn(api, "buchung_speichern").mockResolvedValue(refund);
  render(<BuchungenView />);
  fireEvent.click(await screen.findByLabelText("Buchung bearbeiten"));
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][1].betrag_brutto_cent).toBe(-150000);
});

it("öffnet das gesuchte Original aus der Befehlspalette", async () => {
  const [beleg] = await api.belege_liste();
  const handled = vi.fn();
  render(<BelegeImportView activeTab="belege" onTabChange={vi.fn()} focusBelegId={beleg.id} onFocusBelegHandled={handled} />);
  await screen.findByRole("dialog", { name: beleg.original_dateiname });
  expect(handled).toHaveBeenCalledOnce();
});

it("warnt vor dem Löschen verknüpfter Buchungen und respektiert Abbrechen", async () => {
  const [item] = await api.bankumsaetze_mit_vorschlaegen("offen");
  vi.spyOn(api, "bankumsaetze_mit_vorschlaegen").mockResolvedValue([
    { ...item, bankumsatz: { ...item.bankumsatz, status: "zugeordnet" } },
  ]);
  const reset = vi.spyOn(api, "bankumsatz_status_zuruecksetzen").mockResolvedValue(item.bankumsatz);
  render(<BankImportView />);
  fireEvent.click(screen.getByRole("button", { name: "Zugeordnet" }));
  fireEvent.click(await screen.findByText("Zuordnung aufheben"));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/ohne Beleg werden gelöscht/)).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Abbrechen" }));
  expect(reset).not.toHaveBeenCalled();
});

it("lässt ältere offene Umsätze beim automatischen CSV-Abgleich unverändert", async () => {
  const [previous] = await api.bankumsaetze_mit_vorschlaegen("offen");
  const proposal = {
    typ: "miete_ist" as const, objekt_id: 1, vertrag_id: 1, einheit_id: 1,
    grund: "Miete", mietername: "Weber", buchung_id: null, aussteller: null,
    kostenart: null, verwendungszweck: null,
  };
  const prior = { bankumsatz: { ...previous.bankumsatz, verwendungszweck: "Miete", betrag_cent: 10000 }, vorschlaege: [proposal] };
  const next = { ...prior, bankumsatz: { ...prior.bankumsatz, id: 9999 } };
  const list = vi.spyOn(api, "bankumsaetze_mit_vorschlaegen").mockResolvedValue([prior]);
  vi.spyOn(api, "csv_importieren").mockImplementation(async () => {
    list.mockResolvedValue([prior, next]);
    return { gesamt_zeilen: 2, neu_importiert: 1, duplikate_uebersprungen: 1, fehler_zeilen: [] };
  });
  const assign = vi.spyOn(api, "bankumsatz_als_buchung_zuordnen").mockResolvedValue((await api.buchungen_liste())[0]);
  render(<BankImportView />);
  const toggle = screen.getByRole("switch");
  if (toggle.getAttribute("aria-checked") !== "true") fireEvent.click(toggle);
  fireEvent.click(screen.getByText("Beispiel-CSV laden"));
  const button = await screen.findByText("CSV jetzt importieren");
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  expect(assign.mock.calls[0][0].bankumsatz_id).toBe(next.bankumsatz.id);
});
