import { useEffect, useState } from "react";

/**
 * Verzögert das Einblenden von Ladezuständen um `delayMs` (Standard: 150 ms).
 * Schnelle lokale Abfragen (< delayMs) lösen keinen Lade-Flash aus; beim
 * Beenden von `isLoading` springt der Rückgabewert sofort synchron auf `false`.
 */
export function useDelayedLoading(
  isLoading: boolean,
  delayMs = 150,
): boolean {
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (!isLoading) {
      setElapsed(false);
      return;
    }

    if (delayMs <= 0) {
      setElapsed(true);
      return;
    }

    const timer = window.setTimeout(() => {
      setElapsed(true);
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isLoading, delayMs]);

  return isLoading && elapsed;
}
