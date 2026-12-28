import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  Check,
  CheckCircle2,
  FolderOpen,
  Link2,
  RotateCcw,
  Save,
  Sparkles,
  Upload,
} from "lucide-react";
import type {
  BankumsatzMitVorschlag,
  BankumsatzStatus,
  Buchungsart,
  CsvImportErgebnis,
  CsvProfil,
  CsvVorschau,
  Einheit,
  Einstellungen,
  KostenartSchluessel,
  Mietkondition,
  Objekt,
  Vertrag,
} from "../types/domain";
import { formatCent, formatDatum, formatIban } from "../lib/format";
import { KOSTENARTEN_KATALOG } from "../lib/kostenarten";
import { useAsyncState } from "../hooks/useAsyncState";
import {
  defaultScope,
  erweitereVorschlaegeFuerScope,
  istSicherFuerAutoAbgleich,
  loadAutoAbgleichAktiv,
  loadProfilScope,
  saveAutoAbgleichAktiv,
  saveProfilScope,
  type BankKontoScope,
} from "../lib/bankMatching";
import {
  bankumsatz_als_buchung_zuordnen,
  bankumsatz_ignorieren,
  bankumsatz_mit_offener_buchung_abgleichen,
  bankumsatz_status_zuruecksetzen,
  bankumsaetze_mit_vorschlaegen,
  csv_importieren,
  csv_vorschau,
  dialog_datei_waehlen,
  einheiten_liste,
  einstellungen_laden,
  einstellungen_speichern,
  isTauriRuntime,
  mietkonditionen_nach_vertrag,
  objekte_liste,
  vertraege_liste,
} from "../lib/tauri";
import { BookingAssignment } from "./ui/BookingAssignment";
import { SegmentedControl, ToggleSwitch } from "./ui/ActionControls";
import { ConfirmDialog } from "./ConfirmDialog";
import { ListCardHeader } from "./ui/ListCardHeader";

interface BankImportViewProps {
  embedded?: boolean;
}

interface BankImportSnapshot {
  einstellungen: Einstellungen;
  objekte: Objekt[];
  einheiten: Einheit[];
  vertraege: Vertrag[];
  umsaetze: BankumsatzMitVorschlag[];
  konditionenByVertrag: Record<number, Mietkondition[]>;
}

async function applySuggestion(item: BankumsatzMitVorschlag, index = 0) {
  const v = item.vorschlaege[index];
  const u = item.bankumsatz;
  if (v?.typ === "miete_ist" && v.objekt_id) {
    await bankumsatz_als_buchung_zuordnen({
      bankumsatz_id: u.id,
      buchungsart: "miete_ist",
      objekt_id: v.objekt_id,
      einheit_id: v.einheit_id,
      vertrag_id: v.vertrag_id,
      kostenart: null,
      aussteller: v.mietername ?? u.gegenpartei,
      beschreibung: u.verwendungszweck ?? "Mieteinnahme",
      leistungszeitraum_von: u.buchungstag,
      leistungszeitraum_bis: u.buchungstag,
      lohnanteil_35a_cent: 0,
    });
  } else if (v?.typ === "offene_buchung" && v.buchung_id) {
    await bankumsatz_mit_offener_buchung_abgleichen(u.id, v.buchung_id);
  } else {
    throw new Error("Die Zuordnung ist unvollständig. Bitte prüfen Sie diesen Umsatz.");
  }
}

