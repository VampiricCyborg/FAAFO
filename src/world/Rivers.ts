import { config, DESERT_CONFIG, MOUNTAIN_CONFIG } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';

// Rivers are splines, generated once from the seed like roads. The terrain is
// carved to fit them, so a river defines the ground and never flows uphill.

type Height = (wx: number, wz: number) => number;

interface Point {
  x: number;
  z: number;
}

const r = config.rivers;
const wet = MOUNTAIN_CONFIG.shape;
const dry = DESERT_CONFIG.shape;
const CREST = wet.riverBedWidth / 2 + wet.riverBankWidth;
/** Beyond this the ground is never touched: the crest has sloped away to nothing it could raise. */
const REACH = Math.max(CREST, dry.riverBedWidth / 2 + dry.riverBankWidth) + r.leveeWidth;
const CELL = 32;
const GRID_HALF = r.regionHalf + 128;
const GRID = Math.ceil((GRID_HALF * 2) / CELL);

function smoothstep(a: number, b: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

type Biome = (wx: number, wz: number) => number;

const cross = { bed: 0, crest: 0 };

/** Metres from the middle to the foot and to the top of the banks. The result is reused by the next call. */
export function riverShape(desert: number): { bed: number; crest: number } {
  cross.bed = (wet.riverBedWidth + (dry.riverBedWidth - wet.riverBedWidth) * desert) / 2;
  cross.crest = cross.bed + wet.riverBankWidth + (dry.riverBankWidth - wet.riverBankWidth) * desert;
  return cross;
}

/** Water above the bed. It runs out on the way into the desert, leaving a dry wash: below zero there is none. */
export function waterDepth(desert: number): number {
  return r.depth * (1 - desert * 2);
}

/** Bed centre lines, source first: x, bed height, z triples, evenly spaced and always descending. */
export function generateRivers(
  seed: number, height: Height, biome: Biome = () => 0,
): Float32Array[] {
  const layer = hashCoords(seed, 400, 0);
  const half = Math.floor(r.regionHalf / r.sourceSpacing);
  const sources: (Point & { h: number })[] = [];
  for (let j = -half; j < half; j++) {
    for (let i = -half; i < half; i++) {
      const random = mulberry32(hashCoords(layer, i, j));
      let best = { x: 0, z: 0, h: -Infinity };
      for (let k = 0; k < r.sourceTries; k++) {
        const x = (i + random()) * r.sourceSpacing;
        const z = (j + random()) * r.sourceSpacing;
        const h = height(x, z);
        if (h > best.h && h < r.sourceMax) best = { x, z, h };
      }
      if (best.h < r.sourceMin) continue;
      const density = wet.riverDensity + (dry.riverDensity - wet.riverDensity) * biome(best.x, best.z);
      if (random() < density) sources.push(best);
    }
  }
  sources.sort((a, b) => b.h - a.h || a.x - b.x);

  const rivers: Float32Array[] = [];
  for (const source of sources) {
    const river = trace(source, rivers, height, biome);
    if (river) rivers.push(river);
  }
  for (let round = 0; round < r.bankRounds && lowerToBanks(rivers, height, biome); round++);
  return rivers;
}

/** Whether point `i` is where this river opens into another: there is water there, not a bank. */
export function atConfluence(lines: Float32Array[], line: Float32Array, i: number): boolean {
  const near = CREST * 2;
  return lines.some((other) => {
    if (other === line) return false;
    for (let k = 0; k < other.length; k += 3) {
      if (Math.hypot(other[k]! - line[i]!, other[k + 2]! - line[i + 2]!) < near) return true;
    }
    return false;
  });
}

/** The tops of the banks to each side of the line at point `i`, as [left x, left z, right x, right z]. */
export function bankPoints(line: Float32Array, i: number, desert: number): [number, number, number, number] {
  const before = Math.max(0, i - 3);
  const after = Math.min(line.length - 3, i + 3);
  const dx = line[after]! - line[before]!;
  const dz = line[after + 2]! - line[before + 2]!;
  const scale = riverShape(desert).crest / (Math.hypot(dx, dz) || 1);
  const x = line[i]!;
  const z = line[i + 2]!;
  return [x + dz * scale, z - dx * scale, x - dz * scale, z + dx * scale];
}

/**
 * Where a lower reach cuts into the bank of a higher one, as inside a bend above
 * a waterfall, lowers the higher bed until its banks hold the water again.
 */
function lowerToBanks(lines: Float32Array[], height: Height, biome: Biome): boolean {
  const carved = new Rivers(lines, biome);
  let changed = false;
  for (const line of lines) {
    for (let i = 0; i < line.length; i += 3) {
      const [ax, az, bx, bz] = bankPoints(line, i, biome(line[i]!, line[i + 2]!));
      const bank = Math.min(
        carved.carve(ax, az, height(ax, az), biome(ax, az)),
        carved.carve(bx, bz, height(bx, bz), biome(bx, bz)),
      );
      const highest = bank - r.depth - r.freeboard / 2;
      if (line[i + 1]! > highest && !atConfluence(lines, line, i)) {
        line[i + 1] = highest;
        changed = true;
      }
      if (i > 0 && line[i + 1]! > line[i - 2]! - r.minDrop) line[i + 1] = line[i - 2]! - r.minDrop;
    }
  }
  return changed;
}

/** Walks downhill from a source, then smooths the walk and gives it a bed. */
function trace(source: Point, rivers: Float32Array[], height: Height, biome: Biome): Float32Array | null {
  const walk: Point[] = [source];
  let { x, z } = source;
  let direction: number | null = null;
  let level = height(x, z);
  let joined: { line: Float32Array; index: number } | null = null;
  const steps = r.maxLength / r.stepLength;
  const nearWalk = (px: number, pz: number): boolean =>
    walk.some((p, i) => i < walk.length - 4 && Math.hypot(p.x - px, p.z - pz) < r.mergeRadius);
  while (walk.length < steps) {
    let lowest = Infinity;
    let angle = 0;
    for (let k = 0; k < r.ringPoints; k++) {
      const a = (k / r.ringPoints) * Math.PI * 2;
      if (direction !== null && Math.cos(a - direction) < r.maxTurn) continue;
      const px = x + Math.sin(a) * r.stepLength;
      const pz = z + Math.cos(a) * r.stepLength;
      const h = height(px, pz);
      if (h < lowest && !nearWalk(px, pz)) [lowest, angle] = [h, a];
    }
    // In a hollow: head for the nearest lower ground that a trench can reach.
    // Failing that, dig on along the lowest ground, such as a canyon floor.
    if (lowest >= level) {
      const way = wayOut(x, z, level, height, nearWalk);
      if (way !== null) {
        angle = way;
        lowest = height(x + Math.sin(angle) * r.stepLength, z + Math.cos(angle) * r.stepLength);
      }
      if (lowest - level > r.maxCut) break;
    }
    direction = angle;
    x += Math.sin(angle) * r.stepLength;
    z += Math.cos(angle) * r.stepLength;
    if (Math.abs(x) > r.regionHalf || Math.abs(z) > r.regionHalf) break;
    level = Math.min(lowest, level - r.minDrop);
    joined = nearestOn(rivers, x, z);
    if (joined) {
      walk.push({ x: joined.line[joined.index]!, z: joined.line[joined.index + 2]! });
      break;
    }
    walk.push({ x, z });
  }
  if (walk.length * r.stepLength < r.minLength) return null;

  let line = walk;
  for (let pass = 0; pass < r.smoothPasses; pass++) {
    line = line.map((p, i) => {
      const a = line[i - 1];
      const b = line[i + 1];
      return a && b ? { x: p.x / 2 + (a.x + b.x) / 4, z: p.z / 2 + (a.z + b.z) / 4 } : p;
    });
  }
  const points = easeBends(resample(catmullRom(line)));
  const bed = bedHeights(points, height, biome, joined ? joined.line[joined.index + 1]! : null);
  const out = new Float32Array(points.length * 3);
  points.forEach((p, i) => out.set([p.x, bed[i]!, p.z], i * 3));
  return out;
}

/** The direction of the nearest ground below `level`, if no hill on the way is too high to cut. */
function wayOut(
  x: number, z: number, level: number, height: Height, avoid: (x: number, z: number) => boolean,
): number | null {
  for (let ring = 2; ring <= r.escapeSteps; ring++) {
    let lowest = level;
    let found: number | null = null;
    for (let k = 0; k < r.ringPoints; k++) {
      const a = (k / r.ringPoints) * Math.PI * 2;
      const tx = x + Math.sin(a) * r.stepLength * ring;
      const tz = z + Math.cos(a) * r.stepLength * ring;
      const h = height(tx, tz);
      if (h >= lowest) continue;
      let open = true;
      for (let m = 1; m <= ring && open; m++) {
        const px = x + Math.sin(a) * r.stepLength * m;
        const pz = z + Math.cos(a) * r.stepLength * m;
        open = height(px, pz) - level < r.maxCut && !avoid(px, pz);
      }
      if (open) [lowest, found] = [h, a];
    }
    if (found !== null) return found;
  }
  return null;
}

function nearestOn(rivers: Float32Array[], x: number, z: number): { line: Float32Array; index: number } | null {
  let best = r.mergeRadius;
  let found: { line: Float32Array; index: number } | null = null;
  for (const line of rivers) {
    for (let index = 0; index < line.length; index += 3) {
      const d = Math.hypot(line[index]! - x, line[index + 2]! - z);
      if (d < best) [best, found] = [d, { line, index }];
    }
  }
  return found;
}

/** Fine points along a Catmull-Rom spline through the walk. */
function catmullRom(p: Point[]): Point[] {
  const out: Point[] = [];
  const pieces = 8;
  const at = (a: number, b: number, c: number, d: number, t: number): number =>
    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3);
  for (let i = 0; i + 1 < p.length; i++) {
    const [a, b, c, d] = [p[Math.max(0, i - 1)]!, p[i]!, p[i + 1]!, p[Math.min(p.length - 1, i + 2)]!];
    for (let k = 0; k < pieces; k++) {
      out.push({ x: at(a.x, b.x, c.x, d.x, k / pieces), z: at(a.z, b.z, c.z, d.z, k / pieces) });
    }
  }
  out.push(p.at(-1)!);
  return out;
}

