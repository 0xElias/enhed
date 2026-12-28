import { useFocusTarget } from "../hooks/useFocusTarget";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Edit3,
  Gauge,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import type {
  Einheit,
  Objekt,
  Zaehler,
  ZaehlerAnlass,
  ZaehlerArt,
  ZaehlerEinheitLabel,
  ZaehlerVerbrauchZeile,
  Zaehlerstand,
} from "../types/domain";
import {
  formatAbweichungZehntel,
  formatDatum,
  formatTausendstel,
  getHeuteIso,
  parseTausendstel,
} from "../lib/format";
import { addDaysIso } from "../lib/belegung";
import {
  einheiten_liste,
  objekte_liste,
  zaehler_liste,
  zaehler_loeschen,
  zaehler_speichern,
  zaehler_verbrauch_uebersicht,
  zaehler_wechseln,
  zaehlerstand_loeschen,
  zaehlerstand_speichern,
  zaehlerstaende_liste,
  zaehlerstaende_stapel_speichern,
} from "../lib/tauri";
import { ConfirmDialog } from "./ConfirmDialog";
import { ToggleSwitch } from "./ui/ActionControls";
import { ListCardHeader } from "./ui/ListCardHeader";
import { useEscapeKey } from "../lib/useEscapeKey";
import { useDelayedLoading } from "../hooks/useDelayedLoading";

const ART_LABEL: Record<ZaehlerArt, string> = {
  kaltwasser: "Kaltwasser",
  warmwasser: "Warmwasser",
  heizung: "Heizung",
  strom_allgemein: "Allgemeinstrom",
  gas: "Gas",
  sonstiges: "Sonstiges",
};

const ART_DEFAULT_EINHEIT: Record<ZaehlerArt, ZaehlerEinheitLabel> = {
  kaltwasser: "m³",
  warmwasser: "m³",
  heizung: "kWh",
  strom_allgemein: "kWh",
  gas: "kWh",
  sonstiges: "Einheiten",
};

const ANLASS_LABEL: Record<ZaehlerAnlass, string> = {
  jahresablesung: "Jahresablesung",
  einzug: "Einzug",
  auszug: "Auszug",
  zaehlerwechsel: "Zählerwechsel",
  zwischenstand: "Zwischenstand",
};

function pruefeEichfristStatus(
  eichfristBis: string | null,
  heuteIso: string,
): "abgelaufen" | "bald" | null {
  if (!eichfristBis) return null;
  if (eichfristBis < heuteIso) return "abgelaufen";
  const grenzIso = addDaysIso(heuteIso, 183);
  if (eichfristBis <= grenzIso) return "bald";
  return null;
}

export interface ZaehlerViewProps {
  focusZaehlerId?: number | null;
  openStapelRequest?: boolean;
  onHandled?: () => void;
}

