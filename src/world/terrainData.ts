import { config } from '../config';
import { sampleHeight } from './heightfield';
import type { ScatterData } from './Scatter';

export type Lod = 0 | 1;

/**
 * Vertex data for one chunk: the grid, row by row, then the skirt.
 * Positions are relative to the chunk's corner.
 */
export interface TerrainData {
  positions: Float32Array<ArrayBuffer>;
  normals: Float32Array<ArrayBuffer>;
  minY: number;
  maxY: number;
  scatter: ScatterData;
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
  }
  return { positions, normals, minY: minY - skirtDepth, maxY, scatter: [] };
}