/** Opens out bends too tight to have a bank on the inside. */
function easeBends(line: Point[]): Point[] {
  let p = line;
  for (let round = 0; round < r.bendRounds; round++) {
    const tight = new Uint8Array(p.length);
    let found = false;
    for (let i = 1; i + 1 < p.length; i++) {
      const [a, b, c] = [p[i - 1]!, p[i]!, p[i + 1]!];
      const turn = Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z);
      const angle = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
      if (angle * r.minRadius <= Math.hypot(c.x - b.x, c.z - b.z)) continue;
      found = true;
      for (let k = Math.max(1, i - 4); k <= Math.min(p.length - 2, i + 4); k++) tight[k] = 1;
    }
    if (!found) break;
    for (let pass = 0; pass < 6; pass++) {
      p = p.map((q, i) =>
        tight[i]
          ? { x: q.x / 2 + (p[i - 1]!.x + p[i + 1]!.x) / 4, z: q.z / 2 + (p[i - 1]!.z + p[i + 1]!.z) / 4 }
          : q,
      );
    }
    p = resample(p);
  }
  return p;
}

function resample(p: Point[]): Point[] {
  let length = 0;
  for (let i = 1; i < p.length; i++) length += Math.hypot(p[i]!.x - p[i - 1]!.x, p[i]!.z - p[i - 1]!.z);
  const count = Math.max(2, Math.round(length / r.pointSpacing));
  const out: Point[] = [];
  let walked = 0;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1]!;
    const b = p[i]!;
    const piece = Math.hypot(b.x - a.x, b.z - a.z);
    while (out.length < count && (out.length * length) / count < walked + piece) {
      const t = ((out.length * length) / count - walked) / piece;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
    walked += piece;
  }
  out.push(p.at(-1)!);
  return out;
}

