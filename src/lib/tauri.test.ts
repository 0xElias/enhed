import { describe, expect, it } from "vitest";
import {
  anlage_v_berechnen,
  aussteller_gedaechtnis,
  beispielbestand_laden,
  buchung_als_bezahlt_markieren,
  buchungen_liste,
  darlehen_berechnen,
  darlehen_liste,
  darlehen_loeschen,
  darlehen_speichern,
  darlehen_stand_loeschen,
  darlehen_stand_speichern,
  einstellungen_laden,
  einstellungen_speichern,
  finanzierungen_uebersicht,
  girocode_erzeugen,
  inserat_paket_exportieren,
  ki_inseratstext_formulieren,
  medien_auflisten,
  medium_aktualisieren,
  medium_hinzufuegen,
  medium_loeschen,
  mietkonto_berechnen,
  nk_abrechnung_abschliessen,
  nk_abrechnung_berechnen,
  nk_direktzuordnungen_liste,
  nk_direktzuordnungen_speichern,
  nk_umlageschluessel_liste,
  nk_umlageschluessel_speichern,
  objekte_liste,
  sicherung_erstellen,
  vertraege_liste,
  zaehler_liste,
  zaehler_loeschen,
  zaehler_speichern,
  zaehler_verbrauch_uebersicht,
  zaehler_wechseln,
  zaehlerstand_loeschen,
  zaehlerstand_speichern,
  zaehlerstaende_liste,
  zaehlerstaende_stapel_speichern,
} from "./tauri";

