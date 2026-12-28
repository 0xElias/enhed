import type {
  BankumsatzMitVorschlag,
  Einheit,
  Mietkondition,
  Objekt,
  Vertrag,
  ZuordnungsVorschlag,
} from "../types/domain";
import { getAktuelleMietkondition } from "./belegung";
import { readScopedStorage, writeScopedStorage } from "./bestandScope";

export type BankKontoScope =
  | { typ: "alle" }
  | { typ: "objekt"; objektId: number }
  | { typ: "einheit"; objektId: number; einheitId: number };

export const CSV_PROFIL_SCOPES_STORAGE_KEY = "enhed.csv_profil_scopes";
export const AUTO_ABGLEICH_STORAGE_KEY = "enhed.bank_auto_abgleich";

const KAUTION_NK_REGEX = /kaution|nebenkosten|nk[-\s]?abrechnung|abrechnung/i;
const NAME_PART_SPLIT_REGEX = /[,&+/]|\bund\b/i;
const WHITESPACE_SPLIT_REGEX = /\s+/;
const NON_NAME_LETTER_REGEX = /[^a-zA-ZäöüÄÖÜß-]/g;

export function defaultScope(): BankKontoScope {
  return { typ: "alle" };
}

export function loadAllProfilScopes(): Record<string, BankKontoScope> {
  try {
    const raw = readScopedStorage(CSV_PROFIL_SCOPES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, BankKontoScope>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadProfilScope(profilId: string): BankKontoScope {
  if (!profilId) return defaultScope();
  const all = loadAllProfilScopes();
  return all[profilId] ?? defaultScope();
}

export function saveProfilScope(
  profilId: string,
  scope: BankKontoScope,
): void {
  if (!profilId) return;
  const all = loadAllProfilScopes();
  all[profilId] = scope;
  writeScopedStorage(CSV_PROFIL_SCOPES_STORAGE_KEY, JSON.stringify(all));
}

export function deleteProfilScope(profilId: string): void {
  if (!profilId) return;
  const all = loadAllProfilScopes();
  delete all[profilId];
  writeScopedStorage(CSV_PROFIL_SCOPES_STORAGE_KEY, JSON.stringify(all));
}

export function loadAutoAbgleichAktiv(): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) return true;
    const raw = window.localStorage.getItem(AUTO_ABGLEICH_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== "false";
  } catch {
    return true;
  }
}

export function saveAutoAbgleichAktiv(aktiv: boolean): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      AUTO_ABGLEICH_STORAGE_KEY,
      aktiv ? "true" : "false",
    );
  } catch {
    // localStorage nicht verfügbar
  }
}

export function formatScopeLabel(
  scope: BankKontoScope | undefined,
  objekte: Objekt[],
  einheiten: Einheit[],
): string {
  if (!scope || scope.typ === "alle") {
    return "Alle Objekte (Sammelkonto)";
  }
  const objName =
    objekte.find((o) => o.id === scope.objektId)?.bezeichnung ??
    `Objekt #${scope.objektId}`;
  if (scope.typ === "objekt") {
    return `Objekt: ${objName}`;
  }
  const einhName =
    einheiten.find((e) => e.id === scope.einheitId)?.bezeichnung ??
    `Einheit #${scope.einheitId}`;
  return `Einheit: ${objName} · ${einhName}`;
}

function isKautionOrNk(verwendungszweck: string | null | undefined): boolean {
  return Boolean(verwendungszweck && KAUTION_NK_REGEX.test(verwendungszweck));
}

function vertragAktivAm(v: Vertrag, datumIso: string): boolean {
  return (
    v.vertragsbeginn <= datumIso &&
    (!v.vertragsende || v.vertragsende >= datumIso)
  );
}

function extractNameTokens(vertrag: Vertrag): string[] {
  const tokens: string[] = [];
  const addTokens = (raw: string | null | undefined) => {
    if (!raw) return;
    const teile = raw
      .split(NAME_PART_SPLIT_REGEX)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const teil of teile) {
      const words = teil
        .split(WHITESPACE_SPLIT_REGEX)
        .map((w) => w.replace(NON_NAME_LETTER_REGEX, "").toLowerCase())
        .filter((w) => w.length >= 3);
      if (words.length > 0) {
        tokens.push(words[words.length - 1]);
      }
    }
  };
  addTokens(vertrag.mietername);
  addTokens(vertrag.mitmieter);
  return Array.from(new Set(tokens));
}

function matchesNachname(
  vertrag: Vertrag,
  gegenpartei: string | null | undefined,
  verwendungszweck: string | null | undefined,
  tokensByVertrag: Map<number, string[]>,
): boolean {
  const haystack = `${gegenpartei ?? ""} ${verwendungszweck ?? ""}`.toLowerCase();
  if (!haystack.trim()) return false;
  let tokens = tokensByVertrag.get(vertrag.id);
  if (!tokens) {
    tokens = extractNameTokens(vertrag);
    tokensByVertrag.set(vertrag.id, tokens);
  }
  return tokens.some((t) => haystack.includes(t));
}

function getWarmmieteCent(
  vertrag: Vertrag,
  datumIso: string,
  konditionenByVertrag: Record<number, Mietkondition[]>,
): number | null {
  const kond = getAktuelleMietkondition(
    konditionenByVertrag[vertrag.id] ?? [],
    datumIso,
    vertrag,
  );
  if (!kond) return null;
  return kond.kaltmiete_cent + kond.nk_vorauszahlung_cent;
}

