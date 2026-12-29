import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as api from "../lib/tauri";
import { DashboardView } from "./DashboardView";
import { ObjekteView } from "./ObjekteView";
import { VertraegeView } from "./VertraegeView";

it("übernimmt Haus und Einheiten einzeln, lässt Korrekturen zu und speichert nie von selbst", async () => {
  await api.bestand_neu_anlegen("KI-Test");
  const view = render(<ObjekteView neuesObjekt />);
  fireEvent.click(await screen.findByText(/Mit KI ausfüllen/));
  fireEvent.change(screen.getByLabelText(/Angaben einfügen/), { target: { value: "Lindenstraße mit zwei Mietwohnungen" } });
  fireEvent.click(screen.getByText("Vorschlag erstellen"));
  fireEvent.click(await screen.findByRole("button", { name: "Haus und 2 Einheiten prüfen" }));
  expect(await api.objekte_liste()).toHaveLength(0);
  fireEvent.change(screen.getByPlaceholderText("z. B. Lindenstraße 14"), { target: { value: "Haus A" } });
  fireEvent.click(screen.getByText("Haus speichern und weiter"));
  const wohnung = await screen.findByPlaceholderText(/z. B. EG links/);
  expect((wohnung as HTMLInputElement).value).toBe("OG links");
  expect(await api.einheiten_liste()).toHaveLength(0);
  fireEvent.change(wohnung, { target: { value: "Korrigiert" } });
  fireEvent.click(screen.getByText("Speichern und weiter"));
  await screen.findByDisplayValue("DG");
  expect((screen.getByPlaceholderText("z. B. 74,50") as HTMLInputElement).value).toBe("");
  expect(await api.einheiten_liste()).toMatchObject([{ bezeichnung: "Korrigiert", wohnflaeche_hundertstel: 6550 }]);
  fireEvent.click(within(screen.getByRole("dialog")).getByText("Abbrechen"));
  expect(await api.einheiten_liste()).toHaveLength(1);
  expect((await api.objekte_liste())[0].bezeichnung).toBe("Haus A");
  view.unmount();
});

it("führt vom leeren Bestand über Haus und Wohnung zum ersten Mietvertrag", async () => {
  await api.bestand_neu_anlegen("Mein Bestand");
  const nav = {
    onNavigate: vi.fn(), onCreateObjekt: vi.fn(), onCreateEinheit: vi.fn(),
    onCreateVertrag: vi.fn(), onOpenAkte: vi.fn(), onBackup: vi.fn(),
  };
  const dashboard = <DashboardView {...nav} />;
  const view = render(dashboard);
  const eingabe = (feld: HTMLElement, value: string) => fireEvent.change(feld, { target: { value } });
  const speichern = async () => {
    fireEvent.click(within(screen.getByRole("dialog")).getByText("Speichern"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    view.rerender(dashboard);
  };
  fireEvent.click(await screen.findByText("Erstes Objekt anlegen"));
  expect(nav.onCreateObjekt).toHaveBeenCalledOnce();
  view.rerender(<ObjekteView neuesObjekt />);
  eingabe(await screen.findByPlaceholderText("z. B. Lindenstraße 14"), "Gartenweg 5");
  await speichern();
  fireEvent.click(await screen.findByText("Einheit anlegen"));
  const objekt = (await api.objekte_liste())[0];
  expect(nav.onCreateEinheit).toHaveBeenCalledWith(objekt.id);
  view.rerender(<ObjekteView neueEinheit={objekt.id} />);
  eingabe(await screen.findByPlaceholderText(/z. B. EG links/), "OG links");
  eingabe(screen.getByPlaceholderText("z. B. 74,50"), "0");
  fireEvent.click(within(screen.getByRole("dialog")).getByText("Speichern"));
  expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toContain("Wohnfläche");
  eingabe(screen.getByPlaceholderText("z. B. 74,50"), "65,50");
  await speichern();
  fireEvent.click(await screen.findByText("Mietvertrag eintragen"));
  const wohnung = (await api.einheiten_liste())[0];
  expect(nav.onCreateVertrag).toHaveBeenCalledWith(wohnung.id);
  view.rerender(<VertraegeView prefillEinheitId={wohnung.id} />);
  const modal = within(await screen.findByRole("dialog"));
  view.rerender(<VertraegeView />);
  eingabe(modal.getByLabelText(/Mietername/), "Erika Muster");
  fireEvent.click(modal.getByText("Weiter"));
  eingabe(modal.getByLabelText(/Kaltmiete/), "650,00");
  fireEvent.click(modal.getByText("Weiter"));
  fireEvent.click(modal.getByText("Vertrag speichern"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  view.rerender(dashboard);
  fireEvent.click(await screen.findByText(/Grundrisse · 1 Mieteinheit/));
  expect(screen.queryByText("Mietvertrag eintragen")).toBeNull();
  fireEvent.click(screen.getByText("Akte öffnen"));
  expect(nav.onOpenAkte).toHaveBeenCalledWith(wohnung.id);
  fireEvent.click(screen.getByText("Vollständige Sicherung (ZIP)"));
  expect(nav.onBackup).toHaveBeenCalledOnce();
  view.unmount();
});

it("warnt vor Beispieldaten und kennzeichnet eine fehlgeschlagene Planprüfung", async () => {
  await api.beispielbestand_laden("C:\\Demo\\Beispiel");
  vi.spyOn(api, "medien_auflisten").mockRejectedValueOnce(new Error("Lesefehler"));
  const view = render(<DashboardView beispiel onNavigate={vi.fn()} />);
  expect(screen.getByText(/Sie üben im Beispielbestand/)).toBeTruthy();
  expect(await screen.findByText(/Grundrisse konnten nicht geprüft/)).toBeTruthy();
  expect(screen.queryByText("Akte öffnen")).toBeNull();
  view.unmount();
  vi.restoreAllMocks();
});
