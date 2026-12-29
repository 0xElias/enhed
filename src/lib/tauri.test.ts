import { describe, expect, it, vi } from "vitest";
import {
  bestand_neu_anlegen,
  datenordner_waehlen_und_oeffnen,
  anlage_v_berechnen,
  anlage_v_koffer_exportieren,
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
  dashboard_daten,
  einheit_personen_alle,
  einheiten_liste,
  einstellungen_laden,
  einstellungen_speichern,
  finanzierungen_uebersicht,
  girocode_erzeugen,
  grundriss_als_inserat_speichern,
  grundriss_plan_rendern,
  inserat_paket_exportieren,
  ki_grundriss_plan_erstellen,
  ki_inseratstext_formulieren,
  medien_auflisten,
  medium_aktualisieren,
  medium_datei_lesen,
  medium_hinzufuegen,
  medium_loeschen,
  mietkonto_berechnen,
  mietkonten_alle_berechnen,
  mietkonditionen_nach_vertrag,
  nk_abrechnung_abschliessen,
  nk_abrechnung_berechnen,
  nk_direktzuordnungen_liste,
  nk_direktzuordnungen_speichern,
  nk_umlageschluessel_liste,
  nk_umlageschluessel_speichern,
  objekte_liste,
  sicherung_erstellen,
  vertraege_liste,
  vertrag_speichern,
  zaehler_liste,
  zaehler_loeschen,
  zaehler_speichern,
  zaehler_verbrauch_uebersicht,
  zaehler_wechseln,
  zaehlerstand_loeschen,
  zaehlerstand_speichern,
  zaehlerstaende_liste,
  zaehlerstaende_stapel_speichern,
  bankumsaetze_mit_vorschlaegen,
  bankumsatz_mit_offener_buchung_abgleichen,
  belege_liste,
  buchung_loeschen,
  objekt_loeschen,
} from "./tauri";
import { getHeuteIso } from "./format";
import { ermittleAuslaufendeVertraege } from "./vertragsStatus";