function buildMieteVorschlag(
  vertrag: Vertrag,
  objektId: number,
  grund: string,
): ZuordnungsVorschlag {
  return {
    typ: "miete_ist",
    grund,
    vertrag_id: vertrag.id,
    einheit_id: vertrag.einheit_id,
    objekt_id: objektId,
    mietername: vertrag.mietername,
    buchung_id: null,
    aussteller: null,
    kostenart: null,
    verwendungszweck: null,
  };
}

/**
 * Erweitert und filtert Zuordnungsvorschläge passend zur gewählten Bankkonto-Struktur
 * (Sammelkonto, Objektkonto oder Einheitskonto).
 */
export function erweitereVorschlaegeFuerScope(
  items: BankumsatzMitVorschlag[],
  scope: BankKontoScope,
  vertraege: Vertrag[],
  einheiten: Einheit[],
  konditionenByVertrag: Record<number, Mietkondition[]>,
): BankumsatzMitVorschlag[] {
  const einheitById = new Map(einheiten.map((e) => [e.id, e]));
  const tokensByVertrag = new Map<number, string[]>();

  return items.map((item) => {
    const u = item.bankumsatz;
    let vorschlaege = [...item.vorschlaege];

    if (scope.typ === "einheit") {
      const passende = vorschlaege.filter(
        (v) =>
          v.einheit_id === scope.einheitId ||
          (v.typ === "offene_buchung" && v.objekt_id === scope.objektId),
      );
      if (passende.length > 0) {
        vorschlaege = passende;
      }

      if (
        u.status === "offen" &&
        u.betrag_cent > 0 &&
        vorschlaege.length === 0 &&
        !isKautionOrNk(u.verwendungszweck)
      ) {
        const aktive = vertraege.filter(
          (v) =>
            v.einheit_id === scope.einheitId &&
            vertragAktivAm(v, u.buchungstag),
        );
        if (aktive.length === 1) {
          vorschlaege = [
            buildMieteVorschlag(
              aktive[0],
              scope.objektId,
              "Einheits-Konto: aktiver Mietvertrag",
            ),
          ];
        }
      }
      return { bankumsatz: u, vorschlaege };
    }

    if (scope.typ === "objekt") {
      const imObjekt = vorschlaege.filter(
        (v) => v.objekt_id === scope.objektId,
      );
      if (imObjekt.length > 0) {
        vorschlaege = imObjekt;
      }

      if (
        u.status === "offen" &&
        u.betrag_cent > 0 &&
        vorschlaege.length === 0 &&
        !isKautionOrNk(u.verwendungszweck)
      ) {
        const aktiveImObjekt = vertraege.filter((v) => {
          const einh = einheitById.get(v.einheit_id);
          return (
            einh?.objekt_id === scope.objektId &&
            vertragAktivAm(v, u.buchungstag)
          );
        });
        const nameTreffer = aktiveImObjekt.filter((v) =>
          matchesNachname(
            v,
            u.gegenpartei,
            u.verwendungszweck,
            tokensByVertrag,
          ),
        );
        const betragTreffer = aktiveImObjekt.filter(
          (v) =>
            getWarmmieteCent(v, u.buchungstag, konditionenByVertrag) ===
            u.betrag_cent,
        );

        if (nameTreffer.length === 1) {
          vorschlaege = [
            buildMieteVorschlag(
              nameTreffer[0],
              scope.objektId,
              "Objekt-Konto: Mietername erkannt",
            ),
          ];
        } else if (nameTreffer.length === 0 && betragTreffer.length === 1) {
          vorschlaege = [
            buildMieteVorschlag(
              betragTreffer[0],
              scope.objektId,
              "Objekt-Konto: exakte Warmmiete erkannt",
            ),
          ];
        } else if (nameTreffer.length > 1 && betragTreffer.length === 1) {
          const kombi = nameTreffer.find((v) => v.id === betragTreffer[0].id);
          if (kombi) {
            vorschlaege = [
              buildMieteVorschlag(
                kombi,
                scope.objektId,
                "Objekt-Konto: Mietername & Warmmiete erkannt",
              ),
            ];
          }
        }
      }
      return { bankumsatz: u, vorschlaege };
    }

    // Sammelkonto ("alle")
    if (
      u.status === "offen" &&
      u.betrag_cent > 0 &&
      vorschlaege.length === 0 &&
      !isKautionOrNk(u.verwendungszweck)
    ) {
      const kombiTreffer = vertraege.filter((v) => {
        if (!vertragAktivAm(v, u.buchungstag)) return false;
        const warm = getWarmmieteCent(v, u.buchungstag, konditionenByVertrag);
        return (
          warm === u.betrag_cent &&
          matchesNachname(v, u.gegenpartei, u.verwendungszweck, tokensByVertrag)
        );
      });
      if (kombiTreffer.length === 1) {
        const einh = einheitById.get(kombiTreffer[0].einheit_id);
        if (einh) {
          vorschlaege = [
            buildMieteVorschlag(
              kombiTreffer[0],
              einh.objekt_id,
              "Sammelkonto: Mietername & Warmmiete stimmen überein",
            ),
          ];
        }
      }
    }

    return { bankumsatz: u, vorschlaege };
  });
}

export function istSicherFuerAutoAbgleich(
  item: BankumsatzMitVorschlag,
): boolean {
  if (item.bankumsatz.status !== "offen") return false;
  if (item.vorschlaege.length !== 1) return false;
  const v = item.vorschlaege[0];
  if (v.typ === "miete_ist") {
    if (isKautionOrNk(item.bankumsatz.verwendungszweck)) return false;
    return Boolean(v.objekt_id);
  }
  if (v.typ === "offene_buchung") {
    return Boolean(v.buchung_id);
  }
  return false;
}
