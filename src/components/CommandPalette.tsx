import { useDialogFocus } from "../hooks/useDialogFocus";
import { useAsyncData } from "../hooks/useAsyncState";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import type { Buchung, ZaehlerArt } from "../types/domain";
import {
  belege_liste,
  buchungen_liste,
  einheiten_liste,
  finanzierungen_uebersicht,
  mietkonten_alle_berechnen,
  objekte_liste,
  vertraege_liste,
  zaehler_liste,
} from "../lib/tauri";
import {
  formatCent,
  formatCentInput,
  formatDatum,
  formatIban,
  formatWohnflaeche,
  getHeuteIso,
  normalizeIban,
} from "../lib/format";
import { getKostenartLabel } from "../lib/kostenarten";
import { useEscapeKey } from "../lib/useEscapeKey";

export type CommandPaletteAction =
  | { kind: "neue_buchung" }
  | { kind: "beleg_erfassen" }
  | { kind: "bank_csv_import" }
  | { kind: "neuer_vertrag" }
  | { kind: "neues_objekt" }
  | { kind: "neue_einheit"; objektId: number }
  | { kind: "stapel_ablesung" }
  | { kind: "steuer_anlage_v" }
  | { kind: "nk_abrechnung" }
  | { kind: "notfallmappe" }
  | { kind: "datenbank_sichern" }
  | { kind: "einstellungen" }
  | { kind: "open_objekt"; objektId: number }
  | { kind: "open_einheit"; objektId: number; einheitId: number }
  | { kind: "open_vertrag"; vertragId: number }
  | { kind: "open_mietkonto"; vertragId: number }
  | { kind: "open_darlehen"; darlehenId: number }
  | { kind: "open_zaehler"; zaehlerId: number }
  | { kind: "open_buchung"; buchungId: number }
  | { kind: "open_beleg"; belegId: number };

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onAction: (action: CommandPaletteAction) => void;
}

type KategorieId =
  | "aktionen"
  | "objekte"
  | "einheiten"
  | "vertraege"
  | "mietkonten"
  | "darlehen"
  | "zaehler"
  | "belege_buchungen";

const KATEGORIE_LABEL: Record<KategorieId, string> = {
  aktionen: "Schnellaktionen",
  objekte: "Objekte",
  einheiten: "Einheiten",
  vertraege: "Verträge & Mieter",
  mietkonten: "Mietkonten",
  darlehen: "Darlehen",
  zaehler: "Zähler",
  belege_buchungen: "Belege & Buchungen",
};

const KATEGORIE_ORDER: readonly KategorieId[] = [
  "aktionen",
  "objekte",
  "einheiten",
  "vertraege",
  "mietkonten",
  "darlehen",
  "zaehler",
  "belege_buchungen",
];

const ZAEHLER_ART_LABEL: Record<ZaehlerArt, string> = {
  kaltwasser: "Kaltwasser",
  warmwasser: "Warmwasser",
  heizung: "Heizung",
  strom_allgemein: "Allgemeinstrom",
  gas: "Gas",
  sonstiges: "Sonstiges",
};

interface PaletteItem {
  id: string;
  kategorie: KategorieId;
  titel: string;
  untertitel: string;
  metaRight?: string;
  metaTone?: "default" | "positive" | "negative" | "mono";
  searchText: string;
  compactSearchText: string;
  action: CommandPaletteAction;
}

