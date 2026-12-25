import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { config } from '../config';
import { mulberry32 } from '../core/rng';
import { buildingMaterial, cityLight, createSignMaterial, propMaterial, streetMaterial } from '../render/cityMaterials';
import { CITY_HALF, planCity, type CityPlan, type Prop } from './cityLayout';
import { sampleHeight } from './heightfield';

// The city's meshes and walls, made once from its plan. Everything of one kind is
// one instanced mesh, so the whole city takes about as many draw calls as one chunk.

const c = config.city;
const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const upright = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
const scale = new THREE.Vector3();
const colour = new THREE.Color();
const Y = new THREE.Vector3(0, 1, 0);

interface Flyer {
  alongX: boolean;
  lane: number;
  height: number;
  speed: number;
}

export class City {
  private readonly group = new THREE.Group();
  private readonly floor: number;
  private readonly flyers: Flyer[] = [];
  private readonly traffic: THREE.InstancedMesh;

  constructor(scene: THREE.Scene, world: RAPIER.World, seed: number) {
    const plan = planCity(seed);
    this.floor = sampleHeight(c.x, c.z);
    cityLight.glowMap.value = glowMap(plan);
    const span = (CITY_HALF + c.margin) * 2;
    cityLight.glowArea.value.set(c.x - span / 2, c.z - span / 2, 1 / span);

    const street = new THREE.Mesh(new THREE.PlaneGeometry(span, span).rotateX(-Math.PI / 2), streetMaterial);
    street.position.set(c.x, this.floor + c.lift, c.z);
    street.receiveShadow = true;
    this.group.add(street, this.buildings(plan), this.signs(plan));
    for (const kind of ['lamp', 'stall', 'clinic', 'crates'] as const) {
      const list = plan.props.filter((prop) => prop.kind === kind);
      if (list.length > 0) this.group.add(this.props(list, propShapes[kind]()));
    }

    const random = mulberry32(seed ^ 0x51ed);
    this.traffic = new THREE.InstancedMesh(flyerShape(), propMaterial, c.flyers);
    this.traffic.frustumCulled = false; // it moves, and is small
    for (let i = 0; i < c.flyers; i++) {
      const alongX = random() < 0.5;
      const way = random() < 0.5 ? 1 : -1;
      const line = Math.floor(random() * (c.blocks + 1)) * c.pitch - CITY_HALF + way * 3;
      this.flyers.push({
        alongX, lane: line, height: this.floor + 50 + Math.floor(random() * 5) * 13, speed: way * (16 + random() * 16),
      });
      rotation.setFromAxisAngle(Y, (alongX ? Math.PI / 2 : 0) + (way < 0 ? Math.PI : 0));
      const start = (random() - 0.5) * span;
      position.set(c.x + (alongX ? start : line), this.flyers[i]!.height, c.z + (alongX ? line : start));
      this.traffic.setMatrixAt(i, matrix.compose(position, rotation, scale.set(1, 1, 1)));
    }
    this.traffic.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.traffic);
    this.group.traverse((object) => {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    });
    scene.add(this.group);

