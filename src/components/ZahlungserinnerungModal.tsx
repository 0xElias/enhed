import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Mail, Printer, Settings2, X } from "lucide-react";
import type { MietkontoUebersicht, VermieterAbsender } from "../types/domain";
import {
  formatCent,
  formatDatum,
  formatIban,
  getHeuteIso,
} from "../lib/format";
import {
  type ErinnerungsStufe,
  addDaysIso,
  buildZahlungserinnerungBetreff,
  buildZahlungserinnerungText,
  extractEmailFromKontakt,
  formatEmpfaengerName,
  hasAbsenderDetails,
  loadVermieterAbsender,
} from "../lib/absender";
import { extern_oeffnen } from "../lib/tauri";

interface ZahlungserinnerungModalProps {
  open: boolean;
  mietkonto: MietkontoUebersicht | null;
  onClose: () => void;
  onOpenSettings?: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function buildBriefPrintHtml(params: {
  absender: VermieterAbsender;
  mietkonto: MietkontoUebersicht;
  betreff: string;
  nachricht: string;
  fristIso: string;
  heuteIso?: string;
}): string {
  const { absender, mietkonto, betreff, nachricht, fristIso } = params;
  const heuteIso = params.heuteIso ?? getHeuteIso();
  const rueckstandCent = Math.abs(Math.min(0, mietkonto.aktueller_saldo_cent));

  const absenderZeile = [absender.name, absender.strasse, absender.plz_ort]
    .filter(Boolean)
    .join(" · ");

  const empfaengerName = formatEmpfaengerName(
    mietkonto.vertrag.mietername,
    mietkonto.vertrag.mitmieter,
  );

  const absenderBlockHtml = [
    absender.name
      ? `<strong>${escapeHtml(absender.name)}</strong>`
      : `<strong>Vermieter / Verwaltung</strong>`,
    absender.strasse ? escapeHtml(absender.strasse) : "",
    absender.plz_ort ? escapeHtml(absender.plz_ort) : "",
    absender.kontakt ? escapeHtml(absender.kontakt) : "",
  ]
    .filter(Boolean)
    .join("<br/>");

  const ibanAnzeige = absender.iban.trim()
    ? formatIban(absender.iban)
    : "Siehe Mietvertrag";

  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(betreff)}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 0;
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #141413;
    font-family: "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    position: relative;
    width: 210mm;
    min-height: 297mm;
    padding: 18mm 20mm 18mm 25mm;
    display: flex;
    flex-direction: column;
  }
  /* Dezente Falzmarken nach DIN 5008 Form B (links 4mm) */
  .fold-mark {
    position: absolute;
    left: 4mm;
    width: 4mm;
    height: 0.4pt;
    background: #b8b4aa;
  }
  .fold-top { top: 105mm; }
  .fold-mid { top: 148.5mm; width: 6mm; }
  .fold-bot { top: 210mm; }

  .letterhead {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    padding-bottom: 5mm;
    border-bottom: 1.5pt solid #1A4D2E;
    margin-bottom: 8mm;
  }
  .brand-mark {
    font-size: 9pt;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #1A4D2E;
  }
  .sender-head {
    text-align: right;
    font-size: 9.5pt;
    line-height: 1.45;
    color: #46443e;
  }
  .sender-head strong {
    color: #141413;
    font-size: 10.5pt;
  }

  .address-info-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12mm;
    min-height: 40mm;
    margin-bottom: 10mm;
  }
  .address-window {
    width: 85mm;
    padding-top: 2mm;
  }
  .return-zone {
    font-size: 7.5pt;
    color: #5c5a52;
    border-bottom: 0.5pt solid #c9c4b8;
    padding-bottom: 2px;
    margin-bottom: 4mm;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .recipient {
    font-size: 10.5pt;
    line-height: 1.45;
    color: #141413;
  }
  .info-box {
    width: 66mm;
    background: #f6f5f1;
    border: 0.75pt solid #e0dcd2;
    border-radius: 4px;
    padding: 3.5mm 4mm;
    font-size: 8.5pt;
    line-height: 1.5;
  }
  .info-row {
    display: flex;
    justify-content: space-between;
    gap: 6px;
  }
  .info-label {
    color: #5c5a52;
  }
  .info-val {
    font-weight: 600;
    color: #141413;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .subject {
    font-size: 12.5pt;
    font-weight: 700;
    color: #141413;
    margin: 0 0 6mm 0;
  }
  .body {
    white-space: pre-wrap;
    font-size: 10.5pt;
    line-height: 1.58;
    color: #1f1e1b;
  }
  .payment-box {
    margin-top: 7mm;
    border: 0.75pt solid #d1ccc0;
    border-left: 2.5pt solid #1A4D2E;
    background: #faf9f6;
    border-radius: 4px;
    padding: 3.5mm 4.5mm;
    font-size: 9pt;
    display: grid;
    grid-template-columns: 38mm 1fr;
    row-gap: 2mm;
    column-gap: 4mm;
  }
  .pay-k { color: #5c5a52; }
  .pay-v { font-weight: 600; color: #141413; font-variant-numeric: tabular-nums; }
  .pay-mono { font-family: "IBM Plex Mono", Consolas, monospace; font-size: 8.8pt; }

  .footer {
    margin-top: auto;
    padding-top: 4mm;
    border-top: 0.5pt solid #e0dcd2;
    display: flex;
    justify-content: space-between;
    font-size: 8pt;
    color: #6b685f;
    font-variant-numeric: tabular-nums;
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="fold-mark fold-top"></div>
    <div class="fold-mark fold-mid"></div>
    <div class="fold-mark fold-bot"></div>

    <div class="letterhead">
      <div class="brand-mark">Mietverwaltung</div>
      <div class="sender-head">${absenderBlockHtml}</div>
    </div>

    <div class="address-info-row">
      <div class="address-window">
        <div class="return-zone">${escapeHtml(absenderZeile || "Absender")}</div>
        <div class="recipient">
          <strong>${escapeHtml(empfaengerName)}</strong><br/>
          ${escapeHtml(mietkonto.objekt_bezeichnung)}<br/>
          ${escapeHtml(mietkonto.einheit_bezeichnung)}
        </div>
      </div>

      <div class="info-box">
        <div class="info-row"><span class="info-label">Datum</span><span class="info-val">${escapeHtml(formatDatum(heuteIso))}</span></div>
        <div class="info-row"><span class="info-label">Mietobjekt</span><span class="info-val">${escapeHtml(mietkonto.objekt_bezeichnung)}</span></div>
        <div class="info-row"><span class="info-label">Einheit</span><span class="info-val">${escapeHtml(mietkonto.einheit_bezeichnung)}</span></div>
        <div class="info-row"><span class="info-label">Offener Betrag</span><span class="info-val">${escapeHtml(formatCent(rueckstandCent))}</span></div>
        <div class="info-row"><span class="info-label">Zahlungsfrist</span><span class="info-val">${escapeHtml(formatDatum(fristIso))}</span></div>
      </div>
    </div>

    <h1 class="subject">${escapeHtml(betreff)}</h1>
    <div class="body">${escapeHtml(nachricht)}</div>

    <div class="payment-box">
      <span class="pay-k">Zahlungsempfänger</span><span class="pay-v">${escapeHtml(absender.name || "Vermieter")}</span>
      <span class="pay-k">IBAN</span><span class="pay-v pay-mono">${escapeHtml(ibanAnzeige)}</span>
      <span class="pay-k">Offener Betrag</span><span class="pay-v">${escapeHtml(formatCent(rueckstandCent))} (bis ${escapeHtml(formatDatum(fristIso))})</span>
      <span class="pay-k">Verwendungszweck</span><span class="pay-v">Miete ${escapeHtml(mietkonto.einheit_bezeichnung)}</span>
    </div>

    <div class="footer">
      <span>${escapeHtml(absenderZeile || "Mietverwaltung")}</span>
      <span>Stand Mietkonto: ${escapeHtml(formatDatum(heuteIso))} · Rückstand ${escapeHtml(formatCent(rueckstandCent))}</span>
    </div>
  </div>
</body>
</html>`;
}

export function ZahlungserinnerungModal({
  open,
  mietkonto,
  onClose,
  onOpenSettings,
}: ZahlungserinnerungModalProps) {
  const heuteIso = getHeuteIso();
  const absender = loadVermieterAbsender();

  const [stufe, setStufe] = useState<ErinnerungsStufe>("erinnerung");
  const [fristIso, setFristIso] = useState<string>(() =>
    addDaysIso(heuteIso, 10),
  );
  const [empfaengerEmail, setEmpfaengerEmail] = useState("");
  const [betreff, setBetreff] = useState("");
  const [nachricht, setNachricht] = useState("");
  const [copied, setCopied] = useState(false);
  const [emailOpened, setEmailOpened] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !mietkonto) return;
    const defaultFrist = addDaysIso(getHeuteIso(), 10);
    const loadedAbsender = loadVermieterAbsender();
    setStufe("erinnerung");
    setFristIso(defaultFrist);
    setEmpfaengerEmail(
      extractEmailFromKontakt(mietkonto.vertrag.kontaktdaten),
    );
    setBetreff(buildZahlungserinnerungBetreff("erinnerung", mietkonto));
    setNachricht(
      buildZahlungserinnerungText(
        "erinnerung",
        mietkonto,
        defaultFrist,
        loadedAbsender,
      ),
    );
    setCopied(false);
    setEmailOpened(false);
    setEmailError(null);
  }, [open, mietkonto]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !mietkonto) return null;

  const rueckstandCent = Math.abs(Math.min(0, mietkonto.aktueller_saldo_cent));

  function updateStufe(nextStufe: ErinnerungsStufe) {
    if (!mietkonto) return;
    setStufe(nextStufe);
    setBetreff(buildZahlungserinnerungBetreff(nextStufe, mietkonto));
    setNachricht(
      buildZahlungserinnerungText(
        nextStufe,
        mietkonto,
        fristIso,
        loadVermieterAbsender(),
      ),
    );
  }

  function updateFrist(nextFrist: string) {
    setFristIso(nextFrist);
    if (!mietkonto || !nextFrist) return;
    setNachricht(
      buildZahlungserinnerungText(
        stufe,
        mietkonto,
        nextFrist,
        loadVermieterAbsender(),
      ),
    );
  }

  async function handleOpenEmail() {
    setEmailError(null);
    const to = encodeURIComponent(empfaengerEmail.trim());
    const subject = encodeURIComponent(betreff);
    const body = encodeURIComponent(nachricht);
    const href = `mailto:${to}?subject=${subject}&body=${body}`;
    try {
      await extern_oeffnen(href);
      setEmailOpened(true);
      setTimeout(() => setEmailOpened(false), 2600);
    } catch (err) {
      setEmailError(
        err instanceof Error
          ? err.message
          : "Standard-E-Mail-Programm konnte nicht geöffnet werden. Nutzen Sie alternativ „Text kopieren“.",
      );
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(`${betreff}\n\n${nachricht}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard ggf. blockiert
    }
  }

  function handlePrintLetter() {
    if (!mietkonto) return;
    const html = buildBriefPrintHtml({
      absender: loadVermieterAbsender(),
      mietkonto,
      betreff,
      nachricht,
      fristIso,
      heuteIso: getHeuteIso(),
    });

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1000);
      }, 150);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="zahlungserinnerung-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="card w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4">
          <div>
            <h3
              id="zahlungserinnerung-title"
              className="text-base font-semibold text-[var(--text-primary)]"
            >
              Zahlungserinnerung · {mietkonto.vertrag.mietername}
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
              {mietkonto.objekt_bezeichnung} · {mietkonto.einheit_bezeichnung} ·
              Offener Rückstand:{" "}
              <strong className="text-rose-700 dark:text-rose-400">
                {formatCent(rueckstandCent)}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="Schließen"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {!hasAbsenderDetails(absender) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              <span>
                Tipp: Hinterlegen Sie Name, Anschrift und IBAN einmalig in den
                Einstellungen, damit Schreiben automatisch vollständig sind.
              </span>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                  className="btn-secondary px-2.5 py-1 text-xs shrink-0"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Zu Einstellungen
                </button>
              )}
            </div>
          )}

          {/* Tonart-Umschaltung */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
              role="radiogroup"
              aria-label="Art des Schreibens"
            >
              <button
                type="button"
                role="radio"
                aria-checked={stufe === "erinnerung"}
                onClick={() => updateStufe("erinnerung")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  stufe === "erinnerung"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Freundliche Erinnerung
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={stufe === "mahnung"}
                onClick={() => updateStufe("mahnung")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  stufe === "mahnung"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Formelle Mahnung (Post / Nachweis)
              </button>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-[var(--text-secondary)]">
                Zahlungsfrist
              </label>
              <input
                type="date"
                value={fristIso}
                onChange={(e) => updateFrist(e.target.value)}
                className="input-field w-40 py-1.5 text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Empfänger-E-Mail
              </label>
              <input
                type="email"
                value={empfaengerEmail}
                onChange={(e) => setEmpfaengerEmail(e.target.value)}
                placeholder="mieter@beispiel.de"
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Betreff
              </label>
              <input
                type="text"
                value={betreff}
                onChange={(e) => setBetreff(e.target.value)}
                className="input-field"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              Text (direkt anpassbar)
            </label>
            <textarea
              rows={11}
              value={nachricht}
              onChange={(e) => setNachricht(e.target.value)}
              className="input-field font-sans leading-relaxed"
            />
          </div>
        </div>

        {emailError && (
          <div className="border-t border-rose-200 bg-rose-50 px-6 py-2.5 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            {emailError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-6 py-4">
          <button type="button" onClick={onClose} className="btn-secondary">
            Schließen
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="btn-secondary"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-[var(--accent-text)] animate-save-pop" />
                  <span>Kopiert</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>Text kopieren</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handlePrintLetter}
              className="btn-secondary"
            >
              <Printer className="h-4 w-4" />
              Als Brief drucken / PDF
            </button>
            <button
              type="button"
              onClick={() => void handleOpenEmail()}
              className="btn-primary"
            >
              {emailOpened ? (
                <>
                  <Check className="h-4 w-4 animate-save-pop" />
                  E-Mail-App geöffnet
                </>
              ) : (
                <>
                  <Mail className="h-4 w-4" />
                  E-Mail öffnen
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