const SCHNELLAKTIONEN: ReadonlyArray<{
  id: string;
  titel: string;
  untertitel: string;
  keywords: string;
  action: CommandPaletteAction;
}> = [
  {
    id: "act-neue-buchung",
    titel: "Neue Buchung",
    untertitel: "Manuelle Einnahme oder Ausgabe erfassen",
    keywords: "buchung einnahme ausgabe neu erfassen zahlung",
    action: { kind: "neue_buchung" },
  },
  {
    id: "act-beleg-erfassen",
    titel: "Beleg erfassen",
    untertitel: "Rechnung oder Foto hochladen, aufteilen & ablegen",
    keywords: "beleg rechnung pdf foto upload hochladen archiv ki",
    action: { kind: "beleg_erfassen" },
  },
  {
    id: "act-bank-csv",
    titel: "Kontoauszug einlesen (CSV)",
    untertitel: "Kontoauszug einlesen und Mieten/Rechnungen abgleichen",
    keywords: "bank csv kontoauszug import abgleich umsaetze",
    action: { kind: "bank_csv_import" },
  },
  {
    id: "act-neuer-vertrag",
    titel: "Neuer Mietvertrag",
    untertitel: "Mietbeginn, Miete und Kaution eintragen",
    keywords: "vertrag mietvertrag mieter neu anlegen",
    action: { kind: "neuer_vertrag" },
  },
  {
    id: "act-neues-objekt",
    titel: "Neues Objekt",
    untertitel: "Haus oder Eigentumswohnung im Bestand anlegen",
    keywords: "objekt haus immobilie neu anlegen",
    action: { kind: "neues_objekt" },
  },
  {
    id: "act-stapel-ablesung",
    titel: "Stapel-Ablesung",
    untertitel: "Zählerstände eines Objekts gemeinsam erfassen",
    keywords: "stapel ablesung zaehlerstand jahresablesung wasser heizung",
    action: { kind: "stapel_ablesung" },
  },
  {
    id: "act-anlage-v",
    titel: "Steuer (Anlage V)",
    untertitel: "Steuerliche Jahresauswertung & Steuerberater-Export",
    keywords: "steuer anlage v elster werbungskosten 35a finanzamt export",
    action: { kind: "steuer_anlage_v" },
  },
  {
    id: "act-nk-abrechnung",
    titel: "Nebenkostenabrechnung",
    untertitel: "Betriebskostenabrechnung (BetrKV) berechnen & drucken",
    keywords: "nk nebenkosten betriebskosten abrechnung betrkv umlage",
    action: { kind: "nk_abrechnung" },
  },
  {
    id: "act-notfallmappe",
    titel: "Notfallmappe",
    untertitel: "Bestandsübersicht für Angehörige & Verwalter öffnen",
    keywords: "notfallmappe pdf uebersicht angehoerige verwalter vollmacht",
    action: { kind: "notfallmappe" },
  },
  {
    id: "act-datenbank-sichern",
    titel: "Datenbank sichern",
    untertitel: "Datenbank jetzt kopieren und prüfen, ohne Belege und Fotos",
    keywords: "datenbank sichern backup sicherung sqlite kopie",
    action: { kind: "datenbank_sichern" },
  },
  {
    id: "act-einstellungen",
    titel: "Einstellungen",
    untertitel: "Darstellung, Vermieterdaten, KI, Bankprofile & Bestand",
    keywords: "einstellungen konfiguration theme dunkel hell iban ki",
    action: { kind: "einstellungen" },
  },
];

