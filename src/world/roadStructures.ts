import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { config } from '../config';
import { concreteMaterial, tunnelMaterial } from '../render/materials';
import { riverDistance, roadHeight, sampleHeight } from './heightfield';
import { roadSpline } from './roadMesh';
import type { RoadData, RoadSpan } from './Roads';

// Bridges and tunnels: concrete swept along the road, solid near the player.

const c = config.roads;
const STEP = 2; // metres between cross sections
/** Metres to the left of the road, metres above it. */
type Profile = [number, number][];

/** The inside of a tunnel, from the floor on one side over the arch to the other. */
const ARCH: Profile = [[-c.boreHalfWidth, 0]];
for (let k = 0; k <= 8; k++) {
  const angle = (k / 8) * Math.PI;
  ARCH.push([
    -Math.cos(angle) * c.boreHalfWidth,
    c.boreWall + Math.sin(angle) * (c.boreHeight - c.boreWall),
  ]);
}
ARCH.push([c.boreHalfWidth, 0]);

const PORTAL: Profile = [
  [-c.portalHalfWidth, -1],
  [-c.portalHalfWidth, c.portalHeight],
  [c.portalHalfWidth, c.portalHeight],
  [c.portalHalfWidth, -1],
];

/** Triangles with a colour per vertex, collected before they become a mesh. */
class Shape {
  readonly positions: number[] = [];
  readonly colours: number[] = [];
  readonly index: number[] = [];

  add(p: THREE.Vector3, light: number): number {
    this.positions.push(p.x, p.y, p.z);
    this.colours.push(light, light, light);
    return this.positions.length / 3 - 1;
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    geometry.setIndex(this.index);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  collider(): RAPIER.ColliderDesc {
    return RAPIER.ColliderDesc.trimesh(new Float32Array(this.positions), new Uint32Array(this.index));
  }
}

interface Structure {
  meshes: THREE.Mesh[];
  solid: RAPIER.ColliderDesc[];
  colliders: RAPIER.Collider[]; // empty while the player is far away
  centre: THREE.Vector3;
  radius: number;
}

const point = new THREE.Vector3();
const tangent = new THREE.Vector3();
const vertex = new THREE.Vector3();

export class RoadStructures {
  private readonly structures: Structure[] = [];

  constructor(scene: THREE.Scene, data: RoadData) {
    data.polylines.forEach((line, i) => {
      const road = new RoadFrame(line);
      for (const span of data.spans[i]!) {
        const made = span.kind === 'bridge' ? bridge(road, span) : tunnel(road, span);
        for (const mesh of made.meshes) scene.add(mesh);
        this.structures.push(made);
      }
    });
  }

  /** Draws what the fog does not hide. `solidAt` is the car: what is near it can be driven on. */
  update(world: RAPIER.World, camera: THREE.Vector3, solidAt: THREE.Vector3, viewDistance: number): void {
    let added = false;
    for (const s of this.structures) {
      const seen = Math.hypot(s.centre.x - camera.x, s.centre.z - camera.z) - s.radius < viewDistance;
      for (const mesh of s.meshes) mesh.visible = seen;
      const distance = Math.hypot(s.centre.x - solidAt.x, s.centre.z - solidAt.z) - s.radius;
      if (distance > c.structureDistance + 32) {
        for (const collider of s.colliders) world.removeCollider(collider, false);
        s.colliders.length = 0;
      } else if (distance < c.structureDistance && s.colliders.length === 0) {
        // One per frame, unless the car is about to need it.
        if (added && distance > 40) continue;
        added = true;
        for (const desc of s.solid) s.colliders.push(world.createCollider(desc));
      }
    }
  }
}

/** Places cross sections along a road's centre line. */
class RoadFrame {
  readonly length: number;
  private readonly spline: THREE.CatmullRomCurve3;

  constructor(line: Float32Array) {
    this.spline = roadSpline(line);
    this.length = (line.length / 3 - 1) * c.pointSpacing;
  }

