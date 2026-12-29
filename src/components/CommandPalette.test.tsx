import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../lib/tauri";
import { CommandPalette } from "./CommandPalette";

describe("CommandPalette", () => {
  beforeEach(() => {
    vi.spyOn(tauriApi, "objekte_liste").mockResolvedValue([
      {
        id: 1,
        bezeichnung: "Lindenstraße 14",
        strasse: "Lindenstraße 14",
        plz: "48143",
        ort: "Münster",
        notizen: null,
      },
    ]);
    vi.spyOn(tauriApi, "einheiten_liste").mockResolvedValue([
      {
        id: 10,
        objekt_id: 1,
        bezeichnung: "EG links (3-Zimmer)",
        nutzungsart: "vermietet",
        wohnflaeche_hundertstel: 7450,
      },
    ]);
    vi.spyOn(tauriApi, "vertraege_liste").mockResolvedValue([
      {
        id: 100,
        einheit_id: 10,
        mietername: "Hannah Weber",
        mitmieter: "Lukas Weber",
        kontaktdaten: "hannah@beispiel.de",
        mieter_iban: "DE44500105175407324931",
        vertragsbeginn: "2024-01-01",
        vertragsende: null,
        kaution_soll_cent: 240000,
        mietkonto_ab: "2026-01-01",
        startsaldo_cent: 0,
        kaution_erhalten_cent: 240000,
      },
    ]);
    vi.spyOn(tauriApi, "mietkonten_alle_berechnen").mockResolvedValue([
      {
        vertrag: {
          id: 100,
          einheit_id: 10,
          mietername: "Hannah Weber",
          mitmieter: "Lukas Weber",
          kontaktdaten: "hannah@beispiel.de",
          mieter_iban: "DE44500105175407324931",
          vertragsbeginn: "2024-01-01",
          vertragsende: null,
          kaution_soll_cent: 240000,
          mietkonto_ab: "2026-01-01",
          startsaldo_cent: 0,
          kaution_erhalten_cent: 240000,
        },
        einheit_bezeichnung: "EG links (3-Zimmer)",
        objekt_bezeichnung: "Lindenstraße 14",
        mietkonto_ab: "2026-01-01",
        bis_datum: "2026-12-27",
        startsaldo_cent: 0,
        summe_soll_cent: 109000,
        summe_ist_cent: 80000,
        aktueller_saldo_cent: -29000,
        monate: [],
        kaution_soll_cent: 240000,
        kaution_vor_stichtag_cent: 240000,
        kaution_buchungen_cent: 0,
        kaution_erhalten_gesamt_cent: 240000,
        kaution_offen_cent: 0,
        nk_vorjahr_buchungen: [],
      },
    ]);
    vi.spyOn(tauriApi, "finanzierungen_uebersicht").mockResolvedValue({
      stichtag: "2026-12-27",
      gesamt_restschuld_cent: 18500000,
      monatliche_belastung_cent: 115000,
      monatliche_zinsen_cent: 53000,
      monatliche_tilgung_cent: 62000,
      naechste_zinsbindung: "2027-06-30",
      naechstes_darlehen_bezeichnung: "Hauptdarlehen Sparkasse",
      darlehen: [
        {
          darlehen: {
            id: 50,
            bezeichnung: "Hauptdarlehen Sparkasse",
            bank: "Sparkasse Münsterland Ost",
            darlehensnummer: "DK-884120",
            typ: "annuitaet",
            ursprungsbetrag_cent: 24000000,
            zinssatz_bp: 345,
            rate_cent: 115000,
            zahlungsrhythmus: "monatlich",
            stichtag: "2026-01-01",
            restschuld_stichtag_cent: 19200000,
            zinsbindung_ende: "2027-06-30",
            sondertilgung_jahr_cent: 0,
            verwendungszweck: null,
            status: "aktiv",
            notizen: null,
            objekte: [],
            staende: [],
          },
          basis_stichtag: "2026-01-01",
          basis_restschuld_cent: 19200000,
          aktuelle_restschuld_cent: 18500000,
          aktueller_monat_zins_cent: 53000,
          aktueller_monat_tilgung_cent: 62000,
          monatliche_rate_cent: 115000,
          restschuld_zinsbindung_ende_cent: 18100000,
          getilgt_prozent_bp: 2292,
          tilgungsplan: [],
        },
      ],
      verlauf: [],
    });
    vi.spyOn(tauriApi, "zaehler_liste").mockResolvedValue([
      {
        id: 77,
        objekt_id: 1,
        einheit_id: 10,
        art: "kaltwasser",
        zaehlernummer: "KW-EG-4410",
        bezeichnung: "Kaltwasser Küche EG",
        einheit_label: "m³",
        eichfrist_bis: "2029-12-31",
        aktiv: true,
        ersetzt_durch_id: null,
      },
    ]);
    vi.spyOn(tauriApi, "buchungen_liste").mockResolvedValue([
      {
        id: 901,
        objekt_id: 1,
        einheit_id: 10,
        vertrag_id: null,
        beleg_id: 301,
        bankumsatz_id: null,
        buchungsart: "ausgabe",
        zahlungsstatus: "bezahlt",
        kostenart: "instandhaltung",
        aussteller: "Sanitär Becker GmbH",
        empfaenger_iban: null,
        verwendungszweck: "RE-2026-0412",
        beschreibung: "Armatur getauscht",
        zahlungsdatum: "2026-03-14",
        leistungszeitraum_von: "2026-03-14",
        leistungszeitraum_bis: "2026-03-14",
        betrag_brutto_cent: -24900,
        lohnanteil_35a_cent: 12000,
      },
    ]);
    vi.spyOn(tauriApi, "belege_liste").mockResolvedValue([
      {
        id: 301,
        original_dateiname: "sanitaer-becker-0412.pdf",
        relativer_pfad: "belege/2026/2026-03-14_sanitaer.pdf",
        sha256: "abcdef1234567890",
        mime_type: "application/pdf",
      },
    ]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("versteht ein diktiertes Anliegen und wartet auf die Bestätigung", async () => {
    const onAction = vi.fn();
    render(<CommandPalette open onClose={vi.fn()} onAction={onAction} />);
    const feld = screen.getByRole("combobox");
    fireEvent.change(feld, { target: { value: "Bitte lege eine Wohnung an." } });
    await screen.findByText("Einheit anlegen");
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.keyDown(feld, { key: "Enter" });
    expect(onAction).toHaveBeenCalledWith({ kind: "neue_einheit", objektId: 1 });
  });

  it("zeigt beim Öffnen Schnellaktionen und führt Auswahl per Tastatur (ArrowDown + Enter) aus", async () => {
    const onClose = vi.fn();
    const onAction = vi.fn();

    render(<CommandPalette open onClose={onClose} onAction={onAction} />);

    await waitFor(() => {
      expect(screen.getByText("Neue Buchung")).toBeTruthy();
      expect(screen.getByText("Stapel-Ablesung")).toBeTruthy();
      expect(screen.getByText("Notfallmappe")).toBeTruthy();
    });

    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith({ kind: "beleg_erfassen" });
  });

  it("findet Mieter über IBAN (mit oder ohne Leerzeichen), Darlehensnummern, Zählernummern und Beträge", async () => {
    const onClose = vi.fn();
    const onAction = vi.fn();

    render(<CommandPalette open onClose={onClose} onAction={onAction} />);

    await waitFor(() => {
      expect(screen.getByText("Lindenstraße 14")).toBeTruthy();
    });

    const input = screen.getByRole("combobox");

    // IBAN ohne Leerzeichen -> Vertrag Hannah Weber
    fireEvent.change(input, { target: { value: "DE4450010517" } });
    expect(screen.getByText("Hannah Weber")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAction).toHaveBeenLastCalledWith({
      kind: "open_vertrag",
      vertragId: 100,
    });

    // Zählernummer -> Zähler 77
    fireEvent.change(input, { target: { value: "KW-EG-4410" } });
    expect(screen.getByText("Kaltwasser Küche EG")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAction).toHaveBeenLastCalledWith({
      kind: "open_zaehler",
      zaehlerId: 77,
    });

    // Darlehensnummer -> Darlehen 50
    fireEvent.change(input, { target: { value: "DK-884120" } });
    expect(screen.getByText("Hauptdarlehen Sparkasse")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAction).toHaveBeenLastCalledWith({
      kind: "open_darlehen",
      darlehenId: 50,
    });

    // Buchungsbetrag -> Buchung 901
    fireEvent.change(input, { target: { value: "249,00" } });
    expect(screen.getByText("Sanitär Becker GmbH")).toBeTruthy();
  });

  it("findet eine Straße auch mit ss und macht Teilausfälle kenntlich", async () => {
    vi.mocked(tauriApi.belege_liste).mockRejectedValueOnce(new Error("Fehler"));
    render(<CommandPalette open onClose={vi.fn()} onAction={vi.fn()} />);
    const feld = screen.getByRole("combobox");
    expect(document.activeElement).toBe(feld);
    fireEvent.change(feld, { target: { value: "Lindenstrasse" } });
    expect((await screen.findByRole("alert")).textContent).toContain("Belege");
    expect(screen.getByText("Lindenstraße 14")).toBeTruthy();
    fireEvent.click(screen.getByText("Erneut versuchen"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("schließt bei Escape ohne eine Aktion auszulösen", async () => {
    const onClose = vi.fn();
    const onAction = vi.fn();

    render(<CommandPalette open onClose={onClose} onAction={onAction} />);

    await screen.findByText("Lindenstraße 14");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAction).not.toHaveBeenCalled();
  });
});
