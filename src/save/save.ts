import { TERRAIN_VERSION } from '../config';
import type { WeatherKind } from '../environment/Weather';

const KEY = 'faafo.save';

export type Quality = 'low' | 'medium' | 'high';

export interface SaveV1 {
  version: 1;
  seed: number;
  car: { p: [number, number, number]; q: [number, number, number, number] };
  timeOfDay: number;
  settings: { quality: Quality; volume: number };
}

export interface SaveV2 extends Omit<SaveV1, 'version'> {
  version: 2;
  terrainVersion: number;
  weather?: { kind: WeatherKind; intensity: number }; // absent in saves from before weather
}

export function save(s: SaveV2): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage is full or blocked. Losing a save must not stop the game.
  }
}

/** Null when there is no save, or it is corrupt or from an unknown version. */
export function load(): SaveV2 | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!isRecord(data) || !hasSharedFields(data)) return null;
    // Version 1 saves were only ever written on terrain version 1.
    if (data.version === 1) return { ...data, version: 2, terrainVersion: 1 } as unknown as SaveV2;
    return data.version === 2 && Number.isInteger(data.terrainVersion)
      ? (data as unknown as SaveV2)
      : null;
  } catch {
    return null;
  }
}

/** True when the ground has changed since this save, so its car position means nothing. */
export function terrainChanged(s: SaveV2): boolean {
  return s.terrainVersion !== TERRAIN_VERSION;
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

function hasSharedFields(v: Record<string, unknown>): boolean {
  return (
    Number.isInteger(v.seed) &&
    isRecord(v.car) &&
    isNumbers(v.car.p, 3) &&
    isNumbers(v.car.q, 4) &&
    isUnit(v.timeOfDay) &&
    isRecord(v.settings) &&
    (v.settings.quality === 'low' ||
      v.settings.quality === 'medium' ||
      v.settings.quality === 'high') &&
    isUnit(v.settings.volume) &&
    (v.weather === undefined ||
      (isRecord(v.weather) &&
        (v.weather.kind === 'clear' || v.weather.kind === 'rain' || v.weather.kind === 'snow') &&
        isUnit(v.weather.intensity)))
  );
}
