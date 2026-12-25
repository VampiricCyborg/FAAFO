import { config } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';
import { CITY_HALF, cityWeight } from './cityLayout';
import { bankDistance, baseHeight, riverDistance, riverLines, riverSurface } from './heightfield';
import { findSpans, type RoadData } from './Roads';

// Builds the road network once per world: a loop through valley floors, and
// one road across the middle. Needs initHeightfield(seed) to have run.

const r = config.roads;
const N = Math.floor((r.regionHalf * 2) / r.gridStep) + 1;

interface Point {
  x: number;
  z: number;
}

/** 16 directions, so slopes can be crossed at shallow angles. */
const MOVES: { i: number; j: number; length: number }[] = [];
for (let i = -2; i <= 2; i++) {
  for (let j = -2; j <= 2; j++) {
    const straight = (i === 0 || j === 0) && Math.abs(i + j) === 1;
    const diagonal = Math.abs(i) === 1 && Math.abs(j) === 1;
    const knight = Math.abs(i * j) === 2;
    if (straight || diagonal || knight) MOVES.push({ i, j, length: Math.hypot(i, j) * r.gridStep });
  }
}

const world = (g: number): number => g * r.gridStep - r.regionHalf;
const grid = (w: number): number =>
  Math.max(0, Math.min(N - 1, Math.round((w + r.regionHalf) / r.gridStep)));

export function generateRoads(seed: number): RoadData {
  const heights = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) heights[j * N + i] = baseHeight(world(i), world(j));
  }
  const taken = new Uint8Array(N * N); // cells close to a finished road
  const rivers = riverLines();

  const random = mulberry32(hashCoords(seed, 100, 0));
  const nodes: Point[] = [];
  const turn = random() * Math.PI * 2;
  for (let k = 0; k < r.loopNodes; k++) {
    const angle = turn + ((k + (random() - 0.5) * 0.4) / r.loopNodes) * Math.PI * 2;
    const radius = r.loopRadius * (0.85 + random() * 0.3);
    nodes.push(gentlest(Math.cos(angle) * radius, Math.sin(angle) * radius));
  }

  // The loop, leg by leg.
  const loop: Point[] = [];
  for (let k = 0; k < nodes.length; k++) {
    const to = nodes[(k + 1) % nodes.length]!;
    const leg = findPath(heights, taken, nodes[k]!, (i, j) => i === grid(to.x) && j === grid(to.z), to);
    loop.push(...leg.slice(0, -1));
    markTaken(taken, leg);
  }
  const loopLine = shape(loop, true);
  const loopHeights = profile(loopLine, true);
  const polylines = [pack(loopLine, loopHeights, true)];

  // One road across the middle, from the hub out to the loop in two directions.
  const hub = gentlest(0, 0);
  const onLoop = new Uint8Array(N * N);
  for (const p of loopLine) onLoop[grid(p.z) * N + grid(p.x)] = 1;
  const first = findPath(heights, taken, hub, (i, j) => onLoop[j * N + i] === 1, null);
  const finish = (): RoadData => {
    const highway = cityRoad(heights, taken, onLoop, loopLine, loopHeights);
    if (highway) polylines.push(highway);
    return { polylines, spans: findSpans(polylines, baseHeight, bankDistance), rivers };
  };
  if (first.length < 3) return finish();
  const away = Math.atan2(first.at(-1)!.z - hub.z, first.at(-1)!.x - hub.x);
  const second = findPath(
    heights,
    taken,
    hub,
    (i, j) => {
      if (!onLoop[j * N + i]) return false;
      const angle = Math.atan2(world(j) - hub.z, world(i) - hub.x) - away;
      return Math.cos(angle) < r.crossRoadSpread;
    },
    null,
  );
  if (second.length < 3) return finish();

  // Both ends finish exactly on the loop's centre line, at its height.
  const start = nearestIndex(loopLine, first.at(-1)!);
  const end = nearestIndex(loopLine, second.at(-1)!);
  const across = [
    loopLine[start]!,
    ...first.slice(0, -1).reverse(),
    ...second.slice(1, -1),
    loopLine[end]!,
  ];
  const line = shape(across, false);
  polylines.push(pack(line, profile(line, false, loopHeights[start], loopHeights[end]), false));
  return finish();
}

