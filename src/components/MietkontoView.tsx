import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Calendar, Mail, Wallet } from "lucide-react";
import type { MietkontoUebersicht, Vertrag } from "../types/domain";
import { formatCent, formatDatum, getHeuteIso } from "../lib/format";
import { mietkonto_berechnen, vertraege_liste } from "../lib/tauri";
import { ZahlungserinnerungModal } from "./ZahlungserinnerungModal";

interface MietkontoViewProps {
  initialVertragId?: number | null;
  onInitialVertragHandled?: () => void;
  onOpenSettings?: () => void;
}

function saldoStatusMeta(saldoCent: number): {
  label: string;
  badgeClass: string;
  textClass: string;
} {
  if (saldoCent < 0) {
    return {
      label: "Rückstand",
      badgeClass:
        "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900/60",
      textClass: "text-rose-700 dark:text-rose-400",
    };
  }
  if (saldoCent > 0) {
    return {
      label: "Guthaben",
      badgeClass:
        "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900/60",
      textClass: "text-sky-700 dark:text-sky-300",
    };
  }
  return {
    label: "Ausgeglichen",
    badgeClass:
      "bg-[var(--accent-soft)] text-[var(--accent-text)] border-transparent",
    textClass: "text-[var(--accent-text)]",
  };
}

