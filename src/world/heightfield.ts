import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { config, DESERT_CONFIG, MOUNTAIN_CONFIG, type BiomeShape } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';
import { generateRivers, Rivers, riverShape } from './Rivers';
import { CITY_HALF, cityWeight } from './cityLayout';
import { Roads, type RoadData } from './Roads';

// The single source of truth for terrain height. World coordinates only.

const mountain = MOUNTAIN_CONFIG.shape;
const desert = DESERT_CONFIG.shape;
const blended = { ...mountain };
/** The shape at the point being sampled: blended first, then the land is made once from it. */
let t: BiomeShape = mountain;
let sampledWeight = 0;

/**
 * Every field written out: this runs for each height near a border, and a loop
 * over the names takes longer than making the land. Wavelengths are shared.
 */
export function blendShapes(a: BiomeShape, b: BiomeShape, w: number, out: BiomeShape): void {
  out.warpAmplitude = a.warpAmplitude + (b.warpAmplitude - a.warpAmplitude) * w;
  out.rangeLow = a.rangeLow + (b.rangeLow - a.rangeLow) * w;
  out.rangeHigh = a.rangeHigh + (b.rangeHigh - a.rangeHigh) * w;
  out.foothill = a.foothill + (b.foothill - a.foothill) * w;
  out.mountainHeight = a.mountainHeight + (b.mountainHeight - a.mountainHeight) * w;
  out.ridgeOctaves = a.ridgeOctaves + (b.ridgeOctaves - a.ridgeOctaves) * w;
  out.ridgeGain = a.ridgeGain + (b.ridgeGain - a.ridgeGain) * w;
  out.ridgeDetailGain = a.ridgeDetailGain + (b.ridgeDetailGain - a.ridgeDetailGain) * w;
  out.plateauHeight = a.plateauHeight + (b.plateauHeight - a.plateauHeight) * w;
  out.plateauBand = a.plateauBand + (b.plateauBand - a.plateauBand) * w;
  out.plateauStrength = a.plateauStrength + (b.plateauStrength - a.plateauStrength) * w;
  out.hillOctaves = a.hillOctaves + (b.hillOctaves - a.hillOctaves) * w;
  out.hillGain = a.hillGain + (b.hillGain - a.hillGain) * w;
  out.hillHeight = a.hillHeight + (b.hillHeight - a.hillHeight) * w;
  out.cliffSlopeThreshold = a.cliffSlopeThreshold + (b.cliffSlopeThreshold - a.cliffSlopeThreshold) * w;
  out.cliffSlopeBand = a.cliffSlopeBand + (b.cliffSlopeBand - a.cliffSlopeBand) * w;
  out.cliffSlopeStep = a.cliffSlopeStep + (b.cliffSlopeStep - a.cliffSlopeStep) * w;
  out.terraceHeight = a.terraceHeight + (b.terraceHeight - a.terraceHeight) * w;
  out.terraceFace = a.terraceFace + (b.terraceFace - a.terraceFace) * w;
  out.terraceWander = a.terraceWander + (b.terraceWander - a.terraceWander) * w;
  out.terraceStrength = a.terraceStrength + (b.terraceStrength - a.terraceStrength) * w;
  out.canyonWarp = a.canyonWarp + (b.canyonWarp - a.canyonWarp) * w;
  out.canyonDepth = a.canyonDepth + (b.canyonDepth - a.canyonDepth) * w;
  out.canyonFloorShare = a.canyonFloorShare + (b.canyonFloorShare - a.canyonFloorShare) * w;
  out.canyonFloorHalf = a.canyonFloorHalf + (b.canyonFloorHalf - a.canyonFloorHalf) * w;
  out.canyonWall = a.canyonWall + (b.canyonWall - a.canyonWall) * w;
  out.canyonMinGradient = a.canyonMinGradient + (b.canyonMinGradient - a.canyonMinGradient) * w;
  out.canyonRangeLow = a.canyonRangeLow + (b.canyonRangeLow - a.canyonRangeLow) * w;
  out.canyonRangeHigh = a.canyonRangeHigh + (b.canyonRangeHigh - a.canyonRangeHigh) * w;
  out.riverDensity = a.riverDensity + (b.riverDensity - a.riverDensity) * w;
  out.riverBedWidth = a.riverBedWidth + (b.riverBedWidth - a.riverBedWidth) * w;
  out.riverBankWidth = a.riverBankWidth + (b.riverBankWidth - a.riverBankWidth) * w;
  out.riverCut = a.riverCut + (b.riverCut - a.riverCut) * w;
}

