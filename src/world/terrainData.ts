import { config } from '../config';
import { sampleHeight } from './heightfield';

/** Vertex data for one chunk. Positions are relative to the chunk's corner. */
export interface TerrainData {
  positions: Float32Array;
  normals: Float32Array;
  minY: number;
  maxY: number;
}

/** Pure function of the seed and chunk coordinates. Runs in the terrain worker. */
export function buildTerrainData(cx: number, cz: number): TerrainData {
  const { size, segments } = config.chunk;
  const row = segments + 1;
  const step = size / segments;
  const positions = new Float32Array(row * row * 3);
  const normals = new Float32Array(row * row * 3);
  let minY = Infinity;
  let maxY = -Infinity;

  // One extra sample on every side, so border normals see across the edge
  // and match the neighbouring chunk exactly.
  const padded = row + 2;
  const heights = new Float32Array(padded * padded);
  for (let j = 0; j < padded; j++) {
    const wz = cz * size + (j - 1) * step;
    for (let i = 0; i < padded; i++) {
      heights[j * padded + i] = sampleHeight(cx * size + (i - 1) * step, wz);
    }
  }

  let o = 0;
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++, o += 3) {
      const p = (j + 1) * padded + i + 1;
      const y = heights[p]!;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      positions[o] = i * step;
      positions[o + 1] = y;
      positions[o + 2] = j * step;

      const nx = heights[p - 1]! - heights[p + 1]!;
      const nz = heights[p - padded]! - heights[p + padded]!;
      const ny = 2 * step;
      const inv = 1 / Math.hypot(nx, ny, nz);
      normals[o] = nx * inv;
      normals[o + 1] = ny * inv;
      normals[o + 2] = nz * inv;
    }
  }
  return { positions, normals, minY, maxY };
}