  /** The point `left` metres left of the road and `up` above it, `along` metres from its start. */
  at(along: number, left: number, up: number, out: THREE.Vector3): THREE.Vector3 {
    const t = along / this.length;
    this.spline.getPoint(t, point);
    this.spline.getTangent(t, tangent);
    const flat = Math.hypot(tangent.x, tangent.z);
    const [sx, sz] = [tangent.z / flat, -tangent.x / flat];
    // Beside the road its height is that of its edge.
    const edge = Math.max(-c.deckHalfWidth, Math.min(c.deckHalfWidth, left));
    const y = roadHeight(point.x + sx * edge, point.z + sz * edge) + up;
    return out.set(point.x + sx * left, y, point.z + sz * left);
  }

  /** Pulls a profile along the road. Each face gets its own vertices, so edges stay sharp. */
  sweep(
    shape: Shape, profile: Profile, from: number, to: number, closed: boolean,
    light: (up: number, along: number) => number,
  ): void {
    const rows = Math.max(1, Math.ceil((to - from) / STEP));
    const faces = closed ? profile.length : profile.length - 1;
    for (let f = 0; f < faces; f++) {
      const a = profile[f]!;
      const b = profile[(f + 1) % profile.length]!;
      for (let j = 0; j <= rows; j++) {
        const along = from + ((to - from) * j) / rows;
        const v = shape.add(this.at(along, a[0], a[1], vertex), light(a[1], along));
        shape.add(this.at(along, b[0], b[1], vertex), light(b[1], along));
        if (j < rows) shape.index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
  }

  /** Fills a profile, less an opening in it, as a wall across the road. */
  wall(shape: Shape, profile: Profile, opening: Profile | null, along: number): void {
    const toVector = ([x, y]: [number, number]): THREE.Vector2 => new THREE.Vector2(x, y);
    const outline = profile.map(toVector);
    const hole = opening ? opening.map(toVector) : [];
    const triangles = THREE.ShapeUtils.triangulateShape(outline, opening ? [hole] : []);
    const first = shape.positions.length / 3;
    for (const p of [...outline, ...hole]) shape.add(this.at(along, p.x, p.y, vertex), 0.9);
    for (const t of triangles) shape.index.push(first + t[0]!, first + t[1]!, first + t[2]!);
  }
}

const box = (left: number, right: number, bottom: number, top: number): Profile => [
  [left, bottom], [left, top], [right, top], [right, bottom],
];

function bridge(road: RoadFrame, span: RoadSpan): Structure {
  const from = span.startT * road.length;
  const to = span.endT * road.length;
  const w = c.deckHalfWidth;
  const shape = new Shape();
  const solid: RAPIER.ColliderDesc[] = [];
  const plain = (): number => 1;

  // It starts on the bank, so there is no gap to drop into.
  const deck = box(-w, w, -c.deckThickness, 0.03);
  road.sweep(shape, deck, from - 1, to + 1, true, plain);
  road.wall(shape, deck, null, from - 1);
  road.wall(shape, deck, null, to + 1);
  solid.push(shape.collider());

  const thick = 0.35;
  for (const side of [-1, 1]) {
    const centre = side * (w - thick / 2);
    const rail = box(centre - thick / 2, centre + thick / 2, 0, c.parapetHeight);
    road.sweep(shape, rail, from, to, true, plain);
    road.wall(shape, rail, null, from);
    road.wall(shape, rail, null, to);
    const pieces = Math.ceil((to - from) / 6);
    for (let k = 0; k < pieces; k++) {
      const a = road.at(from + ((to - from) * k) / pieces, centre, c.parapetHeight / 2, new THREE.Vector3());
      const b = road.at(from + ((to - from) * (k + 1)) / pieces, centre, c.parapetHeight / 2, new THREE.Vector3());
      const along = b.clone().sub(a);
      const middle = a.add(b).multiplyScalar(0.5);
      const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), along.clone().normalize());
      solid.push(
        RAPIER.ColliderDesc.cuboid(thick / 2, c.parapetHeight / 2, along.length() / 2 + 0.05)
          .setTranslation(middle.x, middle.y, middle.z)
          .setRotation(turn)
          .setFriction(0.2),
      );
    }
  }

