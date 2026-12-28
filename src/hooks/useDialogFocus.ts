import { useLayoutEffect, type RefObject } from "react";

/** Den Fokus im Dialog halten und beim Schließen zum Auslöser zurückgeben. */
export function useDialogFocus(open: boolean, initial: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const dialog = initial.current?.closest<HTMLElement>('[role="dialog"]');
    if (!open || !dialog) return;
    const previous = document.activeElement;
    initial.current?.focus();

    function tab(event: KeyboardEvent) {
      if (event.key !== "Tab" || !dialog) return;
      const controls = dialog.querySelectorAll<HTMLElement>(
        'button:enabled:not([tabindex="-1"]), input:enabled',
      );
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first || (event.shiftKey ? first : last) === document.activeElement) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }

    dialog.addEventListener("keydown", tab);
    return () => {
      dialog.removeEventListener("keydown", tab);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, initial]);
}