describe("tauri.ts Demo-Fallback", () => {
  it("lädt Beispielbestand und liefert deterministische Mietkonto- & GiroCode-Daten", async () => {
    const status = await beispielbestand_laden("C:\\Demo\\Enhed");
    expect(status.verbunden).toBe(true);
    expect(status.schema_version).toBe(4);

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

    // Phase 1C: KI-Inseratstext & Inserats-Paket-Export im Demo-Fallback
    const titelFoto = await medium_hinzufuegen({
      objekt_id: objekte[0].id,
      einheit_id: 10,
      kategorie: "foto",
      titel: "Küche",
      ist_titelbild: true,
      original_dateiname: "kueche.jpg",
      datei_base64: "/9j/4AAQ",
    });
    const origGesperrt = await medium_hinzufuegen({
      objekt_id: objekte[0].id,
      einheit_id: 10,
      kategorie: "grundriss_original",
      titel: "Interner Plan",
      fuer_inserat: true,
      original_dateiname: "intern.png",
      datei_base64: "iVBORw0KGgo=",
    });
    const mediaVorher = await medien_auflisten(objekte[0].id, null, null);
    const sortierteIds = [...mediaVorher]
      .sort((a, b) => (a.ist_titelbild ? -1 : b.ist_titelbild ? 1 : a.id - b.id))
      .map((m) => m.id);
    const inseratText = await ki_inseratstext_formulieren(
      "EG links\n74,50 m² · 3 Zimmer",
    );
    expect(inseratText).toContain("EG links");

    const paket = await inserat_paket_exportieren({
      einheit_id: 10,
      ziel_ordner: "C:\\Temp\\Export",
      inseratstext: inseratText,
      medien_ids: sortierteIds,
    });
    expect(paket.export_ordner).toContain("lindenstrasse-14_eg-links-3-zimmer_Inserat");
    expect(paket.exportierte_medien.some((p) => p.includes("01_titelbild.jpg"))).toBe(true);
    expect(paket.uebersprungene_medien).toBe(1);
    await medium_loeschen(titelFoto.id);
    await medium_loeschen(origGesperrt.id);

    // Phase 2: Finanzierungen & Darlehen Demo-Fallback
    const darlehenListe = await darlehen_liste();
    expect(darlehenListe.length).toBe(1);
    const uebersicht = await finanzierungen_uebersicht(`${jahr}-06-01`, null);
    expect(uebersicht.gesamt_restschuld_cent).toBeGreaterThan(0);
    expect(uebersicht.gesamt_restschuld_cent).toBeLessThan(19200000);
    expect(uebersicht.verlauf.length).toBe(11);

    const neuDarlehen = await darlehen_speichern(null, {
      bezeichnung: "KFW-Darlehen",
      bank: "KfW",
      darlehensnummer: "9911",
      typ: "annuitaet",
      ursprungsbetrag_cent: 5000000,
      zinssatz_bp: 250,
      rate_cent: 30000,
      zahlungsrhythmus: "monatlich",
      stichtag: `${jahr}-01-01`,
      restschuld_stichtag_cent: 5000000,
      zinsbindung_ende: `${jahr + 5}-12-31`,
      sondertilgung_jahr_cent: 0,
      verwendungszweck: "Dämmung",
      status: "aktiv",
      notizen: null,
      objekte: [{ objekt_id: objekte[0].id, anteil_prozent: 100 }],
    });
    const stand = await darlehen_stand_speichern({
      darlehen_id: neuDarlehen.id,
      stichtag: `${jahr}-12-31`,
      restschuld_cent: 4760000,
      zinsen_jahr_cent: 122000,
      tilgung_jahr_cent: 240000,
      notiz: "Bestätigt",
    });
    const avZins = await anlage_v_berechnen(jahr, null);
    expect(avZins.pruef_hinweise.some((h) => h.kategorie === "zinsabgleich")).toBe(true);

    const calc = await darlehen_berechnen(neuDarlehen.id, `${jahr}-12-31`);
    expect(calc.basis_restschuld_cent).toBe(4760000);
    await darlehen_stand_loeschen(stand.id);
    await darlehen_loeschen(neuDarlehen.id);

    // Phase 3: Zähler & Verbräuche Demo-Fallback
    const zListe = await zaehler_liste(objekte[0].id);
    expect(zListe.length).toBe(3);
    const verbrauch = await zaehler_verbrauch_uebersicht(objekte[0].id, jahr);
    expect(verbrauch.zeilen.length).toBe(3);
    expect(verbrauch.zeilen[0].verbrauch_aktuell_tausendstel).toBe(16500);
    expect(verbrauch.zeilen[0].verbrauch_vorjahr_tausendstel).toBe(58000);

    const rueck = await zaehlerstand_speichern({
      zaehler_id: zListe[0].id,
      datum: `${jahr}-04-01`,
      stand_tausendstel: 150000,
      anlass: "zwischenstand",
      notiz: "Tippfehler-Test",
    });
    expect(rueck.warnung_ruecklaeufig).not.toBeNull();
    await zaehlerstand_loeschen(rueck.stand.id);

    const stapel = await zaehlerstaende_stapel_speichern({
      objekt_id: objekte[0].id,
      datum: `${jahr}-06-30`,
      anlass: "zwischenstand",
      eintraege: [
        { zaehler_id: zListe[0].id, stand_tausendstel: 205000, notiz: null },
      ],
    });
    expect(stapel.gespeichert).toBe(1);

    const wechsel = await zaehler_wechseln({
      alter_zaehler_id: zListe[2].id,
      wechsel_datum: `${jahr}-05-01`,
      endstand_alt_tausendstel: 2050000,
      neue_zaehlernummer: "ST-ALLG-200",
      neue_bezeichnung: "Allgemeinstrom Neu",
      neue_eichfrist_bis: `${jahr + 8}-12-31`,
      anfangsstand_neu_tausendstel: 0,
      notiz: "Turnuswechsel",
    });
    expect(wechsel.alter_zaehler.aktiv).toBe(false);
    expect(wechsel.alter_zaehler.ersetzt_durch_id).toBe(wechsel.neuer_zaehler.id);

    const neuZaehler = await zaehler_speichern(null, {
      objekt_id: objekte[0].id,
      einheit_id: 12,
      art: "gas",
      zaehlernummer: "GAS-DG-9",
      bezeichnung: "Gas DG",
      einheit_label: "kWh",
      eichfrist_bis: null,
      aktiv: true,
    });
    const hist = await zaehlerstaende_liste(wechsel.neuer_zaehler.id);
    expect(hist.length).toBe(1);
    await zaehler_loeschen(neuZaehler.id);

    // Phase 4: Nebenkostenabrechnung Demo-Fallback
    const schluessel = await nk_umlageschluessel_liste(objekte[0].id);
    expect(schluessel.length).toBe(12);
    const gespeichertSchluessel = await nk_umlageschluessel_speichern(
      objekte[0].id,
      [
        {
          objekt_id: objekte[0].id,
          kostenart: "sonstige_betriebskosten",
          schluessel: "direkt",
          zaehler_art: null,
        },
      ],
    );
    expect(
      gespeichertSchluessel.find(
        (s) => s.kostenart === "sonstige_betriebskosten",
      )?.schluessel,
    ).toBe("direkt");

    await nk_direktzuordnungen_speichern(
      objekte[0].id,
      `${jahr}-01-01`,
      `${jahr}-12-31`,
      [
        {
          objekt_id: objekte[0].id,
          zeitraum_von: `${jahr}-01-01`,
          zeitraum_bis: `${jahr}-12-31`,
          kostenart: "sonstige_betriebskosten",
          einheit_id: 10,
          betrag_cent: 5000,
          notiz: "Messdienst",
        },
      ],
    );
    const direktListe = await nk_direktzuordnungen_liste(
      objekte[0].id,
      `${jahr}-01-01`,
      `${jahr}-12-31`,
    );
    expect(direktListe.length).toBe(1);

    const nkErg = await nk_abrechnung_berechnen(
      objekte[0].id,
      `${jahr}-01-01`,
      `${jahr}-12-31`,
    );
    // Gesamt = Mieter + Vermieteranteil exakt auf den Cent (inkl. Eigennutzung/Leerstand)
    expect(
      nkErg.summe_umlagefaehig_mieter_cent +
        nkErg.summe_vermieter_anteil_cent,
    ).toBe(nkErg.gesamt_objektkosten_cent);
    expect(nkErg.mieter_abrechnungen.length).toBe(2);

    const abschl1 = await nk_abrechnung_abschliessen(
      objekte[0].id,
      `${jahr}-01-01`,
      `${jahr}-12-31`,
    );
    expect(abschl1.abrechnung_status.status).toBe("abgeschlossen");
    const abschl2 = await nk_abrechnung_abschliessen(
      objekte[0].id,
      `${jahr}-01-01`,
      `${jahr}-12-31`,
    );
    expect(abschl2.erzeugte_buchungen).toBe(0);
  });
});
