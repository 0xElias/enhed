import { useRef, useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useAutoDialogFocus, useDialogFocus } from "./useDialogFocus";

function ManualDialogHarness() {
  const [open, setOpen] = useState(false);
  const selectRef = useRef<HTMLSelectElement | null>(null);
  useDialogFocus(open, selectRef);

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Öffnen
      </button>
      {open && (
        <div role="dialog" aria-modal="true">
          <select ref={selectRef} aria-label="Kategorie">
            <option value="a">A</option>
          </select>
          <textarea aria-label="Notiz" />
          <button type="button" onClick={() => setOpen(false)}>
            Schließen
          </button>
        </div>
      )}
    </div>
  );
}

function AutoDialogHarness() {
  const [open, setOpen] = useState(false);
  useAutoDialogFocus();

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Auto Öffnen
      </button>
      {open && (
        <div role="dialog" aria-modal="true">
          <input aria-label="Feld" />
          <textarea aria-label="Beschreibung" />
          <button type="button" onClick={() => setOpen(false)}>
            Auto Schließen
          </button>
        </div>
      )}
    </div>
  );
}

describe("useDialogFocus & useAutoDialogFocus", () => {
  it("fokussiert select/textarea, fängt Tab ab und stellt Fokus beim Schließen wieder her", () => {
    render(<ManualDialogHarness />);
    const trigger = screen.getByRole("button", { name: "Öffnen" });
    trigger.focus();
    fireEvent.click(trigger);

    const select = screen.getByLabelText("Kategorie");
    const closeBtn = screen.getByRole("button", { name: "Schließen" });
    expect(document.activeElement).toBe(select);

    // Shift+Tab vom ersten Element springt zum letzten Element (Button)
    fireEvent.keyDown(select, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(closeBtn);

    // Tab vom letzten Element springt zurück zum ersten Element (<select>)
    fireEvent.keyDown(closeBtn, { key: "Tab" });
    expect(document.activeElement).toBe(select);

    fireEvent.click(closeBtn);
    expect(document.activeElement).toBe(trigger);
  });

  it("verwaltet automatisch Dialoge ohne expliziten useDialogFocus-Hook", async () => {
    render(<AutoDialogHarness />);
    const trigger = screen.getByRole("button", { name: "Auto Öffnen" });
    trigger.focus();
    fireEvent.click(trigger);

    const input = screen.getByLabelText("Feld");
    const closeBtn = screen.getByRole("button", { name: "Auto Schließen" });
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(input);

    fireEvent.click(closeBtn);
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });
});
