import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { config } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';
import { generateRivers, Rivers } from './Rivers';
import { Roads, type RoadData } from './Roads';

// The single source of truth for terrain height. World coordinates only.

const t = config.terrain;

let warpX: NoiseFunction2D;
let warpZ: NoiseFunction2D;
let range: NoiseFunction2D;
let ridge: NoiseFunction2D;
let hills: NoiseFunction2D;
let canyons: NoiseFunction2D;
let canyonWarpX: NoiseFunction2D;
let canyonWarpZ: NoiseFunction2D;
let roads: Roads | null = null;
let rivers: Rivers;
let riversSeed = NaN;

function noiseLayer(seed: number, layer: number): NoiseFunction2D {
  return createNoise2D(mulberry32(hashCoords(seed, layer, 0)));
}

/** Must run once per realm (main thread and worker) before any height query. */
export function initHeightfield(seed: number, roadData?: RoadData): void {
  warpX = noiseLayer(seed, 1);
  warpZ = noiseLayer(seed, 2);
  range = noiseLayer(seed, 3);
  ridge = noiseLayer(seed, 4);
  hills = noiseLayer(seed, 5);
  canyons = noiseLayer(seed, 6);
  canyonWarpX = noiseLayer(seed, 7);
  canyonWarpZ = noiseLayer(seed, 8);
  // The same every time for a seed, so only made once per realm.
  if (roadData) rivers = new Rivers(roadData.rivers);
  else if (riversSeed !== seed) rivers = new Rivers(generateRivers(seed, landHeight));
  riversSeed = seed;
  // Needs the noise above, to know where roads cross canyons.
  roads = roadData ? new Roads(roadData, canyonAt) : null;
}