export function ZaehlerView({ focusZaehlerId, openStapelRequest, onHandled }: ZaehlerViewProps = {}) {
  const heuteIso = useMemo(() => getHeuteIso(), []);
  const aktuellesJahr = useMemo(() => new Date().getFullYear(), []);
  const [jahr, setJahr] = useState<number>(aktuellesJahr);
  const [objektId, setObjektId] = useState<number | null>(null);
  const [zeigeInaktive, setZeigeInaktive] = useState(false);

  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [alleZaehler, setAlleZaehler] = useState<Zaehler[]>([]);
  const [zeilen, setZeilen] = useState<ZaehlerVerbrauchZeile[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const showInitialLoading = useDelayedLoading(loading && !hasLoaded, 150);
  const [error, setError] = useState<string | null>(null);
  const [infoHinweis, setInfoHinweis] = useState<string | null>(null);
  const [warnungBanner, setWarnungBanner] = useState<string | null>(null);

  // Historie pro Zähler
  const [expandedZaehlerId, setExpandedZaehlerId] = useState<number | null>(
    null,
  );
  const [historieByZaehler, setHistorieByZaehler] = useState<
    Record<number, Zaehlerstand[]>
  >({});
  const [historieLoadingId, setHistorieLoadingId] = useState<number | null>(
    null,
  );
  const showHistorieLoading = useDelayedLoading(
    historieLoadingId !== null &&
      historieLoadingId === expandedZaehlerId &&
      historieByZaehler[expandedZaehlerId] === undefined,
    150,
  );

  // Zähler anlegen / bearbeiten
  const [zaehlerModalOpen, setZaehlerModalOpen] = useState(false);
  const [editingZaehler, setEditingZaehler] = useState<Zaehler | null>(null);
  const [formObjektId, setFormObjektId] = useState<number>(0);
  const [formEinheitId, setFormEinheitId] = useState<number | null>(null);
  const [formArt, setFormArt] = useState<ZaehlerArt>("kaltwasser");
  const [formNummer, setFormNummer] = useState("");
  const [formBezeichnung, setFormBezeichnung] = useState("");
  const [formEinheitLabel, setFormEinheitLabel] =
    useState<ZaehlerEinheitLabel>("m³");
  const [formEichfrist, setFormEichfrist] = useState("");
  const [formAktiv, setFormAktiv] = useState(true);
  const [modalError, setModalError] = useState<string | null>(null);
  const [savingZaehler, setSavingZaehler] = useState(false);

  // Einzelablesung-Modal
  const [ablesungTarget, setAblesungTarget] =
    useState<ZaehlerVerbrauchZeile | null>(null);
  const [ablesungDatum, setAblesungDatum] = useState(heuteIso);
  const [ablesungStandText, setAblesungStandText] = useState("");
  const [ablesungAnlass, setAblesungAnlass] =
    useState<ZaehlerAnlass>("jahresablesung");
  const [ablesungNotiz, setAblesungNotiz] = useState("");
  const [savingAblesung, setSavingAblesung] = useState(false);

  // Zählerwechsel-Modal
  const [wechselTarget, setWechselTarget] =
    useState<ZaehlerVerbrauchZeile | null>(null);
  const [wechselDatum, setWechselDatum] = useState(heuteIso);
  const [wechselEndstandText, setWechselEndstandText] = useState("");
  const [wechselNeueNummer, setWechselNeueNummer] = useState("");
  const [wechselNeueBezeichnung, setWechselNeueBezeichnung] = useState("");
  const [wechselNeueEichfrist, setWechselNeueEichfrist] = useState("");
  const [wechselAnfangsstandText, setWechselAnfangsstandText] = useState("0,000");
  const [wechselNotiz, setWechselNotiz] = useState("");
  const [savingWechsel, setSavingWechsel] = useState(false);

  // Stapel-Ablesung-Modal
  const [stapelOpen, setStapelOpen] = useState(false);
  const [stapelObjektId, setStapelObjektId] = useState<number>(0);
  const [stapelDatum, setStapelDatum] = useState(heuteIso);
  const [stapelAnlass, setStapelAnlass] =
    useState<ZaehlerAnlass>("jahresablesung");
  const [stapelStaende, setStapelStaende] = useState<Record<number, string>>(
    {},
  );
  const [stapelNotizen, setStapelNotizen] = useState<Record<number, string>>(
    {},
  );
  const [savingStapel, setSavingStapel] = useState(false);

  // Löschbestätigung (kein window.confirm)
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "zaehler"; id: number; label: string }
    | { kind: "stand"; id: number; zaehlerId: number; datum: string }
    | null
  >(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadSeqRef = useRef(0);
  const historieSeqRef = useRef(0);

  useEscapeKey(zaehlerModalOpen && !savingZaehler, () =>
    setZaehlerModalOpen(false),
  );
  useEscapeKey(ablesungTarget !== null && !savingAblesung, () =>
    setAblesungTarget(null),
  );
  useEscapeKey(wechselTarget !== null && !savingWechsel, () =>
    setWechselTarget(null),
  );
  useEscapeKey(stapelOpen && !savingStapel, () => setStapelOpen(false));

  const ladeDaten = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [objs, einhs, zListe, verbrauch] = await Promise.all([
        objekte_liste(),
        einheiten_liste(),
        zaehler_liste(objektId),
        zaehler_verbrauch_uebersicht(objektId, jahr),
      ]);
      if (seq !== loadSeqRef.current) return;
      setObjekte(objs);
      setEinheiten(einhs);
      setAlleZaehler(zListe);
      setZeilen(verbrauch.zeilen);
      setHasLoaded(true);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Zählerdaten konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [objektId, jahr]);

  useEffect(() => {
    void ladeDaten();
  }, [ladeDaten]);

  const jahresOptionen = useMemo(
    () => [
      aktuellesJahr + 1,
      aktuellesJahr,
      aktuellesJahr - 1,
      aktuellesJahr - 2,
      aktuellesJahr - 3,
    ],
    [aktuellesJahr],
  );

  const sichtbareZeilen = useMemo(() => {
    if (zeigeInaktive) return zeilen;
    return zeilen.filter((z) => z.aktiv);
  }, [zeilen, zeigeInaktive]);

  useEffect(() => {
    if (focusZaehlerId != null) {
      setObjektId(null);
      if (zeilen.some(z => z.zaehler_id === focusZaehlerId && !z.aktiv)) setZeigeInaktive(true);
      if (expandedZaehlerId !== focusZaehlerId) void toggleHistorie(focusZaehlerId);
    } else if (openStapelRequest && hasLoaded && !loading) {
      if (zeilen.some(z => z.aktiv)) openStapelModal();
      else setInfoHinweis("Für die Ablesung muss ein aktiver Zähler vorhanden sein.");
      onHandled?.();
    }
  }, [focusZaehlerId, openStapelRequest, hasLoaded, loading, zeilen, onHandled]);
  useFocusTarget(focusZaehlerId != null && focusZaehlerId === expandedZaehlerId && objektId === null
    ? "zaehler-" + focusZaehlerId : null, onHandled);

  async function toggleHistorie(zaehlerId: number) {
    if (expandedZaehlerId === zaehlerId) {
      historieSeqRef.current += 1;
      setExpandedZaehlerId(null);
      setHistorieLoadingId(null);
      return;
    }
    const seq = ++historieSeqRef.current;
    setExpandedZaehlerId(zaehlerId);
    setHistorieLoadingId(zaehlerId);
    try {
      const list = await zaehlerstaende_liste(zaehlerId);
      if (seq !== historieSeqRef.current) return;
      setHistorieByZaehler((prev) => ({ ...prev, [zaehlerId]: list }));
    } catch (err) {
      if (seq !== historieSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Ablese-Historie konnte nicht geladen werden.",
      );
    } finally {
      if (seq === historieSeqRef.current) {
        setHistorieLoadingId((prev) => (prev === zaehlerId ? null : prev));
      }
    }
  }

  function openNeuerZaehler() {
    setEditingZaehler(null);
    setFormObjektId(objektId ?? objekte[0]?.id ?? 0);
    setFormEinheitId(null);
    setFormArt("kaltwasser");
    setFormNummer("");
    setFormBezeichnung("");
    setFormEinheitLabel("m³");
    setFormEichfrist("");
    setFormAktiv(true);
    setModalError(null);
    setZaehlerModalOpen(true);
  }

  function openEditZaehler(zId: number) {
    const z = alleZaehler.find((item) => item.id === zId);
    if (!z) return;
    setEditingZaehler(z);
    setFormObjektId(z.objekt_id);
    setFormEinheitId(z.einheit_id);
    setFormArt(z.art);
    setFormNummer(z.zaehlernummer);
    setFormBezeichnung(z.bezeichnung);
    setFormEinheitLabel(z.einheit_label);
    setFormEichfrist(z.eichfrist_bis ?? "");
    setFormAktiv(z.aktiv);
    setModalError(null);
    setZaehlerModalOpen(true);
  }

  async function handleSaveZaehler(e: React.FormEvent) {
    e.preventDefault();
    if (savingZaehler) return;
    setModalError(null);

    if (!formObjektId) {
      setModalError("Bitte ein Objekt auswählen.");
      return;
    }
    if (!formNummer.trim() || !formBezeichnung.trim()) {
      setModalError("Bitte Zählernummer und Bezeichnung angeben.");
      return;
    }

    setSavingZaehler(true);
    try {
      await zaehler_speichern(editingZaehler?.id ?? null, {
        objekt_id: formObjektId,
        einheit_id: formEinheitId,
        art: formArt,
        zaehlernummer: formNummer.trim(),
        bezeichnung: formBezeichnung.trim(),
        einheit_label: formEinheitLabel,
        eichfrist_bis: formEichfrist.trim() || null,
        aktiv: formAktiv,
      });
      setZaehlerModalOpen(false);
      await ladeDaten();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : "Zähler konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingZaehler(false);
    }
  }

  function openAblesungModal(zeile: ZaehlerVerbrauchZeile) {
    setAblesungTarget(zeile);
    setAblesungDatum(heuteIso);
    setAblesungStandText(
      zeile.letzter_stand
        ? formatTausendstel(zeile.letzter_stand.stand_tausendstel)
        : "",
    );
    setAblesungAnlass("jahresablesung");
    setAblesungNotiz("");
    setModalError(null);
  }

  async function handleSaveAblesung(e: React.FormEvent) {
    e.preventDefault();
    if (!ablesungTarget || savingAblesung) return;
    setModalError(null);

    const standTausendstel = parseTausendstel(ablesungStandText);
    if (!ablesungDatum || standTausendstel === null) {
      setModalError(
        "Bitte gültiges Datum und einen nicht-negativen Zählerstand (max. 3 Nachkommastellen) angeben.",
      );
      return;
    }

    setSavingAblesung(true);
    setWarnungBanner(null);
    setInfoHinweis(null);
    try {
      const res = await zaehlerstand_speichern({
        zaehler_id: ablesungTarget.zaehler_id,
        datum: ablesungDatum,
        stand_tausendstel: standTausendstel,
        anlass: ablesungAnlass,
        notiz: ablesungNotiz.trim() || null,
      });
      if (res.warnung_ruecklaeufig) {
        setWarnungBanner(
          `${ablesungTarget.bezeichnung}: ${res.warnung_ruecklaeufig}`,
        );
      } else {
        setInfoHinweis(
          `Zählerstand für „${ablesungTarget.bezeichnung}“ gespeichert.`,
        );
      }
      if (expandedZaehlerId === ablesungTarget.zaehler_id) {
        const list = await zaehlerstaende_liste(ablesungTarget.zaehler_id);
        setHistorieByZaehler((prev) => ({
          ...prev,
          [ablesungTarget.zaehler_id]: list,
        }));
      }
      setAblesungTarget(null);
      await ladeDaten();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : "Zählerstand konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingAblesung(false);
    }
  }

  function openWechselModal(zeile: ZaehlerVerbrauchZeile) {
    setWechselTarget(zeile);
    setWechselDatum(heuteIso);
    setWechselEndstandText(
      zeile.letzter_stand
        ? formatTausendstel(zeile.letzter_stand.stand_tausendstel)
        : "",
    );
    setWechselNeueNummer("");
    setWechselNeueBezeichnung(zeile.bezeichnung);
    setWechselNeueEichfrist("");
    setWechselAnfangsstandText("0,000");
    setWechselNotiz("");
    setModalError(null);
  }

  async function handleSaveWechsel(e: React.FormEvent) {
    e.preventDefault();
    if (!wechselTarget || savingWechsel) return;
    setModalError(null);

    const endstand = parseTausendstel(wechselEndstandText);
    const anfangsstand = parseTausendstel(wechselAnfangsstandText);
    if (
      !wechselDatum ||
      endstand === null ||
      anfangsstand === null ||
      !wechselNeueNummer.trim()
    ) {
      setModalError(
        "Bitte Wechseldatum, gültigen Endstand, neue Zählernummer und Anfangsstand angeben.",
      );
      return;
    }

    setSavingWechsel(true);
    setInfoHinweis(null);
    setWarnungBanner(null);
    try {
      await zaehler_wechseln({
        alter_zaehler_id: wechselTarget.zaehler_id,
        wechsel_datum: wechselDatum,
        endstand_alt_tausendstel: endstand,
        neue_zaehlernummer: wechselNeueNummer.trim(),
        neue_bezeichnung:
          wechselNeueBezeichnung.trim() || wechselTarget.bezeichnung,
        neue_eichfrist_bis: wechselNeueEichfrist.trim() || null,
        anfangsstand_neu_tausendstel: anfangsstand,
        notiz: wechselNotiz.trim() || null,
      });
      setInfoHinweis(
        `Zähler „${wechselTarget.zaehlernummer}“ wurde auf „${wechselNeueNummer.trim()}“ gewechselt.`,
      );
      setWechselTarget(null);
      await ladeDaten();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : "Zählerwechsel konnte nicht durchgeführt werden.",
      );
    } finally {
      setSavingWechsel(false);
    }
  }

  function openStapelModal() {
    const startObj = objektId ?? objekte[0]?.id ?? 0;
    setStapelObjektId(startObj);
    setStapelDatum(heuteIso);
    setStapelAnlass("jahresablesung");
    setStapelStaende({});
    setStapelNotizen({});
    setModalError(null);
    setStapelOpen(true);
  }

  async function handleSaveStapel(e: React.FormEvent) {
    e.preventDefault();
    if (savingStapel) return;
    setModalError(null);

    if (!stapelObjektId || !stapelDatum) {
      setModalError("Bitte Objekt und Ablesedatum angeben.");
      return;
    }

    const aktiveDesObjekts = zeilen.filter(
      (z) => z.objekt_id === stapelObjektId && z.aktiv,
    );
    const eintraege: Array<{
      zaehler_id: number;
      stand_tausendstel: number;
      notiz: string | null;
    }> = [];

    for (const z of aktiveDesObjekts) {
      const raw = stapelStaende[z.zaehler_id]?.trim() ?? "";
      if (!raw) continue;
      const val = parseTausendstel(raw);
      if (val === null) {
        setModalError(
          `Ungültiger Zählerstand für „${z.bezeichnung}“ (${z.zaehlernummer}).`,
        );
        return;
      }
      eintraege.push({
        zaehler_id: z.zaehler_id,
        stand_tausendstel: val,
        notiz: stapelNotizen[z.zaehler_id]?.trim() || null,
      });
    }

    if (eintraege.length === 0) {
      setModalError("Bitte mindestens einen Zählerstand eintragen.");
      return;
    }

    setSavingStapel(true);
    setWarnungBanner(null);
    setInfoHinweis(null);
    try {
      const erg = await zaehlerstaende_stapel_speichern({
        objekt_id: stapelObjektId,
        datum: stapelDatum,
        anlass: stapelAnlass,
        eintraege,
      });
      setInfoHinweis(
        `${erg.gespeichert} ${erg.gespeichert === 1 ? "Zählerstand" : "Zählerstände"} per Stapel-Ablesung gespeichert.`,
      );
      if (erg.warnungen.length > 0) {
        setWarnungBanner(erg.warnungen.join(" · "));
      }
      setStapelOpen(false);
      await ladeDaten();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : "Stapel-Ablesung konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingStapel(false);
    }
  }

  async function executeDelete() {
    if (!pendingDelete || deleteBusy) return;
    setDeleteBusy(true);
    setError(null);
    try {
      if (pendingDelete.kind === "zaehler") {
        await zaehler_loeschen(pendingDelete.id);
        if (expandedZaehlerId === pendingDelete.id) {
          setExpandedZaehlerId(null);
        }
      } else {
        await zaehlerstand_loeschen(pendingDelete.id);
        const list = await zaehlerstaende_liste(pendingDelete.zaehlerId);
        setHistorieByZaehler((prev) => ({
          ...prev,
          [pendingDelete.zaehlerId]: list,
        }));
      }
      setPendingDelete(null);
      await ladeDaten();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Löschen fehlgeschlagen.",
      );
      setPendingDelete(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  const formEinheiten = einheiten.filter((e) => e.objekt_id === formObjektId);
  const stapelZaehlerListe = zeilen.filter(
    (z) => z.objekt_id === stapelObjektId && z.aktiv,
  );

  return (
    <div className="w-full space-y-5">
      {/* Einheitliche Steuerleiste */}
      <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.5rem]">
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="sr-only" htmlFor="zaehler-objekt-filter">
            Objektfilter
          </label>
          <select
            id="zaehler-objekt-filter"
            value={objektId === null ? "" : String(objektId)}
            onChange={(e) =>
              setObjektId(e.target.value === "" ? null : Number(e.target.value))
            }
            className="input-field w-auto min-w-[12rem]"
          >
            <option value="">Alle Objekte</option>
            {objekte.map((o) => (
              <option key={o.id} value={o.id}>
                {o.bezeichnung}
              </option>
            ))}
          </select>

          <label className="sr-only" htmlFor="zaehler-jahr-filter">
            Verbrauchsjahr
          </label>
          <select
            id="zaehler-jahr-filter"
            value={jahr}
            onChange={(e) => setJahr(Number(e.target.value))}
            className="input-field w-auto min-w-[7rem] tabular-nums"
          >
            {jahresOptionen.map((j) => (
              <option key={j} value={j}>
                Jahr {j}
              </option>
            ))}
          </select>

          <ToggleSwitch
            checked={zeigeInaktive}
            onChange={setZeigeInaktive}
            label="Gewechselte anzeigen"
            size="sm"
            className="pl-1"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openStapelModal}
            disabled={!hasLoaded || objekte.length === 0 || zeilen.filter((z) => z.aktiv).length === 0}
            className="btn-secondary"
          >
            <ClipboardList className="h-4 w-4" />
            Stapel-Ablesung
          </button>

          <button
            type="button"
            onClick={openNeuerZaehler}
            disabled={!hasLoaded || objekte.length === 0}
            className="btn-primary"
          >
            <Plus className="h-4 w-4" />
            Neuer Zähler
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      {warnungBanner && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong>Hinweis zur Plausibilität:</strong> {warnungBanner}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setWarnungBanner(null)}
            className="rounded p-0.5 hover:bg-amber-200/50"
            aria-label="Hinweis schließen"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {infoHinweis && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
          <span>{infoHinweis}</span>
          <button
            type="button"
            onClick={() => setInfoHinweis(null)}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            aria-label="Hinweis schließen"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!hasLoaded ? (
        showInitialLoading ? (
          <div className="surface-panel p-8 text-sm text-[var(--text-muted)]">
            Zähler und Verbrauchsdaten werden geladen …
          </div>
        ) : null
      ) : sichtbareZeilen.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <Gauge className="h-9 w-9 text-[var(--text-muted)] mx-auto" />
          <div className="text-base font-semibold text-[var(--text-primary)]">
            Noch keine Zähler erfasst
          </div>
          <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">
            Erfassen Sie Wasser-, Heiz-, Gas- oder Allgemeinstromzähler für
            Ihre Objekte und Einheiten, um Verbräuche im Jahresvergleich
            nachzuhalten.
          </p>
          {objekte.length > 0 && (
            <div>
              <button
                type="button"
                onClick={openNeuerZaehler}
                className="btn-secondary"
              >
                <Plus className="h-4 w-4" />
                Ersten Zähler anlegen
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="surface-panel divide-y divide-[var(--border-hairline)] overflow-hidden">
          {sichtbareZeilen.map((z) => {
            const eichStatus = pruefeEichfristStatus(z.eichfrist_bis, heuteIso);
            const objName =
              objekte.find((o) => o.id === z.objekt_id)?.bezeichnung ??
              `Objekt #${z.objekt_id}`;
            const isExpanded = expandedZaehlerId === z.zaehler_id;
            const historie = historieByZaehler[z.zaehler_id];

            const aktVal = Math.max(0, z.verbrauch_aktuell_tausendstel ?? 0);
            const vjVal = Math.max(0, z.verbrauch_vorjahr_tausendstel ?? 0);
            const maxVal = Math.max(aktVal, vjVal);
            const aktUnits =
              maxVal > 0 && aktVal > 0
                ? Math.max(12, Math.round((aktVal * 1000) / maxVal))
                : 0;
            const vjUnits =
              maxVal > 0 && vjVal > 0
                ? Math.max(12, Math.round((vjVal * 1000) / maxVal))
                : 0;

            return (
              <div key={z.zaehler_id} id={"zaehler-" + z.zaehler_id} tabIndex={-1} className="search-target">
                <div className="p-5 space-y-3.5">
                  <ListCardHeader
                    stackBelow="2xl"
                    actions={
                      <>
                        <button
                          type="button"
                          onClick={() => openAblesungModal(z)}
                          className="btn-ghost text-xs px-2.5 py-1.5"
                        >
                          <Plus className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                          Ablesung
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleHistorie(z.zaehler_id)}
                          aria-expanded={isExpanded}
                          className="btn-ghost text-xs px-2.5 py-1.5"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          Historie
                        </button>
                        {z.aktiv && (
                          <button
                            type="button"
                            onClick={() => openWechselModal(z)}
                            className="btn-ghost text-xs px-2.5 py-1.5"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Wechseln
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditZaehler(z.zaehler_id)}
                          className="btn-ghost text-xs px-2 py-1.5"
                          title="Zähler bearbeiten"
                          aria-label={`Zähler ${z.bezeichnung} bearbeiten`}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({
                              kind: "zaehler",
                              id: z.zaehler_id,
                              label: `${z.bezeichnung} (${z.zaehlernummer})`,
                            })
                          }
                          className="btn-destructive-outline text-xs px-2 py-1.5"
                          title="Zähler löschen"
                          aria-label={`Zähler ${z.bezeichnung} löschen`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    }
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                          {ART_LABEL[z.art]}
                        </span>
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">
                          {z.bezeichnung}
                        </h3>
                        <span className="rounded border border-[var(--border-hairline)] px-2 py-0.5 font-mono text-xs text-[var(--text-secondary)]">
                          {z.zaehlernummer}
                        </span>
                        <span className="text-xs text-[var(--text-muted)]">
                          {objName} ·{" "}
                          {z.einheit_bezeichnung ?? "Allgemeinzähler"}
                        </span>
                        {!z.aktiv && (
                          <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--text-muted)]">
                            Gewechselt
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs tabular-nums text-[var(--text-secondary)]">
                        <span>
                          Letzter Stand:{" "}
                          {z.letzter_stand ? (
                            <strong className="text-[var(--text-primary)]">
                              {formatTausendstel(
                                z.letzter_stand.stand_tausendstel,
                              )}{" "}
                              {z.einheit_label}
                            </strong>
                          ) : (
                            <span className="text-[var(--text-muted)]">—</span>
                          )}
                          {z.letzter_stand && (
                            <span className="text-[var(--text-muted)]">
                              {" "}
                              ({formatDatum(z.letzter_stand.datum)} ·{" "}
                              {ANLASS_LABEL[z.letzter_stand.anlass]})
                            </span>
                          )}
                        </span>

                        {z.eichfrist_bis && (
                          <span
                            className={`inline-flex items-center gap-1 ${
                              eichStatus
                                ? "font-medium text-amber-700 dark:text-amber-300"
                                : "text-[var(--text-muted)]"
                            }`}
                          >
                            {eichStatus && (
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            )}
                            {eichStatus === "abgelaufen"
                              ? `Eichfrist abgelaufen (${formatDatum(z.eichfrist_bis)})`
                              : eichStatus === "bald"
                                ? `Eichfrist endet bald (${formatDatum(z.eichfrist_bis)})`
                                : `Eichfrist bis ${formatDatum(z.eichfrist_bis)}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </ListCardHeader>

                  {/* Horizontaler Vergleichsbalken Vorjahr vs. aktuelles Jahr */}
                  <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-center pt-1">
                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                        <span className="text-[var(--text-muted)]">
                          Vorjahr {jahr - 1}
                        </span>
                        <span className="font-medium text-[var(--text-secondary)]">
                          {z.verbrauch_vorjahr_tausendstel !== null
                            ? `${formatTausendstel(z.verbrauch_vorjahr_tausendstel)} ${z.einheit_label}`
                            : "—"}
                        </span>
                      </div>
                      <svg
                        viewBox="0 0 1000 8"
                        preserveAspectRatio="none"
                        className="h-2 w-full overflow-hidden rounded-full"
                        role="img"
                        aria-label={`Vorjahresverbrauch ${jahr - 1}`}
                      >
                        <rect
                          x={0}
                          y={0}
                          width={1000}
                          height={8}
                          rx={4}
                          fill="var(--bg-subtle)"
                        />
                        {vjUnits > 0 && (
                          <rect
                            x={0}
                            y={0}
                            width={vjUnits}
                            height={8}
                            rx={4}
                            fill="var(--chart-expense)"
                          />
                        )}
                      </svg>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                        <span className="text-[var(--text-muted)]">
                          Verbrauch {jahr}
                        </span>
                        <span className="font-semibold text-[var(--text-primary)]">
                          {z.verbrauch_aktuell_tausendstel !== null
                            ? `${formatTausendstel(z.verbrauch_aktuell_tausendstel)} ${z.einheit_label}`
                            : "—"}
                        </span>
                      </div>
                      <svg
                        viewBox="0 0 1000 8"
                        preserveAspectRatio="none"
                        className="h-2 w-full overflow-hidden rounded-full"
                        role="img"
                        aria-label={`Verbrauch ${jahr}`}
                      >
                        <rect
                          x={0}
                          y={0}
                          width={1000}
                          height={8}
                          rx={4}
                          fill="var(--bg-subtle)"
                        />
                        {aktUnits > 0 && (
                          <rect
                            x={0}
                            y={0}
                            width={aktUnits}
                            height={8}
                            rx={4}
                            fill="var(--accent)"
                          />
                        )}
                      </svg>
                    </div>

                    <div className="text-right text-xs tabular-nums md:min-w-[5.5rem]">
                      <div className="text-[11px] text-[var(--text-muted)]">
                        Abweichung
                      </div>
                      <div
                        className={`font-semibold ${
                          z.abweichung_prozent_zehntel === null
                            ? "text-[var(--text-muted)]"
                            : z.abweichung_prozent_zehntel > 150
                              ? "text-amber-700 dark:text-amber-300"
                              : z.abweichung_prozent_zehntel < 0
                                ? "text-[var(--accent-text)]"
                                : "text-[var(--text-primary)]"
                        }`}
                      >
                        {z.abweichung_prozent_zehntel !== null
                          ? formatAbweichungZehntel(z.abweichung_prozent_zehntel)
                          : "—"}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Aufklappbare Ablese-Historie (flache Hairline-Tabelle ohne inneren Kasten) */}
                {isExpanded && (
                  <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/45 px-5 py-3.5">
                    {historie === undefined ? (
                      showHistorieLoading ? (
                        <div className="text-xs text-[var(--text-muted)]">
                          Ablese-Historie wird geladen …
                        </div>
                      ) : null
                    ) : historie.length === 0 ? (
                      <div className="text-xs text-[var(--text-muted)]">
                        Noch keine Ablesungen für diesen Zähler gespeichert.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs tabular-nums">
                          <thead>
                            <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                              <th className="py-1.5 pr-4">Datum</th>
                              <th className="py-1.5 pr-4">Anlass</th>
                              <th className="py-1.5 pr-4 text-right">Stand</th>
                              <th className="py-1.5 pr-4">Notiz</th>
                              <th className="py-1.5 text-right">Aktion</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-hairline)]">
                            {historie.map((s) => (
                              <tr
                                key={s.id}
                                className="text-[var(--text-secondary)]"
                              >
                                <td className="py-2 pr-4 font-medium text-[var(--text-primary)]">
                                  {formatDatum(s.datum)}
                                </td>
                                <td className="py-2 pr-4">
                                  {ANLASS_LABEL[s.anlass]}
                                </td>
                                <td className="py-2 pr-4 text-right font-semibold text-[var(--text-primary)]">
                                  {formatTausendstel(s.stand_tausendstel)}{" "}
                                  {z.einheit_label}
                                </td>
                                <td className="py-2 pr-4 text-[var(--text-muted)]">
                                  {s.notiz ?? "—"}
                                </td>
                                <td className="py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingDelete({
                                        kind: "stand",
                                        id: s.id,
                                        zaehlerId: z.zaehler_id,
                                        datum: s.datum,
                                      })
                                    }
                                    className="btn-destructive-outline px-2 py-1 text-xs"
                                    title="Ablesung löschen"
                                    aria-label={`Ablesung vom ${formatDatum(s.datum)} löschen`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Zähler anlegen / bearbeiten */}
      {zaehlerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="zaehler-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingZaehler) {
              setZaehlerModalOpen(false);
            }
          }}
        >
          <div className="card w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
              <h3
                id="zaehler-modal-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                {editingZaehler ? "Zähler bearbeiten" : "Neuen Zähler anlegen"}
              </h3>
              <button
                type="button"
                disabled={savingZaehler}
                onClick={() => setZaehlerModalOpen(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveZaehler(e)}
              className="flex-1 overflow-y-auto p-6 space-y-4"
            >
              {modalError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Objekt *
                  </label>
                  <select
                    value={formObjektId}
                    onChange={(e) => {
                      setFormObjektId(Number(e.target.value));
                      setFormEinheitId(null);
                    }}
                    className="input-field"
                  >
                    {objekte.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.bezeichnung}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Einheit
                  </label>
                  <select
                    value={formEinheitId === null ? "" : String(formEinheitId)}
                    onChange={(e) =>
                      setFormEinheitId(
                        e.target.value === "" ? null : Number(e.target.value),
                      )
                    }
                    className="input-field"
                  >
                    <option value="">Allgemeinzähler (Gesamtobjekt)</option>
                    {formEinheiten.map((einh) => (
                      <option key={einh.id} value={einh.id}>
                        {einh.bezeichnung}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Zählerart *
                  </label>
                  <select
                    value={formArt}
                    onChange={(e) => {
                      const next = e.target.value as ZaehlerArt;
                      setFormArt(next);
                      if (!editingZaehler) {
                        setFormEinheitLabel(ART_DEFAULT_EINHEIT[next]);
                      }
                    }}
                    className="input-field"
                  >
                    {(Object.keys(ART_LABEL) as ZaehlerArt[]).map((art) => (
                      <option key={art} value={art}>
                        {ART_LABEL[art]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Messeinheit *
                  </label>
                  <select
                    value={formEinheitLabel}
                    onChange={(e) =>
                      setFormEinheitLabel(
                        e.target.value as ZaehlerEinheitLabel,
                      )
                    }
                    className="input-field"
                  >
                    <option value="m³">m³</option>
                    <option value="kWh">kWh</option>
                    <option value="Einheiten">Einheiten</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Zählernummer *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. KW-EG-4410"
                    value={formNummer}
                    onChange={(e) => setFormNummer(e.target.value)}
                    className="input-field font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Eichfrist bis
                  </label>
                  <input
                    type="date"
                    value={formEichfrist}
                    onChange={(e) => setFormEichfrist(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Bezeichnung *
                </label>
                <input
                  type="text"
                  required
                  placeholder="z. B. Kaltwasser Küche/Bad EG links"
                  value={formBezeichnung}
                  onChange={(e) => setFormBezeichnung(e.target.value)}
                  className="input-field"
                />
              </div>

              {editingZaehler && (
                <ToggleSwitch
                  checked={formAktiv}
                  onChange={setFormAktiv}
                  label="Zähler ist aktiv"
                  size="sm"
                />
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingZaehler}
                  onClick={() => setZaehlerModalOpen(false)}
                  className="btn-secondary"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={savingZaehler}
                  className="btn-primary"
                >
                  {savingZaehler ? "Speichert …" : "Speichern"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Einzelablesung erfassen */}
      {ablesungTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ablesung-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingAblesung) {
              setAblesungTarget(null);
            }
          }}
        >
          <div className="card w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4">
              <div>
                <h3
                  id="ablesung-modal-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  Ablesung erfassen
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  {ablesungTarget.bezeichnung} ({ablesungTarget.zaehlernummer})
                </p>
              </div>
              <button
                type="button"
                disabled={savingAblesung}
                onClick={() => setAblesungTarget(null)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveAblesung(e)}
              className="p-6 space-y-4"
            >
              {modalError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Ablesedatum *
                  </label>
                  <input
                    type="date"
                    required
                    value={ablesungDatum}
                    onChange={(e) => setAblesungDatum(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Anlass *
                  </label>
                  <select
                    value={ablesungAnlass}
                    onChange={(e) =>
                      setAblesungAnlass(e.target.value as ZaehlerAnlass)
                    }
                    className="input-field"
                  >
                    {(Object.keys(ANLASS_LABEL) as ZaehlerAnlass[]).map((a) => (
                      <option key={a} value={a}>
                        {ANLASS_LABEL[a]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Zählerstand ({ablesungTarget.einheit_label}) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="z. B. 194,500"
                  value={ablesungStandText}
                  onChange={(e) => setAblesungStandText(e.target.value)}
                  className="input-field tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Notiz (optional)
                </label>
                <input
                  type="text"
                  value={ablesungNotiz}
                  onChange={(e) => setAblesungNotiz(e.target.value)}
                  className="input-field"
                  placeholder="z. B. Selbstablesung"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingAblesung}
                  onClick={() => setAblesungTarget(null)}
                  className="btn-secondary"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={savingAblesung}
                  className="btn-primary"
                >
                  {savingAblesung ? "Speichert …" : "Speichern"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Zähler wechseln */}
      {wechselTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wechsel-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingWechsel) {
              setWechselTarget(null);
            }
          }}
        >
          <div className="card w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
              <div>
                <h3
                  id="wechsel-modal-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  Zähler wechseln: {wechselTarget.zaehlernummer}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Dokumentiert Endstand des alten Zählers und verknüpft nahtlos
                  den neuen Zähler.
                </p>
              </div>
              <button
                type="button"
                disabled={savingWechsel}
                onClick={() => setWechselTarget(null)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveWechsel(e)}
              className="flex-1 overflow-y-auto p-6 space-y-4"
            >
              {modalError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Wechseldatum *
                  </label>
                  <input
                    type="date"
                    required
                    value={wechselDatum}
                    onChange={(e) => setWechselDatum(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Endstand alter Zähler ({wechselTarget.einheit_label}) *
                  </label>
                  <input
                    type="text"
                    required
                    value={wechselEndstandText}
                    onChange={(e) => setWechselEndstandText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Neue Zählernummer *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. KW-EG-5120"
                    value={wechselNeueNummer}
                    onChange={(e) => setWechselNeueNummer(e.target.value)}
                    className="input-field font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Anfangsstand neu ({wechselTarget.einheit_label}) *
                  </label>
                  <input
                    type="text"
                    required
                    value={wechselAnfangsstandText}
                    onChange={(e) => setWechselAnfangsstandText(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Bezeichnung (neu)
                  </label>
                  <input
                    type="text"
                    value={wechselNeueBezeichnung}
                    onChange={(e) => setWechselNeueBezeichnung(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Eichfrist bis (neu)
                  </label>
                  <input
                    type="date"
                    value={wechselNeueEichfrist}
                    onChange={(e) => setWechselNeueEichfrist(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Notiz (optional)
                </label>
                <input
                  type="text"
                  value={wechselNotiz}
                  onChange={(e) => setWechselNotiz(e.target.value)}
                  className="input-field"
                  placeholder="z. B. Turnuswechsel Eichamt"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingWechsel}
                  onClick={() => setWechselTarget(null)}
                  className="btn-secondary"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={savingWechsel}
                  className="btn-primary"
                >
                  {savingWechsel ? "Wechselt …" : "Wechsel speichern"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Stapel-Ablesung */}
      {stapelOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="stapel-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingStapel) {
              setStapelOpen(false);
            }
          }}
        >
          <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4 shrink-0">
              <div>
                <h3
                  id="stapel-modal-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  Stapel-Ablesung erfassen
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Alle aktiven Zähler eines Objekts an einem Stichtag gemeinsam
                  ablesen. Leere Zeilen werden übersprungen.
                </p>
              </div>
              <button
                type="button"
                disabled={savingStapel}
                onClick={() => setStapelOpen(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveStapel(e)}
              className="flex-1 overflow-y-auto p-6 space-y-4"
            >
              {modalError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Objekt *
                  </label>
                  <select
                    value={stapelObjektId}
                    onChange={(e) =>
                      setStapelObjektId(Number(e.target.value))
                    }
                    className="input-field"
                  >
                    {objekte.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.bezeichnung}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Ablesedatum *
                  </label>
                  <input
                    type="date"
                    required
                    value={stapelDatum}
                    onChange={(e) => setStapelDatum(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Anlass *
                  </label>
                  <select
                    value={stapelAnlass}
                    onChange={(e) =>
                      setStapelAnlass(e.target.value as ZaehlerAnlass)
                    }
                    className="input-field"
                  >
                    <option value="jahresablesung">Jahresablesung</option>
                    <option value="einzug">Einzug</option>
                    <option value="auszug">Auszug</option>
                    <option value="zwischenstand">Zwischenstand</option>
                  </select>
                </div>
              </div>

              {stapelZaehlerListe.length === 0 ? (
                <div className="surface-panel p-6 text-center text-xs text-[var(--text-muted)]">
                  Keine aktiven Zähler für dieses Objekt vorhanden.
                </div>
              ) : (
                <div className="surface-panel overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        <th className="px-4 py-2">Zähler</th>
                        <th className="px-4 py-2">Einheit</th>
                        <th className="px-4 py-2 text-right">Letzter Stand</th>
                        <th className="px-4 py-2">Neuer Stand</th>
                        <th className="px-4 py-2">Notiz</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {stapelZaehlerListe.map((z) => (
                        <tr key={z.zaehler_id}>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-[var(--text-primary)]">
                              {z.bezeichnung}
                            </div>
                            <div className="font-mono text-[11px] text-[var(--text-muted)]">
                              {ART_LABEL[z.art]} · {z.zaehlernummer}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-[var(--text-secondary)]">
                            {z.einheit_bezeichnung ?? "Allgemeinzähler"}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-[var(--text-secondary)]">
                            {z.letzter_stand ? (
                              <>
                                <div>
                                  {formatTausendstel(
                                    z.letzter_stand.stand_tausendstel,
                                  )}{" "}
                                  {z.einheit_label}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)]">
                                  {formatDatum(z.letzter_stand.datum)}
                                </div>
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                placeholder={
                                  z.letzter_stand
                                    ? formatTausendstel(
                                        z.letzter_stand.stand_tausendstel,
                                      )
                                    : "0,000"
                                }
                                value={stapelStaende[z.zaehler_id] ?? ""}
                                onChange={(e) =>
                                  setStapelStaende((prev) => ({
                                    ...prev,
                                    [z.zaehler_id]: e.target.value,
                                  }))
                                }
                                className="input-field w-28 py-1 px-2 text-right text-xs tabular-nums"
                              />
                              <span className="text-[var(--text-muted)]">
                                {z.einheit_label}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <input
                              type="text"
                              placeholder="optional"
                              value={stapelNotizen[z.zaehler_id] ?? ""}
                              onChange={(e) =>
                                setStapelNotizen((prev) => ({
                                  ...prev,
                                  [z.zaehler_id]: e.target.value,
                                }))
                              }
                              className="input-field py-1 px-2 text-xs"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingStapel}
                  onClick={() => setStapelOpen(false)}
                  className="btn-secondary"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={savingStapel || stapelZaehlerListe.length === 0}
                  className="btn-primary"
                >
                  {savingStapel ? "Speichert …" : "Stapel-Ablesung sichern"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={
          pendingDelete?.kind === "zaehler"
            ? "Zähler löschen"
            : "Ablesung löschen"
        }
        message={
          pendingDelete?.kind === "zaehler"
            ? `Zähler „${pendingDelete.label}“ inkl. aller Ablesestände wirklich löschen?`
            : pendingDelete?.kind === "stand"
              ? `Ablesung vom ${formatDatum(pendingDelete.datum)} wirklich löschen?`
              : ""
        }
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setPendingDelete(null);
        }}
        onConfirm={() => void executeDelete()}
      />
    </div>
  );
}
