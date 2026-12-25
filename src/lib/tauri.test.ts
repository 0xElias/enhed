import { describe, expect, it } from "vitest";
import {
  anlage_v_berechnen,
  aussteller_gedaechtnis,
  beispielbestand_laden,
  buchung_als_bezahlt_markieren,
  buchungen_liste,
  einstellungen_laden,
  einstellungen_speichern,
  girocode_erzeugen,
  medien_auflisten,
  medium_aktualisieren,
  medium_hinzufuegen,
  medium_loeschen,
  mietkonto_berechnen,
  objekte_liste,
  sicherung_erstellen,
  vertraege_liste,
} from "./tauri";

describe("tauri.ts Demo-Fallback", () => {
  it("lädt Beispielbestand und liefert deterministische Mietkonto- & GiroCode-Daten", async () => {
    const status = await beispielbestand_laden("C:\\Demo\\Enhed");
    expect(status.verbunden).toBe(true);
    expect(status.schema_version).toBe(2);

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

    // Anlage-V-Auswertung im Demo-Fallback: schließt Kaution & offene Rechnungen aus
    const av = await anlage_v_berechnen(jahr, null);
    expect(av.summe_einnahmen_cent).toBe(382000);
    expect(av.summe_werbungskosten_cent).toBe(98400);
    expect(av.ergebnis_cent).toBe(283600);
    expect(av.summe_lohnanteil_35a_cent).toBe(0);
    expect(av.pruef_hinweise.some((h) => h.kategorie === "offene_buchung")).toBe(true);
    expect(av.pruef_hinweise.some((h) => h.kategorie === "zehn_tage_regel")).toBe(true);

    // Nach Bezahlung einer Handwerkerrechnung fließt sie samt § 35a-Lohnanteil ein
    await buchung_als_bezahlt_markieren(offene[0].id, `${jahr}-04-05`);
    const avNachZahlung = await anlage_v_berechnen(jahr, null);
    expect(avNachZahlung.summe_werbungskosten_cent).toBeGreaterThan(98400);
    expect(avNachZahlung.summe_lohnanteil_35a_cent).toBeGreaterThan(0);

    // Medien-Akte Demo-Fallback: grundriss_original erzwingt fuer_inserat = false & Titelbild exklusiv
    const orig = await medium_hinzufuegen({
      objekt_id: objekte[0].id,
      einheit_id: 10,
      kategorie: "grundriss_original",
      titel: "Alter Bauplan",
      fuer_inserat: true,
      ist_titelbild: true,
      original_dateiname: "plan.png",
      datei_base64: "iVBORw0KGgo=",
    });
    expect(orig.fuer_inserat).toBe(false);
    expect(orig.ist_titelbild).toBe(false);

    const foto = await medium_hinzufuegen({
      objekt_id: objekte[0].id,
      einheit_id: 10,
      kategorie: "foto",
      titel: "Wohnzimmer",
      ist_titelbild: true,
      original_dateiname: "wohnzimmer.jpg",
      datei_base64: "/9j/4AAQ",
    });
    expect(foto.ist_titelbild).toBe(true);

    const listeEinh10 = await medien_auflisten(null, 10, null);
    const titelbilder = listeEinh10.filter((m) => m.ist_titelbild);
    expect(titelbilder.map((m) => m.id)).toEqual([foto.id]);

    const updatedOrig = await medium_aktualisieren(orig.id, {
      titel: "Bauplan 1998",
      kategorie: "grundriss_original",
      fuer_inserat: true,
      ist_titelbild: true,
      sortierung: orig.sortierung,
    });
    expect(updatedOrig.fuer_inserat).toBe(false);
    expect(updatedOrig.titel).toBe("Bauplan 1998");

    await medium_loeschen(orig.id);
    await medium_loeschen(foto.id);
    const nachLoeschen = await medien_auflisten(null, 10, null);
    expect(nachLoeschen.some((m) => m.id === orig.id || m.id === foto.id)).toBe(false);
  });
});
