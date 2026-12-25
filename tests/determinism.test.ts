import { beforeEach, describe, expect, it, vi } from 'vitest';
import { config, TERRAIN_VERSION } from '../src/config';
import { hashCoords, mulberry32 } from '../src/core/rng';
import { load, save, terrainChanged, type SaveV1, type SaveV2 } from '../src/save/save';
import { baseHeight, initHeightfield, riverLines, roadDistance, sampleHeight } from '../src/world/heightfield';
import { generateRoads } from '../src/world/roadNetwork';
import { atConfluence, bankPoints, generateRivers } from '../src/world/Rivers';
import { nearestRoadPoint } from '../src/world/Roads';
import { buildScatter, initScatter } from '../src/world/Scatter';
import { buildTerrainData } from '../src/world/terrainData';
import { goldenFile, goldenHeights, points } from './goldens/heights';

// Never weaken these. See "Determinism and testing" in FAAFO.md.

beforeEach(() => initHeightfield(config.world.seed));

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

  const keys = [[0, 0], [-1, -1], [5, -7], [-40, 33], [900, -900]] as const;
  const cases = keys.flatMap(([cx, cz]) => [[cx, cz, 0], [cx, cz, 1]] as const);

  it.each(cases)(
    'chunk %i,%i at LOD %i matches its +x and +z neighbours exactly',
    (cx, cz, lod) => {
      const segments = config.chunk.segments[lod]!;
      const row = segments + 1;
      const here = buildTerrainData(cx, cz, lod);
      const right = buildTerrainData(cx + 1, cz, lod);
      const below = buildTerrainData(cx, cz + 1, lod);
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

describe('roads', () => {
  it('are identical for the same seed, and drivable', () => {
    const first = generateRoads(config.world.seed);
    initHeightfield(config.world.seed);
    expect(generateRoads(config.world.seed)).toEqual(first);
    for (const line of first.polylines) {
      for (let i = 0; i + 5 < line.length; i += 3) {
        const run = Math.hypot(line[i + 3]! - line[i]!, line[i + 5]! - line[i + 2]!);
        expect(Math.abs(line[i + 4]! - line[i + 1]!) / run).toBeLessThan(config.roads.maxGrade * 1.2);
      }
    }
  });

  it('keep chunk edges matched where they flatten the terrain', () => {
    const roads = generateRoads(config.world.seed);
    initHeightfield(config.world.seed, roads);
    const { size } = config.chunk;
    const [x, , z] = roads.polylines[0]!;
    const [cx, cz] = [Math.floor(x! / size), Math.floor(z! / size)];
    for (let dx = -2; dx <= 2; dx++) {
      const here = buildTerrainData(cx + dx, cz, 0);
      const right = buildTerrainData(cx + dx + 1, cz, 0);
      for (let i = 0; i < 65; i++) {
        expect(here.positions[(i * 65 + 64) * 3 + 1]).toBe(right.positions[i * 65 * 3 + 1]);
      }
    }
  });
});

describe('rivers', () => {
  it('are identical for the same seed', () => {
    const hilly = (x: number, z: number): number => 80 + 60 * Math.sin(x / 400) * Math.cos(z / 300) - x / 60;
    const first = generateRivers(5, hilly);
    expect(first.length).toBeGreaterThan(0);
    expect(generateRivers(5, hilly)).toEqual(first);
  });

  it('descend at every point from source to end', () => {
    expect(riverLines().length).toBeGreaterThan(5);
    for (const line of riverLines()) {
      for (let i = 4; i < line.length; i += 3) expect(line[i]!).toBeLessThan(line[i - 3]!);
    }
  });

  it('keep their water above the bed and below the banks', () => {
    // Roads fill rivers in where they cross, so this looks at the ground before roads.
    let mouths = 0;
    let checked = 0;
    for (const line of riverLines()) {
      for (let i = 0; i < line.length; i += 3) {
        const water = line[i + 1]! + config.rivers.depth;
        expect(baseHeight(line[i]!, line[i + 2]!)).toBeLessThan(water);
        if (atConfluence(riverLines(), line, i)) {
          mouths++;
          continue;
        }
        const [ax, az, bx, bz] = bankPoints(line, i);
        expect(baseHeight(ax, az)).toBeGreaterThan(water);
        expect(baseHeight(bx, bz)).toBeGreaterThan(water);
        checked++;
      }
    }
    expect(mouths).toBeLessThan(checked * 0.05);
  });

  it('keep chunk edges matched where they cut the terrain', () => {
    const { size } = config.chunk;
    for (const line of riverLines()) {
      const i = Math.floor(line.length / 6) * 3;
      const [cx, cz] = [Math.floor(line[i]! / size), Math.floor(line[i + 2]! / size)];
      const here = buildTerrainData(cx, cz, 0);
      const right = buildTerrainData(cx + 1, cz, 0);
      for (let k = 0; k < 65; k++) {
        expect(here.positions[(k * 65 + 64) * 3 + 1]).toBe(right.positions[k * 65 * 3 + 1]);
      }
    }
  });
});

describe('respawning', () => {
  it('finds a point on a centre line from anywhere', () => {
    const roads = generateRoads(config.world.seed);
    initHeightfield(config.world.seed, roads);
    for (const [x, z] of points) {
      const p = nearestRoadPoint(roads, x, z);
      expect(roadDistance(p.x, p.z)).toBeLessThan(0.01);
    }
  });
});

describe('scatter', () => {
  const { seed } = config.world;
  const keys = [[0, 0], [1, 0], [-9, 4], [8, -3]] as const;

  it('does not depend on the order chunks are built in', () => {
    initHeightfield(seed, generateRoads(seed));
    initScatter(seed);
    const forwards = keys.map(([x, z]) => buildScatter(seed, x, z));
    const backwards = [...keys].reverse().map(([x, z]) => buildScatter(seed, x, z)).reverse();
    expect(backwards).toEqual(forwards);
    expect(forwards.flat().some((list) => list.length > 0)).toBe(true);
  });

  it('keeps clear of the road', () => {
    const roads = generateRoads(seed);
    initHeightfield(seed, roads);
    initScatter(seed);
    const { size } = config.chunk;
    const line = roads.polylines[0]!;
    for (let p = 0; p < line.length; p += 300) {
      const [cx, cz] = [Math.floor(line[p]! / size), Math.floor(line[p + 2]! / size)];
      for (const list of buildScatter(seed, cx, cz)) {
        for (let i = 0; i < list.length; i += 16) {
          const d = roadDistance(cx * size + list[i + 12]!, cz * size + list[i + 14]!);
          expect(d).toBeGreaterThan(config.roads.halfWidth + 3.9);
        }
      }
    }
  });
});

describe('LOD', () => {
  it('shares positions and normals between LODs at common vertices', () => {
    const [fine, coarse] = [buildTerrainData(3, -2, 0), buildTerrainData(3, -2, 1)];
    for (let j = 0; j <= 32; j++) {
      for (let i = 0; i <= 32; i++) {
        const a = (j * 2 * 65 + i * 2) * 3;
        const b = (j * 33 + i) * 3;
        expect(coarse.positions[b + 1]).toBe(fine.positions[a + 1]);
        for (let k = 0; k < 3; k++) expect(coarse.normals[b + k]).toBeCloseTo(fine.normals[a + k]!, 5);
      }
    }
  });
});

describe('golden heights', () => {
  const goldens = import.meta.glob('./goldens/*.json', { eager: true, import: 'default' });
  it('match the recording for this terrain version', () => {
    const recorded = goldens[goldenFile(TERRAIN_VERSION).replace('tests/', './')];
    if (!recorded) {
      expect.fail(`No golden heights for terrain version ${TERRAIN_VERSION}. If the change is meant, run \`npm run goldens:write\`.`);
    }
    expect(goldenHeights()).toEqual(recorded);
  });
});

describe('save', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
  });
  const good: SaveV2 = {
    version: 2,
    terrainVersion: TERRAIN_VERSION,
    seed: 5,
    car: { p: [1.5, -2, 3], q: [0, 0.6, 0, 0.8] },
    timeOfDay: 0.4,
    weather: { kind: 'snow', intensity: 0.7 },
    settings: { quality: 'high', volume: 0.5 },
  };
  const store = (value: string): void => void storage.set('faafo.save', value);

  it('survives a round trip', () => {
    save(good);
    expect(load()).toEqual(good);
  });

  it('reads version 1 saves as terrain version 1', () => {
    const { terrainVersion: _, ...rest } = good;
    const old: SaveV1 = { ...rest, version: 1 };
    store(JSON.stringify(old));
    expect(load()).toEqual({ ...good, terrainVersion: 1 });
  });

  it('reads saves from before weather', () => {
    store(JSON.stringify({ ...good, weather: undefined }));
    expect(load()).toEqual({ ...good, weather: undefined });
  });

  it('knows when the terrain has changed', () => {
    expect(terrainChanged(good)).toBe(false);
    expect(terrainChanged({ ...good, terrainVersion: TERRAIN_VERSION - 1 })).toBe(true);
  });

  it('returns null instead of throwing on anything unusable', () => {
    storage.clear();
    expect(load()).toBeNull();
    for (const bad of [
      '{oops',
      'null',
      '[]',
      JSON.stringify({ ...good, version: 3 }),
      JSON.stringify({ ...good, version: undefined }),
      JSON.stringify({ ...good, terrainVersion: undefined }),
      JSON.stringify({ ...good, car: undefined }),
      JSON.stringify({ ...good, car: { ...good.car, p: [1, null, 3] } }),
      JSON.stringify({ ...good, weather: { kind: 'hail', intensity: 1 } }),
      JSON.stringify({ ...good, settings: { quality: 'ultra', volume: 0 } }),
    ]) {
      store(bad);
      expect(load()).toBeNull();
    }
  });
});
