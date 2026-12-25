import { config } from '../config';
import { boreFloor, sampledBiome, sampleHeight } from './heightfield';
import type { ScatterData } from './Scatter';

export type Lod = 0 | 1;

/**
 * Vertex data for one chunk: the grid, row by row, then the skirt.
 * Positions are relative to the chunk's corner.
 */
export interface TerrainData {
  positions: Float32Array<ArrayBuffer>;
  normals: Float32Array<ArrayBuffer>;
  biome: Float32Array<ArrayBuffer>; // 0 mountains, 1 desert, per vertex
  minY: number;
  maxY: number;
  scatter: ScatterData;
  /** Only where a tunnel passes under: triangles for this chunk, without the ones in its way. */
  index: Uint16Array<ArrayBuffer> | null;
  /**
   * Only where that left a hole in the ground. The chunk is then solid in square
   * tiles, row by row: triangles for a tile with a hole, null for a whole one.
   */
  solid: (Uint32Array<ArrayBuffer> | null)[] | null;
}

/** Triangles for the grid and its skirt, which hangs from the border facing out. */
export function chunkTriangles(
  segments: number,
  skipQuad: ((vertex: number) => boolean) | null,
  skipSkirt: ((a: number, b: number) => boolean) | null,
): { index: Uint16Array<ArrayBuffer>; surface: number } {
  const row = segments + 1;
  const index = new Uint16Array(segments * segments * 6 + segments * 4 * 6);
  let o = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * row + i;
      if (skipQuad?.(a)) continue;
      index[o++] = a;
      index[o++] = a + row;
      index[o++] = a + 1;
      index[o++] = a + 1;
      index[o++] = a + row;
      index[o++] = a + row + 1;
    }
  }
  const surface = o;
  for (let k = 0; k < row * 4; k++) {
    if (k % row === segments) continue; // corner: the next side starts here
    const a = borderVertex(segments, k);
    const b = borderVertex(segments, k + 1);
    if (skipSkirt?.(a, b)) continue;
    const below = row * row + k;
    index[o++] = a;
    index[o++] = b;
    index[o++] = below;
    index[o++] = b;
    index[o++] = below + 1;
    index[o++] = below;
  }
  return { index: index.slice(0, o), surface };
}

/** Grid vertex index of the k-th step around the chunk's border. */
export function borderVertex(segments: number, k: number): number {
  const row = segments + 1;
  const i = k % row;
  switch (Math.floor(k / row)) {
    case 0:
      return i;
    case 1:
      return i * row + segments;
    case 2:
      return segments * row + (segments - i);
    default:
      return (segments - i) * row;
  }
}

