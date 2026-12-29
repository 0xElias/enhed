import { useEffect, useLayoutEffect, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.closest("[hidden]") && !el.closest('[aria-hidden="true"]'),
  );
}

/** Den Fokus im Dialog halten und beim Schließen zum Auslöser zurückgeben. */
export function useDialogFocus(open: boolean, initial: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const dialog = initial.current?.closest<HTMLElement>('[role="dialog"]');
    if (!open || !dialog) return;
    dialog.dataset.dialogFocusManaged = "true";
    const previous = document.activeElement;
    initial.current?.focus();

    function tab(event: KeyboardEvent) {
      if (event.key !== "Tab" || !dialog) return;
      const controls = getFocusableElements(dialog);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first) {
        event.preventDefault();
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      if (!active || !dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if ((event.shiftKey ? first : last) === active) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }

    dialog.addEventListener("keydown", tab);
    return () => {
      dialog.removeEventListener("keydown", tab);
      delete dialog.dataset.dialogFocusManaged;
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, initial]);
}

/**
 * Automatische Fokus-Falle und Fokus-Rückgabe für alle modalen `[role="dialog"][aria-modal="true"]`-Elemente,
 * die keinen eigenen `useDialogFocus`-Hook einbinden.
 */
export function useAutoDialogFocus() {
  useEffect(() => {
    if (typeof document === "undefined" || !document.body) return;

    const stack: { dialog: HTMLElement; previous: HTMLElement | null }[] = [];

    function syncDialogs() {
      let restoredPrevious: HTMLElement | null = null;
      for (let i = stack.length - 1; i >= 0; i--) {
        const entry = stack[i];
        if (!entry.dialog.isConnected || entry.dialog.getAttribute("aria-modal") !== "true") {
          const isTop = i === stack.length - 1;
          stack.splice(i, 1);
          if (isTop && entry.previous) {
            restoredPrevious = entry.previous;
          }
        }
      }

      const dialogs = Array.from(
        document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'),
      );
      for (const dialog of dialogs) {
        if (dialog.dataset.dialogFocusManaged === "true") continue;
        if (stack.some((s) => s.dialog === dialog)) continue;
        const previous =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        stack.push({ dialog, previous });
        if (!dialog.contains(document.activeElement)) {
          getFocusableElements(dialog)[0]?.focus();
        }
        restoredPrevious = null;
      }

      if (
        restoredPrevious &&
        restoredPrevious.isConnected &&
        !stack.some((s) => s.dialog.contains(document.activeElement))
      ) {
        restoredPrevious.focus({ preventScroll: true });
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const top = stack[stack.length - 1]?.dialog;
      if (!top || !top.isConnected || top.dataset.dialogFocusManaged === "true") return;

      const controls = getFocusableElements(top);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first) {
        event.preventDefault();
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      if (!active || !top.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if ((event.shiftKey ? first : last) === active) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }

    const observer = new MutationObserver(() => {
      syncDialogs();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role", "aria-modal"],
    });
    document.addEventListener("keydown", handleKeyDown);
    syncDialogs();

    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", handleKeyDown);
      stack.length = 0;
    };
  }, []);
}
