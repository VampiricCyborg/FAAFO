import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { config } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';
import { Roads, type RoadData } from './Roads';

// The single source of truth for terrain height. World coordinates only.

const t = config.terrain;

let warpX: NoiseFunction2D;
let warpZ: NoiseFunction2D;
let range: NoiseFunction2D;
let ridge: NoiseFunction2D;
let hills: NoiseFunction2D;
let roads: Roads | null = null;

function noiseLayer(seed: number, layer: number): NoiseFunction2D {
  return createNoise2D(mulberry32(hashCoords(seed, layer, 0)));
}

/** Must run once per realm (main thread and worker) before any height query. */
export function initHeightfield(seed: number, roadData?: RoadData): void {
  roads = roadData ? new Roads(roadData) : null;
  warpX = noiseLayer(seed, 1);
  warpZ = noiseLayer(seed, 2);
  range = noiseLayer(seed, 3);
  ridge = noiseLayer(seed, 4);
  hills = noiseLayer(seed, 5);
}

function smoothstep(a: number, b: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

/** Ridged fBm in 0..1: sharp crests, with detail fading out in the valleys. */
function ridged(x: number, z: number): number {
  let sum = 0;
  let total = 0;
  let amplitude = 1;
  let frequency = 1 / t.ridgeWavelength;
  let weight = 1;
  for (let i = 0; i < t.ridgeOctaves; i++) {
    // The offset stops every octave sharing a lattice point at the origin.
    const n = 1 - Math.abs(ridge(x * frequency + i * 17.3, z * frequency - i * 9.1));
    const crest = n * n;
    sum += crest * amplitude * weight;
    total += amplitude;
    weight = Math.min(1, crest * t.ridgeDetailGain);
    amplitude *= t.ridgeGain;
    frequency *= 2;
  }
  return sum / total;
}

function fbm(x: number, z: number): number {
  let sum = 0;
  let amplitude = 1;
  let frequency = 1 / t.hillWavelength;
  for (let i = 0; i < t.hillOctaves; i++) {
    sum += hills(x * frequency + i * 31.7, z * frequency + i * 5.9) * amplitude;
    amplitude *= t.hillGain;
    frequency *= 2;
  }
  return sum;
}

/** Terrain before road flattening. Only road generation may call this. */
export function baseHeight(wx: number, wz: number): number {
  const wf = 1 / t.warpWavelength;
  const x = wx + warpX(wx * wf, wz * wf) * t.warpAmplitude;
  const z = wz + warpZ(wx * wf, wz * wf) * t.warpAmplitude;

  // Where the mountain ranges stand, and how flat the valleys between them are.
  const rf = 1 / t.rangeWavelength;
  const mountain = smoothstep(t.rangeLow, t.rangeHigh, range(x * rf, z * rf));
  let height = (t.foothill + (1 - t.foothill) * mountain) * ridged(x, z) * t.mountainHeight;

  // Shoulders: compress a band of altitude so some slopes break into plateaus.
  const above = height - t.plateauHeight;
  const flat = Math.exp(-(above * above) / (t.plateauBand * t.plateauBand));
  height -= above * flat * t.plateauStrength;

  return height + fbm(wx, wz) * t.hillHeight;
}

export function sampleHeight(wx: number, wz: number): number {
  const height = baseHeight(wx, wz);
  return roads ? roads.flatten(wx, wz, height) : height;
}

/** Metres to the nearest road centre line, or Infinity when none is close. */
export function roadDistance(wx: number, wz: number): number {
  return roads ? roads.nearestDistance(wx, wz) : Infinity;
}

/** Steepness in radians. */
export function slopeAt(wx: number, wz: number): number {
  const e = t.slopeEpsilon;
  const dx = (sampleHeight(wx + e, wz) - sampleHeight(wx - e, wz)) / (2 * e);
  const dz = (sampleHeight(wx, wz + e) - sampleHeight(wx, wz - e)) / (2 * e);
  return Math.atan(Math.hypot(dx, dz));
}
