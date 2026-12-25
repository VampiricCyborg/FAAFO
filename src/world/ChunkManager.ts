import type RAPIER from '@dimforge/rapier3d-compat';
import type * as THREE from 'three';
import { config } from '../config';
import type { Metrics } from '../core/Metrics';
import type { TerrainInit, TerrainRequest, TerrainResponse } from '../workers/terrain.worker';
import { Chunk } from './Chunk';
import { sampleHeight } from './heightfield';
import type { RoadData } from './Roads';
import type { Lod } from './terrainData';

const { size, lodRings } = config.chunk;
const { colliderRings } = config.physics;

/** Unique for |cx|, |cz| < 2^20, i.e. 134,000 km from the origin. */
function keyOf(cx: number, cz: number): number {
  return (cx + 0x100000) * 0x200000 + (cz + 0x100000);
}

/** Offsets of every chunk within a square ring, nearest first. */
function offsetsWithin(radius: number): { dx: number; dz: number }[] {
  const offsets: { dx: number; dz: number }[] = [];
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) offsets.push({ dx, dz });
  }
  return offsets.sort((a, b) => a.dx * a.dx + a.dz * a.dz - (b.dx * b.dx + b.dz * b.dz));
}

export class ChunkManager {
  private readonly worker = new Worker(new URL('../workers/terrain.worker.ts', import.meta.url), {
    type: 'module',
  });
  private readonly chunks = new Map<number, Chunk>();
  private readonly inFlight = new Set<number>();
  private readonly ready: TerrainResponse[] = [];
  private ring: { dx: number; dz: number }[] = [];
  private viewRadius = 0;
  private scatterDensity = 1;
  private cx = NaN;
  private cz = NaN;
  private pending = 0;
  private colliders = 0;

