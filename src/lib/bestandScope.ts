let aktiverBestandPfad: string | null = null;

export function normalizeBestandScopeKey(pfad: string | null | undefined): string | null {
  if (!pfad) return null;
  const trimmed = pfad.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return null;
  return trimmed.toLowerCase();
}

export function setAktiverBestandPfad(pfad: string | null | undefined): void {
  aktiverBestandPfad = normalizeBestandScopeKey(pfad);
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
  const letztesSegment = norm.split(/[\\/]/).pop() ?? "";
  return (
    letztesSegment === "beispiel" ||
    /^beispiel-\d+$/.test(letztesSegment) ||
    letztesSegment === "enhed-beispiel"
  );
}