    // Boxes that never move cost the physics next to nothing, so they are simply there.
    for (const s of plan.solids) {
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(s.width / 2, s.height / 2 + 1, s.depth / 2)
          .setTranslation(s.x, this.floor + s.height / 2 - 1, s.z)
          .setFriction(0.3),
      );
    }
  }

  /** `night` is 0 by day, 1 at night. */
  update(camera: THREE.Vector3, night: number, dt: number): void {
    const distance = Math.max(Math.abs(camera.x - c.x), Math.abs(camera.z - c.z)) - CITY_HALF;
    this.group.visible = distance < c.viewDistance;
    if (!this.group.visible) return;
    cityLight.neon.value = c.dayNeon + (1 - c.dayNeon) * night;
    const matrices = this.traffic.instanceMatrix.array;
    const end = CITY_HALF + 60;
    for (let i = 0; i < this.flyers.length; i++) {
      const flyer = this.flyers[i]!;
      const at = i * 16 + (flyer.alongX ? 12 : 14);
      const centre = flyer.alongX ? c.x : c.z;
      let along = matrices[at]! - centre + flyer.speed * dt;
      if (Math.abs(along) > end) along = -Math.sign(flyer.speed) * end;
      matrices[at] = centre + along;
    }
    this.traffic.instanceMatrix.needsUpdate = true;
  }

  private buildings({ blocks }: CityPlan): THREE.InstancedMesh {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(box, buildingMaterial, blocks.length);
    const looks = new Float32Array(blocks.length * 2);
    const random = mulberry32(7);
    blocks.forEach((b, i) => {
      position.set(b.x, this.floor + b.y, b.z);
      mesh.setMatrixAt(i, matrix.compose(position, rotation.identity(), scale.set(b.width, b.height, b.depth)));
      mesh.setColorAt(i, colour.set(b.colour));
      looks[i * 2] = b.style;
      looks[i * 2 + 1] = random();
    });
    box.setAttribute('look', new THREE.InstancedBufferAttribute(looks, 2));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  private signs({ signs }: CityPlan): THREE.InstancedMesh {
    const quad = new THREE.PlaneGeometry(1, 1);
    const mesh = new THREE.InstancedMesh(quad, createSignMaterial(), signs.length);
    const cells = new Float32Array(signs.length);
    signs.forEach((s, i) => {
      rotation.setFromAxisAngle(Y, s.yaw);
      if (s.upright) rotation.multiply(upright);
      position.set(s.x, this.floor + s.y, s.z);
      mesh.setMatrixAt(i, matrix.compose(position, rotation, scale.set(s.length, s.height, 1)));
      mesh.setColorAt(i, colour.set(s.colour));
      cells[i] = s.text;
    });
    quad.setAttribute('cell', new THREE.InstancedBufferAttribute(cells, 1));
    mesh.computeBoundingSphere();
    return mesh;
  }

  private props(list: Prop[], shape: THREE.BufferGeometry): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(shape, propMaterial, list.length);
    list.forEach((prop, i) => {
      position.set(prop.x, this.floor, prop.z);
      rotation.setFromAxisAngle(Y, prop.yaw);
      mesh.setMatrixAt(i, matrix.compose(position, rotation, scale.set(1, 1, 1)));
    });
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  }
}

/** A box standing on `y`, with a colour and how much of it glows. */
function box(
  width: number, height: number, depth: number, x: number, y: number, z: number, hex: number, glow = 0,
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(width, height, depth).translate(x, y + height / 2, z);
  geometry.deleteAttribute('uv');
  const count = geometry.getAttribute('position').count;
  colour.set(hex);
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colour.toArray(colours, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(count).fill(glow), 1));
  return geometry;
}

/** Someone in a long coat, with a lit implant. */
function person(x: number, z: number, coat: number, implant: number): THREE.BufferGeometry[] {
  return [
    box(0.34, 0.8, 0.26, x, 0, z, 0x17181d),
    box(0.5, 0.75, 0.32, x, 0.75, z, coat),
    box(0.24, 0.27, 0.24, x, 1.53, z, 0x9a7058),
    box(0.26, 0.06, 0.26, x, 1.68, z, implant, 2),
  ];
}