describe("tauri.ts Demo-Fallback", () => {
  it("legt bei ungültiger erster Miete keinen Vertrag an und verknüpft gültige Mieten", async () => {
    await beispielbestand_laden("C:\\Demo\\Enhed");
    const vorher = await vertraege_liste();
    const input = {
      einheit_id: (await einheiten_liste()).find(e => e.nutzungsart === "leerstand")!.id,
      mietername: "Beate", mitmieter: null, kontaktdaten: null, mieter_iban: null,
      vertragsbeginn: "2025-01-01", vertragsende: null, kaution_soll_cent: 0,
      mietkonto_ab: "2025-01-01", startsaldo_cent: 0, kaution_erhalten_cent: 0,
    };
    const miete = { gueltig_ab: "2025-01-01", kaltmiete_cent: 50000, nk_vorauszahlung_cent: 8000 };
    await expect(vertrag_speichern(null, {
      ...input, erste_miete: { ...miete, kaltmiete_cent: -1 },
    })).rejects.toThrow();
    expect(await vertraege_liste()).toEqual(vorher);
    const vertrag = await vertrag_speichern(null, { ...input, erste_miete: miete });
    expect(vertrag).not.toHaveProperty("erste_miete");
    expect((await mietkonditionen_nach_vertrag())[vertrag.id]).toEqual([
      expect.objectContaining({ ...miete, vertrag_id: vertrag.id }),
    ]);
  });

  it.each([4, 12])("führt Mieten bis zum ersten Tag von Monat %i ohne doppelte Aprilmiete fort", async (monat) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, monat - 1, 1, 12));
      await beispielbestand_laden("C:\\Demo\\Enhed");
      const konten = await mietkonten_alle_berechnen(getHeuteIso());
      const salden = konten.map((k) => k.aktueller_saldo_cent).sort((a, b) => a - b);
      expect(salden).toEqual([-109000, -53500, 0, 0, 0, 5000]);
      const mieten = (await buchungen_liste()).filter((b) =>
        b.buchungsart === "miete_ist" && b.zahlungsdatum && b.zahlungsdatum >= "2026-04-01",
      );
      expect(mieten).toHaveLength((monat - 3) * 6 - 1);
      expect(mieten.every((b) => b.zahlungsdatum! <= getHeuteIso())).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hält eigene Daten und Beispielwohnungen beim Ordnerwechsel getrennt", async () => {
    const eigen = await bestand_neu_anlegen("Privat");
    const privat = await einstellungen_speichern({
      ...await einstellungen_laden(), stichtag_standard: "2020-03-01", csv_profile: [],
    });
    const demo = await beispielbestand_laden();
    expect(demo.datenordner).not.toBe(eigen.datenordner);
    expect(await objekte_liste()).toHaveLength(4);
    await datenordner_waehlen_und_oeffnen(eigen.datenordner!);
    expect(await einstellungen_laden()).toMatchObject({
      stichtag_standard: privat.stichtag_standard, csv_profile: [],
    });
    expect(await objekte_liste()).toHaveLength(0);
    await datenordner_waehlen_und_oeffnen(demo.datenordner!);
    expect((await einstellungen_laden()).csv_profile).not.toHaveLength(0);
    expect(await objekte_liste()).toHaveLength(4);
  });

  it("lädt Beispielbestand und liefert deterministische Mietkonto- & GiroCode-Daten", async () => {
    const status = await beispielbestand_laden("C:\\Demo\\Enhed");
    expect(status.verbunden).toBe(true);
    expect(status.schema_version).toBe(4);

    const objekte = await objekte_liste();
    expect(objekte.length).toBe(4);
    expect(objekte.map((o) => o.bezeichnung)).toEqual([
      "Lindenstraße 14",
      "Sonnenhang 5",
      "Musterweg 12",
      "Gartenweg 8",
    ]);
    expect(objekte[0].energieausweis_typ).toBe("bedarf");
    expect(objekte[0].energiekennwert).toBe(112);
    expect(objekte[2].heizungsart).toBe("Wärmepumpe");

    const einheiten = await einheiten_liste();
    expect(einheiten.length).toBe(8);
    expect(
      einheiten.some(
        (e) =>
          e.objekt_id === objekte[2].id &&
          e.bezeichnung === "DG – Studio" &&
          e.nutzungsart === "leerstand" &&
          e.wohnflaeche_hundertstel === 4200,
      ),
    ).toBe(true);

    const vertraege = await vertraege_liste();
    expect(vertraege.length).toBe(6);

    const auslaufend = ermittleAuslaufendeVertraege(
      vertraege,
      einheiten,
      objekte,
      getHeuteIso(),
    );
    expect(
      auslaufend.some(
        (a) =>
          a.objekt.bezeichnung === "Sonnenhang 5" &&
          a.status === "nachmieter_gesucht" &&
          a.restTage >= 40 &&
          a.restTage <= 50,
      ),
    ).toBe(true);

    const jahr = new Date().getFullYear();
    const mk = await mietkonto_berechnen(vertraege[0].id, `${jahr}-03-31`);
    // Jan (1030€) + Feb (1030€) + Mrz (1090€) = 3150€ Soll, 3150€ Ist -> Saldo 0
    const alle = await mietkonten_alle_berechnen(jahr + "-03-31");
    expect(alle).toHaveLength(vertraege.length);
    expect(alle.find(k => k.vertrag.id === mk.vertrag.id)).toEqual(mk);
    const konditionen = await mietkonditionen_nach_vertrag();
    expect(konditionen[mk.vertrag.id].length).toBeGreaterThan(1);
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

    // Beispielbestand enthält ein Sparkasse-CSV-Profil; Laden & Speichern erhält es inkl. Rücklagen-Defaults
    const einstellungen = await einstellungen_laden();
    expect(einstellungen.csv_profile.length).toBeGreaterThanOrEqual(1);
    expect(einstellungen.instandhaltung_ruecklage_aktiv).toBe(false);
    expect(einstellungen.instandhaltung_satz_cent_pro_qm).toBe(1000);
    const gespeichert = await einstellungen_speichern({ ...einstellungen });
    expect(gespeichert.csv_profile.length).toBe(einstellungen.csv_profile.length);
    expect(gespeichert.instandhaltung_ruecklage_aktiv).toBe(false);
    expect(gespeichert.instandhaltung_satz_cent_pro_qm).toBe(1000);

    // Anlage-V-Auswertung im Demo-Fallback: schließt Kaution & offene Rechnungen aus
    const av = await anlage_v_berechnen(jahr, null);
    // Ab April 6.690 € pro Monat, ohne Webers offene Aprilmiete, mit 200 € Teilrückstand und 50 € Guthaben.
    const monateAbApril = Math.max(0, new Date().getMonth() - 2);
    const weitereMieten = monateAbApril ? 669000 * monateAbApril - 109000 - 20000 + 5000 : 0;
    expect(av.summe_einnahmen_cent).toBe(1861000 + weitereMieten);
    expect(av.summe_werbungskosten_cent).toBe(896400);
    expect(av.ergebnis_cent).toBe(964600 + weitereMieten);
    expect(av.summe_lohnanteil_35a_cent).toBe(0);
    expect(av.pruef_hinweise.some((h) => h.kategorie === "offene_buchung")).toBe(true);
    expect(av.pruef_hinweise.some((h) => h.kategorie === "zehn_tage_regel")).toBe(true);
    expect(
      av.pruef_hinweise.some(
        (h) =>
          h.kategorie === "vorjahr_fehlend" &&
          h.objekt_id === objekte[2].id &&
          h.titel.includes("Gebäude- & Haftpflichtversicherung"),
      ),
    ).toBe(true);
    expect(
      av.pruef_hinweise.some(
        (h) =>
          h.kategorie === "vorjahr_unvollstaendig" &&
          h.objekt_id === objekte[2].id &&
          h.titel.includes("Grundsteuer") &&
          h.titel.includes("2 von 4"),
      ),
    ).toBe(true);

    // Nach Bezahlung einer Handwerkerrechnung fließt sie samt § 35a-Lohnanteil ein
    await buchung_als_bezahlt_markieren(offene[0].id, `${jahr}-04-05`);
    const avNachZahlung = await anlage_v_berechnen(jahr, null);
    expect(avNachZahlung.summe_werbungskosten_cent).toBe(921300);
    expect(avNachZahlung.summe_lohnanteil_35a_cent).toBe(18500);

    // Vorgeseedete Medien & Grundrisse prüfen
    const seedMedien = await medien_auflisten(null, null, null);
    const seedGrundrissOrig = seedMedien.find(
      (m) => m.kategorie === "grundriss_original",
    );
    const seedFoto = seedMedien.find(
      (m) => m.kategorie === "foto" && m.ist_titelbild,
    );
    expect(seedGrundrissOrig).toBeDefined();
    expect(seedGrundrissOrig!.fuer_inserat).toBe(false);
    expect(seedFoto).toBeDefined();
    expect(seedFoto!.fuer_inserat).toBe(true);
    const origInhalt = await medium_datei_lesen(seedGrundrissOrig!.id);
    expect(origInhalt.base64_daten.length).toBeGreaterThan(20);
    const fotoInhalt = await medium_datei_lesen(seedFoto!.id);
    expect(fotoInhalt.base64_daten.length).toBeGreaterThan(20);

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
    const mediaFuerExport = [
      ...(await medien_auflisten(objekte[0].id, 10, null)),
      ...(await medien_auflisten(objekte[0].id, null, null)).filter(
        (m) => m.einheit_id === null,
      ),
    ];
    const sortierteIds = [...mediaFuerExport]
      .sort((a, b) => (a.ist_titelbild ? -1 : b.ist_titelbild ? 1 : a.id - b.id))
      .map((m) => m.id);
    const inseratText = await ki_inseratstext_formulieren(
      "EG – Eigennutzung\n85,00 m² · 3,5 Zimmer",
    );
    expect(inseratText).toContain("EG – Eigennutzung");

    const paket = await inserat_paket_exportieren({
      einheit_id: 10,
      ziel_ordner: "C:\\Temp\\Export",
      inseratstext: inseratText,
      medien_ids: sortierteIds,
    });
    expect(paket.export_ordner).toContain("lindenstrasse-14_eg-eigennutzung_Inserat");
    expect(paket.exportierte_medien.some((p) => p.includes("01_titelbild.jpg"))).toBe(true);
    expect(paket.uebersprungene_medien).toBe(1);
    await medium_loeschen(titelFoto.id);
    await medium_loeschen(origGesperrt.id);

    // Phase 2: Finanzierungen & Darlehen Demo-Fallback (4 Beispiel-Darlehen)
    const darlehenListe = await darlehen_liste();
    expect(darlehenListe.length).toBe(4);
    expect(darlehenListe[0].ursprungsbetrag_cent).toBe(32_000_000);
    expect(darlehenListe[0].staende.length).toBeGreaterThanOrEqual(1);
    expect(darlehenListe[1].zinsbindung_ende).toBe("2027-07-31");
    expect(darlehenListe[2].zinssatz_bp).toBe(125);
    expect(darlehenListe[2].rate_cent).toBe(28_438);
    expect(darlehenListe[3].status).toBe("abgeloest");
    expect(darlehenListe[3].restschuld_stichtag_cent).toBe(0);
    expect(darlehenListe[3].zinsbindung_ende).toBeNull();

    const uebersicht = await finanzierungen_uebersicht(`${jahr}-06-01`, null);
    expect(uebersicht.gesamt_restschuld_cent).toBeGreaterThan(0);
    expect(uebersicht.gesamt_restschuld_cent).toBeLessThan(49_100_000);
    expect(uebersicht.naechste_zinsbindung).toBe("2027-07-31");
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
    const zAlle = await zaehler_liste(null);
    expect(zAlle.length).toBe(9);
    const zListe = await zaehler_liste(objekte[0].id);
    expect(zListe.length).toBe(4);
    const verbrauch = await zaehler_verbrauch_uebersicht(objekte[0].id, jahr);
    expect(verbrauch.zeilen.length).toBe(4);
    expect(verbrauch.zeilen[0].verbrauch_aktuell_tausendstel).toBe(16500);
    expect(verbrauch.zeilen[0].verbrauch_vorjahr_tausendstel).toBe(58000);
    const verbrauchAlle = await zaehler_verbrauch_uebersicht(null, jahr);
    expect(
      verbrauchAlle.zeilen.every(
        (z) =>
          (z.verbrauch_aktuell_tausendstel ?? 0) > 0 &&
          (z.verbrauch_vorjahr_tausendstel ?? 0) > 0,
      ),
    ).toBe(true);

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

    // NK-Abrechnungsstatus aus Beispielbestand + Vorjahres-Vollständigkeitsprüfung
    const nkLindenVj = await nk_abrechnung_berechnen(
      objekte[0].id,
      `${jahr - 1}-01-01`,
      `${jahr - 1}-12-31`,
    );
    expect(nkLindenVj.status.status).toBe("abgeschlossen");

    const nkSonnenhangVj = await nk_abrechnung_berechnen(
      objekte[1].id,
      `${jahr - 1}-01-01`,
      `${jahr - 1}-12-31`,
    );
    expect(nkSonnenhangVj.status.status).toBe("entwurf");

    const nkMusterweg = await nk_abrechnung_berechnen(
      objekte[2].id,
      `${jahr}-01-01`,
      `${jahr}-12-31`,
    );
    expect(
      nkMusterweg.pruef_hinweise.some((h) =>
        h.titel.includes("Gebäude- & Haftpflichtversicherung fehlt"),
      ),
    ).toBe(true);
    expect(
      nkMusterweg.pruef_hinweise.some((h) =>
        h.titel.includes("Grundsteuer unvollständig (2 von 4)"),
      ),
    ).toBe(true);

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

    // Dashboard-Aggregation (Workstream 2)
    const dash = await dashboard_daten("2026-12-25");
    expect(dash.aktuelles_jahr).toBe(2026);
    expect(dash.monats_entwicklung_12m.length).toBe(12);
    expect(dash.jahres_entwicklung.some((p) => p.jahr === jahr)).toBe(true);
    expect(dash.objekt_ertraege.length).toBe(objekte.length);
    expect(dash.instandhaltung_puffer_jahr_cent).toBeGreaterThan(0);
    expect(dash.finanzierungen.anzahl_aktiv).toBe(3);
    expect(
      dash.finanzierungen.auslaufende_zinsbindungen.some(
        (z) => z.datum === "2027-07-31" && z.monate_verbleibend <= 12,
      ),
    ).toBe(true);
    expect(dash.abschluss_status.steuer_jahr).toBe(2026);
    expect(dash.abschluss_status.nk_vorjahr).toBe(2025);
    expect(dash.abschluss_status.nk_vorjahr_gesamt_objekte).toBe(4);
    expect(dash.abschluss_status.nk_vorjahr_offen_anzahl).toBe(
      jahr === 2026 ? 3 : 4,
    );
    expect(dash.freier_cashflow_monat_cent).toBe(
      dash.soll_kaltmiete_monat_cent - dash.finanzierungen.monatliche_rate_cent,
    );
    expect(dash.instandhaltung_satz_cent_pro_qm).toBe(1000);

    // Rücklagen-Konfiguration speichern, Validierung prüfen & Dashboard-Puffer nachführen
    const aktuelleEinst = await einstellungen_laden();
    await expect(
      einstellungen_speichern({
        ...aktuelleEinst,
        instandhaltung_satz_cent_pro_qm: -50,
      }),
    ).rejects.toThrow();

    const aktualisierteEinst = await einstellungen_speichern({
      ...aktuelleEinst,
      instandhaltung_ruecklage_aktiv: true,
      instandhaltung_satz_cent_pro_qm: 1250,
    });
    expect(aktualisierteEinst.instandhaltung_ruecklage_aktiv).toBe(true);
    expect(aktualisierteEinst.instandhaltung_satz_cent_pro_qm).toBe(1250);

    const dashMitSatz = await dashboard_daten("2026-12-25");
    expect(dashMitSatz.instandhaltung_satz_cent_pro_qm).toBe(1250);
    expect(dashMitSatz.instandhaltung_puffer_jahr_cent).toBe(
      Math.trunc((dashMitSatz.gesamt_flaeche_hundertstel_qm * 1250 + 50) / 100),
    );
    await einstellungen_speichern({
      ...aktualisierteEinst,
      instandhaltung_ruecklage_aktiv: false,
      instandhaltung_satz_cent_pro_qm: 1000,
    });

    // Steuerberater-Koffer & Grundriss-Baustein-Engine (Workstreams 1 & 3)
    const koffer = await anlage_v_koffer_exportieren(jahr, objekte[0].id);
    expect(koffer).not.toBeNull();
    expect(koffer!.ziel_pfad).toContain(String(jahr));

    const grRes = await ki_grundriss_plan_erstellen({
      medium_id: 1,
      einheit_name: "EG links (3-Zimmer)",
      flaeche_qm_text: "64,50 m²",
    });
    expect(grRes.plan.raeume.length).toBeGreaterThan(0);
    expect(grRes.svg).toContain("<svg");

    const reSvg = await grundriss_plan_rendern(grRes.plan);
    expect(reSvg).toContain("<svg");

    const gespeicherterGrundriss = await grundriss_als_inserat_speichern({
      objekt_id: objekte[0].id,
      einheit_id: null,
      titel: "EG links Vektor-Grundriss",
      png_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    });
    expect(gespeicherterGrundriss.kategorie).toBe("grundriss_inserat");
    expect(gespeicherterGrundriss.fuer_inserat).toBe(true);
  });

  it("liefert valides Demo-PDF #82, einheit_personen_alle und FK-Kaskaden im Demo-Store", async () => {
    await beispielbestand_laden("C:\\Demo\\Kaskade");

    // 1. Demo-PDF #82 ist ein valides PDF mit xref und %%EOF
    const pdfInhalt = await medium_datei_lesen(82);
    const pdfText = atob(pdfInhalt.base64_daten);
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("xref");
    expect(pdfText).toContain("%%EOF");

    // 2. einheit_personen_alle liefert alle Einträge sortiert
    const allePersonen = await einheit_personen_alle();
    expect(allePersonen.length).toBeGreaterThanOrEqual(8);

    // 3. Offene Ausgabe (#75) mit Bankumsatz (#61) abgleichen, danach Objekt 1 löschen
    await bankumsatz_mit_offener_buchung_abgleichen(61, 75);
    expect(
      (await bankumsaetze_mit_vorschlaegen("offen")).some((u) => u.bankumsatz.id === 61),
    ).toBe(false);

    await objekt_loeschen(1);

    // Verwaiste Bankumsatz-Referenz wieder auf 'offen', verwaiste Belege entfernt, Kind-Tabellen bereinigt
    expect((await objekte_liste()).some((o) => o.id === 1)).toBe(false);
    expect((await einheiten_liste()).some((e) => e.objekt_id === 1)).toBe(false);
    expect((await buchungen_liste()).some((b) => b.objekt_id === 1)).toBe(false);
    expect(
      (await bankumsaetze_mit_vorschlaegen("offen")).some((u) => u.bankumsatz.id === 61),
    ).toBe(true);
    expect((await belege_liste()).some((bel) => bel.id === 50)).toBe(false);

    // 4. Read-Cache wird bei buchung_loeschen sauber invalidiert
    const buchungenVorher = await buchungen_liste();
    const zielBuchung = buchungenVorher[0];
    await buchung_loeschen(zielBuchung.id);
    expect((await buchungen_liste()).some((b) => b.id === zielBuchung.id)).toBe(false);
  });
});
