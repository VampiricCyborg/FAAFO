import { config } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';

// Where everything in the city stands. Pure functions of the seed: the terrain,
// the map, the meshes and the colliders all read the same plan.

const c = config.city;
/** Metres from the middle to the outermost streets. */
export const CITY_HALF = (c.blocks * c.pitch) / 2;

/** How much of the ground here is the city's level pad: 1 in the city, 0 beyond its edge. */
export function cityWeight(wx: number, wz: number): number {
  const dx = Math.max(0, Math.abs(wx - c.x) - CITY_HALF - c.margin);
  const dz = Math.max(0, Math.abs(wz - c.z) - CITY_HALF - c.margin);
  if (dx >= c.falloff || dz >= c.falloff) return 0;
  const t = Math.min(1, Math.hypot(dx, dz) / c.falloff);
  return 1 - t * t * (3 - 2 * t);
}

/** Metres to the middle of the nearest street running along z, and along x. */
export function streetOffset(w: number, centre: number): number {
  const k = Math.max(0, Math.min(c.blocks, Math.round((w - centre + CITY_HALF) / c.pitch)));
  return w - centre + CITY_HALF - k * c.pitch;
}

export function onStreet(wx: number, wz: number): boolean {
  return Math.abs(streetOffset(wx, c.x)) < c.streetHalf || Math.abs(streetOffset(wz, c.z)) < c.streetHalf;
}

/** One box of a building. x, z is the middle of its base; y is above the street. */
export interface Block {
  x: number;
  y: number;
  z: number;
  width: number; // along x
  height: number;
  depth: number; // along z
  colour: number;
  style: number; // 0 slum, 1 housing, 2 corporate
}

export interface Sign {
  x: number;
  y: number; // its middle
  z: number;
  yaw: number;
  upright: boolean; // text running up the wall
  length: number; // along the text
  height: number;
  text: number; // index into config.city.signs
  colour: number;
}

export interface Prop {
  kind: 'lamp' | 'stall' | 'clinic' | 'crates';
  x: number;
  z: number;
  yaw: number;
}

export interface Solid {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}

export interface CityPlan {
  blocks: Block[];
  signs: Sign[];
  props: Prop[];
  solids: Solid[];
}

export function planCity(seed: number): CityPlan {
  const plan: CityPlan = { blocks: [], signs: [], props: [], solids: [] };
  const inner = c.pitch / 2 - c.streetHalf - c.walk; // half of a block, inside its pavements
  for (let bj = 0; bj < c.blocks; bj++) {
    for (let bi = 0; bi < c.blocks; bi++) {
      const random = mulberry32(hashCoords(hashCoords(seed, 400, 0), bi, bj));
      const x = c.x - CITY_HALF + (bi + 0.5) * c.pitch;
      const z = c.z - CITY_HALF + (bj + 0.5) * c.pitch;
      const middle = (c.blocks - 1) / 2;
      const ring = Math.max(Math.abs(bi - middle), Math.abs(bj - middle));
      if (ring < 1) arcology(plan, random, x, z, inner);
      else if (ring > 2.9 && random() < c.marketShare) market(plan, random, x, z, inner);
      else lots(plan, random, x, z, inner, ring);
      lamps(plan, x, z);
    }
  }
  for (const { kind, x, z, yaw } of plan.props) {
    if (kind !== 'clinic' && kind !== 'crates') continue;
    const [long, deep, height] = kind === 'clinic' ? [4.4, 2, 3.4] : [2.6, 1.1, 1.9];
    const turned = Math.abs(Math.sin(yaw)) > 0.5;
    plan.solids.push({ x, z, width: turned ? deep : long, depth: turned ? long : deep, height });
  }
  return plan;
}

const pick = <T>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)]!;

