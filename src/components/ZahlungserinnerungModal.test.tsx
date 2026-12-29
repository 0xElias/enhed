import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MietkontoUebersicht } from "../types/domain";
import * as tauriApi from "../lib/tauri";
import {
  ZahlungserinnerungModal,
  buildBriefPrintHtml,
} from "./ZahlungserinnerungModal";

const mockKonto: MietkontoUebersicht = {
  vertrag: {
    id: 1,
    einheit_id: 2,
    mietername: "Lukas Hartmann",
    mitmieter: null,
    kontaktdaten: "lukas@beispiel.de",
    mieter_iban: "DE12500105170648489890",
    vertragsbeginn: "2025-11-15",
    vertragsende: null,
    kaution_soll_cent: 150000,
    mietkonto_ab: "2026-01-01",
    startsaldo_cent: -15000,
    kaution_erhalten_cent: 100000,
  },
  einheit_bezeichnung: "DG rechts",
  objekt_bezeichnung: "Lindenstraße 14",
  mietkonto_ab: "2026-01-01",
  bis_datum: "2026-12-23",
  startsaldo_cent: -15000,
  summe_soll_cent: 912000,
  summe_ist_cent: 877000,
  aktueller_saldo_cent: -35000,
  monate: [],
  kaution_soll_cent: 150000,
  kaution_vor_stichtag_cent: 100000,
  kaution_buchungen_cent: 25000,
  kaution_erhalten_gesamt_cent: 125000,
  kaution_offen_cent: 25000,
  nk_vorjahr_buchungen: [],
};

describe("ZahlungserinnerungModal", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("befüllt E-Mail, Betrag und wechselt sauber zwischen Erinnerung und Mahnung", () => {
    const onClose = vi.fn();
    render(
      <ZahlungserinnerungModal
        open
        mietkonto={mockKonto}
        onClose={onClose}
      />,
    );

    const emailInput = screen.getByPlaceholderText(
      "mieter@beispiel.de",
    ) as HTMLInputElement;
    expect(emailInput.value).toBe("lukas@beispiel.de");
    expect(screen.getByText("350,00 €")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("radio", { name: "Formelle Mahnung (Post / Nachweis)" }),
    );
    const textarea = document.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.value).toContain("Sehr geehrte(r) Lukas Hartmann");
    expect(textarea.value).toContain("rechtliche Schritte");
  });

  it("erzeugt sachlichen DIN-5008-Briefdruck ohne KI-Klammer-Artefakte", () => {
    const html = buildBriefPrintHtml({
      absender: {
        name: "Erika Musterfrau",
        strasse: "Musterweg 12",
        plz_ort: "12345 Musterstadt",
        iban: "DE89370400440532013000",
        kontakt: "030 23125000",
      },
      mietkonto: {
        ...mockKonto,
        vertrag: {
          ...mockKonto.vertrag,
          mietername: "Hannah & Lukas Weber",
          mitmieter: "Lukas Weber",
        },
      },
      betreff: "Zahlungserinnerung Miete",
      nachricht: "Hallo Hannah & Lukas Weber,\n\nbitte überweisen Sie den offenen Betrag.",
      fristIso: "2027-01-02",
      heuteIso: "2026-12-28",
    });

    expect(html).toContain("Stand Mietkonto: 23.12.2026");
    expect(html).toContain("28.12.2026");
    expect(html).toContain("size: A4 portrait;");
    expect(html).toContain("margin: 0;");
    expect(html).toContain("DE89 3704 0044 0532 0130 00");
    expect(html).toContain("350,00 €");
    expect(html).not.toContain("Lukas Weber & Lukas Weber");
    expect(html).not.toContain("payment-box");
    expect(html).not.toContain("border-left");
  });

  it("wechselt in die In-App-Briefvorschau und öffnet Google Mail per Auswahl", async () => {
    const externSpy = vi
      .spyOn(tauriApi, "extern_oeffnen")
      .mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <ZahlungserinnerungModal
        open
        mietkonto={mockKonto}
        onClose={onClose}
      />,
    );

    const clientSelect = screen.getByLabelText(
      "E-Mail-Programm wählen",
    ) as HTMLSelectElement;
    fireEvent.change(clientSelect, { target: { value: "gmail" } });
    fireEvent.click(screen.getByRole("button", { name: "In Google Mail öffnen" }));

    await waitFor(() => {
      expect(externSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Geöffnet")).toBeTruthy();
    });
    expect(externSpy.mock.calls[0][0]).toContain(
      "https://mail.google.com/mail/?view=cm&fs=1",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Briefvorschau / Drucken" }),
    );
    expect(screen.getByTitle("DIN-5008-Briefvorschau")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Jetzt drucken / als PDF speichern" }),
    ).toBeTruthy();
  });
});
