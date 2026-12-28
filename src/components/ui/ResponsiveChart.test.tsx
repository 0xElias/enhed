import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ResponsiveChartContainer,
  computeTickStep,
  useContainerWidth,
} from "./ResponsiveChart";

interface MockObserverRecord {
  callback: ResizeObserverCallback;
  observe: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  unobserve: ReturnType<typeof vi.fn>;
}

function installResizeObserverMock() {
  const instances: MockObserverRecord[] = [];

  class MockResizeObserver implements ResizeObserver {
    private record: MockObserverRecord;

    constructor(callback: ResizeObserverCallback) {
      this.record = {
        callback,
        observe: vi.fn(),
        disconnect: vi.fn(),
        unobserve: vi.fn(),
      };
      instances.push(this.record);
    }

    observe(target: Element) {
      this.record.observe(target);
    }

    unobserve(target: Element) {
      this.record.unobserve(target);
    }

    disconnect() {
      this.record.disconnect();
    }
  }

  vi.stubGlobal("ResizeObserver", MockResizeObserver);
  return instances;
}

describe("ResponsiveChart", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("verwendet Initial-Fallback vor erster Messung und rendert w-full min-w-0 ohne max-w", () => {
    const observers = installResizeObserverMock();

    render(
      <ResponsiveChartContainer initialWidth={720} initialHeight={210}>
        {({ width, height, measured }) => (
          <div data-testid="probe">
            {width}x{height}:{measured ? "measured" : "fallback"}
          </div>
        )}
      </ResponsiveChartContainer>,
    );

    const probe = screen.getByTestId("probe");
    const wrapper = probe.parentElement as HTMLElement;
    expect(probe.textContent).toBe("720x210:fallback");
    expect(wrapper.className).toContain("w-full");
    expect(wrapper.className).toContain("min-w-0");
    expect(wrapper.className).not.toContain("max-w-");
    expect(observers).toHaveLength(1);
    expect(observers[0].observe).toHaveBeenCalledWith(wrapper);
  });

  it("aktualisiert Breite und Höhe bei ResizeObserver-Events und ruft disconnect beim Unmount auf", () => {
    const observers = installResizeObserverMock();

    const { unmount } = render(
      <ResponsiveChartContainer initialWidth={600} initialHeight={192}>
        {({ width, height, measured }) => (
          <div data-testid="probe">
            {width}x{height}:{measured ? "measured" : "fallback"}
          </div>
        )}
      </ResponsiveChartContainer>,
    );

    const wrapper = screen.getByTestId("probe").parentElement as HTMLElement;
    const observer = observers[0];

    act(() => {
      observer.callback(
        [
          {
            target: wrapper,
            contentRect: { width: 980.4, height: 192.2 } as DOMRectReadOnly,
            borderBoxSize: [],
            contentBoxSize: [],
            devicePixelContentBoxSize: [],
          } satisfies ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
    });

    expect(screen.getByTestId("probe").textContent).toBe("980x192:measured");

    act(() => {
      observer.callback(
        [
          {
            target: wrapper,
            contentRect: { width: 412, height: 192 } as DOMRectReadOnly,
            borderBoxSize: [],
            contentBoxSize: [],
            devicePixelContentBoxSize: [],
          } satisfies ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
    });

    expect(screen.getByTestId("probe").textContent).toBe("412x192:measured");

    unmount();
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
  });

  it("fällt sauber auf getBoundingClientRect und window-resize zurück, wenn ResizeObserver fehlt", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const removeSpy = vi.spyOn(window, "removeEventListener");

    let currentRectWidth = 840;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          width: currentRectWidth,
          height: 200,
          top: 0,
          left: 0,
          bottom: 200,
          right: currentRectWidth,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    function HookProbe() {
      const { ref, width, measured } = useContainerWidth({ initialWidth: 500 });
      return (
        <div ref={ref} data-testid="hook-probe">
          {width}:{measured ? "measured" : "fallback"}
        </div>
      );
    }

    const { unmount } = render(<HookProbe />);
    expect(screen.getByTestId("hook-probe").textContent).toBe("840:measured");

    act(() => {
      currentRectWidth = 520;
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByTestId("hook-probe").textContent).toBe("520:measured");

    unmount();
    expect(removeSpy).toHaveBeenCalledWith("resize", expect.any(Function));
  });

  it("berechnet X-Achsen-Ausdünnung über computeTickStep korrekt", () => {
    expect(computeTickStep(12, 720, 52)).toBe(1);
    expect(computeTickStep(12, 320, 52)).toBe(2);
    expect(computeTickStep(12, 180, 52)).toBe(4);
    expect(computeTickStep(4, 300, 52)).toBe(1);
  });
});