/** A corporate tower on its own block: tapering boxes, joined to the next by a bridge. */
function arcology(plan: CityPlan, random: () => number, x: number, z: number, inner: number): void {
  const colour = pick(random, c.corporateColours);
  let y = 0;
  let half = inner;
  const tiers = 4 + Math.floor(random() * 2);
  for (let i = 0; i < tiers; i++) {
    const height = i === 0 ? 16 : 38 + random() * 26;
    plan.blocks.push({ x, y, z, width: half * 2, height, depth: half * 2, colour, style: 2 });
    y += height;
    half *= i === 0 ? 0.76 : 0.84;
  }
  plan.blocks.push({ x, y, z, width: 2.4, height: 34, depth: 2.4, colour, style: 0 });
  plan.solids.push({ x, z, width: inner * 2, depth: inner * 2, height: 16 });
  const wall = inner * 0.76;
  const name = Math.floor(random() * c.corporateSigns);
  const glow = pick(random, c.neon);
  for (const [dx, dz, yaw] of SIDES) {
    plan.signs.push({
      x: x + dx * (wall + 0.6), y: 34 + random() * 12, z: z + dz * (wall + 0.6), yaw, upright: false,
      length: 42, height: 10.5, text: name, colour: glow,
    });
    plan.signs.push({
      x: x + dx * (inner + 0.4), y: 11, z: z + dz * (inner + 0.4), yaw, upright: false,
      length: 22, height: 5.5, text: name, colour: glow,
    });
  }
  // Over the street towards the middle of the city.
  const towards = Math.sign(c.x - x);
  plan.blocks.push({
    x: x + towards * (c.pitch / 2), y: 26 + random() * 14, z, width: c.pitch - inner, height: 6, depth: 9, colour, style: 2,
  });
}

/** Outward directions of a block's four sides, and the yaw of something facing that way. */
const SIDES = [[1, 0, Math.PI / 2], [-1, 0, -Math.PI / 2], [0, 1, 0], [0, -1, Math.PI]] as const;

/** Buildings side by side: high ones near the middle, stacked shacks at the edge. */
function lots(plan: CityPlan, random: () => number, x: number, z: number, inner: number, ring: number): void {
  const slum = ring > 2.9;
  const across = slum ? 3 : 2;
  const size = (inner * 2) / across;
  for (let j = 0; j < across; j++) {
    for (let i = 0; i < across; i++) {
      const lx = x - inner + (i + 0.5) * size;
      const lz = z - inner + (j + 0.5) * size;
      const gap = slum ? 1.5 : 2.5;
      const width = size - gap * (0.6 + random());
      const depth = size - gap * (0.6 + random());
      const colour = pick(random, slum ? c.slumColours : c.houseColours);
      if (slum) {
        const floors = 2 + Math.floor(random() * 5);
        for (let f = 0; f < floors; f++) {
          // Containers piled up, no two quite in line.
          const shift = f === 0 ? 0 : 1.6;
          plan.blocks.push({
            x: lx + (random() - 0.5) * shift * 2, y: f * 4.2, z: lz + (random() - 0.5) * shift * 2,
            width: width * (f === 0 ? 1 : 0.7 + random() * 0.3), height: 4.2, depth: depth * (f === 0 ? 1 : 0.7 + random() * 0.3),
            colour: pick(random, c.slumColours), style: 0,
          });
        }
      } else {
        const height = ring < 2 ? 55 + random() * 75 : 20 + random() * 45;
        plan.blocks.push({ x: lx, y: 0, z: lz, width, height, depth, colour, style: ring < 2 ? 2 : 1 });
        if (random() < 0.7) {
          plan.blocks.push({
            x: lx, y: height, z: lz, width: width * 0.6, height: 5 + random() * 16, depth: depth * 0.6, colour, style: 1,
          });
        }
      }
      plan.solids.push({ x: lx, z: lz, width, depth, height: slum ? 8 : 20 });

      // Signs on the walls that face a street.
      for (const [dx, dz, yaw] of SIDES) {
        if (dx !== 0 && i !== (dx > 0 ? across - 1 : 0)) continue;
        if (dz !== 0 && j !== (dz > 0 ? across - 1 : 0)) continue;
        const wallX = lx + (dx * width) / 2;
        const wallZ = lz + (dz * depth) / 2;
        const along = (random() - 0.5) * size * 0.5;
        const roll = random();
        const text = c.corporateSigns + Math.floor(random() * (c.signs.length - c.corporateSigns));
        const glow = pick(random, c.neon);
        if (roll < 0.4) {
          // A blade standing out from the wall, read along the street.
          const length = slum ? 7 : 12;
          plan.signs.push({
            x: wallX + dx * 1.7 + dz * along, y: 4.5 + length / 2, z: wallZ + dz * 1.7 + dx * along,
            yaw: yaw + Math.PI / 2, upright: true, length, height: length / 4, text, colour: glow,
          });
        } else if (roll < 0.85) {
          const length = Math.min(size * 0.75, slum ? 9 : 15);
          plan.signs.push({
            x: wallX + dx * 0.35, y: slum ? 3.3 : 6, z: wallZ + dz * 0.35, yaw, upright: false,
            length, height: length / 4, text, colour: glow,
          });
        }
        if (!slum && random() < 0.35) {
          plan.signs.push({
            x: wallX + dx * 0.4, y: 15 + random() * 8, z: wallZ + dz * 0.4, yaw, upright: false,
            length: 20, height: 5, text: Math.floor(random() * c.signs.length), colour: pick(random, c.neon),
          });
        }
        if (random() < 0.06) {
          plan.props.push({ kind: 'clinic', x: wallX + dx * 1.2 + dz * along, z: wallZ + dz * 1.2 + dx * along, yaw });
        } else if (slum && random() < 0.4) {
          plan.props.push({ kind: 'crates', x: wallX + dx * 1.3 + dz * along, z: wallZ + dz * 1.3 + dx * along, yaw });
        }
      }
    }
  }
}