/** From the end of one of the city's streets to the loop, whichever gate is closest to it. */
function cityRoad(
  heights: Float32Array, taken: Uint8Array, onLoop: Uint8Array, loopLine: Point[], loopHeights: number[],
): Float32Array | null {
  const { x, z } = config.city;
  let best: Point[] = [];
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const gate = { x: x + dx * CITY_HALF, z: z + dz * CITY_HALF };
    // Straight out through the gate first.
    const outside = { x: gate.x + dx * 60, z: gate.z + dz * 60 };
    const path = findPath(heights, taken, outside, (i, j) => onLoop[j * N + i] === 1, null);
    if (path.length > 2 && (best.length === 0 || path.length < best.length)) best = [gate, ...path];
  }
  if (best.length === 0) return null;
  const end = nearestIndex(loopLine, best.at(-1)!);
  const line = shape([...best.slice(0, -1), loopLine[end]!], false);
  // Level with the street until it is well clear of the gate.
  const street = baseHeight(best[0]!.x, best[0]!.z);
  const level = 4;
  const rise = profile(line.slice(level), false, street, loopHeights[end]);
  return pack(line, [...new Array<number>(level).fill(street), ...rise], false);
}

function nearestIndex(line: Point[], to: Point): number {
  let index = 0;
  let best = Infinity;
  line.forEach((p, i) => {
    const d = (p.x - to.x) ** 2 + (p.z - to.z) ** 2;
    if (d < best) [best, index] = [d, i];
  });
  return index;
}

/** The least steep spot near a point, so nodes sit on valley floors. */
function gentlest(x: number, z: number): Point {
  let best: Point = { x, z };
  let least = Infinity;
  const e = 15;
  for (let dx = -r.nodeSearch; dx <= r.nodeSearch; dx += 20) {
    for (let dz = -r.nodeSearch; dz <= r.nodeSearch; dz += 20) {
      const px = x + dx;
      const pz = z + dz;
      if (riverDistance(px, pz) < r.riverClearance || cityWeight(px, pz) > 0) continue;
      const h = baseHeight(px, pz);
      const cost =
        Math.abs(baseHeight(px + e, pz) - h) +
        Math.abs(baseHeight(px - e, pz) - h) +
        Math.abs(baseHeight(px, pz + e) - h) +
        Math.abs(baseHeight(px, pz - e) - h);
      if (cost < least) {
        least = cost;
        best = { x: px, z: pz };
      }
    }
  }
  return { x: world(grid(best.x)), z: world(grid(best.z)) };
}

function markTaken(taken: Uint8Array, path: Point[]): void {
  const reach = Math.ceil(r.separation / r.gridStep);
  for (const p of path) {
    const pi = grid(p.x);
    const pj = grid(p.z);
    for (let j = Math.max(0, pj - reach); j <= Math.min(N - 1, pj + reach); j++) {
      for (let i = Math.max(0, pi - reach); i <= Math.min(N - 1, pi + reach); i++) taken[j * N + i] = 1;
    }
  }
}

/** A* over the grid, where steep grades cost far more than distance. */
function findPath(
  heights: Float32Array,
  taken: Uint8Array,
  from: Point,
  isGoal: (i: number, j: number) => boolean,
  target: Point | null,
): Point[] {
  const cost = new Float64Array(N * N).fill(Infinity);
  const parent = new Int32Array(N * N).fill(-1);
  const heap = new Heap();
  const start = grid(from.z) * N + grid(from.x);
  cost[start] = 0;
  heap.push(start, 0);

  while (heap.size > 0) {
    const [node, queuedAt] = heap.pop();
    const i = node % N;
    const j = (node - i) / N;
    const estimate = target ? Math.hypot(world(i) - target.x, world(j) - target.z) : 0;
    if (queuedAt > cost[node]! + estimate + 1e-6) continue; // superseded
    if (isGoal(i, j)) {
      const path: Point[] = [];
      for (let n = node; n !== -1; n = parent[n]!) {
        path.push({ x: world(n % N), z: world(Math.floor(n / N)) });
      }
      return path.reverse();
    }
    for (const move of MOVES) {
      const ni = i + move.i;
      const nj = j + move.j;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const next = nj * N + ni;
      const grade = Math.abs(heights[next]! - heights[node]!) / move.length;
      let step = move.length * (1 + (grade / r.comfortGrade) ** 2);
      if (taken[next] && Math.hypot(world(ni) - from.x, world(nj) - from.z) > r.separation * 2) {
        step *= r.crossingPenalty;
      }
      // Cross rivers squarely; never follow their beds, however flat.
      if (riverDistance(world(ni), world(nj)) < r.riverClearance) step *= r.riverPenalty;
      if (cityWeight(world(ni), world(nj)) > 0.5) step *= config.city.roadPenalty;
      const total = cost[node]! + step;
      if (total >= cost[next]!) continue;
      cost[next] = total;
      parent[next] = node;
      heap.push(next, total + (target ? Math.hypot(world(ni) - target.x, world(nj) - target.z) : 0));
    }
  }
  return [];
}

