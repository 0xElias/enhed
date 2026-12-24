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
import { formatCent, formatDatum, formatIban, getHeuteIso } from "../lib/format";
import { KOSTENARTEN_KATALOG } from "../lib/kostenarten";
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
  mietkonditionen_liste,
  objekte_liste,
  vertraege_liste,
} from "../lib/tauri";

interface BankImportViewProps {
  embedded?: boolean;
}

export function BankImportView({ embedded = false }: BankImportViewProps = {}) {
  const [einstellungen, setEinstellungen] = useState<Einstellungen | null>(
    null,
  );
  const [objekte, setObjekte] = useState<Objekt[]>([]);
  const [einheiten, setEinheiten] = useState<Einheit[]>([]);
  const [vertraege, setVertraege] = useState<Vertrag[]>([]);
  const [konditionenByVertrag, setKonditionenByVertrag] = useState<
    Record<number, Mietkondition[]>
  >({});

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
  const [umsaetze, setUmsaetze] = useState<BankumsatzMitVorschlag[]>([]);
  const [manualOpenId, setManualOpenId] = useState<number | null>(null);
  const [manualArt, setManualArt] = useState<Buchungsart>("ausgabe");
  const [manualObjektId, setManualObjektId] = useState<number>(0);
  const [manualEinheitId, setManualEinheitId] = useState<number | null>(null);
  const [manualVertragId, setManualVertragId] = useState<number | null>(null);
  const [manualKostenart, setManualKostenart] = useState<
    KostenartSchluessel | ""
  >("instandhaltung");
  const [manualBeschreibung, setManualBeschreibung] = useState("");

  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [savingProfil, setSavingProfil] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const loadSeqRef = useRef(0);
  const previewSeqRef = useRef(0);

  const loadAll = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [einst, objs, einhs, verts, ums] = await Promise.all([
        einstellungen_laden(),
        objekte_liste(),
        einheiten_liste(),
        vertraege_liste(),
        bankumsaetze_mit_vorschlaegen(
          statusFilter === "alle" ? null : statusFilter,
        ),
      ]);
      if (seq !== loadSeqRef.current) return;

      const kondEntries = await Promise.all(
        verts.map(async (v) => [v.id, await mietkonditionen_liste(v.id)] as const),
      );
      if (seq !== loadSeqRef.current) return;

      const kMap: Record<number, Mietkondition[]> = {};
      for (const [vid, list] of kondEntries) {
        kMap[vid] = list;
      }

      setEinstellungen(einst);
      setObjekte(objs);
      setEinheiten(einhs);
      setVertraege(verts);
      setUmsaetze(ums);
      setKonditionenByVertrag(kMap);

      if (objs.length > 0) {
        setManualObjektId((cur) => cur || objs[0].id);
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Bankimport-Daten konnten nicht geladen werden.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [statusFilter]);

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
      setError(null);
      try {
        const res = await csv_vorschau(
          pfad,
          sepOverride ?? (trennzeichen || null),
          (encOverride ?? encoding) === "auto" ? null : (encOverride ?? encoding),
          skipOverride ?? ueberspringeZeilen,
          browserText,
        );
        if (seq !== previewSeqRef.current) return;
        setVorschau(res);
        setTrennzeichen(res.erkanntes_trennzeichen);
        autoMapColumns(res.spalten);
      } catch (err) {
        if (seq !== previewSeqRef.current) return;
        setError(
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
    setCsvPfad(pfad);
    setCsvBrowserInhalt(null);
    setCsvDateiName(pfad.split(/[/\\]/).pop() ?? pfad);
    setImportErgebnis(null);
    await refreshPreview(pfad, null);
  }

  async function handleBrowserFile(file: File) {
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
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
      setError(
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
      encoding: encoding === "auto" ? "utf-8" : encoding,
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
    if (!spalteDatum || !spalteBetrag) {
      setError("Bitte mindestens Buchungstag- und Betrag-Spalte zuordnen.");
      return;
    }
    setSavingProfil(true);
    setError(null);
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
      setEinstellungen(updated);
      setSelectedProfilId(profil.id);
      saveProfilScope(profil.id, kontoScope);
      setInfoMsg(`Bankprofil „${profil.name}“ gespeichert.`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Bankprofil konnte nicht gespeichert werden.",
      );
    } finally {
      setSavingProfil(false);
    }
  }

  async function handleImportCsv() {
    if (!csvPfad || importing) return;
    if (!spalteDatum || !spalteBetrag) {
      setError("Bitte Spalten für Buchungstag und Betrag auswählen.");
      return;
    }
    setImporting(true);
    setError(null);
    setInfoMsg(null);
    setImportAutoStats(null);
    try {
      const profil = buildCurrentProfil();
      if (selectedProfilId) {
        saveProfilScope(selectedProfilId, kontoScope);
      }
      const res = await csv_importieren(csvPfad, profil, csvBrowserInhalt);
      setImportErgebnis(res);

      const offeneRoh = await bankumsaetze_mit_vorschlaegen("offen");
      const erweitert = erweitereVorschlaegeFuerScope(
        offeneRoh,
        kontoScope,
        vertraege,
        einheiten,
        konditionenByVertrag,
      );

      let autoVerbucht = 0;
      if (autoAbgleichAktiv) {
        for (const item of erweitert) {
          if (!istSicherFuerAutoAbgleich(item)) continue;
          const v = item.vorschlaege[0];
          if (v.typ === "miete_ist" && v.objekt_id) {
            await bankumsatz_als_buchung_zuordnen({
              bankumsatz_id: item.bankumsatz.id,
              buchungsart: "miete_ist",
              objekt_id: v.objekt_id,
              einheit_id: v.einheit_id,
              vertrag_id: v.vertrag_id,
              kostenart: null,
              aussteller: v.mietername ?? item.bankumsatz.gegenpartei,
              beschreibung: item.bankumsatz.verwendungszweck ?? "Mieteinnahme",
              leistungszeitraum_von: item.bankumsatz.buchungstag,
              leistungszeitraum_bis: item.bankumsatz.buchungstag,
              lohnanteil_35a_cent: 0,
            });
            autoVerbucht += 1;
          } else if (v.typ === "offene_buchung" && v.buchung_id) {
            await bankumsatz_mit_offener_buchung_abgleichen(
              item.bankumsatz.id,
              v.buchung_id,
            );
            autoVerbucht += 1;
          }
        }
      }

      setImportAutoStats({
        autoVerbucht,
        nochOffen: Math.max(0, erweitert.length - autoVerbucht),
      });
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "CSV-Import ist fehlgeschlagen.",
      );
    } finally {
      setImporting(false);
    }
  }

  async function acceptMieteVorschlag(
    item: BankumsatzMitVorschlag,
    vIdx: number,
  ) {
    const v = item.vorschlaege[vIdx];
    if (!v || !v.objekt_id || busyAction) return;
    setBusyAction(true);
    setError(null);
    try {
      await bankumsatz_als_buchung_zuordnen({
        bankumsatz_id: item.bankumsatz.id,
        buchungsart: "miete_ist",
        objekt_id: v.objekt_id,
        einheit_id: v.einheit_id,
        vertrag_id: v.vertrag_id,
        kostenart: null,
        aussteller: v.mietername ?? item.bankumsatz.gegenpartei,
        beschreibung: item.bankumsatz.verwendungszweck ?? "Mieteinnahme",
        leistungszeitraum_von: item.bankumsatz.buchungstag,
        leistungszeitraum_bis: item.bankumsatz.buchungstag,
        lohnanteil_35a_cent: 0,
      });
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Miete konnte nicht verbucht werden.",
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function acceptOffeneBuchung(bankumsatzId: number, buchungId: number) {
    if (busyAction) return;
    setBusyAction(true);
    setError(null);
    try {
      await bankumsatz_mit_offener_buchung_abgleichen(bankumsatzId, buchungId);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Offene Rechnung konnte nicht abgeglichen werden.",
      );
    } finally {
      setBusyAction(false);
    }
  }

  const angezeigteUmsaetze = useMemo(
    () =>
      erweitereVorschlaegeFuerScope(
        umsaetze,
        kontoScope,
        vertraege,
        einheiten,
        konditionenByVertrag,
      ),
    [umsaetze, kontoScope, vertraege, einheiten, konditionenByVertrag],
  );

  const eindeutigeVorschlaege = angezeigteUmsaetze.filter(
    (item) =>
      item.bankumsatz.status === "offen" && item.vorschlaege.length === 1,
  );

  async function acceptAlleEindeutigen() {
    if (eindeutigeVorschlaege.length === 0 || busyAction) return;
    setBusyAction(true);
    setError(null);
    setInfoMsg(null);
    try {
      let count = 0;
      for (const item of eindeutigeVorschlaege) {
        const v = item.vorschlaege[0];
        if (!v) continue;
        if (v.typ === "miete_ist" && v.objekt_id) {
          await bankumsatz_als_buchung_zuordnen({
            bankumsatz_id: item.bankumsatz.id,
            buchungsart: "miete_ist",
            objekt_id: v.objekt_id,
            einheit_id: v.einheit_id,
            vertrag_id: v.vertrag_id,
            kostenart: null,
            aussteller: v.mietername ?? item.bankumsatz.gegenpartei,
            beschreibung: item.bankumsatz.verwendungszweck ?? "Mieteinnahme",
            leistungszeitraum_von: item.bankumsatz.buchungstag,
            leistungszeitraum_bis: item.bankumsatz.buchungstag,
            lohnanteil_35a_cent: 0,
          });
          count += 1;
        } else if (v.typ === "offene_buchung" && v.buchung_id) {
          await bankumsatz_mit_offener_buchung_abgleichen(
            item.bankumsatz.id,
            v.buchung_id,
          );
          count += 1;
        }
      }
      setInfoMsg(
        `${count} eindeutige Bankumsätze automatisch zugeordnet.`,
      );
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Sammelübernahme konnte nicht abgeschlossen werden.",
      );
    } finally {
      setBusyAction(false);
    }
  }

  function openManualZuordnung(item: BankumsatzMitVorschlag) {
    const u = item.bankumsatz;
    const heute = getHeuteIso();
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
            v.vertragsbeginn <= heute &&
            (!v.vertragsende || v.vertragsende >= heute),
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
      setError("Bitte ein Objekt für die Zuordnung auswählen.");
      return;
    }
    setBusyAction(true);
    setError(null);
    try {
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
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Zuordnung konnte nicht gespeichert werden.",
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleIgnorieren(bankumsatzId: number) {
    if (busyAction) return;
    setBusyAction(true);
    setError(null);
    try {
      await bankumsatz_ignorieren(bankumsatzId);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Bankumsatz konnte nicht ignoriert werden.",
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleStatusZuruecksetzen(bankumsatzId: number) {
    if (busyAction) return;
    setBusyAction(true);
    setError(null);
    try {
      await bankumsatz_status_zuruecksetzen(bankumsatzId);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Status konnte nicht zurückgesetzt werden.",
      );
    } finally {
      setBusyAction(false);
    }
  }

  return (
    <div className="w-full space-y-6">
      {!embedded && (
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Bankimport (CSV) &amp; Abgleich
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Kontoauszüge als CSV einlesen, Duplikate automatisch überspringen sowie Mieten und offene Rechnungen abgleichen.
          </p>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {infoMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
          {infoMsg}
        </div>
      )}

      {/* Bereich 1: CSV-Import & Spaltenzuordnung */}
      <section className="card p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            1. Bank-CSV einlesen
          </h2>

          {einstellungen && einstellungen.csv_profile.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[var(--text-muted)]">Gespeichertes Bankprofil:</span>
              <select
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
                className="input-field py-1 max-w-[220px]"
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
            if (file && !isTauriRuntime()) {
              void handleBrowserFile(file);
            }
          }}
          className={`rounded-xl border-2 border-dashed p-5 flex flex-wrap items-center justify-between gap-4 ${
            dragOver
              ? "border-[var(--accent)] bg-[var(--accent-soft)]"
              : "border-[var(--border-strong)] bg-[var(--bg-subtle)]"
          }`}
        >
          <div className="space-y-1">
            <div className="text-sm font-medium text-[var(--text-primary)]">
              {csvDateiName
                ? `Gewählte Datei: ${csvDateiName}`
                : "Bank-CSV-Datei wählen (UTF-8 oder Windows-1252)"}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Sichere Duplikaterkennung auch bei zwei identischen Zahlungen am selben Tag.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isTauriRuntime() ? (
              <button
                type="button"
                onClick={() => void handleSelectTauriCsv()}
                className="btn-primary"
              >
                <FolderOpen className="h-4 w-4" />
                CSV-Datei wählen
              </button>
            ) : (
              <>
                <label className="btn-primary cursor-pointer">
                  <Upload className="h-4 w-4" />
                  CSV-Datei wählen
                  <input
                    type="file"
                    accept=".csv,.txt"
                    className="hidden"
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
            )}
          </div>
        </div>

        {/* Kontozuordnung & Hintergrund-Abgleich */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Kontozuordnung dieser CSV / dieses Profils
              </label>
              <select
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
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Objekt
                </label>
                <select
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
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Einheit
                </label>
                <select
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

          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoAbgleichAktiv}
              onChange={(e) => {
                const next = e.target.checked;
                setAutoAbgleichAktiv(next);
                saveAutoAbgleichAktiv(next);
              }}
              className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
            />
            <span>
              Eindeutige Mieten &amp; offene Rechnungen beim Import automatisch
              im Hintergrund verbuchen
            </span>
          </label>
        </div>

        {/* Vorschau & Spaltenzuordnung */}
        {vorschau && (
          <div className="space-y-4 pt-2 border-t border-[var(--border-hairline)]">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Trennzeichen
                </label>
                <select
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
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Zeichensatz (Encoding)
                </label>
                <select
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
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Kopfzeilen überspringen
                </label>
                <input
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

            {/* Spaltenzuordnung */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Buchungstag *
                </label>
                <select
                  value={spalteDatum}
                  onChange={(e) => setSpalteDatum(e.target.value)}
                  className="input-field"
                >
                  <option value="">— wählen —</option>
                  {vorschau.spalten.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Betrag *
                </label>
                <select
                  value={spalteBetrag}
                  onChange={(e) => setSpalteBetrag(e.target.value)}
                  className="input-field"
                >
                  <option value="">— wählen —</option>
                  {vorschau.spalten.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Gegenpartei
                </label>
                <select
                  value={spalteGegenpartei}
                  onChange={(e) => setSpalteGegenpartei(e.target.value)}
                  className="input-field"
                >
                  <option value="">— optional —</option>
                  {vorschau.spalten.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  IBAN
                </label>
                <select
                  value={spalteIban}
                  onChange={(e) => setSpalteIban(e.target.value)}
                  className="input-field"
                >
                  <option value="">— optional —</option>
                  {vorschau.spalten.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Verwendungszweck
                </label>
                <select
                  value={spalteZweck}
                  onChange={(e) => setSpalteZweck(e.target.value)}
                  className="input-field"
                >
                  <option value="">— optional —</option>
                  {vorschau.spalten.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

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
                            className="py-1.5 px-3 text-[var(--text-secondary)] whitespace-nowrap max-w-[220px] truncate"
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
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                    Profilname
                  </label>
                  <input
                    type="text"
                    value={profilName}
                    onChange={(e) => setProfilName(e.target.value)}
                    className="input-field w-56"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveProfil()}
                  disabled={savingProfil}
                  className="btn-secondary"
                >
                  <Save className="h-4 w-4" />
                  {savingProfil ? "Speichert …" : "Bankprofil speichern"}
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleImportCsv()}
                disabled={importing || !spalteDatum || !spalteBetrag}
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
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 p-4 text-sm text-emerald-950 dark:text-emerald-100 space-y-1">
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

        <p className="text-xs text-[var(--text-muted)]">
          Hinweis: Automatischer Bankabruf (FinTS / Open Banking) ist für eine
          künftige Ausbaustufe vorgesehen – mit gespeicherten Profilen und
          Hintergrund-Abgleich lassen sich Exporte bis dahin in einem Schritt
          verbuchen.
        </p>
      </section>

      {/* Bereich 2: Abgleich importierter Bankumsätze */}
      <section className="card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              2. Bankumsätze abgleichen ({angezeigteUmsaetze.length})
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Automatische Vorschläge nach Konto-Zuordnung, Mieter-IBAN, Name, Warmmiete und offenen Rechnungen.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {statusFilter === "offen" && eindeutigeVorschlaege.length >= 1 && (
              <button
                type="button"
                onClick={() => void acceptAlleEindeutigen()}
                disabled={busyAction}
                className="btn-primary px-3 py-1.5 text-xs"
              >
                <Check className="h-3.5 w-3.5" />
                Alle {eindeutigeVorschlaege.length} eindeutigen Vorschläge übernehmen
              </button>
            )}
            {(["offen", "zugeordnet", "ignoriert", "alle"] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-lg px-3 py-1.5 font-medium capitalize transition-colors ${
                    statusFilter === st
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {st}
                </button>
              ),
            )}
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-[var(--text-muted)]">
            Bankumsätze werden geladen …
          </div>
        ) : angezeigteUmsaetze.length === 0 ? (
          <div className="p-10 text-center text-sm text-[var(--text-muted)]">
            Keine Bankumsätze in diesem Status vorhanden.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {angezeigteUmsaetze.map((item) => {
              const u = item.bankumsatz;
              const isManualOpen = manualOpenId === u.id;
              return (
                <div key={u.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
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

                    <div
                      className={`text-lg font-bold tabular-nums whitespace-nowrap ${
                        u.betrag_cent >= 0 ? "text-[var(--accent-text)]" : "text-[var(--text-primary)]"
                      }`}
                    >
                      {formatCent(u.betrag_cent)}
                    </div>
                  </div>

                  {/* Automatische Vorschläge */}
                  {u.status === "offen" && item.vorschlaege.length > 0 && (
                    <div className="space-y-2">
                      {item.vorschlaege.map((v, vIdx) => (
                        <div
                          key={vIdx}
                          className="rounded-lg border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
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

                          {v.typ === "miete_ist" ? (
                            <button
                              type="button"
                              onClick={() => void acceptMieteVorschlag(item, vIdx)}
                              disabled={busyAction}
                              className="btn-primary text-xs px-3 py-1.5"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Als Miete (Ist) verbuchen
                            </button>
                          ) : v.buchung_id !== null ? (
                            <button
                              type="button"
                              onClick={() =>
                                void acceptOffeneBuchung(u.id, v.buchung_id!)
                              }
                              disabled={busyAction}
                              className="btn-primary text-xs px-3 py-1.5"
                            >
                              <Link2 className="h-3.5 w-3.5" />
                              Rechnung auf bezahlt setzen
                            </button>
                          ) : null}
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
                          disabled={busyAction}
                          className="btn-secondary text-xs px-3 py-1.5"
                        >
                          Manuell zuordnen
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleIgnorieren(u.id)}
                          disabled={busyAction}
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
                        onClick={() => void handleStatusZuruecksetzen(u.id)}
                        disabled={busyAction}
                        className="btn-secondary text-xs px-3 py-1.5"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Auf offen zurücksetzen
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
                          <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                            Buchungsart
                          </label>
                          <select
                            value={manualArt}
                            onChange={(e) =>
                              setManualArt(e.target.value as Buchungsart)
                            }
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

                        <div>
                          <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                            Objekt *
                          </label>
                          <select
                            value={manualObjektId}
                            onChange={(e) => {
                              setManualObjektId(Number(e.target.value));
                              setManualEinheitId(null);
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
                            Einheit (optional)
                          </label>
                          <select
                            value={manualEinheitId ?? ""}
                            onChange={(e) =>
                              setManualEinheitId(
                                e.target.value ? Number(e.target.value) : null,
                              )
                            }
                            className="input-field"
                          >
                            <option value="">Gesamtobjekt</option>
                            {einheiten
                              .filter((e) => e.objekt_id === manualObjektId)
                              .map((einh) => (
                                <option key={einh.id} value={einh.id}>
                                  {einh.bezeichnung}
                                </option>
                              ))}
                          </select>
                        </div>

                        {(manualArt === "miete_ist" ||
                          manualArt === "kaution" ||
                          manualArt === "nk_abrechnung_vorjahr") && (
                          <div>
                            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                              Vertrag
                            </label>
                            <select
                              value={manualVertragId ?? ""}
                              onChange={(e) =>
                                setManualVertragId(
                                  e.target.value
                                    ? Number(e.target.value)
                                    : null,
                                )
                              }
                              className="input-field"
                            >
                              <option value="">— Vertrag wählen —</option>
                              {vertraege.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.mietername}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        {(manualArt === "ausgabe" ||
                          manualArt === "gutschrift") && (
                          <div>
                            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                              Kostenart
                            </label>
                            <select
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
                        <div className="flex-1 min-w-[200px]">
                          <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                            Beschreibung
                          </label>
                          <input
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
                          disabled={busyAction}
                          className="btn-secondary"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="submit"
                          disabled={busyAction}
                          className="btn-primary"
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
      </section>
    </div>
  );
}