function useBiome(weight: number): void {
  sampledWeight = weight;
  if (weight === 0) t = mountain;
  else if (weight === 1) t = desert;
  else {
    blendShapes(mountain, desert, weight, blended);
    t = blended;
  }
}

let warpX: NoiseFunction2D;
let warpZ: NoiseFunction2D;
let ranges: NoiseFunction2D;
let ridge: NoiseFunction2D;
let hills: NoiseFunction2D;
let canyons: NoiseFunction2D;
let canyonWarpX: NoiseFunction2D;
let canyonWarpZ: NoiseFunction2D;
let biomes: NoiseFunction2D;
let cityFloor = 0;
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
  ranges = noiseLayer(seed, 3);
  ridge = noiseLayer(seed, 4);
  hills = noiseLayer(seed, 5);
  canyons = noiseLayer(seed, 6);
  canyonWarpX = noiseLayer(seed, 7);
  canyonWarpZ = noiseLayer(seed, 8);
  biomes = noiseLayer(seed, 9);
  // The same every time for a seed, so only made once per realm.
  if (roadData) rivers = new Rivers(roadData.rivers, biomeWeight);
  else if (riversSeed !== seed) rivers = new Rivers(generateRivers(seed, landHeight, biomeWeight), biomeWeight);
  cityFloor = levelCity();
  riversSeed = seed;
  // Needs the noise above, to know where roads cross canyons.
  roads = roadData ? new Roads(roadData, canyonAt) : null;
}

function smoothstep(a: number, b: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

/** Which biome a place is in: 0 mountains, 1 desert, and in between over a wide band. */
export function biomeWeight(wx: number, wz: number): number {
  const f = 1 / mountain.warpWavelength;
  return biomeAt(wx, wz, warpX(wx * f, wz * f), warpZ(wx * f, wz * f));
}

function biomeAt(wx: number, wz: number, warpedX: number, warpedZ: number): number {
  const { biomeWavelength, biomeWarp, biomeBlendWidth, biomeShiftX, biomeShiftZ } = config.world;
  const f = 1 / biomeWavelength;
  const x = (wx + warpedX * biomeWarp + biomeShiftX) * f;
  const z = (wz + warpedZ * biomeWarp + biomeShiftZ) * f;
  const n = biomes(x, z);
  const reach = biomeBlendWidth / 2;
  if (Math.abs(n) > reach * f * 6) return n > 0 ? 1 : 0; // steeper than this noise ever gets
  // Dividing by the gradient turns the value into metres from the border.
  const e = 0.01;
  const gradient = Math.hypot(biomes(x + e, z) - n, biomes(x, z + e) - n) / e;
  return smoothstep(-reach, reach, n / (Math.max(gradient, 0.4) * f));
}

/** The biome weight where the last height was sampled, which saves working it out again. */
export function sampledBiome(): number {
  return sampledWeight;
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
    const share = Math.min(1, octaves - i);
    sum += crest * amplitude * weight * share;
    total += amplitude * share;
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
    sum += hills(x * frequency + i * 31.7, z * frequency + i * 5.9) * amplitude * Math.min(1, t.hillOctaves - i);
    amplitude *= t.hillGain;
    frequency *= 2;
  }
  return sum;
}

/** Where the mountain ranges stand: 0 lowland, 1 high range. Takes warped coordinates. */
function mountainAt(x: number, z: number): number {
  const rf = 1 / t.rangeWavelength;
  return smoothstep(t.rangeLow, t.rangeHigh, ranges(x * rf, z * rf));
}