  // Throughput: overall, and while there was a backlog (the real capacity).
  private windowTime = 0;
  private windowCount = 0;
  private busyTime = 0;
  private busyCount = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: RAPIER.World,
    private readonly metrics: Metrics,
    seed: number,
    roads: RoadData,
  ) {
    const init: TerrainInit = { seed, roads };
    this.worker.postMessage(init);
    this.worker.onmessage = (event: MessageEvent<TerrainResponse>) => {
      this.ready.push(event.data);
      this.metrics.mark('worker gen', event.data.ms);
    };
    this.worker.onerror = (event) => {
      throw new Error(`Terrain worker failed: ${event.message}`);
    };
  }

  get residentCount(): number {
    return this.chunks.size;
  }

  get pendingCount(): number {
    return this.pending;
  }

  heightAt(wx: number, wz: number): number {
    return sampleHeight(wx, wz);
  }

  /** True once the terrain under this point can be stood on. */
  hasGround(wx: number, wz: number): boolean {
    const chunk = this.chunks.get(keyOf(Math.floor(wx / size), Math.floor(wz / size)));
    return !!chunk?.collider;
  }

  /** Whether a car here, facing the unit direction (fx, fz), overlaps a tree or rock. */
  hitsScatter(x: number, y: number, z: number, fx: number, fz: number): boolean {
    const { halfLength } = config.vehicle;
    const { scatterHalfWidth } = config.crash;
    // Look around the nose and the tail: the car may straddle two chunks.
    for (let end = -1; end <= 1; end += 2) {
      const cx = Math.floor((x + fx * halfLength * end) / size);
      const cz = Math.floor((z + fz * halfLength * end) / size);
      const chunk = this.chunks.get(keyOf(cx, cz));
      if (chunk?.hitsScatter(x, y, z, fx, fz, scatterHalfWidth, halfLength)) return true;
    }
    return false;
  }

  setQuality(viewRadius: number, scatterDensity: number): void {
    this.viewRadius = viewRadius;
    this.scatterDensity = scatterDensity;
    this.ring = offsetsWithin(viewRadius);
    this.cx = NaN; // re-evaluate every chunk on the next update
  }

  update(centre: THREE.Vector3, dt: number): void {
    const cx = Math.floor(centre.x / size);
    const cz = Math.floor(centre.z / size);
    if (cx !== this.cx || cz !== this.cz) {
      this.cx = cx;
      this.cz = cz;
      this.unloadDistant();
      for (const chunk of this.chunks.values()) {
        chunk.setRing(this.ringOf(chunk.key.cx, chunk.key.cz), this.scatterDensity);
      }
    }
    const integrated = this.integrateReady();
    this.requestMissing();
    this.updateColliders();
    this.measure(integrated, dt);
  }

  private ringOf(cx: number, cz: number): number {
    return Math.max(Math.abs(cx - this.cx), Math.abs(cz - this.cz));
  }

  /** One ring of slack, so chunks on the boundary do not flip back and forth. */
  private wantedLod(ringIndex: number, current: Chunk | undefined): Lod {
    if (ringIndex <= lodRings) return 0;
    if (ringIndex > lodRings + 1) return 1;
    return current ? current.lod : 1;
  }

  private unloadDistant(): void {
    for (const [key, chunk] of this.chunks) {
      if (this.ringOf(chunk.key.cx, chunk.key.cz) <= this.viewRadius + 1) continue;
      this.release(chunk);
      this.chunks.delete(key);
    }
  }

  private integrateReady(): number {
    let integrated = 0;
    while (integrated < config.chunk.integrationsPerFrame) {
      const next = this.ready.shift();
      if (!next) break;
      const { cx, cz, lod } = next;
      const key = keyOf(cx, cz);
      this.inFlight.delete(key);

      // The camera may have moved on while the worker was busy.
      const old = this.chunks.get(key);
      const ringIndex = this.ringOf(cx, cz);
      if (ringIndex > this.viewRadius || lod !== this.wantedLod(ringIndex, old)) continue;

      const start = performance.now();
      const chunk = new Chunk(cx, cz, lod);
      chunk.build(next.data);
      chunk.setRing(ringIndex, this.scatterDensity);
      this.scene.add(chunk.mesh!);
      if (old) this.release(old);
      this.chunks.set(key, chunk);
      this.metrics.mark('integration', performance.now() - start);
      integrated++;
    }
    return integrated;
  }

  private release(chunk: Chunk): void {
    if (chunk.collider) this.colliders--;
    chunk.removeCollider(this.world);
    chunk.dispose();
  }

  /** Keeps physics terrain close to the player only, adding one chunk per frame. */
  private updateColliders(): void {
    for (const chunk of this.chunks.values()) {
      if (!chunk.collider || this.ringOf(chunk.key.cx, chunk.key.cz) <= colliderRings) continue;
      chunk.removeCollider(this.world);
      this.colliders--;
    }
    for (const { dx, dz } of this.ring) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) > colliderRings) continue;
      const chunk = this.chunks.get(keyOf(this.cx + dx, this.cz + dz));
      if (!chunk || chunk.collider) continue;
      const start = performance.now();
      chunk.addCollider(this.world);
      this.metrics.mark('collider', performance.now() - start);
      this.colliders++;
      break;
    }
    this.metrics.count('colliders', this.colliders);
  }

  private requestMissing(): void {
    this.pending = 0;
    for (const { dx, dz } of this.ring) {
      const cx = this.cx + dx;
      const cz = this.cz + dz;
      const key = keyOf(cx, cz);
      const current = this.chunks.get(key);
      const lod = this.wantedLod(Math.max(Math.abs(dx), Math.abs(dz)), current);
      if (current && current.lod === lod) continue;
      this.pending++;
      if (this.inFlight.size >= config.chunk.maxInFlight || this.inFlight.has(key)) continue;
      this.inFlight.add(key);
      const request: TerrainRequest = { cx, cz, lod };
      this.worker.postMessage(request);
    }
  }

  private measure(integrated: number, dt: number): void {
    this.windowTime += dt;
    this.windowCount += integrated;
    if (this.windowTime >= config.metrics.rateWindow) {
      this.metrics.count('chunks/s', this.windowCount / this.windowTime);
      this.windowTime = 0;
      this.windowCount = 0;
    }
    if (this.pending > 0 || integrated > 0) {
      this.busyTime += dt;
      this.busyCount += integrated;
    } else if (this.busyTime > 0) {
      this.metrics.count('capacity/s', this.busyCount / this.busyTime);
      this.busyTime = 0;
      this.busyCount = 0;
    }
    this.metrics.count('chunks', this.chunks.size);
    this.metrics.count('pending', this.pending);
  }
}
