import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../lib/tauri";
import { ErrorBoundary } from "./ErrorBoundary";

function CrashWidget({ shouldCrash }: { shouldCrash: boolean }) {
  if (shouldCrash) {
    throw new Error("Testfehler ohne sensible Daten");
  }
  return <div>Ansicht stabil</div>;
}

describe("ErrorBoundary", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("fängt Renderfehler ab, protokolliert über frontend_fehler_loggen und lässt neu laden", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi
      .spyOn(tauriApi, "frontend_fehler_loggen")
      .mockResolvedValue(undefined);

    const { rerender } = render(
      <ErrorBoundary quelle="test-view" resetKey="a">
        <CrashWidget shouldCrash />
      </ErrorBoundary>,
    );

    expect(
      screen.getByText("Ansicht konnte nicht dargestellt werden"),
    ).toBeTruthy();
    expect(logSpy).toHaveBeenCalledWith(
      "test-view",
      "Error: Testfehler ohne sensible Daten",
    );

    rerender(
      <ErrorBoundary quelle="test-view" resetKey="a">
        <CrashWidget shouldCrash={false} />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ansicht neu laden" }));
    expect(screen.getByText("Ansicht stabil")).toBeTruthy();

    consoleSpy.mockRestore();
  });
});
