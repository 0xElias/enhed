let aktiverBestandPfad: string | null = null;
let aktivesBeispiel = false;

export function istAktiverBestandBeispiel(): boolean {
  return aktivesBeispiel;
}

type BestandWechselListener = (
  neuerPfad: string | null,
  alterPfad: string | null,
) => void;

const bestandWechselListeners = new Set<BestandWechselListener>();

const TRAILING_SLASHES_RE = /[\\/]+$/;
const PATH_SPLIT_RE = /[\\/]/;
const BEISPIEL_NUM_RE = /^beispiel-\d+$/;

export function normalizeBestandScopeKey(
  pfad: string | null | undefined,
): string | null {
  if (!pfad) return null;
  const trimmed = pfad.trim().replace(TRAILING_SLASHES_RE, "");
  if (!trimmed) return null;
  return trimmed.toLowerCase();
}

export function subscribeBestandWechsel(
  listener: BestandWechselListener,
): () => void {
  bestandWechselListeners.add(listener);
  return () => {
    bestandWechselListeners.delete(listener);
  };
}

export function setAktiverBestandPfad(
  pfad: string | null | undefined,
  bekannteBestaende?: Array<{ name: string; pfad: string }>,
): void {
  aktivesBeispiel = istBeispielBestandPfad(pfad, bekannteBestaende);
  const norm = normalizeBestandScopeKey(pfad);
  if (norm === aktiverBestandPfad) {
    return;
  }
  const prev = aktiverBestandPfad;
  aktiverBestandPfad = norm;
  for (const listener of Array.from(bestandWechselListeners)) {
    listener(norm, prev);
  }
}

export function getAktiverBestandPfad(): string | null {
  return aktiverBestandPfad;
}

export function getScopedStorageKey(
  baseKey: string,
  bestandPfad?: string | null,
): string {
  const norm =
    bestandPfad !== undefined
      ? normalizeBestandScopeKey(bestandPfad)
      : aktiverBestandPfad;
  return norm ? `${baseKey}::${norm}` : baseKey;
}

/**
 * Liest einen localStorage-Wert bestandsspezifisch.
 * Falls noch kein gescopter Wert existiert, wird ein vorhandener Legacy-Wert
 * unter `baseKey` sanft in den aktiven Bestand migriert und entfernt, sodass
 * ein später angelegter zweiter Bestand sauber leer startet.
 */
export function readScopedStorage(
  baseKey: string,
  bestandPfad?: string | null,
): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    const scopedKey = getScopedStorageKey(baseKey, bestandPfad);
    const existing = window.localStorage.getItem(scopedKey);
    if (existing !== null) {
      return existing;
    }
    if (scopedKey !== baseKey) {
      const legacy = window.localStorage.getItem(baseKey);
      if (legacy !== null) {
        window.localStorage.setItem(scopedKey, legacy);
        window.localStorage.removeItem(baseKey);
        return legacy;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function writeScopedStorage(
  baseKey: string,
  value: string,
  bestandPfad?: string | null,
): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    const scopedKey = getScopedStorageKey(baseKey, bestandPfad);
    window.localStorage.setItem(scopedKey, value);
  } catch {
    // Speicher nicht verfügbar
  }
}

export function istBeispielBestandPfad(
  pfad: string | null | undefined,
  bekannteBestaende?: Array<{ name: string; pfad: string }>,
): boolean {
  const norm = normalizeBestandScopeKey(pfad);
  if (!norm) return false;
  const eintrag = bekannteBestaende?.find(
    (b) => normalizeBestandScopeKey(b.pfad) === norm,
  );
  if (eintrag) {
    const nameLower = eintrag.name.trim().toLowerCase();
    if (nameLower === "beispielbestand" || nameLower === "enhed-beispiel") {
      return true;
    }
  }
  const letztesSegment = norm.split(PATH_SPLIT_RE).pop() ?? "";
  return (
    letztesSegment === "beispiel" ||
    BEISPIEL_NUM_RE.test(letztesSegment) ||
    letztesSegment === "enhed-beispiel"
  );
}
