import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDelayedLoading } from "./useDelayedLoading";

describe("useDelayedLoading", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("bleibt bei schnellen Abfragen (< 150 ms) dauerhaft false", () => {
    const { result, rerender } = renderHook(
      ({ loading }) => useDelayedLoading(loading),
      { initialProps: { loading: true } },
    );

    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(result.current).toBe(false);

    rerender({ loading: false });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe(false);
  });

  it("schaltet ab >= 150 ms auf true und fällt bei !isLoading sofort auf false zurück", () => {
    const { result, rerender } = renderHook(
      ({ loading }) => useDelayedLoading(loading, 150),
      { initialProps: { loading: true } },
    );

    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current).toBe(true);

    rerender({ loading: false });
    expect(result.current).toBe(false);
  });

  it("räumt laufende Timer beim Unmount sauber auf", () => {
    const clearSpy = vi.spyOn(window, "clearTimeout");
    const { unmount } = renderHook(() => useDelayedLoading(true, 150));

    unmount();
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });
});
