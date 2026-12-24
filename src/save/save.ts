const KEY = 'faafo.save';

export type Quality = 'low' | 'medium' | 'high';

export interface SaveV1 {
  version: 1;
  seed: number;
  car: { p: [number, number, number]; q: [number, number, number, number] };
  timeOfDay: number;
  settings: { quality: Quality; volume: number };
}

export function save(s: SaveV1): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage is full or blocked. Losing a save must not stop the game.
  }
}

/** Null when there is no save, or it is corrupt or from another version. */
export function load(): SaveV1 | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return isSaveV1(data) ? data : null;
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isNumbers(v: unknown, length: number): boolean {
  return Array.isArray(v) && v.length === length && v.every((n) => Number.isFinite(n));
}

function isUnit(v: unknown): boolean {
  return typeof v === 'number' && v >= 0 && v <= 1;
}

function isSaveV1(v: unknown): v is SaveV1 {
  return (
    isRecord(v) &&
    v.version === 1 &&
    Number.isInteger(v.seed) &&
    isRecord(v.car) &&
    isNumbers(v.car.p, 3) &&
    isNumbers(v.car.q, 4) &&
    isUnit(v.timeOfDay) &&
    isRecord(v.settings) &&
    (v.settings.quality === 'low' ||
      v.settings.quality === 'medium' ||
      v.settings.quality === 'high') &&
    isUnit(v.settings.volume)
  );
}