function smoothstep(a: number, b: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

/** Ridged fBm in 0..1: sharp crests, with detail fading out in the valleys. */
function ridged(x: number, z: number, octaves: number): number {
  let sum = 0;
  let total = 0;
  let amplitude = 1;
  let frequency = 1 / t.ridgeWavelength;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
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

/** Where the mountain ranges stand: 0 lowland, 1 high range. Takes warped coordinates. */
function mountainAt(x: number, z: number): number {
  const rf = 1 / t.rangeWavelength;
  return smoothstep(t.rangeLow, t.rangeHigh, range(x * rf, z * rf));
}

/** Mountains and plateaus, before cliffs, canyons and hills. Takes warped coordinates. */
function massif(x: number, z: number, mountain: number, octaves: number): number {
  let height = (t.foothill + (1 - t.foothill) * mountain) * ridged(x, z, octaves) * t.mountainHeight;
  // Shoulders: compress a band of altitude so some slopes break into plateaus.
  const above = height - t.plateauHeight;
  const flat = Math.exp(-(above * above) / (t.plateauBand * t.plateauBand));
  height -= above * flat * t.plateauStrength;
  return height;
}

/**
 * Cuts steep ground into benches. Height stays a single-valued, continuous
 * function of position, so a face can approach vertical but never overhang.
 */
function terraced(x: number, z: number, height: number, mountain: number, wander: number): number {
  // Steepness of the broad shape only: fine detail must not flicker terraces on and off.
  const e = t.cliffSlopeStep;
  const here = massif(x, z, mountain, 2);
  const dx = massif(x + e, z, mountain, 2) - here;
  const dz = massif(x, z + e, mountain, 2) - here;
  const slope = Math.atan(Math.hypot(dx, dz) / e);
  const amount = smoothstep(t.cliffSlopeThreshold, t.cliffSlopeThreshold + t.cliffSlopeBand, slope);
  if (amount === 0) return height;
  const level = (height + wander * t.terraceWander) / t.terraceHeight;
  const bench = Math.floor(level);
  const face = smoothstep(0.5 - t.terraceFace / 2, 0.5 + t.terraceFace / 2, level - bench);
  return height + (bench + face - level) * t.terraceHeight * amount * t.terraceStrength;
}

/** How deep into a canyon this is: 0 outside, 1 on the flat floor. */
export function canyonAt(wx: number, wz: number): number {
  const wf = 1 / t.warpWavelength;
  const x = wx + warpX(wx * wf, wz * wf) * t.warpAmplitude;
  const z = wz + warpZ(wx * wf, wz * wf) * t.warpAmplitude;
  return canyonProfile(wx, wz, mountainAt(x, z));
}

function canyonProfile(wx: number, wz: number, mountain: number): number {
  const lowland = 1 - smoothstep(t.canyonRangeLow, t.canyonRangeHigh, mountain);
  if (lowland === 0) return 0;
  const cf = 1 / t.canyonWarpWavelength;
  const x = wx + canyonWarpX(wx * cf, wz * cf) * t.canyonWarp;
  const z = wz + canyonWarpZ(wx * cf, wz * cf) * t.canyonWarp;
  // The centre line is where the noise crosses zero. Dividing by its gradient
  // turns the value into metres, so channels keep an even width.
  const f = 1 / t.canyonWavelength;
  const n = canyons(x * f, z * f);
  const reach = t.canyonFloorHalf + t.canyonWall;
  if (Math.abs(n) > reach * f * 6) return 0; // steeper than this noise ever gets
  const e = 0.01;
  const gradient = Math.hypot(canyons(x * f + e, z * f) - n, canyons(x * f, z * f + e) - n) / e;
  const metres = Math.abs(n) / (Math.max(gradient, t.canyonMinGradient) * f);
  return lowland * (1 - smoothstep(t.canyonFloorHalf, reach, metres));
}

/** Terrain before rivers and roads. */
function landHeight(wx: number, wz: number): number {
  const wf = 1 / t.warpWavelength;
  const x = wx + warpX(wx * wf, wz * wf) * t.warpAmplitude;
  const z = wz + warpZ(wx * wf, wz * wf) * t.warpAmplitude;

  const mountain = mountainAt(x, z);
  const rolling = fbm(wx, wz);
  let height = massif(x, z, mountain, t.ridgeOctaves);
  height = terraced(x, z, height, mountain, rolling);
  height += rolling * t.hillHeight;
  const canyon = canyonProfile(wx, wz, mountain);
  if (canyon === 0) return height;
  // The floor follows only the broadest shape of the lowland, whatever stands
  // beside it, so it can be driven along.
  const floor = massif(x, z, 0, 1) * t.canyonFloorShare - t.canyonDepth;
  return height + (Math.min(floor, height - t.canyonDepth * 0.5) - height) * canyon;
}

/** Terrain before road flattening. Only road generation may call this. */
export function baseHeight(wx: number, wz: number): number {
  return rivers.carve(wx, wz, landHeight(wx, wz));
}

/** River bed lines: x, bed height, z triples, source first. */
export function riverLines(): Float32Array[] {
  return rivers.lines;
}

/** Metres to the nearest river centre line, or Infinity when none is close. */
export function riverDistance(wx: number, wz: number): number {
  return rivers.nearestDistance(wx, wz);
}

export function sampleHeight(wx: number, wz: number): number {
  const height = baseHeight(wx, wz);
  return roads ? roads.flatten(wx, wz, height) : height;
}

/** Height of the road surface. Equal to sampleHeight on a road, except on bridges and in tunnels. */
export function roadHeight(wx: number, wz: number): number {
  return roads!.height(wx, wz);
}

/** Height of the tunnel floor, or NaN outside every tunnel. */
export function boreFloor(wx: number, wz: number): number {
  return roads ? roads.bore(wx, wz) : NaN;
}

/** Whether a point is inside a tunnel, not on the hill above it. */
export function inTunnel(wx: number, wy: number, wz: number): boolean {
  const floor = boreFloor(wx, wz);
  return wy > floor - 2 && wy < floor + config.roads.boreHeight; // never true for NaN
}

/** What something at height `wy` stands on: a bridge deck, a tunnel floor or the terrain. */
export function floorUnder(wx: number, wy: number, wz: number): number {
  const deck = roads!.deck(wx, wz);
  if (wy > deck - 2) return deck; // never true for NaN
  const bore = roads!.bore(wx, wz);
  if (wy > bore - 2 && wy < bore + config.roads.boreHeight) return bore;
  return sampleHeight(wx, wz);
}

/** Height of the water in the nearest river. Only means something close to one. */
export function riverSurface(wx: number, wz: number): number {
  return rivers.surface(wx, wz);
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
