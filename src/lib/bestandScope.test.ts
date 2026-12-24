import { beforeEach, describe, expect, it } from "vitest";
import {
  getAktiverBestandPfad,
  readScopedStorage,
  setAktiverBestandPfad,
  writeScopedStorage,
} from "./bestandScope";

describe("bestandScope", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setAktiverBestandPfad(null);
  });

  it("trennt gespeicherte Werte sauber nach Bestand und migriert Legacy-Schlüssel genau einmal", () => {
    window.localStorage.setItem("enhed.absender", '{"name":"Alt"}');

    setAktiverBestandPfad("C:\\Users\\Test\\Bestand-A\\");
    expect(getAktiverBestandPfad()).toBe("c:\\users\\test\\bestand-a");

    // Erste Leseaktion migriert Legacy-Wert nach Bestand A und entfernt Legacy-Key
    expect(readScopedStorage("enhed.absender")).toBe('{"name":"Alt"}');
    expect(window.localStorage.getItem("enhed.absender")).toBeNull();

    // Zweiter Bestand startet sauber leer und überschreibt Bestand A nicht
    setAktiverBestandPfad("C:\\Users\\Test\\Bestand-B");
    expect(readScopedStorage("enhed.absender")).toBeNull();

    writeScopedStorage("enhed.absender", '{"name":"Neu B"}');
    expect(readScopedStorage("enhed.absender")).toBe('{"name":"Neu B"}');

    setAktiverBestandPfad("c:\\users\\test\\bestand-a");
    expect(readScopedStorage("enhed.absender")).toBe('{"name":"Alt"}');
  });
});