/** An open block full of stalls under neon. */
function market(plan: CityPlan, random: () => number, x: number, z: number, inner: number): void {
  for (let row = -2; row <= 2; row++) {
    for (let k = -3; k <= 3; k++) {
      if (random() < 0.15) continue;
      const sx = x + k * 9 + (random() - 0.5) * 2;
      const sz = z + row * 12.5;
      plan.props.push({ kind: 'stall', x: sx, z: sz, yaw: row % 2 === 0 ? 0 : Math.PI });
      plan.solids.push({ x: sx, z: sz, width: 5, depth: 2.6, height: 3 });
      if (random() < 0.55) {
        plan.signs.push({
          x: sx, y: 5.2, z: sz, yaw: 0, upright: false, length: 6, height: 1.5,
          text: c.corporateSigns + Math.floor(random() * (c.signs.length - c.corporateSigns)), colour: pick(random, c.neon),
        });
      }
    }
  }
  for (const [dx, dz, yaw] of SIDES) {
    plan.signs.push({
      x: x + dx * inner, y: 8.5, z: z + dz * inner, yaw, upright: false, length: 18, height: 4.5,
      text: c.marketSign, colour: pick(random, c.neon),
    });
  }
}

/** Lamps on the kerb of each side, clear of the junctions. */
function lamps(plan: CityPlan, x: number, z: number): void {
  const kerb = c.pitch / 2 - c.streetHalf - 0.8;
  for (const [dx, dz, yaw] of SIDES) {
    const along = 16 * (dx + dz);
    plan.props.push({ kind: 'lamp', x: x + dx * kerb + dz * along, z: z + dz * kerb + dx * along, yaw });
    plan.solids.push({ x: x + dx * kerb + dz * along, z: z + dz * kerb + dx * along, width: 0.4, depth: 0.4, height: 6 });
  }
}

/** The nearest point on the middle of a street, and the direction it runs in. Only for points in the city. */
export function nearestStreetPoint(wx: number, wz: number): { x: number; z: number; alongX: number; alongZ: number } {
  const clamp = (w: number, centre: number): number => Math.max(centre - CITY_HALF, Math.min(centre + CITY_HALF, w));
  const x = clamp(wx, c.x);
  const z = clamp(wz, c.z);
  const [ox, oz] = [streetOffset(x, c.x), streetOffset(z, c.z)];
  return Math.abs(ox) < Math.abs(oz)
    ? { x: x - ox, z, alongX: 0, alongZ: 1 }
    : { x, z: z - oz, alongX: 1, alongZ: 0 };
}
