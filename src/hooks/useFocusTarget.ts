import { useLayoutEffect } from "react";

/** Erst nach dem Rendern des richtigen Tabs oder Filters zum Suchtreffer springen. */
export function useFocusTarget(id: string | null, onHandled?: () => void) {
  useLayoutEffect(() => {
    if (!id) return;
    const element = document.getElementById(id);
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView?.({ block: "nearest" });
    onHandled?.();
  });
}
