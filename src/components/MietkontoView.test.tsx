import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { clearViewSnapshots } from "../hooks/useAsyncState";
import { clearViewSessions } from "../lib/viewSessionStore";
import { getHeuteIso } from "../lib/format";
import { MietkontoView } from "./MietkontoView";

const laden = vi.hoisted(() => vi.fn());
vi.mock("../lib/tauri", () => ({
  mietkonten_alle_berechnen: laden,
  bankumsaetze_mit_vorschlaegen: async () => [],
  buchungen_liste: async () => [],
}));

function konto(id: number, mietername: string, saldo: number) {
  return {
    vertrag: { id, mietername, vertragsbeginn: "2023-01-01", vertragsende: null },
    objekt_bezeichnung: "Am Marktplatz", einheit_bezeichnung: "Wohnung 1",
    aktueller_saldo_cent: saldo, mietkonto_ab: "2023-01-01", startsaldo_cent: 0,
    summe_soll_cent: 100000, summe_ist_cent: 100000 + saldo,
    monate: ["2023", "2024"].map((jahr) => ({
      monat: jahr + "-01", bezeichnung: "Januar " + jahr,
      aktive_tage: 31, tage_im_monat: 31, soll_gesamt_cent: 50000, soll_kaltmiete_cent: 40000,
      soll_nk_cent: 10000, ist_bezahlt_cent: 50000 + (jahr === "2024" ? saldo : 0),
      monatsdifferenz_cent: jahr === "2024" ? saldo : 0, laufender_saldo_cent: jahr === "2024" ? saldo : 0,
    })),
    nk_vorjahr_buchungen: [], kaution_offen_cent: 0,
  };
}

beforeEach(() => {
  clearViewSessions();
  clearViewSnapshots();
  laden.mockReset().mockResolvedValue([konto(1, "Beate", 30000), konto(2, "Anna", -20000)]);
});

it("zeigt trotz positivem Gesamtsaldo den offenen Betrag und nur passende Vertragsdetails", async () => {
  render(<MietkontoView />);
  await screen.findByRole("heading", { name: "Anna" });
  expect(screen.getByText("Mit Rückstand (1)").parentElement?.textContent).toContain("200,00 €");
  fireEvent.click(screen.getByRole("button", { name: "Gedeckt" }));
  expect(screen.getByRole("heading", { name: "Beate" })).toBeTruthy();
  expect(screen.queryByText("Erinnerung vorbereiten")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "niemand" } });
  expect(screen.queryByRole("heading", { name: "Beate" })).toBeNull();
  fireEvent.click(screen.getByText("Filter zurücksetzen"));
  expect(screen.getByRole("heading", { name: "Anna" })).toBeTruthy();
});

it("lädt das Monatsende und lässt die Jahresübersicht per Schaltfläche aufklappen", async () => {
  render(<MietkontoView />);
  await screen.findByRole("heading", { name: "Anna" });
  expect(laden).toHaveBeenLastCalledWith(getHeuteIso());
  fireEvent.change(screen.getByLabelText("Bis einschließlich"), { target: { value: "2024-02-15" } });
  await waitFor(() => expect(laden).toHaveBeenLastCalledWith("2024-02-15"));
  fireEvent.click(screen.getByRole("button", { name: "Monatsende" }));
  await waitFor(() => expect(laden).toHaveBeenLastCalledWith("2024-02-29"));
  fireEvent.change(screen.getByLabelText("Jahr auswählen"), { target: { value: "alle" } });
  fireEvent.click(screen.getByRole("button", { name: "2023" }));
  expect(screen.getByText("Januar 2023")).toBeTruthy();
  expect(screen.queryByText("Januar 2024")).toBeNull();
});

it("zeigt beim Wiederöffnen den letzten Stand und verhindert Erinnerungen bei Ladefehlern", async () => {
  const { unmount } = render(<MietkontoView />);
  await screen.findByRole("heading", { name: "Anna" });
  unmount();
  laden.mockRejectedValueOnce(new Error("Fehler beim Laden"));
  render(<MietkontoView />);
  await screen.findByRole("alert");
  expect(screen.getByRole("heading", { name: "Anna" })).toBeTruthy();
  expect(screen.getByText("Erinnerung vorbereiten").hasAttribute("disabled")).toBe(true);
});
