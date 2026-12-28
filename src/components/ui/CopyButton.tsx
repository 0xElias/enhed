import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

export interface CopyButtonProps {
  /** Text, der in die Zwischenablage kopiert wird. */
  value: string;
  /** Optionaler Button-Text (z. B. "Inseratstext kopieren"). Ohne Label wird ein kompakter Inline-Button gerendert. */
  label?: string;
  /** Rückmeldung nach dem Kopieren (Standard: "Kopiert"). */
  copiedLabel?: string;
  /** Zeigt im Inline-Modus kurz "Kopiert" neben dem Häkchen (Standard: true). */
  showCopiedText?: boolean;
  /** Zugängliches Label & Tooltip. */
  ariaLabel?: string;
  /** Visuelle Darstellung passend zum Kontext. */
  variant?: "inline" | "ghost" | "secondary";
  disabled?: boolean;
  className?: string;
}

async function writeToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback unten versuchen
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Dezenter 1-Klick-Kopier-Button mit 1,5 s Häkchen-Feedback und sauberem Unmount-Cleanup.
 */
export function CopyButton({
  value,
  label,
  copiedLabel = "Kopiert",
  showCopiedText = true,
  ariaLabel,
  variant = "inline",
  disabled = false,
  className = "",
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleCopy = useCallback(
    async (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (disabled || !value) return;
      const ok = await writeToClipboard(value);
      if (!ok || !mountedRef.current) return;
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (mountedRef.current) {
          setCopied(false);
        }
      }, 1500);
    },
    [disabled, value],
  );

  const baseClass =
    variant === "secondary"
      ? "btn-secondary text-xs px-3 py-1.5 print:hidden"
      : variant === "ghost"
        ? "btn-ghost text-xs px-2.5 py-1 print:hidden"
        : "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-sans text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] transition-colors align-middle print:hidden";

  const iconSizeClass = variant === "inline" ? "h-3 w-3" : "h-3.5 w-3.5";
  const effectiveTitle = ariaLabel ?? label ?? "In Zwischenablage kopieren";

  return (
    <button
      type="button"
      disabled={disabled || !value}
      onClick={(e) => void handleCopy(e)}
      aria-label={effectiveTitle}
      title={copied ? copiedLabel : effectiveTitle}
      className={`${baseClass} ${className}`.trim()}
    >
      {copied ? (
        <>
          <Check
            aria-hidden="true"
            className={`${iconSizeClass} shrink-0 text-[var(--accent-text)] animate-save-pop`}
          />
          {(label !== undefined || showCopiedText) && (
            <span className="text-[var(--accent-text)] whitespace-nowrap">
              {copiedLabel}
            </span>
          )}
        </>
      ) : (
        <>
          <Copy aria-hidden="true" className={`${iconSizeClass} shrink-0`} />
          {label !== undefined && (
            <span className="whitespace-nowrap">{label}</span>
          )}
        </>
      )}
    </button>
  );
}