/** Below the ground and falling at every point. Steep stretches become pools with waterfalls between. */
function bedHeights(points: Point[], height: Height, biome: Biome, joinAt: number | null): number[] {
  const n = points.length;
  let ground = points.map((p) => height(p.x, p.z) - wet.riverCut - (dry.riverCut - wet.riverCut) * biome(p.x, p.z));
  for (let i = 1; i < n; i++) ground[i] = Math.min(ground[i]!, ground[i - 1]! - r.minDrop);
  const bed = [ground[0]!];
  let i = 1;
  while (i < n) {
    const from = bed[i - 1]!;
    if (from - ground[i]! < r.rapidDrop) {
      bed.push(ground[i]!);
      i++;
      continue;
    }
    // Gather a steep stretch into one fall, then run level until the ground catches up.
    let end = i;
    while (end < n - 1 && from - ground[end]! < r.fallHeight && ground[end]! - ground[end + 1]! >= r.rapidDrop / 2) end++;
    const foot = ground[end]!;
    for (; i <= end; i++) bed.push(foot + (end - i) * r.minDrop);
  }
  // Meet the river it joins at that river's bed. The larger of two descending lines still descends.
  if (joinAt !== null) {
    ground = bed.map((h, k) => Math.max(h, joinAt + (n - 1 - k) * r.minDrop));
    return ground;
  }
  return bed;
}