class Heap {
  private readonly nodes: number[] = [];
  private readonly keys: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, key: number): void {
    let i = this.nodes.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (this.keys[up]! <= key) break;
      this.nodes[i] = this.nodes[up]!;
      this.keys[i] = this.keys[up]!;
      i = up;
    }
    this.nodes[i] = node;
    this.keys[i] = key;
  }

  pop(): [node: number, key: number] {
    const top: [number, number] = [this.nodes[0]!, this.keys[0]!];
    const node = this.nodes.pop()!;
    const key = this.keys.pop()!;
    const n = this.nodes.length;
    if (n === 0) return top;
    let i = 0;
    for (;;) {
      let child = i * 2 + 1;
      if (child >= n) break;
      if (child + 1 < n && this.keys[child + 1]! < this.keys[child]!) child++;
      if (this.keys[child]! >= key) break;
      this.nodes[i] = this.nodes[child]!;
      this.keys[i] = this.keys[child]!;
      i = child;
    }
    this.nodes[i] = node;
    this.keys[i] = key;
    return top;
  }
}

/** Evenly spaced points along a path. Closed paths do not repeat the first point. */
function resample(path: Point[], closed: boolean): Point[] {
  const points = closed ? [...path, path[0]!] : path;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z);
  }
  const count = Math.max(2, Math.round(length / r.pointSpacing));
  const spacing = length / count;
  const out: Point[] = [];
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const piece = Math.hypot(b.x - a.x, b.z - a.z);
    while (out.length < count && out.length * spacing < walked + piece) {
      const t = (out.length * spacing - walked) / piece;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
    walked += piece;
  }
  if (!closed) out.push({ ...points[points.length - 1]! });
  return out;
}

/** Turns a grid path into an evenly spaced line whose bends can be driven. */
function shape(path: Point[], closed: boolean): Point[] {
  let line = resample(path, closed);
  for (let i = 0; i < r.smoothPasses; i++) average(line, closed, null);
  line = resample(removeSpurs(line, closed), closed);
  for (let round = 0; round < r.bendRounds; round++) {
    const tight = tightBends(line, closed);
    if (!tight) break;
    for (let i = 0; i < 6; i++) average(line, closed, tight);
    line = resample(line, closed);
    if (round % 10 === 9) line = resample(removeSpurs(line, closed), closed);
  }
  return line;
}

/** Moves each point (or only the marked ones) towards its neighbours. */
function average(line: Point[], closed: boolean, only: Uint8Array | null): void {
  const n = line.length;
  const before = line.map((p) => ({ x: p.x, z: p.z }));
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    if (only && !only[i]) continue;
    const a = before[(i + n - 1) % n]!;
    const b = before[(i + 1) % n]!;
    line[i]!.x = before[i]!.x * 0.5 + (a.x + b.x) * 0.25;
    line[i]!.z = before[i]!.z * 0.5 + (a.z + b.z) * 0.25;
  }
}

/** Marks the surroundings of every bend tighter than the minimum radius. */
function tightBends(line: Point[], closed: boolean): Uint8Array | null {
  const n = line.length;
  const marks = new Uint8Array(n);
  let found = false;
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const a = line[(i + n - 1) % n]!;
    const p = line[i]!;
    const b = line[(i + 1) % n]!;
    const turn = Math.atan2(b.x - p.x, b.z - p.z) - Math.atan2(p.x - a.x, p.z - a.z);
    const angle = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    if (angle * r.minRadius <= Math.hypot(b.x - p.x, b.z - p.z)) continue;
    found = true;
    for (let k = -4; k <= 4; k++) {
      const m = i + k;
      if (closed) marks[(m + n) % n] = 1;
      else if (m > 0 && m < n - 1) marks[m] = 1;
    }
  }
  return found ? marks : null;
}

/** Cuts out stretches where a road leaves and comes back to the same place. */
function removeSpurs(line: Point[], closed: boolean): Point[] {
  let points = line;
  const gap = Math.ceil((r.minRadius * 4) / r.pointSpacing);
  const near = (r.minRadius * 1.6) ** 2;
  for (;;) {
    const n = points.length;
    let from = -1;
    let longest = gap;
    for (let i = 0; i < n; i++) {
      for (let k = gap + 1; k < (closed ? n / 2 : n - i); k++) {
        const a = points[i]!;
        const b = points[(i + k) % n]!;
        const dx = a.x - b.x;
        const dz = a.z - b.z;
        if (dx * dx + dz * dz > near || k <= longest) continue;
        longest = k;
        from = i;
      }
    }
    if (from < 0) return points;
    // Keep everything outside from+1 .. from+longest-1, starting after the cut.
    points = closed
      ? Array.from({ length: n - longest + 1 }, (_, k) => points[(from + longest + k) % n]!)
      : [...points.slice(0, from + 1), ...points.slice(from + longest)];
  }
}

