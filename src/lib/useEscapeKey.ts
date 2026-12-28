import { useEffect, useRef } from "react";

interface EscapeHandlerEntry {
  invoke: () => void;
}

const escapeStack: EscapeHandlerEntry[] = [];
let globalListenerAttached = false;

function handleGlobalKeyDown(e: KeyboardEvent): void {
  if (e.key !== "Escape" || escapeStack.length === 0) {
    return;
  }
  const top = escapeStack[escapeStack.length - 1];
  e.preventDefault();
  e.stopImmediatePropagation();
  top.invoke();
}

function attachIfNeeded(): void {
  if (!globalListenerAttached && typeof window !== "undefined") {
    window.addEventListener("keydown", handleGlobalKeyDown);
    globalListenerAttached = true;
  }
}

function detachIfEmpty(): void {
  if (
    globalListenerAttached &&
    escapeStack.length === 0 &&
    typeof window !== "undefined"
  ) {
    window.removeEventListener("keydown", handleGlobalKeyDown);
    globalListenerAttached = false;
  }
}

/**
 * Schließt aktive Modale, Popovers und Bestätigungsdialoge streng in LIFO-Reihenfolge:
 * Bei verschachtelten Overlays (z. B. Modal A + ConfirmDialog/Dropdown B) schließt
 * ein Druck auf Escape ausschließlich das oberste aktive Overlay.
 */
export function useEscapeKey(active: boolean, onEscape: () => void): void {
  const callbackRef = useRef(onEscape);
  callbackRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const entry: EscapeHandlerEntry = {
      invoke: () => callbackRef.current(),
    };
    escapeStack.push(entry);
    attachIfNeeded();

    return () => {
      const idx = escapeStack.lastIndexOf(entry);
      if (idx >= 0) {
        escapeStack.splice(idx, 1);
      }
      detachIfEmpty();
    };
  }, [active]);
}
