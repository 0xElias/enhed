import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog";

describe("ConfirmDialog", () => {
  afterEach(() => {
    cleanup();
  });

  it("ruft bei Klick auf Abbrechen niemals onConfirm auf", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmDialog
        open
        title="Einheit löschen"
        message="Einheit „EG links“ wirklich löschen?"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("ruft bei Escape onCancel und niemals onConfirm auf", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmDialog
        open
        title="Einheit löschen"
        message="Wirklich löschen?"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("hält Tab im Dialog, startet auf Abbrechen und gibt den Fokus zurück", () => {
    const ausloeser = document.createElement("button");
    document.body.append(ausloeser);
    ausloeser.focus();
    const view = render(<ConfirmDialog open title="Löschen?" message="Einheit löschen?"
      onConfirm={vi.fn()} onCancel={vi.fn()} />);
    const abbrechen = screen.getByRole("button", { name: "Abbrechen" });
    expect(document.activeElement).toBe(abbrechen);
    fireEvent.keyDown(abbrechen, { key: "Tab", shiftKey: true });
    const loeschen = screen.getByRole("button", { name: "Löschen" });
    expect(document.activeElement).toBe(loeschen);
    fireEvent.keyDown(loeschen, { key: "Tab" });
    expect(document.activeElement).toBe(abbrechen);
    view.unmount();
    expect(document.activeElement).toBe(ausloeser);
    ausloeser.remove();
  });

  it("ruft bei explizitem Klick auf Löschen onConfirm auf", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmDialog
        open
        title="Einheit löschen"
        message="Wirklich löschen?"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });
});
