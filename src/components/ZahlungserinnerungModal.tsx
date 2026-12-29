import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  FileText,
  Mail,
  Printer,
  Settings2,
  X,
} from "lucide-react";
import type { MietkontoUebersicht, VermieterAbsender } from "../types/domain";
import {
  formatCent,
  formatDatum,
  formatIban,
  getHeuteIso,
} from "../lib/format";
import {
  type EmailClientModus,
  type ErinnerungsStufe,
  addDaysIso,
  buildEmailComposeUrl,
  buildZahlungserinnerungBetreff,
  buildZahlungserinnerungText,
  extractEmailFromKontakt,
  formatEmpfaengerName,
  getAbsenderKontaktZeile,
  getAbsenderVollerName,
  hasAbsenderDetails,
  loadEmailClientModus,
  loadVermieterAbsender,
  saveEmailClientModus,
} from "../lib/absender";
import { extern_oeffnen } from "../lib/tauri";
import { useEscapeKey } from "../lib/useEscapeKey";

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

  const vollerName = getAbsenderVollerName(absender);
  const kontaktZeile = getAbsenderKontaktZeile(absender);

  const absenderZeile = [vollerName, absender.strasse, absender.plz_ort]
    .filter(Boolean)
    .join(" · ");

  const empfaengerName = formatEmpfaengerName(
    mietkonto.vertrag.mietername,
    mietkonto.vertrag.mitmieter,
  );

  const absenderLines = [
    vollerName
      ? `<strong>${escapeHtml(vollerName)}</strong>`
      : `<strong>Vermieter</strong>`,
    absender.strasse ? escapeHtml(absender.strasse) : "",
    absender.plz_ort ? escapeHtml(absender.plz_ort) : "",
    kontaktZeile ? escapeHtml(kontaktZeile) : "",
  ].filter(Boolean);

  const ibanAnzeige = absender.iban.trim()
    ? formatIban(absender.iban)
    : "Siehe Mietvertrag";

  const footerLeft = [
    vollerName,
    absender.strasse,
    absender.plz_ort,
    kontaktZeile,
  ]
    .filter(Boolean)
    .join(" · ");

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
    color: #18181b;
    font-family: "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    position: relative;
    width: 210mm;
    min-height: 297mm;
    padding: 20mm 20mm 18mm 25mm;
    display: flex;
    flex-direction: column;
  }
  /* Dezente Falzmarken nach DIN 5008 Form B */
  .fold-mark {
    position: absolute;
    left: 5mm;
    width: 3.5mm;
    height: 0.35pt;
    background: #b5b5b5;
  }
  .fold-top { top: 105mm; }
  .fold-mid { top: 148.5mm; width: 5mm; }
  .fold-bot { top: 210mm; }

  .letterhead {
    display: flex;
    justify-content: flex-end;
    padding-bottom: 4mm;
    border-bottom: 0.5pt solid #d4d4d4;
    margin-bottom: 8mm;
  }
  .sender-head {
    text-align: right;
    font-size: 9pt;
    line-height: 1.45;
    color: #52525b;
  }
  .sender-head strong {
    color: #18181b;
    font-size: 10pt;
    font-weight: 600;
  }

  .address-info-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 14mm;
    min-height: 42mm;
    margin-bottom: 12mm;
  }
  .address-window {
    width: 85mm;
    padding-top: 2mm;
  }
  .return-zone {
    font-size: 7.5pt;
    color: #52525b;
    border-bottom: 0.4pt solid #a1a1aa;
    padding-bottom: 2px;
    margin-bottom: 4.5mm;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .recipient {
    font-size: 10.5pt;
    line-height: 1.48;
    color: #18181b;
  }

  .info-block {
    width: 68mm;
    padding-top: 2mm;
    font-size: 8.5pt;
    line-height: 1.65;
  }
  .info-row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .info-label {
    color: #52525b;
  }
  .info-val {
    font-weight: 600;
    color: #18181b;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .subject {
    font-size: 11.5pt;
    font-weight: 700;
    color: #18181b;
    margin: 0 0 6mm 0;
  }
  .body {
    white-space: pre-wrap;
    font-size: 10.5pt;
    line-height: 1.55;
    color: #27272a;
  }

  .footer {
    margin-top: auto;
    padding-top: 4mm;
    border-top: 0.5pt solid #d4d4d4;
    display: flex;
    justify-content: space-between;
    gap: 8mm;
    font-size: 7.8pt;
    line-height: 1.45;
    color: #52525b;
    font-variant-numeric: tabular-nums;
  }
  .footer-right {
    text-align: right;
    white-space: nowrap;
  }
  .mono {
    font-family: "IBM Plex Mono", Consolas, monospace;
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="fold-mark fold-top"></div>
    <div class="fold-mark fold-mid"></div>
    <div class="fold-mark fold-bot"></div>

    <div class="letterhead">
      <div class="sender-head">${absenderLines.join("<br/>")}</div>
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

      <div class="info-block">
        <div class="info-row"><span class="info-label">Datum</span><span class="info-val">${escapeHtml(formatDatum(heuteIso))}</span></div>
        <div class="info-row"><span class="info-label">Mietobjekt</span><span class="info-val">${escapeHtml(mietkonto.objekt_bezeichnung)}</span></div>
        <div class="info-row"><span class="info-label">Einheit</span><span class="info-val">${escapeHtml(mietkonto.einheit_bezeichnung)}</span></div>
        <div class="info-row"><span class="info-label">Offener Betrag</span><span class="info-val">${escapeHtml(formatCent(rueckstandCent))}</span></div>
        <div class="info-row"><span class="info-label">Zahlungsfrist</span><span class="info-val">${escapeHtml(formatDatum(fristIso))}</span></div>
      </div>
    </div>

    <h1 class="subject">${escapeHtml(betreff)}</h1>
    <div class="body">${escapeHtml(nachricht)}</div>

    <div class="footer">
      <div>
        <div>${escapeHtml(footerLeft || "Private Vermietung")}</div>
        <div>Bankverbindung: <span class="mono">${escapeHtml(ibanAnzeige)}</span></div>
      </div>
      <div class="footer-right">
        <div>Stand Mietkonto: ${escapeHtml(formatDatum(mietkonto.bis_datum))}</div>
        <div>Offener Betrag: ${escapeHtml(formatCent(rueckstandCent))}</div>
      </div>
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

  const [ansicht, setAnsicht] = useState<"entwurf" | "vorschau">("entwurf");
  const [stufe, setStufe] = useState<ErinnerungsStufe>("erinnerung");
  const [fristIso, setFristIso] = useState<string>(() =>
    addDaysIso(heuteIso, 10),
  );
  const [empfaengerEmail, setEmpfaengerEmail] = useState("");
  const [betreff, setBetreff] = useState("");
  const [nachricht, setNachricht] = useState("");
  const [emailModus, setEmailModus] = useState<EmailClientModus>(() =>
    loadEmailClientModus(),
  );
  const [copied, setCopied] = useState(false);
  const [emailOpened, setEmailOpened] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [printHinweis, setPrintHinweis] = useState(false);
  const mountedRef = useRef(true);
  const emailTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const printTimerRef = useRef<number | null>(null);
  const printCleanupTimerRef = useRef<number | null>(null);
  const printIframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (emailTimerRef.current !== null) {
        window.clearTimeout(emailTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (printTimerRef.current !== null) {
        window.clearTimeout(printTimerRef.current);
      }
      if (printCleanupTimerRef.current !== null) {
        window.clearTimeout(printCleanupTimerRef.current);
      }
      if (printIframeRef.current?.parentNode) {
        printIframeRef.current.parentNode.removeChild(printIframeRef.current);
        printIframeRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open || !mietkonto) return;
    const defaultFrist = addDaysIso(getHeuteIso(), 10);
    const loadedAbsender = loadVermieterAbsender();
    setAnsicht("entwurf");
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
    setEmailModus(loadEmailClientModus());
    setCopied(false);
    setEmailOpened(false);
    setEmailError(null);
    setPrintHinweis(false);
  }, [open, mietkonto]);

  useEscapeKey(open, onClose);

  const printHtml = useMemo(() => {
    if (!mietkonto) return "";
    return buildBriefPrintHtml({
      absender: loadVermieterAbsender(),
      mietkonto,
      betreff,
      nachricht,
      fristIso,
      heuteIso: getHeuteIso(),
    });
  }, [mietkonto, betreff, nachricht, fristIso]);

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

  function handleEmailModusChange(next: EmailClientModus) {
    setEmailModus(next);
    saveEmailClientModus(next);
    setEmailError(null);
  }

  async function handleOpenEmail(overrideModus?: EmailClientModus) {
    setEmailError(null);
    const activeModus = overrideModus ?? emailModus;
    const href = buildEmailComposeUrl(activeModus, {
      to: empfaengerEmail,
      subject: betreff,
      body: nachricht,
    });
    try {
      await extern_oeffnen(href);
      if (!mountedRef.current) return;
      setEmailOpened(true);
      if (emailTimerRef.current !== null) {
        window.clearTimeout(emailTimerRef.current);
      }
      emailTimerRef.current = window.setTimeout(() => {
        emailTimerRef.current = null;
        if (mountedRef.current) setEmailOpened(false);
      }, 2600);
    } catch (err) {
      if (!mountedRef.current) return;
      setEmailError(
        err instanceof Error
          ? err.message
          : "Standard-E-Mail-Programm konnte nicht geöffnet werden.",
      );
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(`${betreff}\n\n${nachricht}`);
      if (!mountedRef.current) return;
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopied(false);
      }, 2000);
    } catch {
      // Clipboard ggf. blockiert
    }
  }

  function handlePrintLetter() {
    if (!mietkonto || !printHtml) return;
    setPrintHinweis(true);

    if (printTimerRef.current !== null) {
      window.clearTimeout(printTimerRef.current);
      printTimerRef.current = null;
    }
    if (printCleanupTimerRef.current !== null) {
      window.clearTimeout(printCleanupTimerRef.current);
      printCleanupTimerRef.current = null;
    }
    if (printIframeRef.current?.parentNode) {
      printIframeRef.current.parentNode.removeChild(printIframeRef.current);
      printIframeRef.current = null;
    }

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    printIframeRef.current = iframe;

    const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(printHtml);
      doc.close();
      printTimerRef.current = window.setTimeout(() => {
        printTimerRef.current = null;
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        printCleanupTimerRef.current = window.setTimeout(() => {
          printCleanupTimerRef.current = null;
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
          if (printIframeRef.current === iframe) {
            printIframeRef.current = null;
          }
        }, 1000);
      }, 150);
    }
  }

  const emailButtonLabel =
    emailModus === "gmail"
      ? "In Google Mail öffnen"
      : emailModus === "outlook_web"
        ? "In Outlook Web öffnen"
        : "E-Mail öffnen";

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
      <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-6 py-4">
          <div className="min-w-0">
            <h3
              id="zahlungserinnerung-title"
              className="text-base font-semibold text-[var(--text-primary)] truncate"
            >
              Zahlungserinnerung · {mietkonto.vertrag.mietername}
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
              {mietkonto.objekt_bezeichnung} · {mietkonto.einheit_bezeichnung} ·
              Rückstand am {formatDatum(mietkonto.bis_datum)}{" "}
              <strong className="text-rose-700 dark:text-rose-400">
                {formatCent(rueckstandCent)}
              </strong>
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5"
              role="tablist"
              aria-label="Ansicht"
            >
              <button
                type="button"
                role="tab"
                aria-selected={ansicht === "entwurf"}
                onClick={() => {
                  setAnsicht("entwurf");
                  setPrintHinweis(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  ansicht === "entwurf"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Entwurf
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={ansicht === "vorschau"}
                onClick={() => setAnsicht("vorschau")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  ansicht === "vorschau"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Printer className="h-3.5 w-3.5" />
                Briefvorschau (DIN A4)
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
              aria-label="Schließen"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {ansicht === "entwurf" ? (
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
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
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
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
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
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden bg-[var(--bg-subtle)]">
            {printHinweis && (
              <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-2 text-xs text-[var(--text-secondary)]">
                Im Druckdialog unten links auf <strong>„Abbrechen“</strong>{" "}
                klicken, um zur Vorschau zurückzukehren (nicht das Fenster-X
                oben rechts).
              </div>
            )}
            <div className="flex-1 overflow-y-auto p-5 flex justify-center">
              <div className="w-full max-w-[46rem] rounded-lg border border-[var(--border-strong)] bg-white shadow-md overflow-hidden">
                <iframe
                  title="DIN-5008-Briefvorschau"
                  srcDoc={printHtml}
                  className="w-full h-[42rem] border-0 bg-white"
                />
              </div>
            </div>
          </div>
        )}

        {emailError && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rose-200 bg-rose-50 px-6 py-2.5 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            <span>{emailError}</span>
            {emailModus === "system" && (
              <button
                type="button"
                onClick={() => {
                  handleEmailModusChange("gmail");
                  void handleOpenEmail("gmail");
                }}
                className="btn-secondary px-2.5 py-1 text-xs shrink-0"
              >
                Stattdessen in Google Mail öffnen
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-6 py-3.5">
          {ansicht === "vorschau" ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setAnsicht("entwurf");
                  setPrintHinweis(false);
                }}
                className="btn-secondary"
              >
                <ArrowLeft className="h-4 w-4" />
                Zurück zum Entwurf
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="btn-secondary"
                >
                  Schließen
                </button>
                <button
                  type="button"
                  onClick={handlePrintLetter}
                  className="btn-primary"
                >
                  <Printer className="h-4 w-4" />
                  Jetzt drucken / als PDF speichern
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="btn-secondary"
              >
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
                  onClick={() => setAnsicht("vorschau")}
                  className="btn-secondary"
                >
                  <Printer className="h-4 w-4" />
                  Briefvorschau / Drucken
                </button>

                <div className="inline-flex items-stretch">
                  <select
                    aria-label="E-Mail-Programm wählen"
                    value={emailModus}
                    onChange={(e) =>
                      handleEmailModusChange(e.target.value as EmailClientModus)
                    }
                    className="input-field w-auto rounded-r-none border-r-0 py-1.5 text-xs bg-[var(--bg-surface)]"
                  >
                    <option value="system">E-Mail-App (Windows)</option>
                    <option value="gmail">Google Mail</option>
                    <option value="outlook_web">Outlook Web</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleOpenEmail()}
                    className="btn-primary rounded-l-none"
                  >
                    {emailOpened ? (
                      <>
                        <Check className="h-4 w-4 animate-save-pop" />
                        <span>Geöffnet</span>
                      </>
                    ) : (
                      <>
                        <Mail className="h-4 w-4" />
                        <span>{emailButtonLabel}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
