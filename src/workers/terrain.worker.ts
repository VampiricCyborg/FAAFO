import { initHeightfield } from '../world/heightfield';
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

self.onmessage = (event: MessageEvent<TerrainInit | TerrainRequest>) => {
  if ('seed' in event.data) {
    initHeightfield(event.data.seed, event.data.roads);
    return;
  }
  const { cx, cz, lod } = event.data;
  const start = performance.now();
  const data = buildTerrainData(cx, cz, lod);
  const response: TerrainResponse = { cx, cz, lod, data, ms: performance.now() - start };
  self.postMessage(response, { transfer: [data.positions.buffer, data.normals.buffer] });
};