/** The terrain only; the worker adds scatter. Pure function of the seed and chunk coordinates. Runs in the terrain worker. */
export function buildTerrainData(cx: number, cz: number, lod: Lod): TerrainData {
  const { size, normalEpsilon: e, skirtDepth } = config.chunk;
  const segments = config.chunk.segments[lod]!;
  const row = segments + 1;
  const step = size / segments;
  const vertices = row * row + row * 4;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const biome = new Float32Array(vertices);
  let minY = Infinity;
  let maxY = -Infinity;

  // Normals sample past the border in world space, so they match the
  // neighbouring chunk. At full detail those samples are grid points: reuse them.
  const reuse = e === step;
  const padded = row + 2;
  const heights = new Float32Array(padded * padded);
  if (reuse) {
    for (let j = 0; j < padded; j++) {
      for (let i = 0; i < padded; i++) {
        heights[j * padded + i] = sampleHeight(
          cx * size + (i - 1) * step,
          cz * size + (j - 1) * step,
        );
        if (i > 0 && j > 0 && i <= row && j <= row) biome[(j - 1) * row + i - 1] = sampledBiome();
      }
    }
  }

  let o = 0;
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++, o += 3) {
      const wx = cx * size + i * step;
      const wz = cz * size + j * step;
      const p = (j + 1) * padded + i + 1;
      const y = reuse ? heights[p]! : sampleHeight(wx, wz);
      if (!reuse) biome[j * row + i] = sampledBiome();
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      positions[o] = i * step;
      positions[o + 1] = y;
      positions[o + 2] = j * step;

      const nx = reuse
        ? heights[p - 1]! - heights[p + 1]!
        : sampleHeight(wx - e, wz) - sampleHeight(wx + e, wz);
      const nz = reuse
        ? heights[p - padded]! - heights[p + padded]!
        : sampleHeight(wx, wz - e) - sampleHeight(wx, wz + e);
      const ny = 2 * e;
      const inv = 1 / Math.hypot(nx, ny, nz);
      normals[o] = nx * inv;
      normals[o + 1] = ny * inv;
      normals[o + 2] = nz * inv;
    }
  }

  for (let k = 0; k < row * 4; k++, o += 3) {
    const v = borderVertex(segments, k) * 3;
    for (let c = 0; c < 3; c++) {
      positions[o + c] = positions[v + c]!;
      normals[o + c] = normals[v + c]!;
    }
    positions[o + 1]! -= skirtDepth;
    biome[row * row + k] = biome[v / 3]!;
  }
  const holes = lod === 0 ? cutTunnels(positions, cx * size, cz * size, segments) : null;
  return {
    positions,
    normals,
    biome,
    minY: minY - skirtDepth,
    maxY,
    scatter: [],
    index: holes?.index ?? null,
    solid: holes?.solid ?? null,
  };
}

/**
 * Leaves out the ground that would block a tunnel. That is only at its entrances:
 * further in, the hill is above the roof and stays whole. The concrete around
 * each entrance hides the ragged edge.
 */
function cutTunnels(
  positions: Float32Array, x0: number, z0: number, segments: number,
): Pick<TerrainData, 'index' | 'solid'> | null {
  const row = segments + 1;
  const floors = new Float32Array(row * row);
  let passes = false;
  for (let v = 0; v < row * row; v++) {
    floors[v] = boreFloor(x0 + positions[v * 3]!, z0 + positions[v * 3 + 2]!);
    if (!Number.isNaN(floors[v]!)) passes = true;
  }
  if (!passes) return null;

  const roof = config.roads.boreHeight + 0.6;
  const tiles = config.chunk.solidTiles;
  const cells = segments / tiles; // per side of a tile
  const cut = new Uint8Array(tiles * tiles);
  const tileOf = (vertex: number): number =>
    Math.floor(Math.floor(vertex / row) / cells) * tiles + Math.floor((vertex % row) / cells);
  const skipQuad = (a: number): boolean => {
    let floor = NaN;
    let lowest = Infinity;
    let highest = -Infinity;
    for (const v of [a, a + 1, a + row, a + row + 1]) {
      const y = positions[v * 3 + 1]!;
      lowest = Math.min(lowest, y);
      highest = Math.max(highest, y);
      if (!Number.isNaN(floors[v]!)) floor = floors[v]!;
    }
    // Keep what is outside the bore (NaN), flat like its floor, or over its roof.
    if (!(highest > floor + 0.03 && lowest < floor + roof)) return false;
    cut[tileOf(a)] = 1;
    return true;
  };
  const skipSkirt = (a: number, b: number): boolean =>
    !Number.isNaN(floors[a]!) || !Number.isNaN(floors[b]!);
  const { index, surface } = chunkTriangles(segments, skipQuad, skipSkirt);
  if (!cut.includes(1)) return { index, solid: null };
  const triangles: number[][] = Array.from(cut, () => []);
  for (let i = 0; i < surface; i += 6) {
    const tile = tileOf(index[i]!);
    if (cut[tile]) triangles[tile]!.push(...index.subarray(i, i + 6));
  }
  return { index, solid: triangles.map((list, tile) => (cut[tile] ? new Uint32Array(list) : null)) };
}
