import { initHeightfield } from '../world/heightfield';
import { buildScatter, initScatter } from '../world/Scatter';
import type { RoadData } from '../world/Roads';
import { buildTerrainData, type Lod, type TerrainData } from '../world/terrainData';

/** Sent once, before any request. */
export interface TerrainInit {
  seed: number;
  roads: RoadData;
}

export interface TerrainRequest {
  cx: number;
  cz: number;
  lod: Lod;
}

export interface TerrainResponse {
  cx: number;
  cz: number;
  lod: Lod;
  data: TerrainData;
  ms: number;
}

let seed = 0;

self.onmessage = (event: MessageEvent<TerrainInit | TerrainRequest>) => {
  if ('seed' in event.data) {
    seed = event.data.seed;
    initHeightfield(seed, event.data.roads);
    initScatter(seed);
    return;
  }
  const { cx, cz, lod } = event.data;
  const start = performance.now();
  const data = buildTerrainData(cx, cz, lod);
  data.scatter = buildScatter(seed, cx, cz);
  const response: TerrainResponse = { cx, cz, lod, data, ms: performance.now() - start };
  const transfer = [data.positions.buffer, data.normals.buffer, data.biome.buffer, ...data.scatter.map((s) => s.buffer)];
  if (data.index) transfer.push(data.index.buffer);
  for (const tile of data.solid ?? []) if (tile) transfer.push(tile.buffer);
  self.postMessage(response, { transfer });
};
