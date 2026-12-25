import { config } from '../../src/config';
import { mulberry32 } from '../../src/core/rng';
import { initHeightfield, sampleHeight } from '../../src/world/heightfield';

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
  return points.slice(0, 20).map(([x, z]) => ({ x, z, height: sampleHeight(x, z) }));
}

/** Relative to the project folder. */
export function goldenFile(version: number): string {
  return `tests/goldens/terrain-${version}.json`;
}
