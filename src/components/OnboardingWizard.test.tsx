import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../lib/tauri";
import { OnboardingWizard } from "./OnboardingWizard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function einrichtung() {
  const fertig = vi.fn();
  const speichern = vi.spyOn(api, "einstellungen_speichern");
  const schluessel = vi.spyOn(api, "ki_api_schluessel_speichern");
  render(<OnboardingWizard initialEinstellungen={await api.einstellungen_laden()} onComplete={fertig} />);
  return { fertig, speichern, schluessel };
}

describe("Erster Start", () => {
  it("zeigt den Windows-Fehler und behält den eingegebenen Ordner zur Korrektur", async () => {
    const fertig = vi.fn();
    const hinweis = "Wählen Sie den Ordner mit der Datei „datenbank.sqlite“.";
    vi.spyOn(api, "datenordner_waehlen_und_oeffnen").mockRejectedValueOnce(hinweis);
    render(<OnboardingWizard initialEinstellungen={{ ...await api.einstellungen_laden(), datenordner: null }} onComplete={fertig} />);
    fireEvent.click(screen.getByText("Vorhandenen Enhed-Ordner öffnen"));
    const feld = screen.getByLabelText<HTMLInputElement>("Datenordner");
    fireEvent.change(feld, { target: { value: "D:\\Test" } });
    fireEvent.click(screen.getByText("Ordner öffnen"));
    expect((await screen.findByRole("alert")).textContent).toBe(hinweis);
    expect(feld.value).toBe("D:\\Test");
    expect(fertig).not.toHaveBeenCalled();
  });

  it("öffnet das Beispiel ohne Einrichtung und ohne Einstellungen zu überschreiben", async () => {
    const { fertig, speichern, schluessel } = await einrichtung();
    fireEvent.click(screen.getByRole("button", { name: "Beispiel ansehen" }));
    await waitFor(() => expect(fertig).toHaveBeenCalledTimes(1));
    expect(await api.objekte_liste()).not.toHaveLength(0);
    expect(speichern).not.toHaveBeenCalled();
    expect(schluessel).not.toHaveBeenCalled();
  });

  it("startet einen leeren Bestand mit gewähltem Datum und verwirft eingeklappte KI-Eingaben", async () => {
    const { fertig, speichern, schluessel } = await einrichtung();
    fireEvent.click(screen.getByRole("button", { name: "Mit eigenem Bestand starten" }));
    fireEvent.change(await screen.findByLabelText("Startdatum"), { target: { value: "2025-02-01" } });
    const vorher = await api.einstellungen_laden();
    fireEvent.click(screen.getByRole("button", { name: /KI einrichten/ }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "api" } });
    fireEvent.change(screen.getByLabelText("Modell"), { target: { value: "test" } });
    fireEvent.change(screen.getByLabelText("API-Schlüssel"), { target: { value: "test" } });
    fireEvent.click(screen.getByRole("button", { name: /Ohne Änderungen/ }));
    fireEvent.click(screen.getByRole("button", { name: "Enhed starten" }));
    await waitFor(() => expect(fertig).toHaveBeenCalledTimes(1));
    expect(await api.objekte_liste()).toHaveLength(0);
    expect(speichern).toHaveBeenCalledTimes(1);
    expect(schluessel).not.toHaveBeenCalled();
    expect(await api.einstellungen_laden()).toMatchObject({
      stichtag_standard: "2025-02-01",
      ki_konfiguration: vorher.ki_konfiguration,
    });
  });
});
