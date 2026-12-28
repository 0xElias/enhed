import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ListCardHeader } from "./ListCardHeader";

describe("ListCardHeader", () => {
  afterEach(() => {
    cleanup();
  });

  it("rendert linke Inhaltsspalte und rechte Action-Spalte in einem @container-Grid", () => {
    const { container } = render(
      <ListCardHeader
        actions={
          <>
            <button type="button">Dokumente (0)</button>
            <button type="button">Bearbeiten</button>
          </>
        }
      >
        <div>Darlehen Sonnenhang 5</div>
      </ListCardHeader>,
    );

    const outer = container.firstElementChild as HTMLElement;
    expect(outer.className).toContain("@container");

    const grid = outer.firstElementChild as HTMLElement;
    expect(grid.className).toContain("grid-cols-1");
    expect(grid.className).toContain("@2xl:grid-cols-[minmax(0,1fr)_auto]");
    expect(grid.className).toContain("gap-x-4");

    const leftCol = grid.children[0] as HTMLElement;
    const rightCol = grid.children[1] as HTMLElement;
    expect(leftCol.className).toContain("min-w-0");
    expect(rightCol.className).toContain("shrink-0");
    expect(rightCol.className).toContain("@2xl:justify-self-end");
    expect(rightCol.className).toContain("@2xl:whitespace-nowrap");

    expect(screen.getByText("Darlehen Sonnenhang 5")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Dokumente (0)" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bearbeiten" })).toBeTruthy();
  });

  it("unterstützt konfigurierbare Container-Breakpoints (stackBelow)", () => {
    const { container } = render(
      <ListCardHeader stackBelow="3xl" actions={<button type="button">Aktion</button>}>
        <div>Karte</div>
      </ListCardHeader>,
    );

    const grid = container.firstElementChild?.firstElementChild as HTMLElement;
    expect(grid.className).toContain("@3xl:grid-cols-[minmax(0,1fr)_auto]");

    const rightCol = grid.children[1] as HTMLElement;
    expect(rightCol.className).toContain("@3xl:justify-self-end");
    expect(rightCol.className).toContain("@3xl:whitespace-nowrap");
  });

  it("rendert keine Action-Spalte, wenn keine actions übergeben werden", () => {
    const { container } = render(
      <ListCardHeader>
        <div>Nur Inhalt</div>
      </ListCardHeader>,
    );

    const grid = container.firstElementChild?.firstElementChild as HTMLElement;
    expect(grid.children.length).toBe(1);
    expect(grid.className).not.toContain("@2xl:grid-cols-[minmax(0,1fr)_auto]");
  });
});
