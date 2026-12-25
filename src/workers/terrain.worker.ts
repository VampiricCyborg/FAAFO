import { initHeightfield } from '../world/heightfield';
import { buildTerrainData, type Lod, type TerrainData } from '../world/terrainData';

export interface TerrainRequest {
  seed: number;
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

let seed: number | null = null;

self.onmessage = (event: MessageEvent<TerrainRequest>) => {
  const { cx, cz, lod } = event.data;
  if (event.data.seed !== seed) {
    seed = event.data.seed;
    initHeightfield(seed);
  }
  const start = performance.now();
  const data = buildTerrainData(cx, cz, lod);
  const response: TerrainResponse = { cx, cz, lod, data, ms: performance.now() - start };
  self.postMessage(response, { transfer: [data.positions.buffer, data.normals.buffer] });
};