export function BankImportView({ embedded = false }: BankImportViewProps = {}) {
  const {
    data: snapshot,
    error: loadError,
    hasLoaded,
    isLoading: loading,
    showInitialLoading,
    run: runLoad,
    setData: setSnapshot,
  } = useAsyncState<BankImportSnapshot>();
  const einstellungen = snapshot?.einstellungen ?? null;
  const objekte = snapshot?.objekte ?? [];
  const einheiten = snapshot?.einheiten ?? [];
  const vertraege = snapshot?.vertraege ?? [];
  const umsaetze = snapshot?.umsaetze ?? [];
  const konditionenByVertrag = snapshot?.konditionenByVertrag ?? {};

  // CSV-Upload & Vorschau
  const [csvPfad, setCsvPfad] = useState<string>("");
  const [csvBrowserInhalt, setCsvBrowserInhalt] = useState<string | null>(null);
  const [csvDateiName, setCsvDateiName] = useState<string>("");
  const [vorschau, setVorschau] = useState<CsvVorschau | null>(null);
  const [importErgebnis, setImportErgebnis] =
    useState<CsvImportErgebnis | null>(null);
  const [importAutoStats, setImportAutoStats] = useState<{
    autoVerbucht: number;
    nochOffen: number;
  } | null>(null);

  // Profil / Spaltenzuordnung & Kontostruktur
  const [selectedProfilId, setSelectedProfilId] = useState<string>("");
  const [profilName, setProfilName] = useState("Meine Bank (CSV)");
  const [kontoScope, setKontoScope] = useState<BankKontoScope>(defaultScope);
  const [autoAbgleichAktiv, setAutoAbgleichAktiv] = useState<boolean>(() =>
    loadAutoAbgleichAktiv(),
  );
  const [trennzeichen, setTrennzeichen] = useState(";");
  const [encoding, setEncoding] = useState("auto");
  const [ueberspringeZeilen, setUeberspringeZeilen] = useState(0);
  const [spalteDatum, setSpalteDatum] = useState("");
  const [spalteBetrag, setSpalteBetrag] = useState("");
  const [spalteGegenpartei, setSpalteGegenpartei] = useState("");
  const [spalteIban, setSpalteIban] = useState("");
  const [spalteZweck, setSpalteZweck] = useState("");

  // Abgleich-Liste
  const [statusFilter, setStatusFilter] = useState<BankumsatzStatus | "alle">(
    "offen",
  );
  const [manualOpenId, setManualOpenId] = useState<number | null>(null);
  const [manualArt, setManualArt] = useState<Buchungsart>("ausgabe");
  const [manualObjektId, setManualObjektId] = useState<number>(0);
  const [manualEinheitId, setManualEinheitId] = useState<number | null>(null);
  const [manualVertragId, setManualVertragId] = useState<number | null>(null);
  const [manualKostenart, setManualKostenart] = useState<
    KostenartSchluessel | ""
  >("instandhaltung");
  const [manualBeschreibung, setManualBeschreibung] = useState("");

  const [importing, setImporting] = useState(false);
  const [savingProfil, setSavingProfil] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [resetTarget, setResetTarget] = useState<BankumsatzMitVorschlag["bankumsatz"] | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const locked = busyAction || importing || loading;
  const [actionError, setActionError] = useState<string | null>(null);
  const error = actionError ?? loadError;
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const previewSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewSeqRef.current += 1;
    };
  }, []);

  const loadAll = useCallback(async () => {
    setActionError(null);
    const result = await runLoad(async () => {
      const [einst, objs, einhs, verts, ums, kMap] = await Promise.all([
        einstellungen_laden(),
        objekte_liste(),
        einheiten_liste(),
        vertraege_liste(),
        bankumsaetze_mit_vorschlaegen(null),
        mietkonditionen_nach_vertrag(),
      ]);

      return {
        einstellungen: einst,
        objekte: objs,
        einheiten: einhs,
        vertraege: verts,
        umsaetze: ums,
        konditionenByVertrag: kMap,
      };
    }, "Bankimport-Daten konnten nicht geladen werden.");

    if (result && result.objekte.length > 0) {
      setManualObjektId((cur) => cur || result.objekte[0].id);
    }
  }, [runLoad]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function applyProfil(p: CsvProfil) {
    setSelectedProfilId(p.id);
    setProfilName(p.name);
    setKontoScope(loadProfilScope(p.id));
    setTrennzeichen(p.trennzeichen);
    setEncoding(p.encoding);
    setUeberspringeZeilen(p.ueberspringe_zeilen);
    setSpalteDatum(p.spalte_buchungstag);
    setSpalteBetrag(p.spalte_betrag);
    setSpalteGegenpartei(p.spalte_gegenpartei ?? "");
    setSpalteIban(p.spalte_iban ?? "");
    setSpalteZweck(p.spalte_verwendungszweck ?? "");
  }

  function autoMapColumns(spalten: string[]) {
    const find = (patterns: string[]) =>
      spalten.find((s) =>
        patterns.some((p) => s.toLowerCase().includes(p)),
      ) ?? "";
    setSpalteDatum((cur) =>
      cur && spalten.includes(cur)
        ? cur
        : find(["buchungstag", "valuta", "datum", "date"]),
    );
    setSpalteBetrag((cur) =>
      cur && spalten.includes(cur)
        ? cur
        : find(["betrag", "umsatz", "amount"]),
    );
    setSpalteGegenpartei((cur) =>
      cur && spalten.includes(cur)
        ? cur
        : find(["beguenstigt", "begünstigt", "empfaenger", "name", "auftraggeber"]),
    );
    setSpalteIban((cur) =>
      cur && spalten.includes(cur) ? cur : find(["iban", "kontonummer"]),
    );
    setSpalteZweck((cur) =>
      cur && spalten.includes(cur)
        ? cur
        : find(["verwendungszweck", "zweck", "text", "beschreibung"]),
    );
  }

  const refreshPreview = useCallback(
    async (
      pfad: string,
      browserText: string | null,
      sepOverride?: string,
      encOverride?: string,
      skipOverride?: number,
    ) => {
      const seq = ++previewSeqRef.current;
      setPreviewReady(false);
      setActionError(null);
      try {
        const res = await csv_vorschau(
          pfad,
          sepOverride ?? (trennzeichen || null),
          (encOverride ?? encoding) === "auto" ? null : (encOverride ?? encoding),
          skipOverride ?? ueberspringeZeilen,
          browserText,
        );
        if (!mountedRef.current || seq !== previewSeqRef.current) return;
        setVorschau(res);
        setPreviewReady(true);
        setTrennzeichen(res.erkanntes_trennzeichen);
        autoMapColumns(res.spalten);
      } catch (err) {
        if (!mountedRef.current || seq !== previewSeqRef.current) return;
        setActionError(
          err instanceof Error
            ? err.message
            : "CSV-Vorschau konnte nicht geladen werden.",
        );
      }
    },
    [trennzeichen, encoding, ueberspringeZeilen],
  );

  async function handleSelectTauriCsv() {
    const pfad = await dialog_datei_waehlen([
      { name: "CSV-Dateien", extensions: ["csv", "txt"] },
    ]);
    if (!pfad) return;
    setVorschau(null);
    setCsvPfad(pfad);
    setCsvBrowserInhalt(null);
    setCsvDateiName(pfad.split(/[/\\]/).pop() ?? pfad);
    setImportErgebnis(null);
    await refreshPreview(pfad, null);
  }

  async function handleBrowserFile(file: File) {
    setActionError(null);
    try {
      const seq = ++previewSeqRef.current;
      setVorschau(null);
      const buffer = await file.arrayBuffer();
      if (seq !== previewSeqRef.current || !mountedRef.current) return;
      let text = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
      if (text.includes("\uFFFD")) {
        text = new TextDecoder("windows-1252").decode(buffer);
      }
      setCsvPfad(file.name);
      setCsvBrowserInhalt(text);
      setCsvDateiName(file.name);
      setImportErgebnis(null);
      await refreshPreview(file.name, text);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "CSV-Datei konnte nicht gelesen werden.",
      );
    }
  }

  function buildCurrentProfil(): CsvProfil {
    return {
      id:
        selectedProfilId ||
        profilName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") ||
        `profil-${Date.now()}`,
      name: profilName.trim() || "Bankprofil",
      trennzeichen: trennzeichen || ";",
      encoding: encoding === "auto" ? (vorschau?.erkanntes_encoding ?? "utf-8") : encoding,
      ueberspringe_zeilen: ueberspringeZeilen,
      spalte_buchungstag: spalteDatum,
      spalte_betrag: spalteBetrag,
      spalte_gegenpartei: spalteGegenpartei || null,
      spalte_iban: spalteIban || null,
      spalte_verwendungszweck: spalteZweck || null,
    };
  }

  async function handleSaveProfil() {
    if (!einstellungen || savingProfil) return;
    if (!spalteDatum || !spalteBetrag || spalteDatum === spalteBetrag) {
      setActionError("Bitte mindestens Buchungstag- und Betrag-Spalte zuordnen.");
      return;
    }
    setSavingProfil(true);
    setActionError(null);
    const profil = buildCurrentProfil();
    const existingIdx = einstellungen.csv_profile.findIndex(
      (p) => p.id === profil.id,
    );
    const nextProfiles =
      existingIdx >= 0
        ? einstellungen.csv_profile.map((p, i) =>
            i === existingIdx ? profil : p,
          )
        : [...einstellungen.csv_profile, profil];

    try {
      const updated = await einstellungen_speichern({
        ...einstellungen,
        csv_profile: nextProfiles,
      });
      setSnapshot((prev) =>
        prev ? { ...prev, einstellungen: updated } : prev,
      );
      setSelectedProfilId(profil.id);
      saveProfilScope(profil.id, kontoScope);
      setInfoMsg(`Bankprofil „${profil.name}“ gespeichert.`);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Bankprofil konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingProfil(false);
    }
  }

  async function handleImportCsv() {
    if (!csvPfad || locked || !previewReady) return;
    if (!spalteDatum || !spalteBetrag || spalteDatum === spalteBetrag) {
      setActionError("Bitte Spalten für Buchungstag und Betrag auswählen.");
      return;
    }
    setImporting(true);
    setActionError(null);
    setInfoMsg(null);
    setImportAutoStats(null);
    setImportErgebnis(null);
    let imported = false;
    let autoVerbucht = 0;
    try {
      const profil = buildCurrentProfil();
      if (selectedProfilId) {
        saveProfilScope(selectedProfilId, kontoScope);
      }
      // Nur Umsätze dieses Imports automatisch verbuchen. Bereits offene
      // Zahlungen können zu einem völlig anderen Bankprofil gehören.
      const vorher = autoAbgleichAktiv
        ? new Set((await bankumsaetze_mit_vorschlaegen(null)).map((item) => item.bankumsatz.id))
        : null;
      const res = await csv_importieren(csvPfad, profil, csvBrowserInhalt);
      imported = true;
      setImportErgebnis(res);

      if (vorher && res.neu_importiert > 0) {
        const neu = (await bankumsaetze_mit_vorschlaegen("offen"))
          .filter((item) => !vorher.has(item.bankumsatz.id));
        if (neu.length !== res.neu_importiert) {
          throw new Error("Die Liste hat sich geändert. Bitte ordnen Sie die neuen Umsätze einzeln zu.");
        }
        const items = erweitereVorschlaegeFuerScope(neu, kontoScope, vertraege, einheiten, konditionenByVertrag);
        for (const item of items.filter(istSicherFuerAutoAbgleich)) {
          await applySuggestion(item);
          autoVerbucht++;
        }
      }
      setImportAutoStats({ autoVerbucht, nochOffen: res.neu_importiert - autoVerbucht });
      await loadAll();
    } catch (err) {
      if (imported) await loadAll();
      const reason = err instanceof Error ? err.message : "Bitte überprüfen Sie die Datei.";
      setActionError(imported
        ? `CSV importiert. Nach ${autoVerbucht} Zuordnungen wurde der Abgleich gestoppt. ${reason}`
        : `CSV-Import fehlgeschlagen. ${reason}`);
    } finally {
      setImporting(false);
    }
  }

  async function runAction(action: () => Promise<unknown>) {
    if (locked) return;
    setBusyAction(true);
    setActionError(null);
    setInfoMsg(null);
    try {
      await action();
      await loadAll();
    } catch (err) {
      // Bei einem Teilfehler bereits verbuchte Umsätze aus der offenen Liste nehmen.
      await loadAll();
      setActionError(err instanceof Error ? err.message : "Die Zuordnung konnte nicht gespeichert werden.");
    } finally {
      setBusyAction(false);
    }
  }

  const angezeigteUmsaetze = useMemo(
    () =>
      erweitereVorschlaegeFuerScope(
        statusFilter === "alle" ? umsaetze : umsaetze.filter((item) => item.bankumsatz.status === statusFilter),
        kontoScope,
        vertraege,
        einheiten,
        konditionenByVertrag,
      ),
    [umsaetze, statusFilter, kontoScope, vertraege, einheiten, konditionenByVertrag],
  );

  const eindeutigeVorschlaege = angezeigteUmsaetze.filter(istSicherFuerAutoAbgleich);

  async function acceptAlleEindeutigen() {
    await runAction(async () => {
      let count = 0;
      try {
        for (const item of eindeutigeVorschlaege) {
          await applySuggestion(item);
          count++;
        }
      } finally {
        setInfoMsg(`${count} von ${eindeutigeVorschlaege.length} Umsätzen zugeordnet.`);
      }
    });
    setConfirmBatch(false);
  }

  function openManualZuordnung(item: BankumsatzMitVorschlag) {
    const u = item.bankumsatz;
    setManualOpenId(u.id);
    setManualArt(u.betrag_cent >= 0 ? "miete_ist" : "ausgabe");
    const defaultObj =
      kontoScope.typ === "alle"
        ? (objekte[0]?.id ?? 0)
        : kontoScope.objektId;
    const defaultEinh =
      kontoScope.typ === "einheit" ? kontoScope.einheitId : null;
    const aktiverVertrag = defaultEinh
      ? vertraege.find(
          (v) =>
            v.einheit_id === defaultEinh &&
            v.vertragsbeginn <= u.buchungstag &&
            (!v.vertragsende || v.vertragsende >= u.buchungstag),
        )
      : undefined;
    setManualObjektId(defaultObj);
    setManualEinheitId(defaultEinh);
    setManualVertragId(
      u.betrag_cent >= 0 && aktiverVertrag ? aktiverVertrag.id : null,
    );
    setManualKostenart(u.betrag_cent < 0 ? "instandhaltung" : "");
    setManualBeschreibung(u.verwendungszweck ?? u.gegenpartei ?? "");
  }

  async function submitManualZuordnung(e: React.FormEvent, bankumsatzId: number) {
    e.preventDefault();
    if (busyAction) return;
    if (!manualObjektId) {
      setActionError("Bitte ein Objekt für die Zuordnung auswählen.");
      return;
    }
    await runAction(async () => {
      const u = umsaetze.find((x) => x.bankumsatz.id === bankumsatzId)?.bankumsatz;
      await bankumsatz_als_buchung_zuordnen({
        bankumsatz_id: bankumsatzId,
        buchungsart: manualArt,
        objekt_id: manualObjektId,
        einheit_id: manualEinheitId,
        vertrag_id: manualVertragId,
        kostenart:
          manualArt === "ausgabe" || manualArt === "gutschrift"
            ? manualKostenart || null
            : null,
        aussteller: u?.gegenpartei ?? null,
        beschreibung: manualBeschreibung.trim() || null,
        leistungszeitraum_von: u?.buchungstag ?? null,
        leistungszeitraum_bis: u?.buchungstag ?? null,
        lohnanteil_35a_cent: 0,
      });
      setManualOpenId(null);
    });
  }

  return (
    <div className="w-full space-y-6">
      {!embedded && (
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Bankimport (CSV) &amp; Abgleich
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Kontoauszüge als CSV einlesen, Duplikate automatisch überspringen sowie Mieten und offene Rechnungen abgleichen.
          </p>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {infoMsg && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
          {infoMsg}
        </div>
      )}

      {/* Bereich 1: CSV-Import & Spaltenzuordnung */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.25rem]">
          <h2 className="section-heading">
            1. Bank-CSV einlesen
          </h2>

          {einstellungen && einstellungen.csv_profile.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[var(--text-muted)]">Gespeichertes Bankprofil:</span>
              <select
                aria-label="Gespeichertes Bankprofil"
                disabled={importing}
                value={selectedProfilId}
                onChange={(e) => {
                  const p = einstellungen.csv_profile.find(
                    (x) => x.id === e.target.value,
                  );
                  if (p) {
                    applyProfil(p);
                    if (csvPfad) {
                      void refreshPreview(
                        csvPfad,
                        csvBrowserInhalt,
                        p.trennzeichen,
                        p.encoding,
                        p.ueberspringe_zeilen,
                      );
                    }
                  }
                }}
                className="input-field py-1 max-w-[14rem]"
              >
                <option value="">— Profil wählen —</option>
                {einstellungen.csv_profile.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <fieldset disabled={importing} className="surface-panel min-w-0 divide-y divide-[var(--border-hairline)] overflow-hidden">
          {/* Datei-Auswahl / Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (!importing && file && !isTauriRuntime()) {
                void handleBrowserFile(file);
              }
            }}
            className={`p-5 transition-colors ${
              dragOver ? "bg-[var(--accent-soft)]" : ""
            }`}
          >
            <ListCardHeader
              stackBelow="lg"
              className="items-center"
              actions={
                isTauriRuntime() ? (
                  <button
                    type="button"
                    onClick={() => void handleSelectTauriCsv()}
                    className={vorschau ? "btn-secondary" : "btn-primary"}
                  >
                    <FolderOpen className="h-4 w-4" />
                    CSV-Datei wählen
                  </button>
                ) : (
                  <>
                    <label className={`cursor-pointer focus-within:ring-2 focus-within:ring-[var(--accent-ring)] ${vorschau ? "btn-secondary" : "btn-primary"}`}>
                      <Upload className="h-4 w-4" />
                      CSV-Datei wählen
                      <input
                        type="file"
                        accept=".csv,.txt"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleBrowserFile(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const demoCsv =
                          "Buchungstag;Beguenstigter/Zahlungspflichtiger;Kontonummer/IBAN;Verwendungszweck;Betrag\n" +
                          "02.04.2026;Hannah Weber;DE44500105175407324931;Miete April 2026;1.090,00\n" +
                          "03.04.2026;Bezirksschornsteinfeger K. Meier;DE12500105170648489890;Kehrgebuehr 2026-118;-118,50\n";
                        setCsvPfad("demo-bankauszug.csv");
                        setCsvBrowserInhalt(demoCsv);
                        setCsvDateiName("demo-bankauszug.csv");
                        setImportErgebnis(null);
                        setImportAutoStats(null);
                        void refreshPreview("demo-bankauszug.csv", demoCsv);
                      }}
                      className="btn-secondary"
                    >
                      Beispiel-CSV laden
                    </button>
                  </>
                )
              }
            >
              <div className="space-y-1">
                <div className="text-sm font-medium text-[var(--text-primary)]">
                  {csvDateiName
                    ? `Gewählte Datei: ${csvDateiName}`
                    : "Bank-CSV-Datei wählen (UTF-8 oder Windows-1252)"}
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  {vorschau ? "Prüfen Sie Datum und Betrag in der Vorschau, bevor Sie importieren." : "Zuerst sehen Sie eine Vorschau. Erst beim Import werden Umsätze gespeichert."}
                </p>
              </div>
            </ListCardHeader>
          </div>

          {/* Kontozuordnung & Hintergrund-Abgleich */}
          <div className="p-5 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="BankImportView-kontoScope" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Kontozuordnung dieser CSV / dieses Profils
              </label>
              <select id="BankImportView-kontoScope"
                value={kontoScope.typ}
                onChange={(e) => {
                  const typ = e.target.value as BankKontoScope["typ"];
                  if (typ === "alle") {
                    setKontoScope({ typ: "alle" });
                  } else if (typ === "objekt") {
                    const objId =
                      kontoScope.typ !== "alle"
                        ? kontoScope.objektId
                        : (objekte[0]?.id ?? 0);
                    setKontoScope({ typ: "objekt", objektId: objId });
                  } else {
                    const objId =
                      kontoScope.typ !== "alle"
                        ? kontoScope.objektId
                        : (objekte[0]?.id ?? 0);
                    const einhId =
                      einheiten.find((x) => x.objekt_id === objId)?.id ?? 0;
                    setKontoScope({
                      typ: "einheit",
                      objektId: objId,
                      einheitId: einhId,
                    });
                  }
                }}
                className="input-field"
              >
                <option value="alle">Alle Objekte (Sammelkonto)</option>
                <option value="objekt">Ein bestimmtes Objekt (Objektkonto)</option>
                <option value="einheit">Eine bestimmte Einheit (Einheitskonto)</option>
              </select>
            </div>

            {kontoScope.typ !== "alle" && (
              <div>
                <label htmlFor="BankImportView-kontoObjekt" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Objekt
                </label>
                <select id="BankImportView-kontoObjekt"
                  value={kontoScope.objektId}
                  onChange={(e) => {
                    const nextObjId = Number(e.target.value);
                    if (kontoScope.typ === "objekt") {
                      setKontoScope({ typ: "objekt", objektId: nextObjId });
                    } else {
                      const nextEinhId =
                        einheiten.find((x) => x.objekt_id === nextObjId)?.id ?? 0;
                      setKontoScope({
                        typ: "einheit",
                        objektId: nextObjId,
                        einheitId: nextEinhId,
                      });
                    }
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
            )}

            {kontoScope.typ === "einheit" && (
              <div>
                <label htmlFor="BankImportView-kontoEinheit" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Einheit
                </label>
                <select id="BankImportView-kontoEinheit"
                  value={kontoScope.einheitId}
                  onChange={(e) =>
                    setKontoScope({
                      typ: "einheit",
                      objektId: kontoScope.objektId,
                      einheitId: Number(e.target.value),
                    })
                  }
                  className="input-field"
                >
                  {einheiten
                    .filter((x) => x.objekt_id === kontoScope.objektId)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.bezeichnung}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>

          <ToggleSwitch
            checked={autoAbgleichAktiv}
            onChange={(next) => {
              setAutoAbgleichAktiv(next);
              saveAutoAbgleichAktiv(next);
            }}
            label="Neue Umsätze beim Import automatisch zuordnen"
            description="Bei einem passenden Vorschlag wird die Miete gebucht oder die Rechnung als bezahlt markiert. Ausgeschaltet können Sie jeden Vorschlag selbst prüfen."
          />
        </div>

        {/* Vorschau & Spaltenzuordnung */}
        {vorschau && (
          <div className="space-y-4 p-5">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label htmlFor="BankImportView-trennzeichen" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Trennzeichen
                </label>
                <select id="BankImportView-trennzeichen"
                  value={trennzeichen}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTrennzeichen(val);
                    void refreshPreview(csvPfad, csvBrowserInhalt, val);
                  }}
                  className="input-field"
                >
                  <option value=";">Semikolon (;)</option>
                  <option value=",">Komma (,)</option>
                  <option value={"\t"}>Tabulator</option>
                </select>
              </div>
              <div>
                <label htmlFor="BankImportView-encoding" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Zeichensatz (Encoding)
                </label>
                <select id="BankImportView-encoding"
                  value={encoding}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEncoding(val);
                    void refreshPreview(
                      csvPfad,
                      csvBrowserInhalt,
                      trennzeichen,
                      val,
                    );
                  }}
                  className="input-field"
                >
                  <option value="auto">Automatisch (UTF-8 / Win-1252)</option>
                  <option value="utf-8">UTF-8</option>
                  <option value="windows-1252">Windows-1252 (ANSI)</option>
                </select>
              </div>
              <div>
                <label htmlFor="BankImportView-ueberspringeZeilen" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Kopfzeilen überspringen
                </label>
                <input id="BankImportView-ueberspringeZeilen"
                  type="number"
                  min={0}
                  max={30}
                  value={ueberspringeZeilen}
                  onChange={(e) => {
                    const val = Math.max(0, Number(e.target.value) || 0);
                    setUeberspringeZeilen(val);
                    void refreshPreview(
                      csvPfad,
                      csvBrowserInhalt,
                      trennzeichen,
                      encoding,
                      val,
                    );
                  }}
                  className="input-field tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Erkannte Datenzeilen
                </label>
                <div className="input-field bg-[var(--bg-subtle)] tabular-nums">
                  {vorschau.gesamtzeilen} Zeilen ({vorschau.erkanntes_encoding})
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {([
                ["Buchungstag *", spalteDatum, setSpalteDatum],
                ["Betrag *", spalteBetrag, setSpalteBetrag],
                ["Gegenpartei", spalteGegenpartei, setSpalteGegenpartei],
                ["IBAN", spalteIban, setSpalteIban],
                ["Verwendungszweck", spalteZweck, setSpalteZweck],
              ] as const).map(([label, value, setValue]) => (
                <label key={label} className="block min-w-0 text-xs font-semibold text-[var(--text-secondary)]">
                  {label}
                  <select value={value} onChange={(e) => setValue(e.target.value)}
                    className="input-field mt-1 font-normal">
                    <option value="">{label.endsWith("*") ? "Spalte wählen" : "Optional"}</option>
                    {vorschau.spalten.map((s, index) => <option key={index} value={s}>{s}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {(!spalteDatum || !spalteBetrag || spalteDatum === spalteBetrag) && (
              <p role="status" className="text-sm text-amber-800 dark:text-amber-300">
                Wählen Sie für Buchungstag und Betrag zwei verschiedene Spalten aus.
              </p>
            )}

            {/* Beispielzeilen-Vorschau */}
            {vorschau.beispielzeilen.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
                      {vorschau.spalten.map((col) => (
                        <th key={col} className="py-2 px-3 font-semibold">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {vorschau.beispielzeilen.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {vorschau.spalten.map((_, cIdx) => (
                          <td
                            key={cIdx}
                            className="py-1.5 px-3 text-[var(--text-secondary)] whitespace-nowrap max-w-[14rem] truncate"
                          >
                            {row[cIdx] ?? ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Profil speichern + Import starten */}
            <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label htmlFor="BankImportView-profilName" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Profilname
                  </label>
                  <input id="BankImportView-profilName"
                    type="text"
                    value={profilName}
                    onChange={(e) => setProfilName(e.target.value)}
                    className="input-field w-56"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveProfil()}
                  disabled={savingProfil || !previewReady}
                  className="btn-secondary"
                >
                  <Save className="h-4 w-4" />
                  {savingProfil ? "Speichert …" : "Bankprofil speichern"}
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleImportCsv()}
                disabled={locked || !previewReady || !spalteDatum || !spalteBetrag || spalteDatum === spalteBetrag}
                className="btn-primary"
              >
                <Upload className="h-4 w-4" />
                {importing ? "Importiert …" : "CSV jetzt importieren"}
              </button>
            </div>
          </div>
        )}

        {/* Import-Ergebnis */}
        {importErgebnis && (
          <div className="bg-emerald-50/70 dark:bg-emerald-950/35 p-5 text-sm text-emerald-950 dark:text-emerald-100 space-y-1">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              CSV-Import abgeschlossen ({importErgebnis.gesamt_zeilen} Zeilen)
            </div>
            <div className="text-xs text-emerald-900 dark:text-emerald-200">
              Neu importiert:{" "}
              <strong>{importErgebnis.neu_importiert}</strong> · Duplikate übersprungen:{" "}
              <strong>{importErgebnis.duplikate_uebersprungen}</strong> · Fehlerzeilen:{" "}
              <strong>{importErgebnis.fehler_zeilen.length}</strong>
              {importAutoStats && (
                <>
                  {" "}
                  · Automatisch verbucht:{" "}
                  <strong>{importAutoStats.autoVerbucht}</strong> · Noch offen zur Prüfung:{" "}
                  <strong>{importAutoStats.nochOffen}</strong>
                </>
              )}
            </div>
            {importErgebnis.fehler_zeilen.length > 0 && (
              <ul className="mt-2 list-disc list-inside text-xs text-rose-800 dark:text-rose-200">
                {importErgebnis.fehler_zeilen.slice(0, 5).map((f) => (
                  <li key={f.zeile}>
                    Zeile {f.zeile}: {f.grund}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        </fieldset>
      </section>

      {/* Bereich 2: Abgleich importierter Bankumsätze */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 min-h-[2.5rem]">
          <div>
            <h2 className="section-heading tabular-nums">
              2. Bankumsätze abgleichen
              {hasLoaded ? ` (${angezeigteUmsaetze.length})` : ""}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Prüfen Sie die Vorschläge. Passt keiner, wählen Sie „Manuell zuordnen“.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {hasLoaded && statusFilter === "offen" && eindeutigeVorschlaege.length > 1 && (
              <button
                type="button"
                onClick={() => setConfirmBatch(true)}
                disabled={locked}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                <Check className="h-3.5 w-3.5" />
                {eindeutigeVorschlaege.length} Vorschläge übernehmen
              </button>
            )}
            <SegmentedControl ariaLabel="Bankumsätze filtern" size="sm"
              options={[
                { value: "offen", label: "Offen" },
                { value: "zugeordnet", label: "Zugeordnet" },
                { value: "ignoriert", label: "Ignoriert" },
                { value: "alle", label: "Alle" },
              ]} value={statusFilter} onChange={setStatusFilter} />
          </div>
        </div>

        <div className="surface-panel overflow-hidden">

        {!hasLoaded ? (
          <div
            className="p-10 text-center text-sm text-[var(--text-muted)]"
            aria-busy={loading}
          >
            {showInitialLoading ? "Bankumsätze werden geladen …" : "\u00A0"}
          </div>
        ) : angezeigteUmsaetze.length === 0 ? (
          <div className="p-10 text-center text-sm text-[var(--text-muted)]">
            {umsaetze.length === 0
              ? "Wählen Sie oben den Kontoauszug Ihrer Bank als CSV-Datei aus."
              : statusFilter === "offen"
                ? "Alle Umsätze sind bearbeitet. Unter „Alle“ sehen Sie den vollständigen Verlauf."
                : "Für diese Auswahl gibt es keine Umsätze."}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {angezeigteUmsaetze.map((item) => {
              const u = item.bankumsatz;
              const isManualOpen = manualOpenId === u.id;
              return (
                <div key={u.id} className="p-5 space-y-3">
                  <ListCardHeader
                    stackBelow="md"
                    actions={
                      <div
                        className={`text-lg font-bold tabular-nums whitespace-nowrap ${
                          u.betrag_cent >= 0 ? "text-[var(--accent-text)]" : "text-[var(--text-primary)]"
                        }`}
                      >
                        {formatCent(u.betrag_cent)}
                      </div>
                    }
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                          {formatDatum(u.buchungstag)}
                        </span>
                        <span className="font-semibold text-[var(--text-primary)]">
                          {u.gegenpartei ?? "Unbekannte Gegenpartei"}
                        </span>
                        {u.iban && (
                          <span className="font-mono text-xs text-[var(--text-muted)]">
                            {formatIban(u.iban)}
                          </span>
                        )}
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                            u.status === "offen"
                              ? "bg-amber-50 text-amber-800 dark:text-amber-300 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900/60"
                              : u.status === "zugeordnet"
                                ? "bg-emerald-50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900/60"
                                : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-strong)]"
                          }`}
                        >
                          {u.status}
                        </span>
                      </div>
                      <p className="text-sm text-[var(--text-secondary)]">
                        {u.verwendungszweck ?? "Kein Verwendungszweck"}
                      </p>
                    </div>
                  </ListCardHeader>

                  {/* Automatische Vorschläge */}
                  {u.status === "offen" && item.vorschlaege.length > 0 && (
                    <div className="space-y-2">
                      {item.vorschlaege.map((v, vIdx) => (
                        <div
                          key={vIdx}
                          className="rounded-lg border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 py-2.5"
                        >
                          <ListCardHeader
                            stackBelow="lg"
                            className="items-center"
                            actions={
                              v.typ === "miete_ist" ? (
                                <button
                                  type="button"
                                  onClick={() => void runAction(() => applySuggestion(item, vIdx))}
                                  disabled={locked}
                                  className="btn-ghost text-xs px-3 py-1.5"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Als Miete (Ist) verbuchen
                                </button>
                              ) : v.buchung_id !== null ? (
                                <button
                                  type="button"
                                  onClick={() => void runAction(() => applySuggestion(item, vIdx))}
                                  disabled={locked}
                                  className="btn-ghost text-xs px-3 py-1.5"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                  Rechnung auf bezahlt setzen
                                </button>
                              ) : undefined
                            }
                          >
                            <div className="flex items-start gap-2 text-xs text-[var(--text-primary)]">
                              <Sparkles className="h-4 w-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
                              <div>
                                <div className="font-semibold">{v.grund}</div>
                                <div className="text-[var(--accent-text)]">
                                  {v.typ === "miete_ist"
                                    ? `Mietvertrag: ${v.mietername ?? "Mieter"}`
                                    : `Offene Rechnung: ${v.aussteller ?? "Aussteller"} · ${
                                        v.verwendungszweck ?? ""
                                      }`}
                                </div>
                              </div>
                            </div>
                          </ListCardHeader>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Aktionen */}
                  <div className="flex flex-wrap items-center gap-2">
                    {u.status === "offen" && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            isManualOpen
                              ? setManualOpenId(null)
                              : openManualZuordnung(item)
                          }
                          disabled={locked}
                          className="btn-secondary text-xs px-3 py-1.5"
                        >
                          Manuell zuordnen
                        </button>
                        <button
                          type="button"
                          onClick={() => void runAction(() => bankumsatz_ignorieren(u.id))}
                          disabled={locked}
                          className="btn-secondary text-xs px-3 py-1.5 text-[var(--text-secondary)]"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Ignorieren
                        </button>
                      </>
                    )}

                    {u.status !== "offen" && (
                      <button
                        type="button"
                        onClick={() => {
                          if (u.status === "zugeordnet") setResetTarget(u);
                          else void runAction(() => bankumsatz_status_zuruecksetzen(u.id));
                        }}
                        disabled={locked}
                        className={u.status === "zugeordnet" ? "btn-destructive-outline text-xs" : "btn-secondary text-xs"}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {u.status === "zugeordnet" ? "Zuordnung aufheben" : "Wieder öffnen"}
                      </button>
                    )}
                  </div>

                  {/* Manuelle Zuordnung */}
                  {isManualOpen && u.status === "offen" && (
                    <form
                      onSubmit={(e) => void submitManualZuordnung(e, u.id)}
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div>
                          <label htmlFor="BankImportView-manualArt" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                            Buchungsart
                          </label>
                          <select id="BankImportView-manualArt"
                            value={manualArt}
                            onChange={(e) => {
                              const art = e.target.value as Buchungsart;
                              setManualArt(art);
                              if (art === "ausgabe" || art === "gutschrift") setManualVertragId(null);
                            }}
                            className="input-field"
                          >
                            <option value="miete_ist">Miete Ist</option>
                            <option value="kaution">Kaution</option>
                            <option value="nk_abrechnung_vorjahr">
                              NK-Abrechnung Vorjahr
                            </option>
                            <option value="ausgabe">Ausgabe</option>
                            <option value="gutschrift">Gutschrift</option>
                          </select>
                        </div>

                        <BookingAssignment
                          objekte={objekte} einheiten={einheiten} vertraege={vertraege}
                          objektId={manualObjektId} einheitId={manualEinheitId} vertragId={manualVertragId}
                          onObjekt={setManualObjektId} onEinheit={setManualEinheitId} onVertrag={setManualVertragId}
                          showVertrag={manualArt !== "ausgabe" && manualArt !== "gutschrift"}
                        />

                        {(manualArt === "ausgabe" ||
                          manualArt === "gutschrift") && (
                          <div>
                            <label htmlFor="BankImportView-manualKostenart" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                              Kostenart
                            </label>
                            <select id="BankImportView-manualKostenart"
                              value={manualKostenart}
                              onChange={(e) =>
                                setManualKostenart(
                                  e.target.value as KostenartSchluessel | "",
                                )
                              }
                              className="input-field"
                            >
                              <option value="">— Ohne Kostenart —</option>
                              {KOSTENARTEN_KATALOG.map((k) => (
                                <option key={k.schluessel} value={k.schluessel}>
                                  {k.bezeichnung}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-end gap-3">
                        <div className="flex-1 min-w-[12.5rem]">
                          <label htmlFor="BankImportView-manualBeschreibung" className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                            Beschreibung
                          </label>
                          <input id="BankImportView-manualBeschreibung"
                            type="text"
                            value={manualBeschreibung}
                            onChange={(e) =>
                              setManualBeschreibung(e.target.value)
                            }
                            className="input-field"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setManualOpenId(null)}
                          disabled={locked}
                          className="btn-secondary"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="submit"
                          disabled={locked}
                          className="btn-secondary"
                        >
                          {busyAction ? "Speichert …" : "Als Buchung speichern"}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
        </div>
      </section>
      <ConfirmDialog
        open={resetTarget !== null}
        title="Zuordnung aufheben?"
        message={resetTarget
          ? `Umsatz über ${formatCent(resetTarget.betrag_cent)} vom ${formatDatum(resetTarget.buchungstag)}. Verknüpfte Buchungen ohne Beleg werden gelöscht. Rechnungen mit Beleg werden wieder als offen angezeigt.`
          : ""}
        confirmLabel="Zuordnung aufheben"
        busy={busyAction}
        onCancel={() => setResetTarget(null)}
        onConfirm={async () => {
          if (resetTarget) await runAction(() => bankumsatz_status_zuruecksetzen(resetTarget.id));
          setResetTarget(null);
        }}
      />
      <ConfirmDialog
        open={confirmBatch}
        title="Vorschläge übernehmen?"
        message={`Anzahl der Zuordnungen: ${eindeutigeVorschlaege.length}. Enhed bucht die vorgeschlagenen Mieten und markiert passende Rechnungen als bezahlt. Prüfen Sie die Vorschläge vor der Bestätigung.`}
        confirmLabel="Jetzt zuordnen"
        destructive={false}
        busy={busyAction}
        onCancel={() => setConfirmBatch(false)}
        onConfirm={() => void acceptAlleEindeutigen()}
      />
    </div>
  );
}