/** Road heights: the terrain, smoothed, with the gradient limited. */
function profile(
  line: Point[],
  closed: boolean,
  startHeight?: number,
  endHeight?: number,
): number[] {
  const n = line.length;
  let h = line.map((p) => baseHeight(p.x, p.z));
  const soften = (passes: number): void => {
    for (let pass = 0; pass < passes; pass++) {
      h = h.map((y, i) => {
        if (!closed && (i === 0 || i === n - 1)) return y;
        return y * 0.5 + (h[(i + n - 1) % n]! + h[(i + 1) % n]!) * 0.25;
      });
    }
  };
  soften(r.heightPasses);

  // The highest line below the terrain and the lowest line above it that both
  // keep to the gradient. Halfway between them does too, and balances cut and fill.
  const limit = r.maxGrade * r.pointSpacing;
  const below = [...h];
  const above = [...h];
  const steps = closed ? n * 2 : n;
  for (let k = 1; k < steps; k++) {
    const i = k % n;
    const j = (k - 1) % n;
    below[i] = Math.min(below[i]!, below[j]! + limit);
    above[i] = Math.max(above[i]!, above[j]! - limit);
  }
  for (let k = steps - 2; k >= 0; k--) {
    const i = k % n;
    const j = (k + 1) % n;
    below[i] = Math.min(below[i]!, below[j]! + limit);
    above[i] = Math.max(above[i]!, above[j]! - limit);
  }
  h = below.map((y, i) => (y + above[i]!) / 2);

  // Meet the pinned ends by tilting the whole road, not with a step.
  if (startHeight !== undefined && endHeight !== undefined) {
    const atStart = startHeight - h[0]!;
    const atEnd = endHeight - h[n - 1]!;
    h = h.map((y, i) => y + atStart + (atEnd - atStart) * (i / (n - 1)));
  }
  soften(r.finalHeightPasses);
  return leaveGround(line, h, closed);
}

/**
 * Moves the road off the ground where that is worth it: down into hills it already
 * cuts deep into, so they get a tunnel, and up over every river.
 */
function leaveGround(line: Point[], heights: number[], closed: boolean): number[] {
  const n = line.length;
  const h = [...heights];
  const sides = (i: number): [number, number, number] => {
    const { x, z } = line[i]!;
    const a = line[Math.max(0, i - 1)]!;
    const b = line[Math.min(n - 1, i + 1)]!;
    const scale = r.spanCheckWidth / Math.hypot(b.x - a.x, b.z - a.z);
    const sx = (b.z - a.z) * scale;
    const sz = (a.x - b.x) * scale;
    return [baseHeight(x, z), baseHeight(x + sx, z + sz), baseHeight(x - sx, z - sz)];
  };
  const ground = line.map((_, i) => sides(i));

  const digs = line.map((_, i) => {
    const cover = Math.min(...ground[i]!) - h[i]!;
    const deep = ground[i]![0] - h[i]! > r.digDepth;
    return deep && cover > r.tunnelThreshold - r.maxDig ? Math.max(0, r.tunnelThreshold + 0.3 - cover) : NaN;
  });
  shiftRuns(h, digs, -1, r.minSpanLength / r.pointSpacing + 1, closed);

  const lifts = line.map(({ x, z }, i) => {
    if (bankDistance(x, z) > r.pointSpacing) return NaN;
    const least = Math.max(riverSurface(x, z) + r.waterClearance, Math.max(...ground[i]!) + r.bridgeClearance);
    return Math.max(0, least - h[i]!);
  });
  shiftRuns(h, lifts, 1, 1, closed);
  return h;
}

/** Shifts each run of numbers by its largest one, with long gentle ramps to each side. */
function shiftRuns(h: number[], wanted: number[], sign: number, least: number, closed: boolean): void {
  const n = h.length;
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(wanted[i]!)) continue;
    let end = i;
    while (end + 1 < n && !Number.isNaN(wanted[end + 1]!)) end++;
    const amount = Math.max(...wanted.slice(i, end + 1));
    if (end - i + 1 >= least && amount > 0) {
      const ramp = Math.ceil((amount * Math.PI) / 2 / r.shiftGrade / r.pointSpacing);
      for (let k = -ramp; k <= end - i + ramp; k++) {
        const j = closed ? (((i + k) % n) + n) % n : i + k;
        if (j < 0 || j >= n) continue;
        const outside = Math.max(0, -k, k - (end - i)) / ramp;
        // The ends of an open road are pinned to the road they join.
        const pin = closed ? 1 : Math.min(1, j / ramp, (n - 1 - j) / ramp);
        h[j] = h[j]! + sign * amount * pin * (0.5 + 0.5 * Math.cos(Math.min(1, outside) * Math.PI));
      }
    }
    i = end;
  }
}

function pack(line: Point[], heights: number[], closed: boolean): Float32Array {
  const count = line.length + (closed ? 1 : 0);
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const k = i % line.length;
    out[i * 3] = line[k]!.x;
    out[i * 3 + 1] = heights[k]!;
    out[i * 3 + 2] = line[k]!.z;
  }
  return out;
}
