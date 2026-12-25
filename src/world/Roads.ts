import { config } from '../config';

/** A stretch of road that leaves the ground. Positions are shares of the line's length. */
export interface RoadSpan {
  kind: 'bridge' | 'tunnel';
  startT: number;
  endT: number;
}

/** Plain transferable data, so the worker builds the same roads. */
export interface RoadData {
  /** Centre lines, one array of x, y, z triples per road, evenly spaced. */
  polylines: Float32Array[];
  /** Bridges and tunnels of each line, in order. */
  spans: RoadSpan[][];
  /** River bed lines, carried along so every realm carves the same rivers. */
  rivers: Float32Array[];
}

export interface RoadHit {
  distance: number; // metres to the nearest centre line
  height: number; // road height there, blended where roads run close together
  falloff: number; // metres over which the ground returns to its natural height
  kind: number; // of the nearest segment
  inside: number; // metres from there to the nearer end of its span; just before a tunnel, negative
}

/** A point on a centre line and the direction of the road there, not normalised. */
export interface RoadPoint {
  x: number;
  y: number;
  z: number;
  alongX: number;
  alongZ: number;
}

/** The nearest point of any road, however far away. */
export function nearestRoadPoint(data: RoadData, wx: number, wz: number): RoadPoint {
  const point: RoadPoint = { x: wx, y: 0, z: wz, alongX: 0, alongZ: 1 };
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
      point.y = line[i + 1]! + (line[i + 4]! - line[i + 1]!) * t;
      point.z = az + dz * t;
      point.alongX = dx;
      point.alongZ = dz;
    }
  }
  return point;
}

const { regionHalf, halfWidth, shoulder, falloff, canyonFalloff } = config.roads;
const GROUND = 0;
const BRIDGE = 1;
const TUNNEL = 2;
const CELL = 32;
const REACH = halfWidth + shoulder + Math.max(falloff, canyonFalloff);
const GRID_HALF = regionHalf + 128;
const GRID = Math.ceil((GRID_HALF * 2) / CELL);

const hit: RoadHit = { distance: Infinity, height: 0, falloff, kind: GROUND, inside: 0 };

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

/**
 * Finds the bridges and tunnels of every line, from how far the road is above or
 * below the ground without roads. `river` is the distance to the nearest river.
 */
export function findSpans(
  polylines: Float32Array[],
  ground: (wx: number, wz: number) => number,
  river: (wx: number, wz: number) => number,
): RoadSpan[][] {
  const c = config.roads;
  const crossing = config.rivers.bedWidth / 2 + config.rivers.bankWidth;
  return polylines.map((line, own) => {
    const n = line.length / 3;
    const last = n - 1;
    const wanted = new Uint8Array(n); // what the gap asks for
    const lifted = new Uint8Array(n); // high enough for a bridge to run on here
    const forced = new Uint8Array(n);
    for (let i = 1; i < last; i++) {
      const [x, y, z] = [line[i * 3]!, line[i * 3 + 1]!, line[i * 3 + 2]!];
      const dx = line[i * 3 + 3]! - line[i * 3 - 3]!;
      const dz = line[i * 3 + 5]! - line[i * 3 - 1]!;
      const scale = c.spanCheckWidth / Math.hypot(dx, dz);
      const middle = ground(x, z);
      const left = ground(x + dz * scale, z - dx * scale);
      const right = ground(x - dz * scale, z + dx * scale);
      const highest = Math.max(middle, left, right);
      const lowest = Math.min(middle, left, right);
      const overRiver = river(x, z) < crossing;
      if (!overRiver && crowded(polylines, own, i)) continue;
      lifted[i] = y - highest > c.deckThickness ? 1 : 0;
      if (overRiver) forced[i] = wanted[i] = BRIDGE;
      else if (lifted[i] && y - middle > c.bridgeThreshold) wanted[i] = BRIDGE;
      else if (lowest - y > c.tunnelThreshold) wanted[i] = TUNNEL;
    }
    // One long bridge instead of two with a sliver of bank between them.
    for (let i = 1; i < last; i++) {
      if (wanted[i] !== GROUND || wanted[i - 1] !== BRIDGE) continue;
      let end = i;
      while (end < last && lifted[end] && wanted[end] === GROUND) end++;
      if (wanted[end] === BRIDGE && end - i <= 4) wanted.fill(BRIDGE, i, end);
    }
    const spans: RoadSpan[] = [];
    for (let i = 1; i < last; i++) {
      if (wanted[i] === GROUND) continue;
      let end = i;
      while (wanted[end + 1] === wanted[i]) end++;
      const crosses = forced.subarray(i, end + 1).includes(1);
      if (crosses || (end - i) * c.pointSpacing >= c.minSpanLength) {
        spans.push({
          kind: wanted[i] === BRIDGE ? 'bridge' : 'tunnel',
          // A river is bridged from bank to bank.
          startT: Math.max(1, i - (crosses ? 1 : 0)) / last,
          endT: Math.min(last - 1, end + (crosses ? 1 : 0)) / last,
        });
      }
      i = end;
    }
    return spans;
  });
}

