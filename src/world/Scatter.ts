import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { config, DESERT_CONFIG, MOUNTAIN_CONFIG } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';
import { cityWeight } from './cityLayout';
import { biomeWeight, inRiverBed, roadDistance, sampleHeight, slopeAt } from './heightfield';

// Decides where trees and rocks stand. Runs in the terrain worker.
// Each chunk has its own generator, so load order cannot change the result.

/** Column-major 4x4 instance matrices relative to the chunk, one array per asset. */
export type ScatterData = Float32Array<ArrayBuffer>[];

let forest: NoiseFunction2D;

export function initScatter(seed: number): void {
  forest = createNoise2D(mulberry32(hashCoords(seed, 200, 0)));
}

/** How thick the forest is here: 0 open, 1 dense. */
export function forestCover(wx: number, wz: number): number {
  const wavelength = config.scatter.forestWavelength;
  return forest(wx / wavelength, wz / wavelength) * 0.5 + 0.5;
}

export function buildScatter(seed: number, cx: number, cz: number): ScatterData {
  const { size } = config.chunk;
  const s = config.scatter;
  const random = mulberry32(hashCoords(hashCoords(seed, 201, 0), cx, cz));
  const out: number[][] = s.assets.map(() => []);

  // One asset per group and chunk keeps draw calls down; neighbours vary.
  const picks = MOUNTAIN_CONFIG.scatter.map(() => random());
  const pick = (groups: number[][]): number[] =>
    groups.map((group, i) => group[Math.floor(picks[i]! * group.length)]!);
  const mountain = pick(MOUNTAIN_CONFIG.scatter);
  // Away from a border the whole chunk is one biome, and needs no weighing spot by spot.
  const corners = [0, 1, 2, 3].map((k) => biomeWeight((cx + (k & 1)) * size, (cz + (k >> 1)) * size));
  const mixed = corners.some((w) => w !== corners[0]) || (corners[0] !== 0 && corners[0] !== 1);
  const desertPick = pick(DESERT_CONFIG.scatter);
  // A mixed chunk leaves out one group of each, or holding both sets would double its draw calls.
  const chosen = mixed
    ? [...mountain.slice(1), ...desertPick.slice(0, 2)]
    : corners[0] === 0 ? mountain : desertPick;
  const coin = hashCoords(seed, 202, 0);

  for (const type of chosen) {
    const inDesert = !mountain.includes(type);
    const asset = s.assets[type]!;
    for (let n = 0; n < asset.attempts; n++) {
      // Draw every number up front: a rejected spot must not shift later ones.
      const x = random() * size;
      const z = random() * size;
      const chance = random();
      const turn = random() * Math.PI * 2;
      const scale = asset.scaleMin + random() * (asset.scaleMax - asset.scaleMin);

      const wx = cx * size + x;
      const wz = cz * size + z;
      // Between biomes every spot draws which one it belongs to, so one set thins out as the other comes in.
      if (mixed) {
        const desert = hashCoords(coin, Math.round(wx * 16), Math.round(wz * 16)) / 2 ** 32 < biomeWeight(wx, wz);
        if (desert !== inDesert) continue;
      }
      if (roadDistance(wx, wz) < config.roads.halfWidth + asset.roadGap) continue;
      if (inRiverBed(wx, wz) || cityWeight(wx, wz) === 1) continue;
      const y = sampleHeight(wx, wz);
      if (y > asset.maxAltitude) continue;
      if (slopeAt(wx, wz) > asset.maxSlope) continue;
      const cover = forestCover(wx, wz);
      const thinning = Math.min(1, (asset.maxAltitude - y) / s.treelineBand);
      const odds = asset.clumped ? cover * cover * 1.6 * thinning : 0.6;
      if (chance > odds) continue;

      const c = Math.cos(turn) * scale;
      const d = Math.sin(turn) * scale;
      const sink = asset.sink * scale;
      out[type]!.push(c, 0, -d, 0, 0, scale, 0, 0, d, 0, c, 0, x, y - sink, z, 1);
    }
  }
  return out.map((list) => new Float32Array(list));
}
