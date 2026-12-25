import { config } from '../config';
import { initHeightfield, riverDistance, sampledBiome, sampleHeight } from '../world/heightfield';
import { CITY_HALF, cityWeight, onStreet } from '../world/cityLayout';
import { riverShape, waterDepth } from '../world/Rivers';
import type { RoadData } from '../world/Roads';
import { forestCover, initScatter } from '../world/Scatter';

// Draws square pieces of the world map: terrain colours with hill shading.
// Separate from the terrain worker, so looking at the map never delays the road ahead.

export interface MapInit {
  seed: number;
  roads: RoadData;
}

/** A tile covers tilePixels * 2^level metres; tx and tz count tiles from the origin. */
export interface MapRequest {
  level: number;
  tx: number;
  tz: number;
}

export interface MapResponse extends MapRequest {
  image: ImageBitmap;
}

const t = config.terrainMaterial;
const m = config.worldMap;
const size = m.tilePixels;
const row = size + 2; // one pixel past each edge, so shading matches between tiles
const heights = new Float32Array(row * row);
const biome = new Float32Array(row * row);

function smoothstep(low: number, high: number, x: number): number {
  const k = Math.max(0, Math.min(1, (x - low) / (high - low)));
  return k * k * (3 - 2 * k);
}

function drawTile({ level, tx, tz }: MapRequest): ImageData {
  const step = 2 ** level;
  const x0 = tx * size * step;
  const z0 = tz * size * step;
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      heights[j * row + i] = sampleHeight(x0 + (i - 0.5) * step, z0 + (j - 0.5) * step);
      biome[j * row + i] = sampledBiome();
    }
  }
  const image = new ImageData(size, size);
  const { data } = image;
  let o = 0;
  for (let j = 1; j <= size; j++) {
    for (let i = 1; i <= size; i++, o += 4) {
      const p = j * row + i;
      const y = heights[p]!;
      const dx = (heights[p + 1]! - heights[p - 1]!) / (2 * step);
      const dz = (heights[p + row]! - heights[p - row]!) / (2 * step);
      const steep = Math.hypot(dx, dz);
      const slope = Math.atan(steep);

      // The same rules as the terrain shader: steep is rock, high is snow.
      const rock = smoothstep(t.rockSlopeLow, t.rockSlopeHigh, slope);
      const desert = biome[p]!;
      const snow = smoothstep(t.snowLow, t.snowHigh, y - desert * t.desertSnowLine) * (1 - smoothstep(0.64, 0.99, slope));
      const cover = forestCover(x0 + (i - 0.5) * step, z0 + (j - 0.5) * step);
      const trees =
        smoothstep(0.35, 0.75, cover) * (1 - smoothstep(100, 160, y)) * (1 - smoothstep(0.45, 0.58, slope)) * (1 - desert);
      const high = smoothstep(0, t.snowLow, y);
      // Wide enough to see at any zoom.
      const wet =
        waterDepth(desert) > 0 &&
        riverDistance(x0 + (i - 0.5) * step, z0 + (j - 0.5) * step) < Math.max(riverShape(desert).bed * 2, step * 0.8);
      const [wx, wz] = [x0 + (i - 0.5) * step, z0 + (j - 0.5) * step];
      let town: readonly number[] | null = null;
      if (cityWeight(wx, wz) === 1) {
        const { x, z } = config.city;
        const middle = Math.max(Math.abs(wx - x), Math.abs(wz - z)) < CITY_HALF / 4;
        town = onStreet(wx, wz) ? m.street : middle ? m.tower : m.cityBlock;
      }
      // Light from the north-west, as on printed maps.
      const light = (1 + (dx + dz) * 0.7) / Math.sqrt(1 + steep * steep);
      const shade = 0.35 + 0.65 * Math.max(0, Math.min(1.5, light));
      for (let c = 0; c < 3; c++) {
        let v = m.low[c]! + (m.high[c]! - m.low[c]!) * high;
        v += (m.sandLow[c]! + (m.sandHigh[c]! - m.sandLow[c]!) * high - v) * desert;
        v += (m.forest[c]! - v) * trees * 0.75;
        v += (m.rock[c]! + (m.redRock[c]! - m.rock[c]!) * desert - v) * rock;
        v += (m.snow[c]! - v) * snow;
        data[o + c] = town ? town[c]! : wet ? m.water[c]! : v * shade;
      }
      data[o + 3] = 255;
    }
  }
  return image;
}

self.onmessage = async (event: MessageEvent<MapInit | MapRequest>) => {
  if ('seed' in event.data) {
    initHeightfield(event.data.seed, event.data.roads);
    initScatter(event.data.seed);
    return;
  }
  const image = await createImageBitmap(drawTile(event.data));
  const response: MapResponse = { ...event.data, image };
  self.postMessage(response, { transfer: [image] });
};