export function MietkontoView({
  initialVertragId,
  onInitialVertragHandled,
  onOpenSettings,
}: MietkontoViewProps = {}) {
  const [vertraege, setVertraege] = useState<Vertrag[]>([]);
  const [selectedVertragId, setSelectedVertragId] = useState<number | null>(
    null,
  );
  const [bisDatum, setBisDatum] = useState<string>(getHeuteIso());
  const [uebersicht, setUebersicht] = useState<MietkontoUebersicht | null>(
    null,
  );
  const [loadingVertraege, setLoadingVertraege] = useState(true);
  const [loadingKonto, setLoadingKonto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [erinnerungOpen, setErinnerungOpen] = useState(false);

  useEffect(() => {
    if (!initialVertragId) return;
    setSelectedVertragId(initialVertragId);
    onInitialVertragHandled?.();
  }, [initialVertragId, onInitialVertragHandled]);

  useEffect(() => {
    let active = true;
    async function loadContracts() {
      setLoadingVertraege(true);
      try {
        const list = await vertraege_liste();
        if (!active) return;
        setVertraege(list);
        if (list.length > 0) {
          setSelectedVertragId((cur) => cur ?? list[0].id);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Verträge konnten nicht geladen werden.",
          );
        }
      } finally {
        if (active) setLoadingVertraege(false);
      }
    }
    void loadContracts();
    return () => {
      active = false;
    };
  }, []);

  const loadMietkonto = useCallback(async () => {
    if (!selectedVertragId) {
      setUebersicht(null);
      return;
    }
    setLoadingKonto(true);
    setError(null);
    try {
      const res = await mietkonto_berechnen(selectedVertragId, bisDatum);
      setUebersicht(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Mietkonto konnte nicht berechnet werden.",
      );
      setUebersicht(null);
    } finally {
      setLoadingKonto(false);
    }
  }, [selectedVertragId, bisDatum]);

  useEffect(() => {
    void loadMietkonto();
  }, [loadMietkonto]);

  const saldoMeta = uebersicht
    ? saldoStatusMeta(uebersicht.aktueller_saldo_cent)
    : null;

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Mietkonto
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Deterministische Soll-Ist-Übersicht ab gewähltem Stichtag inklusive
            taggenauer Teilmonate.
          </p>
        </div>

        {/* Auswahl Vertrag + Zeitraum */}
        {vertraege.length > 0 && (
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Mietvertrag
              </label>
              <select
                value={selectedVertragId ?? ""}
                onChange={(e) => setSelectedVertragId(Number(e.target.value))}
                className="input-field min-w-[240px]"
              >
                {vertraege.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.mietername} (ab {formatDatum(v.mietkonto_ab)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                Auswertung bis
              </label>
              <input
                type="date"
                value={bisDatum}
                onChange={(e) => setBisDatum(e.target.value)}
                className="input-field"
              />
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      {loadingVertraege ? (
        <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">
          Mietverträge werden geladen …
        </div>
      ) : vertraege.length === 0 ? (
        <div className="card p-10 text-center space-y-2">
          <Wallet className="h-10 w-10 text-[var(--text-muted)] mx-auto" />
          <div className="text-base font-semibold text-[var(--text-primary)]">
            Keine Mietverträge vorhanden
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            Legen Sie unter „Verträge“ einen Mietvertrag mit Mietkonditionen
            an, um das Mietkonto einzusehen.
          </p>
        </div>
      ) : loadingKonto && !uebersicht ? (
        <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">
          Mietkonto wird berechnet …
        </div>
      ) : uebersicht && saldoMeta ? (
        <>
          {/* Vertrags-Kontext */}
          <div className="card px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-subtle)]">
            <div className="text-sm text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">
                {uebersicht.vertrag.mietername}
              </span>{" "}
              · {uebersicht.objekt_bezeichnung} /{" "}
              {uebersicht.einheit_bezeichnung}
            </div>
            <div className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] tabular-nums">
              <Calendar className="h-3.5 w-3.5 text-[var(--accent-text)]" />
              <span>
                Mietkonto-Zeitraum:{" "}
                <strong className="text-[var(--text-primary)]">
                  {formatDatum(uebersicht.mietkonto_ab)}
                </strong>{" "}
                bis{" "}
                <strong className="text-[var(--text-primary)]">
                  {formatDatum(uebersicht.bis_datum)}
                </strong>{" "}
                (Vertragsbeginn: {formatDatum(uebersicht.vertrag.vertragsbeginn)}
                )
              </span>
            </div>
          </div>

          {/* Kennzahlen */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="card p-4">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                Startsaldo-Übertrag ({formatDatum(uebersicht.mietkonto_ab)})
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-[var(--text-primary)]">
                {formatCent(uebersicht.startsaldo_cent)}
              </div>
              <div className="mt-1 text-xs text-[var(--text-muted)]">
                Vorjahres-/Stichtags-Vortrag
              </div>
            </div>

            <div className="card p-4">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                Summe Soll (Kalt + NK)
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-[var(--text-primary)]">
                {formatCent(uebersicht.summe_soll_cent)}
              </div>
              <div className="mt-1 text-xs text-[var(--text-muted)]">
                Aus versionierten Konditionen
              </div>
            </div>

            <div className="card p-4">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                Gezahltes Ist (Miete)
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-[var(--accent-text)]">
                {formatCent(uebersicht.summe_ist_cent)}
              </div>
              <div className="mt-1 text-xs text-[var(--text-muted)]">
                Nur bezahlte „miete_ist“-Buchungen
              </div>
            </div>

            <div className="card p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Laufender Saldo
                </span>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${saldoMeta.badgeClass}`}
                >
                  {saldoMeta.label}
                </span>
              </div>
              <div
                className={`mt-1 text-xl font-bold tabular-nums ${saldoMeta.textClass}`}
              >
                {formatCent(uebersicht.aktueller_saldo_cent)}
              </div>
              <div className="mt-1 text-xs text-[var(--text-muted)]">
                {uebersicht.aktueller_saldo_cent < 0
                  ? "Offener Mietrückstand"
                  : uebersicht.aktueller_saldo_cent > 0
                    ? "Überzahlung / Guthaben"
                    : "Vollständig ausgeglichen"}
              </div>
              {uebersicht.aktueller_saldo_cent < 0 && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setErinnerungOpen(true)}
                    className="btn-secondary w-full py-1.5 text-xs"
                  >
                    <Mail className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                    Zahlungserinnerung
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Monatsübersicht */}
          <div className="card overflow-hidden">
            <div className="border-b border-[var(--border-hairline)] px-5 py-3.5 flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Monatsübersicht
              </h2>
              <span className="text-xs text-[var(--text-secondary)]">
                Startsaldo vor erstem Monat:{" "}
                <strong className="tabular-nums text-[var(--text-primary)]">
                  {formatCent(uebersicht.startsaldo_cent)}
                </strong>
              </span>
            </div>

            {uebersicht.monate.length === 0 ? (
              <div className="p-6 text-center text-sm text-[var(--text-secondary)]">
                Für den gewählten Zeitraum bis {formatDatum(bisDatum)} fallen
                noch keine Monate an.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                      <th className="py-2.5 px-4">Monat</th>
                      <th className="py-2.5 px-3">Tage</th>
                      <th className="py-2.5 px-3 text-right">Soll Kalt</th>
                      <th className="py-2.5 px-3 text-right">Soll NK</th>
                      <th className="py-2.5 px-3 text-right">Soll Gesamt</th>
                      <th className="py-2.5 px-3 text-right">Ist bezahlt</th>
                      <th className="py-2.5 px-3 text-right">Differenz</th>
                      <th className="py-2.5 px-4 text-right">
                        Laufender Saldo
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
                    {uebersicht.monate.map((m) => {
                      const mMeta = saldoStatusMeta(m.laufender_saldo_cent);
                      return (
                        <tr
                          key={m.monat}
                          className="hover:bg-[var(--bg-subtle)]"
                        >
                          <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">
                            <div className="flex items-center gap-2">
                              <span>{m.bezeichnung}</span>
                              {m.ist_teilmonat && (
                                <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/60 dark:text-sky-300">
                                  Teilmonat
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)]">
                            {m.aktive_tage} / {m.tage_im_monat}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                            {formatCent(m.soll_kaltmiete_cent)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                            {formatCent(m.soll_nk_cent)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-[var(--text-primary)]">
                            {formatCent(m.soll_gesamt_cent)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-medium text-[var(--accent-text)]">
                            {formatCent(m.ist_bezahlt_cent)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-medium ${
                              m.monatsdifferenz_cent < 0
                                ? "text-rose-700 dark:text-rose-400"
                                : m.monatsdifferenz_cent > 0
                                  ? "text-[var(--accent-text)]"
                                  : "text-[var(--text-muted)]"
                            }`}
                          >
                            {formatCent(m.monatsdifferenz_cent)}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <span className={`font-semibold ${mMeta.textClass}`}>
                              {formatCent(m.laufender_saldo_cent)}
                            </span>
                            <span className="ml-2 text-xs text-[var(--text-muted)]">
                              ({mMeta.label})
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Getrennte Blöcke: Kaution & NK-Vorjahresabrechnung */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Kautions-Block */}
            <section className="card p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    Kaution (getrennt vom Mietkonto)
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Kautionen zählen nie als Mieteinnahme und fließen nicht in
                    den Mietsaldo ein.
                  </p>
                </div>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                    uebersicht.kaution_offen_cent <= 0
                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)] border-transparent"
                      : "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900/60"
                  }`}
                >
                  {uebersicht.kaution_offen_cent <= 0
                    ? "Vollständig"
                    : "Teilweise offen"}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-sm tabular-nums">
                <div className="rounded-xl bg-[var(--bg-subtle)] p-3">
                  <dt className="text-xs text-[var(--text-secondary)]">
                    Kaution Soll
                  </dt>
                  <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                    {formatCent(uebersicht.kaution_soll_cent)}
                  </dd>
                </div>
                <div className="rounded-xl bg-[var(--bg-subtle)] p-3">
                  <dt className="text-xs text-[var(--text-secondary)]">
                    Erhalten vor Stichtag
                  </dt>
                  <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                    {formatCent(uebersicht.kaution_vor_stichtag_cent)}
                  </dd>
                </div>
                <div className="rounded-xl bg-[var(--bg-subtle)] p-3">
                  <dt className="text-xs text-[var(--text-secondary)]">
                    Kautions-Buchungen ab Stichtag
                  </dt>
                  <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                    {formatCent(uebersicht.kaution_buchungen_cent)}
                  </dd>
                </div>
                <div className="rounded-xl bg-[var(--bg-subtle)] p-3">
                  <dt className="text-xs text-[var(--text-secondary)]">
                    Noch offen
                  </dt>
                  <dd
                    className={`mt-0.5 font-bold ${
                      uebersicht.kaution_offen_cent > 0
                        ? "text-amber-700 dark:text-amber-300"
                        : "text-[var(--accent-text)]"
                    }`}
                  >
                    {formatCent(Math.max(0, uebersicht.kaution_offen_cent))}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Hinweisblock für nk_abrechnung_vorjahr */}
            <section className="card p-5 space-y-3">
              <div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  Nachzahlungen / Erstattungen Vorjahres-NK
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Buchungen der Art{" "}
                  <code className="font-mono">nk_abrechnung_vorjahr</code>{" "}
                  werden separat geführt, damit sie das laufende Mietkonto
                  nicht verfälschen.
                </p>
              </div>

              {uebersicht.nk_vorjahr_buchungen.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 text-xs text-[var(--text-muted)]">
                  Keine Vorjahres-NK-Buchungen zu diesem Vertrag vorhanden.
                </div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {uebersicht.nk_vorjahr_buchungen.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--text-primary)] truncate">
                          {b.beschreibung ??
                            b.verwendungszweck ??
                            "NK-Abrechnung Vorjahr"}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {b.zahlungsdatum
                            ? `Gezahlt am ${formatDatum(b.zahlungsdatum)}`
                            : "Noch offen"}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-semibold tabular-nums ${
                            b.betrag_brutto_cent >= 0
                              ? "text-[var(--accent-text)]"
                              : "text-rose-700 dark:text-rose-400"
                          }`}
                        >
                          {formatCent(b.betrag_brutto_cent)}
                        </span>
                        {b.zahlungsstatus === "offen" && (
                          <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}

      <ZahlungserinnerungModal
        open={erinnerungOpen}
        mietkonto={uebersicht}
        onClose={() => setErinnerungOpen(false)}
        onOpenSettings={onOpenSettings}
      />
    </div>
  );
}