function normalisieren(text: string) {
  return text.toLowerCase().replace(/ß/g, "ss").replace(/([aou])e/g, "$1")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function buildSearchFields(parts: ReadonlyArray<string | null | undefined>): {
  searchText: string;
  compactSearchText: string;
} {
  const joined = normalisieren(parts
    .filter((p): p is string => Boolean(p && p.trim()))
    .join(" "));
  return {
    searchText: joined,
    compactSearchText: joined.replace(/[\s.\-/]+/g, ""),
  };
}

export function CommandPalette({
  open,
  onClose,
  onAction,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  useEscapeKey(open, onClose);
  useDialogFocus(open, inputRef);

  const { data: snapshot, showInitialLoading, error, reload } = useAsyncData(async () => {
    const heute = getHeuteIso();
    const fehlt: string[] = [];
    async function suche<T>(name: string, anfrage: Promise<T[]>) {
      try {
        return await anfrage;
      } catch {
        fehlt.push(name);
        return [];
      }
    }
    const [objekte, einheiten, vertraege, mietkonten, darlehen, zaehler, buchungen, belege] =
      await Promise.all([
        suche("Objekte", objekte_liste()),
        suche("Einheiten", einheiten_liste()),
        suche("Verträge", vertraege_liste()),
        suche("Mietkonten", mietkonten_alle_berechnen(heute)),
        suche("Darlehen", finanzierungen_uebersicht(heute, null).then(f => f.darlehen)),
        suche("Zähler", zaehler_liste(null)),
        suche("Buchungen", buchungen_liste()),
        suche("Belege", belege_liste()),
      ]);
    return { objekte, einheiten, vertraege, mietkonten, darlehen, zaehler, buchungen, belege, fehlt };
  }, [], { immediate: open });

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];

    for (const act of SCHNELLAKTIONEN) {
      const fields = buildSearchFields([act.titel, act.untertitel, act.keywords]);
      items.push({
        id: act.id,
        kategorie: "aktionen",
        titel: act.titel,
        untertitel: act.untertitel,
        ...fields,
        action: act.action,
      });
    }

    if (!snapshot) return items;

    const objektById = new Map(snapshot.objekte.map((o) => [o.id, o]));
    const einheitById = new Map(snapshot.einheiten.map((e) => [e.id, e]));
    const buchungenByBelegId = new Map<number, Buchung[]>();
    for (const b of snapshot.buchungen) {
      if (b.beleg_id !== null) {
        const list = buchungenByBelegId.get(b.beleg_id);
        if (list) list.push(b);
        else buchungenByBelegId.set(b.beleg_id, [b]);
      }
    }

    for (const obj of snapshot.objekte) {
      const adresse = [obj.strasse, `${obj.plz} ${obj.ort}`.trim()]
        .filter(Boolean)
        .join(", ");
      const fields = buildSearchFields([
        obj.bezeichnung,
        adresse,
        obj.heizungsart,
        obj.notizen,
      ]);
      items.push({
        id: `wohnung-${obj.id}`, kategorie: "aktionen",
        titel: "Einheit anlegen", untertitel: obj.bezeichnung,
        ...buildSearchFields(["neue wohnung einheit anlegen", obj.bezeichnung, adresse]),
        action: { kind: "neue_einheit", objektId: obj.id },
      });
      items.push({
        id: `obj-${obj.id}`,
        kategorie: "objekte",
        titel: obj.bezeichnung,
        untertitel: adresse || "Objekt öffnen",
        ...fields,
        action: { kind: "open_objekt", objektId: obj.id },
      });
    }

    for (const einh of snapshot.einheiten) {
      const obj = objektById.get(einh.objekt_id);
      const flaeche = formatWohnflaeche(einh.wohnflaeche_hundertstel);
      const untertitel = [obj?.bezeichnung, einh.etage, flaeche]
        .filter(Boolean)
        .join(" · ");
      const fields = buildSearchFields([
        einh.bezeichnung,
        obj?.bezeichnung,
        einh.etage,
        flaeche,
        einh.ausstattung_kurz,
      ]);
      items.push({
        id: `einh-${einh.id}`,
        kategorie: "einheiten",
        titel: einh.bezeichnung,
        untertitel,
        metaRight: flaeche,
        ...fields,
        action: {
          kind: "open_einheit",
          objektId: einh.objekt_id,
          einheitId: einh.id,
        },
      });
    }

    for (const v of snapshot.vertraege) {
      const einh = einheitById.get(v.einheit_id);
      const obj = einh ? objektById.get(einh.objekt_id) : undefined;
      const ibanFmt = v.mieter_iban ? formatIban(v.mieter_iban) : null;
      const ibanNorm = normalizeIban(v.mieter_iban);
      const untertitel = [
        obj?.bezeichnung,
        einh?.bezeichnung,
        v.kontaktdaten,
        ibanFmt,
      ]
        .filter(Boolean)
        .join(" · ");
      const fields = buildSearchFields([
        v.mietername,
        v.mitmieter,
        v.kontaktdaten,
        ibanFmt,
        ibanNorm,
        obj?.bezeichnung,
        einh?.bezeichnung,
      ]);
      items.push({
        id: `ver-${v.id}`,
        kategorie: "vertraege",
        titel: v.mietername,
        untertitel: untertitel || "Mietvertrag",
        metaRight: v.vertragsende
          ? `bis ${formatDatum(v.vertragsende)}`
          : `ab ${formatDatum(v.vertragsbeginn)}`,
        ...fields,
        action: { kind: "open_vertrag", vertragId: v.id },
      });
    }

    for (const mk of snapshot.mietkonten) {
      const saldoText = formatCent(mk.aktueller_saldo_cent);
      const statusWort =
        mk.aktueller_saldo_cent < 0
          ? "Rückstand"
          : mk.aktueller_saldo_cent > 0
            ? "Guthaben"
            : "Ausgeglichen";
      const fields = buildSearchFields([
        "mietkonto",
        mk.vertrag.mietername,
        mk.vertrag.mitmieter,
        mk.objekt_bezeichnung,
        mk.einheit_bezeichnung,
        saldoText,
        statusWort,
      ]);
      items.push({
        id: `mk-${mk.vertrag.id}`,
        kategorie: "mietkonten",
        titel: `Mietkonto · ${mk.vertrag.mietername}`,
        untertitel: `${mk.objekt_bezeichnung} · ${mk.einheit_bezeichnung}`,
        metaRight: saldoText,
        metaTone:
          mk.aktueller_saldo_cent < 0
            ? "negative"
            : mk.aktueller_saldo_cent > 0
              ? "positive"
              : "default",
        ...fields,
        action: { kind: "open_mietkonto", vertragId: mk.vertrag.id },
      });
    }

    for (const calc of snapshot.darlehen) {
      const d = calc.darlehen;
      const restschuldText = formatCent(calc.aktuelle_restschuld_cent);
      const untertitel = [
        d.bank,
        d.darlehensnummer ? `Nr. ${d.darlehensnummer}` : null,
        d.zinsbindung_ende
          ? `Zinsbindung bis ${formatDatum(d.zinsbindung_ende)}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ");
      const fields = buildSearchFields([
        "darlehen finanzierung kredit",
        d.bezeichnung,
        d.bank,
        d.darlehensnummer,
        d.verwendungszweck,
        restschuldText,
      ]);
      items.push({
        id: `darl-${d.id}`,
        kategorie: "darlehen",
        titel: d.bezeichnung,
        untertitel,
        metaRight: restschuldText,
        ...fields,
        action: { kind: "open_darlehen", darlehenId: d.id },
      });
    }

    for (const z of snapshot.zaehler) {
      const obj = objektById.get(z.objekt_id);
      const einh = z.einheit_id ? einheitById.get(z.einheit_id) : undefined;
      const artLabel = ZAEHLER_ART_LABEL[z.art];
      const untertitel = [
        artLabel,
        obj?.bezeichnung,
        einh?.bezeichnung ?? "Allgemeinzähler",
      ]
        .filter(Boolean)
        .join(" · ");
      const fields = buildSearchFields([
        "zähler zaehler",
        z.zaehlernummer,
        z.bezeichnung,
        artLabel,
        obj?.bezeichnung,
        einh?.bezeichnung,
      ]);
      items.push({
        id: `zaehl-${z.id}`,
        kategorie: "zaehler",
        titel: z.bezeichnung,
        untertitel,
        metaRight: z.zaehlernummer,
        metaTone: "mono",
        ...fields,
        action: { kind: "open_zaehler", zaehlerId: z.id },
      });
    }

    for (const b of snapshot.buchungen) {
      const obj = objektById.get(b.objekt_id);
      const betragFmt = formatCent(b.betrag_brutto_cent);
      const betragAbsInput = formatCentInput(Math.abs(b.betrag_brutto_cent));
      const kostenartLabel = getKostenartLabel(b.kostenart);
      const titel =
        b.aussteller?.trim() ||
        b.beschreibung?.trim() ||
        b.verwendungszweck?.trim() ||
        `Buchung #${b.id}`;
      const untertitel = [
        b.zahlungsdatum ? formatDatum(b.zahlungsdatum) : "Offen",
        kostenartLabel,
        b.verwendungszweck ?? b.beschreibung,
        obj?.bezeichnung,
      ]
        .filter(Boolean)
        .join(" · ");
      const fields = buildSearchFields([
        b.aussteller,
        b.beschreibung,
        b.verwendungszweck,
        b.empfaenger_iban,
        normalizeIban(b.empfaenger_iban),
        kostenartLabel,
        betragFmt,
        betragAbsInput,
        obj?.bezeichnung,
      ]);
      items.push({
        id: `buch-${b.id}`,
        kategorie: "belege_buchungen",
        titel,
        untertitel,
        metaRight: betragFmt,
        metaTone: b.betrag_brutto_cent >= 0 ? "positive" : "default",
        ...fields,
        action: { kind: "open_buchung", buchungId: b.id },
      });
    }

    for (const bel of snapshot.belege) {
      const linked = buchungenByBelegId.get(bel.id) ?? [];
      const aussteller = Array.from(
        new Set(
          linked
            .map((b) => b.aussteller?.trim())
            .filter((s): s is string => Boolean(s)),
        ),
      ).join(", ");
      const summeCent = linked.reduce(
        (sum, b) => sum + b.betrag_brutto_cent,
        0,
      );
      const summeFmt = linked.length > 0 ? formatCent(summeCent) : undefined;
      const fields = buildSearchFields([
        "beleg",
        bel.original_dateiname,
        bel.relativer_pfad,
        aussteller,
        summeFmt,
        linked.map((b) => b.verwendungszweck ?? b.beschreibung ?? "").join(" "),
      ]);
      items.push({
        id: `bel-${bel.id}`,
        kategorie: "belege_buchungen",
        titel: `Beleg · ${bel.original_dateiname}`,
        untertitel: [aussteller, bel.relativer_pfad].filter(Boolean).join(" · "),
        metaRight: summeFmt,
        ...fields,
        action: { kind: "open_beleg", belegId: bel.id },
      });
    }

    return items;
  }, [snapshot]);

  const groupedResults = useMemo(() => {
    const trimmed = normalisieren(query.trim()).replace(/[.!?]+$/, "")
      .replace(/^(bitte )?(offne|zeige|erstelle|lege|erfasse|suche) (mir )?(ein |eine |einen |den |die |das )?/, "")
      .replace(/ (an|bitte)$/, "").replace(/^neu[e]?[sr]? /, "neu ");
    const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
    const compactQuery = trimmed.replace(/[\s.\-/]+/g, "");

    const matched: PaletteItem[] = [];
    if (tokens.length === 0) {
      for (const item of allItems) {
        if (item.kategorie === "aktionen" && item.action.kind !== "neue_einheit") {
          matched.push(item);
        }
      }
      const previewObjekte = allItems
        .filter((i) => i.kategorie === "objekte")
        .slice(0, 4);
      const previewVertraege = allItems
        .filter((i) => i.kategorie === "vertraege")
        .slice(0, 4);
      matched.push(...previewObjekte, ...previewVertraege);
    } else {
      const scored: Array<{ item: PaletteItem; score: number }> = [];
      for (const item of allItems) {
        const tokenMatch = tokens.every((t) => item.searchText.includes(t));
        const compactMatch =
          compactQuery.length >= 3 &&
          item.compactSearchText.includes(compactQuery);
        if (item.action.kind === "neue_einheit" && !/wohnung|einheit/.test(trimmed)) continue;
        if (item.action.kind === "neues_objekt" && /\bwohnung\b/.test(trimmed) && snapshot?.objekte.length) continue;
        if (!tokenMatch && !compactMatch) continue;

        const titleLower = normalisieren(item.titel);
        let score = 0;
        if (titleLower === trimmed) score += 100;
        else if (titleLower.startsWith(trimmed)) score += 60;
        else if (titleLower.includes(trimmed)) score += 30;
        if (compactMatch) score += 20;
        scored.push({ item, score });
      }
      scored.sort((a, b) => b.score - a.score);

      const perCatCount: Partial<Record<KategorieId, number>> = {};
      for (const { item } of scored) {
        const count = perCatCount[item.kategorie] ?? 0;
        const limit = item.kategorie === "belege_buchungen" ? 8 : 6;
        if (count >= limit) continue;
        perCatCount[item.kategorie] = count + 1;
        matched.push(item);
      }
    }

    const groups: Array<{
      kategorie: KategorieId;
      label: string;
      items: PaletteItem[];
    }> = [];

    for (const kat of KATEGORIE_ORDER) {
      const katItems = matched.filter((m) => m.kategorie === kat);
      if (katItems.length > 0) {
        groups.push({
          kategorie: kat,
          label: KATEGORIE_LABEL[kat],
          items: katItems,
        });
      }
    }

    const flatItems = groups.flatMap((g) => g.items);
    return { groups, flatItems };
  }, [allItems, query, snapshot]);

  const { groups, flatItems } = groupedResults;
  const safeActiveIndex =
    flatItems.length === 0
      ? -1
      : Math.min(Math.max(0, activeIndex), flatItems.length - 1);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || safeActiveIndex < 0) return;
    const activeItem = flatItems[safeActiveIndex];
    if (!activeItem) return;
    const el = itemRefs.current[activeItem.id];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, safeActiveIndex, flatItems]);

  function triggerItem(item: PaletteItem) {
    onClose();
    onAction(item.action);
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flatItems.length === 0) return;
      setActiveIndex((prev) =>
        prev < 0 || prev >= flatItems.length - 1 ? 0 : prev + 1,
      );
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatItems.length === 0) return;
      setActiveIndex((prev) =>
        prev <= 0 ? flatItems.length - 1 : prev - 1,
      );
      return;
    }
    if (e.key === "Enter") {
      if (safeActiveIndex >= 0 && flatItems[safeActiveIndex]) {
        e.preventDefault();
        triggerItem(flatItems[safeActiveIndex]);
      }
    }
  }

  if (!open) return null;

  const activeOptionId =
    safeActiveIndex >= 0 && flatItems[safeActiveIndex]
      ? `cmd-opt-${flatItems[safeActiveIndex].id}`
      : undefined;

  const dialog = (
    <div
      className="fixed inset-0 z-[95] flex items-start justify-center bg-black/50 backdrop-blur-[2px] px-4 pt-[12vh] pb-6 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Schnellsuche und Aktionen"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="card w-full max-w-2xl max-h-[74vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Suchfeld */}
        <div className="flex items-center gap-3 border-b border-[var(--border-hairline)] px-4 py-3 shrink-0">
          <Search
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Bestand und Aktionen durchsuchen"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={activeOptionId}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Name, Adresse, IBAN, Betrag oder Aktion …"
            className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Suchtext leeren"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <p className="px-4 py-2 text-sm text-[var(--text-secondary)]">
          Diktieren mit Windows-Taste + H (Microsoft online), z. B. „Neues Objekt“ oder „Einheit anlegen“. Treffer mit Enter bestätigen.
        </p>
        {(error || snapshot?.fehlt.length) ? (
          <div role="alert" className="flex items-center justify-between gap-2 px-4 py-2 text-sm text-amber-800 dark:text-amber-200">
            <span>{error || "Suche unvollständig. Nicht geladen wurden " + snapshot?.fehlt.join(", ") + "."}</span>
            <button type="button" className="btn-secondary shrink-0" onClick={() => void reload()}>Erneut versuchen</button>
          </div>
        ) : null}
        {/* Trefferliste */}
        <div
          id="command-palette-listbox"
          role="listbox"
          aria-label="Suchergebnisse"
          className="flex-1 overflow-y-auto p-2 space-y-2"
        >
          {groups.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-[var(--text-muted)]">
              {snapshot || error ? <>Keine Treffer für „{query}“.</> : showInitialLoading ? "Suche läuft …" : null}
            </div>
          ) : (
            (() => {
              let cursor = 0;
              return groups.map((group) => (
                <div key={group.kategorie} className="space-y-0.5">
                  <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    {group.label}
                  </div>
                  {group.items.map((item) => {
                    const idx = cursor++;
                    const selected = idx === safeActiveIndex;
                    const metaClass =
                      item.metaTone === "negative"
                        ? "text-rose-700 dark:text-rose-400 font-semibold tabular-nums"
                        : item.metaTone === "positive"
                          ? "text-[var(--accent-text)] font-semibold tabular-nums"
                          : item.metaTone === "mono"
                            ? "font-mono text-[var(--text-secondary)] tabular-nums"
                            : "text-[var(--text-secondary)] font-medium tabular-nums";

                    return (
                      <button
                        key={item.id}
                        id={`cmd-opt-${item.id}`}
                        ref={(el) => {
                          itemRefs.current[item.id] = el;
                        }}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={selected}
                        onMouseMove={() => setActiveIndex(idx)}
                        onClick={() => triggerItem(item)}
                        className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                          selected
                            ? "bg-[var(--accent-soft)] text-[var(--text-primary)]"
                            : "hover:bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div
                            className={`truncate text-sm ${
                              selected
                                ? "font-semibold text-[var(--accent-text)]"
                                : "font-medium text-[var(--text-primary)]"
                            }`}
                          >
                            {item.titel}
                          </div>
                          {item.untertitel && (
                            <div className="truncate text-xs text-[var(--text-secondary)]">
                              {item.untertitel}
                            </div>
                          )}
                        </div>
                        {item.metaRight && (
                          <span
                            className={`shrink-0 text-xs whitespace-nowrap ${metaClass}`}
                          >
                            {item.metaRight}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ));
            })()
          )}
        </div>

        {/* Dezente Tastaturhinweise */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 px-4 py-2 text-[11px] text-[var(--text-muted)] shrink-0">
          <span>↑↓ Auswählen · ↵ Öffnen</span>
          <button type="button" className="btn-ghost" onClick={onClose}>Schließen (Esc)</button>
          <span className="tabular-nums">
            {flatItems.length}{" "}
            {flatItems.length === 1 ? "Eintrag" : "Einträge"}
          </span>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return dialog;
  return createPortal(dialog, document.body);
}
