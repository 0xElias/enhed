import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import * as api from "../lib/tauri";
import { KiAuswahl, konfiguration } from "./KiAuswahl";
import { InseratModal } from "./InseratModal";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("trennt Abo-Modelle vom API-Modell und lehnt Optionen als Namen ab", async () => {
  const e = await api.einstellungen_laden();
  const form = new FormData();
  form.set("anbieter", "codex");
  form.set("aboModell", "test-modell");
  const codex = konfiguration(form, e);
  expect(codex.modell).toBe(e.ki_konfiguration.modell);
  form.set("anbieter", "claude");
  form.set("aboModell", "sonnet");
  const claude = konfiguration(form, { ...e, ki_konfiguration: codex });
  expect(claude.abo_modelle).toMatchObject({ codex: "test-modell", claude: "sonnet" });
  form.set("aboModell", "--help");
  expect(() => konfiguration(form, e)).toThrow(/Modellkennung/);
});

it("hält Abo, manuelle Übergabe und API beim Speichern getrennt", async () => {
  const e = await api.einstellungen_laden();
  const {container} = render(<form><KiAuswahl einstellungen={e}/></form>);
  const form = container.querySelector("form")!;
  for (const anbieter of ["codex", "agy", "claude", "manuell", "aus"]) {
    fireEvent.change(screen.getByRole("combobox"), {target: {value: anbieter}});
    expect(konfiguration(new FormData(form), e).anbieter).toBe(anbieter);
    expect(screen.queryByLabelText("API-Schlüssel")).toBeNull();
  }
  fireEvent.change(screen.getByRole("combobox"), {target: {value: "api"}});
  const daten = new FormData(form);
  expect(() => konfiguration(daten, {...e,hat_api_schluessel:false})).toThrow(/Schlüssel/);
  daten.set("endpunkt","https://example.org/v1");
  expect(() => konfiguration(daten, {...e,hat_api_schluessel:true})).toThrow(/entfernen/);
});

it("zeigt Angebot im Exposé ohne den Vertrag zu ändern oder eine KI aufzurufen", async () => {
  await api.beispielbestand_laden();
  const objekt = (await api.objekte_liste()).find(o => o.bezeichnung.includes("Lindenstraße"))!;
  const einheit = (await api.einheiten_liste()).find(e => e.objekt_id === objekt.id && e.bezeichnung === "OG links")!;
  const ki = vi.spyOn(api, "ki_inseratstext_formulieren");
  render(<InseratModal open objekt={objekt} einheit={einheit} onClose={vi.fn()} />);
  const kalt = await screen.findByLabelText("Kaltmiete (€)");
  fireEvent.change(kalt, {target: {value: "987,65"}});
  fireEvent.change(screen.getByLabelText("Nebenkosten (€)"), {target: {value: "100"}});
  fireEvent.click(screen.getByText("In den Anzeigentext übernehmen"));
  expect((screen.getByLabelText("Anzeigentext") as HTMLTextAreaElement).value).toContain("987,65");
  fireEvent.click(screen.getByRole("button", {name: "Exposé ansehen"}));
  expect(within(screen.getByRole("dialog")).getByText(/^987,65/)).toBeTruthy();
  expect(ki).not.toHaveBeenCalled();
});
