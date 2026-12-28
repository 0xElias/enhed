import { getAktiverBestandPfad, subscribeBestandWechsel } from "./bestandScope";

interface SessionEntry<T = unknown> {
  bestandKey: string;
  state: T;
}

const sessionStore = new Map<string, SessionEntry>();

function currentBestandKey(): string {
  return getAktiverBestandPfad() ?? "__demo__";
}

subscribeBestandWechsel(() => {
  sessionStore.clear();
});

export function getViewSession<T>(viewKey: string, defaultState: T): T {
  const entry = sessionStore.get(viewKey);
  if (!entry) return defaultState;
  if (entry.bestandKey !== currentBestandKey()) {
    sessionStore.delete(viewKey);
    return defaultState;
  }
  return entry.state as T;
}

export function setViewSession<T>(viewKey: string, state: T): void {
  sessionStore.set(viewKey, {
    bestandKey: currentBestandKey(),
    state,
  });
}

export function patchViewSession<T extends object>(
  viewKey: string,
  patch: Partial<T>,
  defaultState: T,
): void {
  const current = getViewSession<T>(viewKey, defaultState);
  setViewSession<T>(viewKey, { ...current, ...patch });
}

export function clearViewSessions(): void {
  sessionStore.clear();
}
