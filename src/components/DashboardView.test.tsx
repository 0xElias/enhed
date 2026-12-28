import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearViewSnapshots } from "../hooks/useAsyncState";
import { clearViewSessions } from "../lib/viewSessionStore";
import { formatCent } from "../lib/format";
import * as api from "../lib/tauri";
import { DashboardView } from "./DashboardView";

describe("Übersicht", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 28, 12));
    await api.beispielbestand_laden("C:\\Demo\\Enhed");
  });

  afterEach(() => {
    cleanup();
    clearViewSnapshots();
    clearViewSessions();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("zeigt den Ersteinstieg erst nach erfolgreichem Laden und öffnet die Anlage direkt", async () => {
    await api.bestand_neu_anlegen("Neu");
    const anlegen = vi.fn();
    vi.spyOn(api, "dashboard_daten").mockRejectedValueOnce(new Error("Lesefehler"));
    render(<DashboardView onNavigate={vi.fn()} onCreateObjekt={anlegen} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Lesefehler");
    expect(screen.queryByText("Erstes Objekt anlegen")).toBeNull();
    fireEvent.click(screen.getByText("Erneut versuchen"));
    fireEvent.click(await screen.findByText("Erstes Objekt anlegen"));
    expect(anlegen).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("zeigt genaue Monats- und Jahresbeträge ohne Maus und behält die Ansicht beim Zurückkehren", async () => {
    const daten = await api.dashboard_daten("2026-12-28");
    const view = render(<DashboardView onNavigate={vi.fn()} />);
    const monat = await screen.findByRole("combobox", { name: "Monat anzeigen" });
    const legende = within(monat.parentElement!);
    const maerz = daten.monats_entwicklung_12m[2];
    fireEvent.change(monat, { target: { value: "Mär 2026" } });
    expect(legende.getByText("Saldo").nextElementSibling?.textContent).toBe(formatCent(maerz.netto_cent));
    fireEvent.click(screen.getByRole("button", { name: "Jahre" }));
    expect(legende.getByText("Ausgaben").nextElementSibling?.textContent).toBe(formatCent(daten.aktuelles_jahr_ausgaben_cent));
    view.unmount();
    vi.spyOn(api, "dashboard_daten").mockRejectedValueOnce(new Error("Nicht verbunden"));
    render(<DashboardView onNavigate={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Jahre" }).getAttribute("aria-pressed")).toBe("true");
    expect((await screen.findByRole("alert")).textContent).toContain("letzten gespeicherten Stand");
    expect(screen.getByRole("button", { name: /QR-Code.*Sanitär/ }).hasAttribute("disabled")).toBe(true);
  });

  it("verlinkt offene Rechnungen und bietet bei veralteten Zahlungen keine Erinnerung an", async () => {
    const [rechnung] = await api.buchungen_liste({ zahlungsstatus: "offen", buchungsart: "ausgabe" });
    vi.spyOn(api, "bankumsaetze_mit_vorschlaegen").mockResolvedValue([]);
    vi.spyOn(api, "buchungen_liste").mockResolvedValue([rechnung]);
    const oeffnen = vi.fn();
    const navigieren = vi.fn();
    render(<DashboardView onNavigate={navigieren} onOpenBuchung={oeffnen} />);
    fireEvent.click(await screen.findByText("Zahlungseingänge prüfen"));
    expect(navigieren).toHaveBeenCalledWith("belege_import", "bankimport");
    expect(screen.queryByText("Erinnern")).toBeNull();
    fireEvent.click(screen.getByText(/Rechnung offen/));
    expect(oeffnen).toHaveBeenCalledWith(rechnung.id);
  });

  it("zählt nur laufende Verträge und öffnet das betroffene Mietkonto", async () => {
    const [konto] = await api.mietkonten_alle_berechnen("2026-12-28");
    const offen = { ...konto, aktueller_saldo_cent: -15000 };
    vi.spyOn(api, "mietkonten_alle_berechnen").mockResolvedValue([
      offen,
      { ...offen, vertrag: { ...konto.vertrag, id: 501, vertragsbeginn: "2027-01-01" } },
      { ...offen, vertrag: { ...konto.vertrag, id: 502, vertragsende: "2026-12-27" } },
    ]);
    const [miete] = await api.buchungen_liste({ buchungsart: "miete_ist", zahlungsstatus: "bezahlt" });
    vi.spyOn(api, "buchungen_liste").mockResolvedValue([{ ...miete, zahlungsdatum: "2026-12-28" }]);
    const oeffnen = vi.fn();
    render(<DashboardView onNavigate={vi.fn()} onOpenMietkonto={oeffnen} />);
    expect(await screen.findByText("1 von 1 mit Rückstand")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Miete prüfen/ }));
    expect(oeffnen).toHaveBeenCalledWith(konto.vertrag.id);
  });
});
