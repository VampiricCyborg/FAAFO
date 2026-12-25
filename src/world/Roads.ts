import { config } from '../config';

/** Plain transferable data, so the worker builds the same roads. */
export interface RoadData {
  /** Centre lines, one array of x, y, z triples per road, evenly spaced. */
  polylines: Float32Array[];
  /** River bed lines, carried along so every realm carves the same rivers. */
  rivers: Float32Array[];
}

export interface RoadHit {
  distance: number; // metres to the nearest centre line
  height: number; // road height there, blended where roads run close together
  falloff: number; // metres over which the ground returns to its natural height
}

/** A point on a centre line and the direction of the road there, not normalised. */
export interface RoadPoint {
  x: number;
  z: number;
  alongX: number;
  alongZ: number;
}

/** The nearest point of any road, however far away. */
export function nearestRoadPoint(data: RoadData, wx: number, wz: number): RoadPoint {
  const point: RoadPoint = { x: wx, z: wz, alongX: 0, alongZ: 1 };
  let nearest = Infinity;
  for (const line of data.polylines) {
    for (let i = 0; i + 5 < line.length; i += 3) {
      const ax = line[i]!;
      const az = line[i + 2]!;
      const dx = line[i + 3]! - ax;
      const dz = line[i + 5]! - az;
      const along = ((wx - ax) * dx + (wz - az) * dz) / (dx * dx + dz * dz || 1);
      const t = Math.max(0, Math.min(1, along));
      const distance = Math.hypot(wx - ax - dx * t, wz - az - dz * t);
      if (distance >= nearest) continue;
      nearest = distance;
      point.x = ax + dx * t;
      point.z = az + dz * t;
      point.alongX = dx;
      point.alongZ = dz;
    }
  }
  return point;
}

const { regionHalf, halfWidth, shoulder, falloff, canyonFalloff } = config.roads;
const CELL = 32;
const REACH = halfWidth + shoulder + Math.max(falloff, canyonFalloff);
const GRID_HALF = regionHalf + 128;
const GRID = Math.ceil((GRID_HALF * 2) / CELL);

const hit: RoadHit = { distance: Infinity, height: 0, falloff };

/** Falloff at each point of a line, wider near canyons and eased along the road. */
function rampFalloffs(line: Float32Array, canyonAt: (wx: number, wz: number) => number): number[] {
  const inside: number[] = [];
  for (let i = 0; i < line.length; i += 3) inside.push(canyonAt(line[i]!, line[i + 2]!));
  const ease = Math.ceil(canyonFalloff / config.roads.pointSpacing);
  return inside.map((_, i) => {
    let most = 0;
    for (let k = -ease; k <= ease; k++) {
      most = Math.max(most, (inside[i + k] ?? 0) * (1 - Math.abs(k) / (ease + 1)));
    }
    return falloff + (canyonFalloff - falloff) * most;
  });
}

/** Distance and height queries against the road network. */
export class Roads {
  private readonly cells: (number[] | undefined)[] = new Array(GRID * GRID);
  // Segments, flattened: x0, y0, z0, x1, y1, z1, then the falloff at each end.
  private readonly segments: number[] = [];

  /** `canyonAt` is 0..1: roads carve wide ramps where they cross canyons. */
  constructor(readonly data: RoadData, canyonAt: (wx: number, wz: number) => number) {
    for (const line of data.polylines) {
      const falloffs = rampFalloffs(line, canyonAt);
      for (let i = 0; i + 5 < line.length; i += 3) {
        const index = this.segments.length;
        for (let k = 0; k < 6; k++) this.segments.push(line[i + k]!);
        this.segments.push(falloffs[i / 3]!, falloffs[i / 3 + 1]!);
        const x0 = this.cellOf(Math.min(line[i]!, line[i + 3]!) - REACH);
        const x1 = this.cellOf(Math.max(line[i]!, line[i + 3]!) + REACH);
        const z0 = this.cellOf(Math.min(line[i + 2]!, line[i + 5]!) - REACH);
        const z1 = this.cellOf(Math.max(line[i + 2]!, line[i + 5]!) + REACH);
        for (let z = z0; z <= z1; z++) {
          for (let x = x0; x <= x1; x++) (this.cells[z * GRID + x] ??= []).push(index);
        }
      }
    }
  }

  /** Metres to the nearest centre line, or Infinity beyond the flattened area. */
  nearestDistance(wx: number, wz: number): number {
    return this.query(wx, wz).distance;
  }

  /** How strongly the road shapes the terrain here: 1 on the road, 0 out of reach. */
  influence(wx: number, wz: number): number {
    const { distance, falloff: reach } = this.query(wx, wz);
    return this.weight(distance, reach);
  }

  /** Bends a natural terrain height towards the road. */
  flatten(wx: number, wz: number, height: number): number {
    const { distance, height: roadHeight, falloff: reach } = this.query(wx, wz);
    const w = this.weight(distance, reach);
    return w === 0 ? height : height + (roadHeight - height) * w;
  }

  /** Centre lines that pass within `radius` of a point. */
  polylinesNear(wx: number, wz: number, radius: number): Float32Array[] {
    return this.data.polylines.filter((line) => {
      for (let i = 0; i < line.length; i += 3) {
        const dx = line[i]! - wx;
        const dz = line[i + 2]! - wz;
        if (dx * dx + dz * dz < radius * radius) return true;
      }
      return false;
    });
  }

  private weight(distance: number, reach: number): number {
    const k = 1 - (distance - halfWidth - shoulder) / reach;
    if (k <= 0) return 0;
    if (k >= 1) return 1;
    return k * k * (3 - 2 * k);
  }

  private cellOf(w: number): number {
    return Math.max(0, Math.min(GRID - 1, Math.floor((w + GRID_HALF) / CELL)));
  }

  /** The result object is reused by the next call. */
  private query(wx: number, wz: number): RoadHit {
    hit.distance = Infinity;
    hit.height = 0;
    hit.falloff = falloff;
    if (Math.abs(wx) >= GRID_HALF || Math.abs(wz) >= GRID_HALF) return hit;
    const cell = this.cells[this.cellOf(wz) * GRID + this.cellOf(wx)];
    if (!cell) return hit;

    // Weighting by distance, rather than taking the nearest segment, keeps the
    // ground smooth between two arms of a switchback.
    const s = this.segments;
    let nearest = Infinity;
    let total = 0;
    let sum = 0;
    let falloffs = 0;
    for (const i of cell) {
      const ax = s[i]!;
      const az = s[i + 2]!;
      const dx = s[i + 3]! - ax;
      const dz = s[i + 5]! - az;
      const t = Math.max(
        0,
        Math.min(1, ((wx - ax) * dx + (wz - az) * dz) / (dx * dx + dz * dz || 1)),
      );
      const ex = wx - ax - dx * t;
      const ez = wz - az - dz * t;
      const d2 = ex * ex + ez * ez;
      if (d2 < nearest) nearest = d2;
      const w = 1 / (d2 + 1) ** 3;
      total += w;
      sum += w * (s[i + 1]! + (s[i + 4]! - s[i + 1]!) * t);
      falloffs += w * (s[i + 6]! + (s[i + 7]! - s[i + 6]!) * t);
    }
    hit.distance = Math.sqrt(nearest);
    hit.height = sum / total;
    hit.falloff = falloffs / total;
    return hit;
  }
}
