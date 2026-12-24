import { describe, expect, it } from "vitest";
import {
  aussteller_gedaechtnis,
  beispielbestand_laden,
  buchungen_liste,
  einstellungen_laden,
  einstellungen_speichern,
  girocode_erzeugen,
  mietkonto_berechnen,
  objekte_liste,
  sicherung_erstellen,
  vertraege_liste,
} from "./tauri";

describe("tauri.ts Demo-Fallback (Stufe 1)", () => {
  it("lädt Beispielbestand und liefert deterministische Mietkonto- & GiroCode-Daten", async () => {
    const status = await beispielbestand_laden("C:\\Demo\\Enhed");
    expect(status.verbunden).toBe(true);
    expect(status.schema_version).toBe(1);

    const objekte = await objekte_liste();
    expect(objekte.length).toBe(1);

    const vertraege = await vertraege_liste();
    expect(vertraege.length).toBe(2);

    const jahr = new Date().getFullYear();
    const mk = await mietkonto_berechnen(vertraege[0].id, `${jahr}-03-31`);
    // Jan (1030€) + Feb (1030€) + Mrz (1090€) = 3150€ Soll, 3150€ Ist -> Saldo 0
    expect(mk.summe_soll_cent).toBe(315000);
    expect(mk.summe_ist_cent).toBe(315000);
    expect(mk.aktueller_saldo_cent).toBe(0);
    expect(mk.kaution_erhalten_gesamt_cent).toBe(240000);

    // Teilmonat-Vertrag 2 ab YYYY-02-15: Feb hat 28 oder 29 Tage -> Teilmonat erkannt
    const mk2 = await mietkonto_berechnen(vertraege[1].id, `${jahr}-03-31`);
    expect(mk2.monate[0].ist_teilmonat).toBe(true);
    expect(mk2.kaution_buchungen_cent).toBe(60000);

    // Aussteller-Gedächtnis
    const ged = await aussteller_gedaechtnis("Sanitär Becker");
    expect(ged?.kostenart).toBe("instandhaltung");

    // GiroCode für offene Rechnung
    const offene = await buchungen_liste({ zahlungsstatus: "offen" });
    expect(offene.length).toBeGreaterThanOrEqual(1);
    const gc = await girocode_erzeugen(offene[0].id);
    expect(gc.payload).toContain("BCD\n002\n1\nSCT");
    expect(gc.svg).toContain("<svg");

    const sig = await sicherung_erstellen();
    expect(sig.integritaet_ok).toBe(true);

    // Beispielbestand enthält ein Sparkasse-CSV-Profil; Laden & Speichern erhält es
    const einstellungen = await einstellungen_laden();
    expect(einstellungen.csv_profile.length).toBeGreaterThanOrEqual(1);
    const gespeichert = await einstellungen_speichern({ ...einstellungen });
    expect(gespeichert.csv_profile.length).toBe(einstellungen.csv_profile.length);
  });
});
