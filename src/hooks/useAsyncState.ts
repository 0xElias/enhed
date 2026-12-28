import {
  type DependencyList,
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  getAktiverBestandPfad,
  subscribeBestandWechsel,
} from "../lib/bestandScope";
import { useDelayedLoading } from "./useDelayedLoading";

export type AsyncStatus = "idle" | "loading" | "ready" | "error";

export interface AsyncStateSnapshot<T> {
  status: AsyncStatus;
  data: T | null;
  error: string | null;
  /** True, sobald mindestens ein erfolgreicher Load abgeschlossen wurde (bleibt bei Re-Fetches true). */
  hasLoaded: boolean;
  /** True während initialem Load oder Re-Fetch. */
  isLoading: boolean;
  /** True während eines Re-Fetches bei bereits vorhandenen Daten (Stale-While-Revalidate). */
  isRefreshing: boolean;
}

export interface UseAsyncStateReturn<T> extends AsyncStateSnapshot<T> {
  /** Verzögertes Lade-Flag (150 ms Grace-Period) nur für den initialen Load (solange !hasLoaded). */
  showInitialLoading: boolean;
  /** Verzögertes Lade-Flag (150 ms Grace-Period) für jeden aktiven Load. */
  showLoading: boolean;
  /** Führt einen Async-Task mit Race-Condition-Schutz und Stale-While-Revalidate aus. */
  run: (task: () => Promise<T>, fallbackError?: string) => Promise<T | null>;
  setData: Dispatch<SetStateAction<T | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
  /** Setzt den Zustand sauber auf unloaded zurück (z. B. bei Bestandswechsel). */
  reset: () => void;
}

export interface UseAsyncDataOptions {
  immediate?: boolean;
  delayMs?: number;
  fallbackError?: string;
  /** Letzten Stand beim Öffnen anzeigen und im Hintergrund aktualisieren. */
  cacheKey?: string;
}

export interface UseAsyncDataReturn<T> extends AsyncStateSnapshot<T> {
  showInitialLoading: boolean;
  showLoading: boolean;
  reload: () => Promise<T | null>;
  setData: Dispatch<SetStateAction<T | null>>;
}

const viewSnapshots = new Map<string, unknown>();

export function clearViewSnapshots() {
  viewSnapshots.clear();
}

subscribeBestandWechsel(clearViewSnapshots);

/**
 * Verwaltet einen Async-Lebenszyklus mit strikter Trennung von `unloaded` (`!hasLoaded`)
 * und `ready & empty` (`hasLoaded && ...`), Stale-While-Revalidate (keine Rücksetzung
 * von `data` bei Re-Fetches) sowie Request-Sequenz-Schutz gegen überholte Antworten.
 */
export function useAsyncState<T>(
  initialData: T | null | (() => T | null) = null,
  delayMs = 150,
): UseAsyncStateReturn<T> {
  const [data, setData] = useState<T | null>(initialData);
  const [status, setStatus] = useState<AsyncStatus>(data === null ? "idle" : "ready");
  const [error, setError] = useState<string | null>(null);
  const hasLoaded = data !== null;

  const mountedRef = useRef(true);
  const seqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
    };
  }, []);

  const reset = useCallback(() => {
    seqRef.current += 1;
    setData(null);
    setError(null);
    setStatus("idle");
  }, []);

  const run = useCallback(
    async (
      task: () => Promise<T>,
      fallbackError = "Daten konnten nicht geladen werden.",
    ): Promise<T | null> => {
      const seq = ++seqRef.current;
      setStatus("loading");
      setError(null);
      try {
        const result = await task();
        if (!mountedRef.current || seq !== seqRef.current) {
          return null;
        }
        setData(result);
        setStatus("ready");
        return result;
      } catch (err) {
        if (!mountedRef.current || seq !== seqRef.current) {
          return null;
        }
        setError(err instanceof Error ? err.message : typeof err === "string" && err ? err : fallbackError);
        setStatus("error");
        return null;
      }
    },
    [],
  );

  const isLoading = status === "loading";
  const isRefreshing = hasLoaded && isLoading;
  const showInitialLoading = useDelayedLoading(
    isLoading && !hasLoaded,
    delayMs,
  );
  const showLoading = useDelayedLoading(isLoading, delayMs);

  return {
    status,
    data,
    error,
    hasLoaded,
    isLoading,
    isRefreshing,
    showInitialLoading,
    showLoading,
    run,
    setData,
    setError,
    reset,
  };
}

// Lokale Änderungen können in anderen Ansichten erfolgt sein. Beim Öffnen
// immer neu lesen und nur die vom Sequenzschutz akzeptierte Antwort merken.
export function useAsyncData<T>(
  fetcher: () => Promise<T>,
  deps: DependencyList,
  options: UseAsyncDataOptions = {},
): UseAsyncDataReturn<T> {
  const {
    immediate = true,
    delayMs = 150,
    fallbackError = "Daten konnten nicht geladen werden.",
    cacheKey,
  } = options;

  const { run, reset, ...state } = useAsyncState<T>(
    () => cacheKey ? (viewSnapshots.get(cacheKey) as T | undefined) ?? null : null,
    delayMs,
  );
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const reload = useCallback(async () => {
    const bestand = getAktiverBestandPfad();
    const result = await run(fetcherRef.current, fallbackError);
    if (cacheKey && result !== null && bestand === getAktiverBestandPfad()) {
      viewSnapshots.set(cacheKey, result);
    }
    return result;
  }, [run, cacheKey, fallbackError]);

  useEffect(() => {
    if (immediate) void reload();
  }, [immediate, reload, ...deps]);

  useEffect(() => subscribeBestandWechsel(() => {
    reset();
    if (immediate) void reload();
  }), [immediate, reset, reload]);

  return { ...state, reload };
}
