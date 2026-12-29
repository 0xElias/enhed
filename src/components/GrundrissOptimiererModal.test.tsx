import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../lib/tauri";
import * as ki from "../lib/ki";
import { GrundrissOptimiererModal } from "./GrundrissOptimiererModal";
import { MedienAkte } from "./MedienAkte";
import type { Medium } from "../types/domain";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: Promise.resolve({
    numPages: 7, destroy: vi.fn(),
    getPage: async (n: number) => ({
      getViewport: () => ({ width: n, height: 100 }),
      render: () => ({ promise: Promise.resolve() }), cleanup: vi.fn(),
    }),
  }) }),
}));

const klicken = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const props = { open: true, einheitId: 11, objektId: 1, defaultTitel: "OG links", flaecheQmText: "60,00 m²" };
let original: Medium;
let entwurf: Medium;

beforeEach(async () => {
  await api.beispielbestand_laden();
  const medien = await api.medien_auflisten(1, 11);
  original = medien.find(m => m.kategorie === "grundriss_original")!;
  entwurf = medien.find(m => m.kategorie === "grundriss_inserat")!;
  vi.stubGlobal("Image", class {
    naturalWidth = 100;
    naturalHeight = 75;
    async decode() {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(), fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function(this: HTMLCanvasElement, typ) {
    return "data:" + typ + ";base64," + btoa("Testbild" + this.width);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Grundrissassistent", () => {
  it("sendet erst nach Auswahl und Start, auch bei Seite 7 und mehreren Vorlagen", async () => {
    const anfrage = vi.spyOn(api, "ki_grundriss_plan_erstellen");
    const pdf = await api.medium_hinzufuegen({
      objekt_id: 1, einheit_id: 11, kategorie: "grundriss_original",
      original_dateiname: "Altpläne.pdf", datei_base64: btoa("pdf"),
    });
    render(<GrundrissOptimiererModal {...props} medium={pdf} vorlagen={[original, pdf]}
      onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("PDF-Seite"), { target: { value: "7" } });
    const bild = await screen.findByAltText("Vorlage");
    expect(bild.getAttribute("src")).toContain(btoa("Testbild7"));
    klicken("Seite auswählen");
    fireEvent.change(screen.getByLabelText("Vorlage aus der Akte"), { target: { value: String(original.id) } });
    await screen.findByAltText("Vorlage");
    klicken("Vorlage auswählen");
    expect(anfrage).not.toHaveBeenCalled();
    klicken("Grundriss erstellen (2)");
    await screen.findByAltText("Entwurf");
    expect(anfrage).toHaveBeenCalledTimes(1);
    expect(anfrage.mock.calls[0][0].seiten_bilder_base64).toHaveLength(2);
    expect(screen.getByText(/Flächen weichen/)).toBeTruthy();
    expect(screen.getByRole("switch", { name: /Maßstab/ }).getAttribute("aria-checked")).toBe("false");
  });

  it("bearbeitet einen Entwurf ohne KI, speichert intern und lässt die Vorlage bestehen", async () => {
    const gespeichert = vi.fn();
    const anfrage = vi.spyOn(api, "ki_grundriss_plan_erstellen");
    vi.spyOn(ki, "kiInfo").mockResolvedValue({ anbieter: "aus", bereit: false, name: "Aus", hinweis: "Ohne KI" });
    render(<GrundrissOptimiererModal {...props} medium={entwurf} onClose={vi.fn()} onSaved={gespeichert} />);
    await screen.findByAltText("Entwurf");
    klicken("Klassisch");
    fireEvent.click(screen.getByText("Räume und Beschriftung ändern"));
    fireEvent.change(screen.getByLabelText("Raum 1"), { target: { value: "Wohnzimmer" } });
    const flaeche = screen.getByLabelText("Fläche Raum 1");
    fireEvent.change(flaeche, { target: { value: "-10" } });
    expect(screen.getByRole("alert").textContent).toContain("Raumfläche");
    fireEvent.change(flaeche, { target: { value: "18,86" } });
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "In Akte speichern" }).disabled).toBe(false));
    klicken("In Akte speichern");
    await waitFor(() => expect(gespeichert).toHaveBeenCalledOnce());
    const kopie = gespeichert.mock.calls[0][0] as Medium;
    expect(kopie.fuer_inserat).toBe(false);
    expect(kopie.id).not.toBe(entwurf.id);
    const neu = (await api.grundriss_entwurf_laden(kopie.id))!;
    expect(neu.plan.raeume[0].name).toBe("Wohnzimmer");
    expect(neu.plan.raeume[0].flaeche_hundertstel_qm).toBe(1886);
    expect(neu.plan.stil).toBe("klassisch");
    expect((await api.grundriss_entwurf_laden(entwurf.id))!.plan.raeume[0].name).toBe("Wohnen");
    expect(anfrage).not.toHaveBeenCalled();
  });

  it("verhindert das Speichern veralteter Vorschauen bei Änderungen und bestätigt Verwerfen", async () => {
    const schliessen = vi.fn();
    render(<GrundrissOptimiererModal {...props} medium={entwurf} onClose={schliessen} onSaved={vi.fn()} />);
    await screen.findByAltText("Entwurf");
    fireEvent.click(screen.getByRole("switch", { name: /Für Inserat freigeben/ }));
    expect(screen.getByRole("button", { name: "Für Inserat speichern" })).toBeTruthy();
    klicken("Möbliert");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "In Akte speichern" }).disabled).toBe(true);
    fireEvent.click(screen.getByText(/Erweitert/));
    fireEvent.change(screen.getByLabelText("JSON-Bauplan"), { target: { value: "{}" } });
    klicken("Bauplan übernehmen");
    expect((await screen.findByRole("alert")).textContent).toContain("Titel");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "SVG exportieren" }).disabled).toBe(true);
    klicken("Schließen");
    klicken("Weiter bearbeiten");
    expect(schliessen).not.toHaveBeenCalled();
    klicken("Schließen");
    klicken("Verwerfen");
    expect(schliessen).toHaveBeenCalledOnce();
  });

  it("lädt Fotos in der Wohnungsakte ausschließlich intern hoch", async () => {
    const wohnung = (await api.einheiten_liste()).find(e => e.id === 11)!;
    const { container } = render(<MedienAkte open einheit={wohnung} onClose={vi.fn()} />);
    await screen.findByText(original.titel);
    expect(screen.getByLabelText<HTMLSelectElement>("Kategorie für neue Dateien").value).toBe("grundriss_original");
    fireEvent.click(screen.getByRole("button", { name: /Fotos/ }));
    const datei = new File(["Test"], "Garten.jpg", { type: "image/jpeg" });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [datei] } });
    await screen.findByText("Garten");
    const foto = (await api.medien_auflisten(1, 11)).find(m => m.titel === "Garten");
    expect(foto).toMatchObject({ kategorie: "foto", fuer_inserat: false });
  });

  it("verlangt vor dem Löschen des Entwurfs eine Bestätigung und respektiert Abbrechen", async () => {
    const entfernen = vi.spyOn(api, "medium_loeschen");
    const wohnung = (await api.einheiten_liste()).find(e => e.id === 11)!;
    render(<MedienAkte open einheit={wohnung} onClose={vi.fn()} />);
    await screen.findByText(entwurf.titel);
    fireEvent.click(screen.getAllByRole("button", { name: "Medium löschen" }).at(-1)!);
    expect(screen.getByText(/Andere Fassungen bleiben erhalten/).textContent).toContain(entwurf.titel);
    klicken("Abbrechen");
    expect(entfernen).not.toHaveBeenCalled();
    expect(screen.queryByText("Datei aus der Akte löschen?")).toBeNull();
  });
});
