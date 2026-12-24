import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MietkontoUebersicht } from "../types/domain";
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
  afterEach(() => {
    cleanup();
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

  it("erzeugt DIN-5008-Briefdruck ohne Browser-Kopfzeilen und ohne doppelten Mitmieter", () => {
    const html = buildBriefPrintHtml({
      absender: {
        name: "Elias Zeiler",
        strasse: "Alpee 7",
        plz_ort: "87656 Germari",
        iban: "DE6743343434343400",
        kontakt: "0107890785",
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
      heuteIso: "2026-12-23",
    });

    expect(html).toContain("size: A4 portrait;");
    expect(html).toContain("margin: 0;");
    expect(html).toContain("DE67 4334 3434 3434 00");
    expect(html).toContain("350,00 €");
    expect(html).not.toContain("Lukas Weber & Lukas Weber");
  });
});