/** Each faces +z. */
const propShapes: Record<Prop['kind'], () => THREE.BufferGeometry> = {
  lamp: () =>
    mergeGeometries([
      box(0.18, 7, 0.18, 0, 0, 0, 0x2b2e36),
      box(0.14, 0.14, 2.4, 0, 6.9, 1.1, 0x2b2e36),
      box(0.34, 0.1, 1.1, 0, 6.82, 1.8, 0xffb066, 3),
    ]),
  stall: () =>
    mergeGeometries([
      box(4.6, 1, 1.1, 0, 0, 0.6, 0x3a2f2c),
      box(4.6, 0.08, 1.2, 0, 1, 0.6, 0xff4fa0, 1.2),
      box(5, 0.12, 2.8, 0, 2.7, 0.1, 0x7d2f3c),
      box(5, 0.22, 0.06, 0, 2.52, 1.5, 0x35e0ff, 1.8),
      box(0.12, 2.7, 0.12, -2.4, 0, -1.1, 0x2b2e36),
      box(0.12, 2.7, 0.12, 2.4, 0, -1.1, 0x2b2e36),
      box(0.3, 0.35, 0.3, -1.2, 2.2, 0.8, 0xffa040, 3),
      box(0.3, 0.35, 0.3, 1.2, 2.2, 0.8, 0xffa040, 3),
      box(1, 0.3, 0.6, -1.2, 1.08, 0.6, 0x6d7a55),
      box(0.8, 0.4, 0.6, 0.9, 1.08, 0.6, 0x8a6a3c),
      ...person(0.2, -0.5, 0x43394f, 0x35e0ff),
      ...person(-1.4, 1.75, 0x2c3a3a, 0xff3355),
      ...person(1.1, 1.8, 0x4f3a2c, 0x9dff4a),
    ]),
  clinic: () =>
    mergeGeometries([
      box(4.4, 3.4, 2, 0, 0, 0, 0x2a3336),
      box(1.3, 2.3, 0.1, 0, 0, 1, 0x7dffd0, 0.9),
      box(4.4, 0.14, 0.14, 0, 3.4, 1, 0xff2a3c, 3),
      // The red cross of a clinic that asks no questions.
      box(0.4, 1.3, 0.14, 1.5, 1.6, 1.02, 0xff2a3c, 3),
      box(1.3, 0.4, 0.14, 1.5, 2.05, 1.02, 0xff2a3c, 3),
      ...person(-1.5, 1.5, 0x3a3a44, 0xff3355),
    ]),
  crates: () =>
    mergeGeometries([
      box(1.5, 1.1, 1.1, 0, 0, 0, 0x4a4436),
      box(1, 0.8, 0.9, 0.2, 1.1, 0, 0x39443f),
      box(0.8, 1, 0.8, 1.4, 0, 0.1, 0x563a30),
      box(0.5, 0.06, 0.06, 0.2, 1.5, 0.48, 0xff8a2a, 2),
    ]),
};

/** A flying car, seen from below. */
function flyerShape(): THREE.BufferGeometry {
  return mergeGeometries([
    box(2.3, 1, 5.2, 0, 0, 0, 0x23262e),
    box(1.8, 0.7, 2.4, 0, 1, -0.3, 0x10141c),
    box(1.9, 0.2, 0.12, 0, 0.45, 2.62, 0xeaf6ff, 5),
    box(2.1, 0.2, 0.12, 0, 0.5, -2.62, 0xff2233, 5),
    box(0.5, 0.1, 3.6, -0.8, -0.1, 0, 0x3ad0ff, 3),
    box(0.5, 0.1, 3.6, 0.8, -0.1, 0, 0x3ad0ff, 3),
  ]);
}

/** The city from above, painted with the light its signs and lamps throw on the ground. */
function glowMap(plan: CityPlan): THREE.CanvasTexture {
  const size = c.glowPixels;
  const span = (CITY_HALF + c.margin) * 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';
  const pool = (x: number, z: number, radius: number, hex: number, strength: number): void => {
    const u = ((x - c.x) / span + 0.5) * size;
    const v = ((z - c.z) / span + 0.5) * size;
    const r = (radius / span) * size;
    const light = g.createRadialGradient(u, v, 0, u, v, r);
    const css = `#${hex.toString(16).padStart(6, '0')}`;
    light.addColorStop(0, css);
    light.addColorStop(1, '#000');
    g.globalAlpha = strength;
    g.fillStyle = light;
    g.fillRect(u - r, v - r, r * 2, r * 2);
  };
  for (const sign of plan.signs) {
    if (sign.y > 25) continue;
    // In front of a flat sign, all round a blade.
    const ahead = sign.upright ? 0 : 3;
    pool(sign.x + Math.sin(sign.yaw) * ahead, sign.z + Math.cos(sign.yaw) * ahead, sign.length * 0.55 + 4, sign.colour, 0.6);
  }
  for (const prop of plan.props) {
    const ahead = prop.kind === 'lamp' ? 2 : 1.5;
    const hex = { lamp: 0xffa860, stall: 0xff70a0, clinic: 0xff3040, crates: 0x402008 }[prop.kind];
    pool(prop.x + Math.sin(prop.yaw) * ahead, prop.z + Math.cos(prop.yaw) * ahead, prop.kind === 'lamp' ? 10 : 6, hex, prop.kind === 'lamp' ? 0.22 : 0.4);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  return texture;
}
