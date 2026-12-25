import { config } from '../../src/config';
import { mulberry32 } from '../../src/core/rng';
import { initHeightfield, riverLines, sampleHeight } from '../../src/world/heightfield';

// Shared by the golden test and `npm run goldens:write`, so both ask the same question.

export interface GoldenHeight {
  x: number;
  z: number;
  height: number;
}

const probe = mulberry32(99);
export const points = Array.from({ length: 200 }, () => [
  (probe() - 0.5) * 20000,
  (probe() - 0.5) * 20000,
] as const);

export function goldenHeights(): GoldenHeight[] {
  initHeightfield(config.world.seed);
  // The scattered points miss every river, so each river adds its bed and its bank.
  const onRivers = riverLines().flatMap((line) => {
    const i = Math.floor(line.length / 6) * 3;
    return [[line[i]!, line[i + 2]!], [line[i]! + 8, line[i + 2]!]] as const;
  });
  const { x, z } = config.city;
  const city = [[x, z], [x + 440, z], [x, z - 460]] as const; // its floor, and the slope down to the land
  return [...points.slice(0, 20), ...onRivers, ...city].map(([x, z]) => ({ x, z, height: sampleHeight(x, z) }));
}

/** Relative to the project folder. */
export function goldenFile(version: number): string {
  return `tests/goldens/terrain-${version}.json`;
}
