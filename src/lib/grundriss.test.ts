import { beforeEach, expect, it } from "vitest";
import {
  beispielbestand_laden, bestand_neu_anlegen, datenordner_status, datenordner_waehlen_und_oeffnen,
  grundriss_entwurf_laden, grundriss_entwurf_speichern, grundriss_plan_rendern,
  medien_auflisten, medium_datei_lesen, medium_loeschen,
} from "./tauri";

beforeEach(async () => { await beispielbestand_laden(); });

it("zeigt einen ungeprüften Entwurf ohne Maßstab und bietet drei Stile", async () => {
  const entwurf = (await medien_auflisten(null, 11, null)).find(m => m.kategorie === "grundriss_inserat")!;
  expect(entwurf.fuer_inserat).toBe(false);
  expect((await medium_datei_lesen(entwurf.id)).base64_daten).toMatch(/^iVBOR/);
  const { plan, svg } = (await grundriss_entwurf_laden(entwurf.id))!;
  expect(svg).toContain("nicht maßstabsgetreu");
  expect(svg).not.toContain(" m²");
  expect(await grundriss_plan_rendern({ ...plan, stil: "klassisch" })).not.toBe(svg);
  expect(await grundriss_plan_rendern({ ...plan, stil: "moebliert" })).toContain("Möblierungsbeispiel");
  expect(await grundriss_plan_rendern({ ...plan, massstab_bekannt: true })).toContain("18,86 m²");
});

it("speichert Kopien unabhängig, prüft die Wohnungszuordnung und trennt Bestände", async () => {
  const { plan } = (await grundriss_entwurf_laden(85))!;
  const daten = { plan, objekt_id: 1, einheit_id: 11, titel: "Kopie", png_base64: (await medium_datei_lesen(85)).base64_daten };
  await expect(grundriss_entwurf_speichern({ ...daten, objekt_id: 2 })).rejects.toThrow("Wohnung");
  const a = await grundriss_entwurf_speichern(daten);
  expect(a.fuer_inserat).toBe(false);
  plan.raeume[0].name = "Wohnen & Essen";
  const b = await grundriss_entwurf_speichern({ ...daten, fuer_inserat: true });
  expect(b.fuer_inserat).toBe(true);
  expect((await grundriss_entwurf_laden(a.id))!.plan.raeume[0].name).toBe("Wohnen");
  expect((await grundriss_entwurf_laden(b.id))!.svg).toContain("Wohnen &amp; Essen");
  const { datenordner } = await datenordner_status();
  await bestand_neu_anlegen("Privat");
  await expect(grundriss_entwurf_laden(a.id)).rejects.toThrow();
  await datenordner_waehlen_und_oeffnen(datenordner!);
  expect(await grundriss_entwurf_laden(a.id)).toBeTruthy();
  await medium_loeschen(a.id);
  await expect(grundriss_entwurf_laden(a.id)).rejects.toThrow();
  expect(await grundriss_entwurf_laden(b.id)).toBeTruthy();
});
