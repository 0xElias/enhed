import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import type { Buchung, GiroCodeErgebnis } from "../types/domain";
import {
  formatCent,
  formatCentInput,
  formatIban,
  getHeuteIso,
} from "../lib/format";
import { useEscapeKey } from "../lib/useEscapeKey";
import {
  buchung_als_bezahlt_markieren,
  girocode_erzeugen,
} from "../lib/tauri";

interface GiroCodeModalProps {
  buchung: Buchung;
  onClose: () => void;
  onBezahlt: (aktualisierteBuchung: Buchung) => void;
}

export function GiroCodeModal({
  buchung,
  onClose,
  onBezahlt,
}: GiroCodeModalProps) {
  const [giroCode, setGiroCode] = useState<GiroCodeErgebnis | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zahlungsdatum, setZahlungsdatum] = useState(getHeuteIso());
  const [savingPaid, setSavingPaid] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEscapeKey(!savingPaid, onClose);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await girocode_erzeugen(buchung.id);
        if (active) setGiroCode(res);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "GiroCode konnte nicht erzeugt werden.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [buchung.id]);

  async function copyValue(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      if (!mountedRef.current) return;
      setCopiedField(label);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) {
          setCopiedField((cur) => (cur === label ? null : cur));
        }
      }, 1500);
    } catch {
      // Clipboard ggf. blockiert
    }
  }

  async function handleAlsBezahltMarkieren() {
    if (savingPaid) return;
    if (!zahlungsdatum) {
      setError("Bitte ein gültiges Zahlungsdatum angeben.");
      return;
    }
    setSavingPaid(true);
    setError(null);
    try {
      const updated = await buchung_als_bezahlt_markieren(
        buchung.id,
        zahlungsdatum,
      );
      onBezahlt(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Buchung konnte nicht als bezahlt markiert werden.",
      );
    } finally {
      setSavingPaid(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="girocode-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !savingPaid) onClose();
      }}
    >
      <div className="card w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4">
          <div>
            <h3
              id="girocode-modal-title"
              className="text-base font-semibold text-[var(--text-primary)]"
            >
              GiroCode (EPC-QR) zum Überweisen
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Lokal erzeugt (EPC069-12) – direkt mit der Banking-App scannen
            </p>
          </div>
          <button
            type="button"
            disabled={savingPaid}
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
            aria-label="Schließen"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {loading && (
            <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
              GiroCode wird lokal erzeugt …
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
              {error}
            </div>
          )}

          {!loading && giroCode && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-[13rem_minmax(0,1fr)] items-start">
              {/* QR-Code Box (heller Hintergrund für sichere Kamera-Erkennung auch im Dark Mode) */}
              <div className="flex flex-col items-center rounded-xl border border-[var(--border-hairline)] bg-white p-3">
                <img
                  src={`data:image/svg+xml;utf8,${encodeURIComponent(giroCode.svg)}`}
                  alt="GiroCode EPC-QR-Code"
                  className="h-44 w-44"
                />
                <span className="mt-2 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
                  EPC069-12 · SCT
                </span>
              </div>

              {/* Überweisungsdaten mit Kopier-Buttons */}
              <div className="space-y-3 text-sm">
                <CopyRow
                  label="Empfänger"
                  value={giroCode.empfaenger}
                  copied={copiedField === "Empfänger"}
                  onCopy={() => void copyValue("Empfänger", giroCode.empfaenger)}
                />
                <CopyRow
                  label="IBAN"
                  value={formatIban(giroCode.iban)}
                  mono
                  copied={copiedField === "IBAN"}
                  onCopy={() => void copyValue("IBAN", giroCode.iban)}
                />
                <CopyRow
                  label="Betrag"
                  value={formatCent(giroCode.betrag_cent)}
                  highlight
                  copied={copiedField === "Betrag"}
                  onCopy={() =>
                    void copyValue(
                      "Betrag",
                      formatCentInput(giroCode.betrag_cent),
                    )
                  }
                />
                <CopyRow
                  label="Verwendungszweck"
                  value={giroCode.verwendungszweck || "—"}
                  copied={copiedField === "Verwendungszweck"}
                  onCopy={() =>
                    void copyValue("Verwendungszweck", giroCode.verwendungszweck)
                  }
                />
              </div>
            </div>
          )}

          {/* Als bezahlt markieren */}
          {buchung.zahlungsstatus === "offen" && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="flex-1">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)] mb-1">
                    Überwiesen am (Zahlungsdatum)
                  </label>
                  <input
                    type="date"
                    value={zahlungsdatum}
                    onChange={(e) => setZahlungsdatum(e.target.value)}
                    className="input-field max-w-[13rem]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleAlsBezahltMarkieren()}
                  disabled={savingPaid}
                  className="btn-primary"
                >
                  <Check className="h-4 w-4" />
                  {savingPaid ? "Speichert …" : "Als bezahlt markieren"}
                </button>
              </div>
              <p className="mt-2 text-xs text-[var(--text-secondary)]">
                Erst mit diesem Datum wird die Ausgabe steuerlich im Zahlungsjahr wirksam.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CopyRow({
  label,
  value,
  mono = false,
  highlight = false,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  mono?: boolean;
  highlight?: boolean;
  copied: boolean;
  onCopy: () => void;
}) {
  const valueClass = highlight
    ? "text-base font-bold text-[var(--text-primary)] tabular-nums whitespace-nowrap"
    : mono
      ? "font-mono text-[0.8125rem] whitespace-nowrap tabular-nums font-medium text-[var(--text-primary)]"
      : value.length <= 54
        ? "text-sm font-medium text-[var(--text-primary)] sm:whitespace-nowrap break-words"
        : "text-sm font-medium text-[var(--text-primary)] break-words";

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium text-[var(--text-secondary)]">
          {label}
        </div>
        <div className={valueClass}>{value}</div>
      </div>
      <button
        type="button"
        onClick={onCopy}
        className="shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] inline-flex items-center gap-1 cursor-pointer"
        title={`${label} kopieren`}
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" />
            <span className="text-[var(--accent-text)]">Kopiert</span>
          </>
        ) : (
          <>
            <Copy className="h-3.5 w-3.5" />
            <span>Kopieren</span>
          </>
        )}
      </button>
    </div>
  );
}