/** Whether a road joins or passes close to point `i`, which leaves no room for a span. */
function crowded(polylines: Float32Array[], own: number, i: number): boolean {
  const x = polylines[own]![i * 3]!;
  const z = polylines[own]![i * 3 + 2]!;
  const near = config.roads.spanSpacing;
  const skip = Math.ceil((near * 2) / config.roads.pointSpacing); // the road itself, along the way
  return polylines.some((line, index) => {
    const n = line.length / 3 - 1;
    const closed = line[0] === line[n * 3] && line[2] === line[n * 3 + 2];
    for (let k = 0; k <= n; k++) {
      if (index === own) {
        const apart = Math.abs(k - i);
        if (Math.min(apart, closed ? n - apart : apart) <= skip) continue;
      }
      if (Math.hypot(line[k * 3]! - x, line[k * 3 + 2]! - z) < near) return true;
    }
    return false;
  });
}

/** Distance and height queries against the road network. */
export class Roads {
  private readonly cells: (number[] | undefined)[] = new Array(GRID * GRID);
  // Segments, flattened: x0, y0, z0, x1, y1, z1, the falloff at each end, the kind of
  // span, and the metres from the start of the span and to its end.
  private readonly segments: number[] = [];

  /** `canyonAt` is 0..1: roads carve wide ramps where they cross canyons. */
  constructor(readonly data: RoadData, canyonAt: (wx: number, wz: number) => number) {
    data.polylines.forEach((line, l) => {
      const last = line.length / 3 - 1;
      const spans = data.spans[l]!.map((span) => ({
        kind: span.kind === 'bridge' ? BRIDGE : TUNNEL,
        from: Math.round(span.startT * last),
        to: Math.round(span.endT * last),
      }));
      const falloffs = rampFalloffs(line, canyonAt);
      for (let i = 0; i + 5 < line.length; i += 3) {
        const index = this.segments.length;
        for (let k = 0; k < 6; k++) this.segments.push(line[i + k]!);
        const p = i / 3;
        this.segments.push(falloffs[p]!, falloffs[p + 1]!);
        // A tunnel's own rules start a little before its entrance.
        const span =
          spans.find(({ from, to }) => p >= from && p < to) ??
          spans.find(({ kind, from, to }) => kind === TUNNEL && p >= from - 1 && p <= to);
        const spacing = config.roads.pointSpacing;
        if (span) this.segments.push(span.kind, (p - span.from) * spacing, (span.to - p) * spacing);
        else this.segments.push(GROUND, 0, 0);
        const x0 = this.cellOf(Math.min(line[i]!, line[i + 3]!) - REACH);
        const x1 = this.cellOf(Math.max(line[i]!, line[i + 3]!) + REACH);
        const z0 = this.cellOf(Math.min(line[i + 2]!, line[i + 5]!) - REACH);
        const z1 = this.cellOf(Math.max(line[i + 2]!, line[i + 5]!) + REACH);
        for (let z = z0; z <= z1; z++) {
          for (let x = x0; x <= x1; x++) (this.cells[z * GRID + x] ??= []).push(index);
        }
      }
    });
  }

  /** Metres to the nearest centre line, or Infinity beyond the flattened area. */
  nearestDistance(wx: number, wz: number): number {
    return this.query(wx, wz).distance;
  }

  /** How strongly the road shapes the terrain here: 1 on the road, 0 out of reach. */
  influence(wx: number, wz: number): number {
    const { distance, falloff: reach } = this.query(wx, wz);
    return this.weight(distance, reach) * this.support();
  }

  /** Bends a natural terrain height towards the road. */
  flatten(wx: number, wz: number, height: number): number {
    const { distance, height: roadHeight, falloff: reach } = this.query(wx, wz);
    const w = this.weight(distance, reach) * this.support();
    const ground = w === 0 ? height : height + (roadHeight - height) * w;
    if (hit.kind !== TUNNEL) return ground;
    // Just inside an entrance the hill stays below the top of the concrete, however
    // steep it is, so the concrete covers the whole hole.
    const { portalHalfWidth, portalHeight, portalIn } = config.roads;
    const beyond = Math.max(0, distance - portalHalfWidth - 0.3, hit.inside - portalIn + 1.8);
    return Math.min(ground, roadHeight + portalHeight - 0.6 + beyond * 6);
  }

  /** Height of the road surface, on the ground or not. Only means something on a road. */
  height(wx: number, wz: number): number {
    return this.query(wx, wz).height;
  }

  /** Height of the bridge deck here, or NaN where there is none. */
  deck(wx: number, wz: number): number {
    const { distance, kind, height } = this.query(wx, wz);
    return kind === BRIDGE && distance < config.roads.deckHalfWidth ? height : NaN;
  }

  /** Height of the tunnel floor here, or NaN outside the bore and its margin. */
  bore(wx: number, wz: number): number {
    const { distance, kind, inside, height } = this.query(wx, wz);
    const { boreHalfWidth, boreMargin, boreFront } = config.roads;
    return kind === TUNNEL && inside > -boreFront && distance < boreHalfWidth + boreMargin ? height : NaN;
  }

  /** How much the last queried road rests on the ground: 1, falling to 0 inside a span. */
  private support(): number {
    if (hit.kind === GROUND) return 1;
    const { bridgeRamp, tunnelRamp } = config.roads;
    const k = Math.min(1, Math.max(0, hit.inside) / (hit.kind === BRIDGE ? bridgeRamp : tunnelRamp));
    return 1 - k * k * (3 - 2 * k);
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
    hit.kind = GROUND;
    hit.inside = 0;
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
      if (d2 < nearest) {
        nearest = d2;
        hit.kind = s[i + 8]!;
        const along = t * config.roads.pointSpacing;
        hit.inside = Math.min(s[i + 9]! + along, s[i + 10]! - along);
      }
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
