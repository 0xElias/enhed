import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearViewSnapshots, useAsyncData, useAsyncState } from "./useAsyncState";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAsyncState & useAsyncData", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    clearViewSnapshots();
    vi.useRealTimers();
  });

  it("trennt initialen Load strikt von ready & empty und behält Daten bei Re-Fetch (SWR)", async () => {
    const first = createDeferred<string[]>();
    const second = createDeferred<string[]>();
    let call = 0;

    const { result } = renderHook(() =>
      useAsyncData(
        () => {
          call += 1;
          return call === 1 ? first.promise : second.promise;
        },
        [],
      ),
    );

    expect(result.current.status).toBe("loading");
    expect(result.current.hasLoaded).toBe(false);
    expect(result.current.data).toBeNull();
    expect(result.current.showInitialLoading).toBe(false);

    // Nach 150 ms erscheint das verzögerte Initial-Loading
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current.showInitialLoading).toBe(true);

    // Initialer Load liefert leeres Array -> ready & empty, nicht mehr unloaded
    await act(async () => {
      first.resolve([]);
      await Promise.resolve();
    });
    expect(result.current.status).toBe("ready");
    expect(result.current.hasLoaded).toBe(true);
    expect(result.current.data).toEqual([]);
    expect(result.current.showInitialLoading).toBe(false);

    // Zweiter Load mit Daten
    act(() => {
      void result.current.reload();
    });
    expect(result.current.status).toBe("loading");
    expect(result.current.isRefreshing).toBe(true);
    expect(result.current.hasLoaded).toBe(true);
    expect(result.current.data).toEqual([]); // SWR: kein Reset auf null
    expect(result.current.showInitialLoading).toBe(false);

    await act(async () => {
      second.resolve(["A", "B"]);
      await Promise.resolve();
    });
    expect(result.current.status).toBe("ready");
    expect(result.current.data).toEqual(["A", "B"]);
    expect(result.current.isRefreshing).toBe(false);
  });

  it("verwirft veraltete Antworten bei überlappenden Requests", async () => {
    const req1 = createDeferred<string>();
    const req2 = createDeferred<string>();

    const { result } = renderHook(() => useAsyncState<string>());

    act(() => {
      void result.current.run(() => req1.promise);
      void result.current.run(() => req2.promise);
    });

    await act(async () => {
      req2.resolve("neu");
      await Promise.resolve();
    });
    expect(result.current.data).toBe("neu");

    await act(async () => {
      req1.resolve("alt");
      await Promise.resolve();
    });
    expect(result.current.data).toBe("neu");
  });

  it("merkt bei konkurrierenden Anfragen nur das neueste Ergebnis und lädt beim Wiederöffnen nach", async () => {
    const alt = createDeferred<string>();
    const aktuell = createDeferred<string>();
    const lade = vi.fn().mockReturnValueOnce(alt.promise).mockResolvedValueOnce("neu")
      .mockReturnValueOnce(aktuell.promise);
    const hook = () => useAsyncData<string>(lade, [], { cacheKey: "test" });
    const view = renderHook(hook);
    await act(async () => { await view.result.current.reload(); });
    await act(async () => { alt.resolve("alt"); });
    view.unmount();
    const erneut = renderHook(hook);
    expect(erneut.result.current.data).toBe("neu");
    await act(async () => { aktuell.resolve("aktuell"); });
    expect(erneut.result.current.data).toBe("aktuell");
  });

  it("setzt status bei Fehler auf error und erhält vorhandene Daten", async () => {
    const { result } = renderHook(() => useAsyncState<string[]>(["vorhanden"]));

    await act(async () => {
      await result.current.run(() => Promise.reject(new Error("Netzwerkfehler")));
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Netzwerkfehler");
    expect(result.current.data).toEqual(["vorhanden"]);
    expect(result.current.hasLoaded).toBe(true);
  });
});