/** Mountains and plateaus, before cliffs, canyons and hills. Takes warped coordinates. */
function massif(x: number, z: number, range: number, octaves: number): number {
  let height = (t.foothill + (1 - t.foothill) * range) * ridged(x, z, octaves) * t.mountainHeight;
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
function terraced(x: number, z: number, height: number, range: number, wander: number): number {
  // Steepness of the broad shape only: fine detail must not flicker terraces on and off.
  const e = t.cliffSlopeStep;
  const here = massif(x, z, range, 2);
  const dx = massif(x + e, z, range, 2) - here;
  const dz = massif(x, z + e, range, 2) - here;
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
  const wf = 1 / mountain.warpWavelength;
  const u = warpX(wx * wf, wz * wf);
  const v = warpZ(wx * wf, wz * wf);
  useBiome(biomeAt(wx, wz, u, v));
  return canyonProfile(wx, wz, mountainAt(wx + u * t.warpAmplitude, wz + v * t.warpAmplitude));
}

function canyonProfile(wx: number, wz: number, range: number): number {
  const lowland = 1 - smoothstep(t.canyonRangeLow, t.canyonRangeHigh, range);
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
  const wf = 1 / mountain.warpWavelength;
  const u = warpX(wx * wf, wz * wf);
  const v = warpZ(wx * wf, wz * wf);
  useBiome(biomeAt(wx, wz, u, v));
  const x = wx + u * t.warpAmplitude;
  const z = wz + v * t.warpAmplitude;

  const range = mountainAt(x, z);
  const rolling = fbm(wx, wz);
  let height = massif(x, z, range, t.ridgeOctaves);
  height = terraced(x, z, height, range, rolling);
  height += rolling * t.hillHeight;
  const canyon = canyonProfile(wx, wz, range);
  if (canyon === 0) return height;
  // The floor follows only the broadest shape of the lowland, whatever stands
  // beside it, so it can be driven along.
  const floor = massif(x, z, 0, 1) * t.canyonFloorShare - t.canyonDepth;
  return height + (Math.min(floor, height - t.canyonDepth * 0.5) - height) * canyon;
}

/** Terrain before road flattening. Only road generation may call this. */
export function baseHeight(wx: number, wz: number): number {
  const natural = naturalHeight(wx, wz);
  const city = cityWeight(wx, wz);
  return city === 0 ? natural : natural + (cityFloor - natural) * city;
}

function naturalHeight(wx: number, wz: number): number {
  const height = landHeight(wx, wz);
  return rivers.carve(wx, wz, height, sampledWeight);
}

/** The city stands at the average height of the land it replaced. */
function levelCity(): number {
  const { x, z, blocks, pitch } = config.city;
  let sum = 0;
  for (let j = -4; j <= 4; j++) {
    for (let i = -4; i <= 4; i++) sum += naturalHeight(x + (i * blocks * pitch) / 8, z + (j * blocks * pitch) / 8);
  }
  return sum / 81;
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
  return roads ? levelStreets(wx, wz, roads.flatten(wx, wz, height)) : height;
}

/** The road climbing away from the city must not tilt the streets beside its gate. */
function levelStreets(wx: number, wz: number, height: number): number {
  const { x, z, margin } = config.city;
  const outside = Math.max(Math.abs(wx - x), Math.abs(wz - z)) - CITY_HALF;
  if (outside >= margin) return height;
  return cityFloor + (height - cityFloor) * smoothstep(2, margin, outside);
}

/** Height of the road surface. Equal to sampleHeight on a road, except on bridges and in tunnels. */
export function roadHeight(wx: number, wz: number): number {
  return levelStreets(wx, wz, roads!.height(wx, wz));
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

/** Metres to the top of the nearest river's bank, below zero between its banks. */
export function bankDistance(wx: number, wz: number): number {
  const distance = riverDistance(wx, wz);
  return distance === Infinity ? distance : distance - riverShape(biomeWeight(wx, wz)).crest;
}

/** Whether this is on a river's bed or the foot of its banks. */
export function inRiverBed(wx: number, wz: number): boolean {
  const distance = riverDistance(wx, wz);
  return distance !== Infinity && distance < riverShape(biomeWeight(wx, wz)).bed * 2;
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
  const e = config.terrain.slopeEpsilon;
  const dx = (sampleHeight(wx + e, wz) - sampleHeight(wx - e, wz)) / (2 * e);
  const dz = (sampleHeight(wx, wz + e) - sampleHeight(wx, wz - e)) / (2 * e);
  return Math.atan(Math.hypot(dx, dz));
}
