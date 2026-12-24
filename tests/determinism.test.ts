import { beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { hashCoords, mulberry32 } from '../src/core/rng';
import { initHeightfield, sampleHeight } from '../src/world/heightfield';
import { buildTerrainData } from '../src/world/terrainData';

// Never weaken these. See "Determinism and testing" in FAAFO.md.

beforeEach(() => initHeightfield(config.world.seed));

const probe = mulberry32(99);
const points = Array.from({ length: 200 }, () => [
  (probe() - 0.5) * 20000,
  (probe() - 0.5) * 20000,
] as const);

describe('rng', () => {
  it('repeats for the same seed and differs between coordinates', () => {
    const a = mulberry32(1);
    const b = mulberry32(1);
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());

    const seen = new Set<number>();
    for (let x = -50; x < 50; x++) for (let z = -50; z < 50; z++) seen.add(hashCoords(1, x, z));
    expect(seen.size).toBeGreaterThan(9995); // 10,000 draws from 2^32
  });
});

describe('heightfield', () => {
  it('returns bit-identical heights after re-initialising', () => {
    const first = points.map(([x, z]) => sampleHeight(x, z));
    initHeightfield(12345);
    expect(points.map(([x, z]) => sampleHeight(x, z))).not.toEqual(first);
    initHeightfield(config.world.seed);
    expect(points.map(([x, z]) => sampleHeight(x, z))).toEqual(first);
  });
});

describe('chunk edges', () => {
  const { segments } = config.chunk;
  const row = segments + 1;

  it.each([[0, 0], [-1, -1], [5, -7], [-40, 33], [900, -900]])(
    'chunk %i,%i matches its +x and +z neighbours exactly',
    (cx, cz) => {
      const here = buildTerrainData(cx, cz);
      const right = buildTerrainData(cx + 1, cz);
      const below = buildTerrainData(cx, cz + 1);
      for (let i = 0; i < row; i++) {
        const rightEdge = (i * row + segments) * 3;
        const leftEdge = i * row * 3;
        const bottomEdge = (segments * row + i) * 3;
        const topEdge = i * 3;
        expect(here.positions[rightEdge + 1]).toBe(right.positions[leftEdge + 1]);
        expect(here.positions[bottomEdge + 1]).toBe(below.positions[topEdge + 1]);
        for (let k = 0; k < 3; k++) {
          expect(here.normals[rightEdge + k]).toBe(right.normals[leftEdge + k]);
          expect(here.normals[bottomEdge + k]).toBe(below.normals[topEdge + k]);
        }
      }
    },
  );
});

describe('golden heights', () => {
  // Re-record only in tasks 1.3 and 3.2, with explicit approval.
  it('match the recorded snapshot', () => {
    const golden = points.slice(0, 20).map(([x, z]) => ({ x, z, height: sampleHeight(x, z) }));
    expect(golden).toMatchSnapshot();
  });
});
