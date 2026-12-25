import { config } from '../config';
import type { MapInit, MapRequest, MapResponse } from '../workers/map.worker';
import type { RoadData } from '../world/Roads';

export interface Tile extends MapRequest {
  image: ImageBitmap;
  used: number; // when last shown, for dropping old tiles
}

/** Terrain pictures for the minimap and the full map, drawn by workers and kept for both. */
export class MapTiles {
  readonly tiles = new Map<string, Tile>();
  /** Goes up whenever a tile arrives. */
  version = 0;
  onArrive: () => void = () => {};
  private readonly asked = new Set<string>();
  private readonly workers: Worker[] = [];
  private nextWorker = 0;

  constructor(
    private readonly seed: number,
    private readonly roads: RoadData,
  ) {}

  /** Starts workers until there are this many, as far as the processor has room for them. */
  startWorkers(wanted: number): void {
    const count = Math.max(1, Math.min(wanted, navigator.hardwareConcurrency >> 1));
    const init: MapInit = { seed: this.seed, roads: this.roads };
    while (this.workers.length < count) {
      const worker = new Worker(new URL('../workers/map.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.postMessage(init);
      worker.onmessage = (event: MessageEvent<MapResponse>) => {
        const { level, tx, tz } = event.data;
        const key = `${level}/${tx}/${tz}`;
        this.asked.delete(key);
        this.tiles.set(key, { ...event.data, used: performance.now() });
        this.version++;
        if (this.tiles.size > config.worldMap.maxTiles) this.dropOldest();
        this.onArrive();
      };
      worker.onerror = (event) => {
        throw new Error(`Map worker failed: ${event.message}`);
      };
      this.workers.push(worker);
    }
  }

  /**
   * Asks for the tiles of a level that cover a rectangle and are not here yet.
   * Only a few at a time, nearest the middle first, so moving on drops the rest.
   */
  request(level: number, left: number, top: number, right: number, bottom: number): void {
    const span = config.worldMap.tilePixels * 2 ** level;
    const missing: { tx: number; tz: number; distance: number }[] = [];
    for (let tz = Math.floor(top / span); tz * span < bottom; tz++) {
      for (let tx = Math.floor(left / span); tx * span < right; tx++) {
        const key = `${level}/${tx}/${tz}`;
        if (this.tiles.has(key) || this.asked.has(key)) continue;
        const distance = Math.hypot((tx + 0.5) * span - (left + right) / 2, (tz + 0.5) * span - (top + bottom) / 2);
        missing.push({ tx, tz, distance });
      }
    }
    missing.sort((a, b) => a.distance - b.distance);
    for (const { tx, tz } of missing) {
      if (this.asked.size >= config.worldMap.maxInFlight * this.workers.length) return;
      this.asked.add(`${level}/${tx}/${tz}`);
      const request: MapRequest = { level, tx, tz };
      this.workers[this.nextWorker++ % this.workers.length]!.postMessage(request);
    }
  }

  private dropOldest(): void {
    let oldest = '';
    let used = Infinity;
    for (const [key, tile] of this.tiles) if (tile.used < used) [oldest, used] = [key, tile.used];
    this.tiles.get(oldest)!.image.close();
    this.tiles.delete(oldest);
    this.version++;
  }
}