  // Piers, evenly spaced from the middle outwards.
  const count = Math.floor((to - from) / c.pierSpacing);
  for (let k = 0; k < count; k++) {
    const along = (from + to) / 2 + (k - (count - 1) / 2) * c.pierSpacing;
    const centre = road.at(along, 0, 0, new THREE.Vector3());
    const ground = sampleHeight(centre.x, centre.z);
    const drop = centre.y - ground;
    // Too deep to reach, too shallow to need one, or in the water: the gap is just wider.
    if (drop > c.pierMaxHeight || drop < 2.5) continue;
    if (riverDistance(centre.x, centre.z) < config.rivers.bedWidth) continue;
    const bottom = -drop - 3;
    const pier = box(-2, 2, bottom, -c.deckThickness);
    road.sweep(shape, pier, along - 0.6, along + 0.6, true, plain);
    road.wall(shape, pier, null, along - 0.6);
    road.wall(shape, pier, null, along + 0.6);
    const top = centre.y - c.deckThickness;
    const ahead = road.at(along + 0.5, 0, 0, vertex).sub(centre);
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(ahead.x, ahead.z));
    const half = (top - ground + 3) / 2;
    solid.push(
      RAPIER.ColliderDesc.cuboid(2, half, 0.6).setTranslation(centre.x, top - half, centre.z).setRotation(turn),
    );
  }

  const mesh = shape.mesh(concreteMaterial);
  mesh.castShadow = mesh.receiveShadow = true;
  return finish([mesh], solid);
}

function tunnel(road: RoadFrame, span: RoadSpan): Structure {
  const from = span.startT * road.length - c.portalOut;
  const to = span.endT * road.length + c.portalOut;

  // Lit by its lamps, not by the sun: brightest near them, on the floor and by the ends.
  const inside = new Shape();
  const middle = (from + to) / 2;
  const light = (up: number, along: number): number => {
    const daylight = Math.max(0, 1 - Math.min(along - from, to - along) / 14);
    const lamp = 0.5 + 0.5 * Math.cos(((along - middle) / c.lampSpacing) * Math.PI * 2);
    return 0.2 + 0.4 * daylight + (0.08 + 0.1 * lamp) * (0.6 + up / c.boreHeight);
  };
  road.sweep(inside, ARCH, from, to, false, light);
  road.sweep(inside, [[c.boreHalfWidth, 0.05], [-c.boreHalfWidth, 0.05]], from, to, false, light);
  const outside = new Shape();
  const depth = Math.min(c.portalOut + c.portalIn, (to - from) / 2);
  for (const [start, end] of [[from, from + depth], [to - depth, to]] as const) {
    road.sweep(outside, PORTAL, start, end, false, () => 1);
    road.wall(outside, PORTAL, ARCH, start);
    road.wall(outside, PORTAL, ARCH, end);
  }
  const solid = [inside.collider().setFriction(0.3), outside.collider().setFriction(0.3)];

  // After the collider: nothing needs to hit a lamp.
  const lamps = Math.floor((to - from) / c.lampSpacing / 2);
  const lamp = box(-0.35, 0.35, c.boreHeight - 0.18, c.boreHeight - 0.08);
  for (let k = -lamps; k <= lamps; k++) {
    const along = middle + k * c.lampSpacing;
    if (along - 2 < from || along + 2 > to) continue;
    road.sweep(inside, lamp, along - 2, along + 2, true, () => 3);
  }

  const concrete = outside.mesh(concreteMaterial);
  concrete.receiveShadow = true;
  return finish([inside.mesh(tunnelMaterial), concrete], solid);
}

function finish(meshes: THREE.Mesh[], solid: RAPIER.ColliderDesc[]): Structure {
  const sphere = meshes[0]!.geometry.boundingSphere!;
  return { meshes, solid, colliders: [], centre: sphere.center.clone(), radius: sphere.radius };
}