/** Whether the river falls between point `i` and the next, rather than flowing. `i` counts floats. */
export function isWaterfall(line: Float32Array, i: number): boolean {
  return line[i + 1]! - line[i + 4]! > r.waterfallThreshold;
}

/** Share of the drop done by share `t` of the way to the next point: a sharp lip in a waterfall. */
function descent(t: number, drop: number): number {
  return drop > r.waterfallThreshold ? smoothstep(r.lipStart, r.lipEnd, t) : t;
}

/** What a segment's weight would be at the limit of its reach. Taken off, so it fades to nothing there. */
const FADE = 1 / (REACH * REACH + 0.5);

const hit = { distance: Infinity, bed: 0 };

/** Distance and height queries against the rivers. */
export class Rivers {
  private readonly cells: (number[] | undefined)[] = new Array(GRID * GRID);
  private readonly segments: number[] = []; // x0, y0, z0, x1, y1, z1 each

  constructor(
    readonly lines: Float32Array[],
    private readonly biome: Biome,
  ) {
    for (const line of lines) {
      for (let i = 0; i + 5 < line.length; i += 3) {
        const index = this.segments.length;
        for (let k = 0; k < 6; k++) this.segments.push(line[i + k]!);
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

  /** Metres to the nearest centre line, or Infinity when none is close. */
  nearestDistance(wx: number, wz: number): number {
    return this.query(wx, wz).distance;
  }

  /** Height of the water nearest to here. Only means something near a river. */
  surface(wx: number, wz: number): number {
    return this.query(wx, wz).bed + Math.max(0, waterDepth(this.biome(wx, wz)));
  }

  /** How strongly a river shapes the ground here: 1 on its bed, 0 at the top of its banks. */
  influence(wx: number, wz: number): number {
    const { bed, crest } = riverShape(this.biome(wx, wz));
    return 1 - smoothstep(bed, crest, this.query(wx, wz).distance);
  }

  /**
   * Cuts the river into a natural height: a flat bed, then banks that rise to the
   * land. Where the land beside it is lower than the water, a low levee holds it in.
   */
  carve(wx: number, wz: number, height: number, desert: number): number {
    const { distance, bed } = this.query(wx, wz);
    if (distance >= REACH) return height;
    const shape = riverShape(desert);
    const crest = bed + r.depth + r.freeboard;
    if (distance >= shape.crest) return Math.max(height, crest - (distance - shape.crest) * r.leveeSlope);
    return bed + (Math.max(height, crest) - bed) * smoothstep(shape.bed, shape.crest, distance);
  }

  private cellOf(w: number): number {
    return Math.max(0, Math.min(GRID - 1, Math.floor((w + GRID_HALF) / CELL)));
  }

  /** The result object is reused by the next call. */
  private query(wx: number, wz: number): typeof hit {
    hit.distance = Infinity;
    if (Math.abs(wx) >= GRID_HALF || Math.abs(wz) >= GRID_HALF) return hit;
    const cell = this.cells[this.cellOf(wz) * GRID + this.cellOf(wx)];
    if (!cell) return hit;
    const s = this.segments;
    let nearest = Infinity;
    let total = 0;
    let sum = 0;
    for (const i of cell) {
      const ax = s[i]!;
      const az = s[i + 2]!;
      const dx = s[i + 3]! - ax;
      const dz = s[i + 5]! - az;
      const t = Math.max(0, Math.min(1, ((wx - ax) * dx + (wz - az) * dz) / (dx * dx + dz * dz || 1)));
      const ex = wx - ax - dx * t;
      const ez = wz - az - dz * t;
      const d2 = ex * ex + ez * ez;
      if (d2 < nearest) nearest = d2;
      // Weighted by distance, so the inside of a bend has no step.
      const near = 1 / (d2 + 0.5) - FADE;
      if (near <= 0) continue;
      const w = near * near * near * near;
      const drop = s[i + 1]! - s[i + 4]!;
      total += w;
      sum += w * (s[i + 1]! - drop * descent(t, drop));
    }
    hit.distance = Math.sqrt(nearest);
    if (total > 0) hit.bed = sum / total;
    return hit;
  }
}
