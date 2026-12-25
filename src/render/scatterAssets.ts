import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { config } from '../config';

/** One geometry per entry in config.scatter.assets, shared by every chunk. */
export const scatterGeometries: THREE.BufferGeometry[] = [];
export const scatterMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.95,
});

/** A shape along +y from `y`, thinning from one radius to the other. */
function limb(
  x: number, y: number, length: number, low: number, high: number, colour: number, lean = 0, turn = 0,
): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(high, low, length, 7, 1);
  geometry.translate(0, length / 2, 0).rotateZ(lean).rotateY(turn).translate(x, y, 0);
  return paint(geometry, colour);
}

function paint(geometry: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const colour = new THREE.Color(hex);
  const count = geometry.getAttribute('position').count;
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colour.toArray(colours, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.deleteAttribute('uv');
  return geometry;
}

function ball(x: number, y: number, z: number, radius: number, squash: number, colour: number): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(radius, 8, 5);
  geometry.scale(1, squash, 1).translate(x, y, z);
  return paint(geometry, colour);
}

/** Desert plants, about one metre tall before scaling. */
const shapes: Record<string, () => THREE.BufferGeometry[]> = {
  cactus: () => [
    limb(0, 0, 0.94, 0.075, 0.065, 0x55804a),
    ball(0, 0.94, 0, 0.065, 1, 0x628d54),
    limb(0, 0.38, 0.2, 0.045, 0.045, 0x55804a, -1.45),
    ball(0.2, 0.41, 0, 0.047, 1, 0x55804a),
    limb(0.2, 0.41, 0.34, 0.047, 0.042, 0x5c874f),
    ball(0.2, 0.75, 0, 0.042, 1, 0x628d54),
    limb(0, 0.52, 0.17, 0.042, 0.042, 0x55804a, 1.45),
    ball(-0.17, 0.54, 0, 0.044, 1, 0x55804a),
    limb(-0.17, 0.54, 0.22, 0.044, 0.04, 0x5c874f),
    ball(-0.17, 0.76, 0, 0.04, 1, 0x628d54),
  ],
  cactusSmall: () => [
    ball(0, 0.3, 0, 0.34, 1.1, 0x64894e),
    ball(0.42, 0.18, 0.12, 0.21, 1.1, 0x6f9356),
    ball(-0.2, 0.15, 0.38, 0.18, 1.1, 0x5c8049),
    ball(0, 0.68, 0, 0.07, 0.8, 0xd9577c),
  ],
  dryBush: () =>
    Array.from({ length: 11 }, (_, i) =>
      limb(0, 0, 0.55 + (i % 4) * 0.13, 0.03, 0.008, i % 3 ? 0xa58a56 : 0x8c7146, 0.25 + (i % 5) * 0.2, i * 2.4)),
};

/** Loads Kenney's nature models (CC0), baking material colours into vertices. */
export async function loadScatterAssets(): Promise<void> {
  const loader = new GLTFLoader();
  const loaded = await Promise.all(
    config.scatter.assets.map((asset) =>
      asset.model in shapes ? null : loader.loadAsync(`${import.meta.env.BASE_URL}assets/nature/${asset.model}.glb`),
    ),
  );
  const palette: Record<string, number> = config.scatter.palette;
  for (const [i, gltf] of loaded.entries()) {
    const asset = config.scatter.assets[i]!;
    if (!gltf) {
      scatterGeometries.push(mergeGeometries(shapes[asset.model]!()));
      continue;
    }
    const parts: THREE.BufferGeometry[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const geometry = (object.geometry as THREE.BufferGeometry).clone();
      geometry.applyMatrix4(object.matrixWorld);
      const name = (object.material as THREE.Material).name;
      parts.push(paint(geometry, asset.colour ?? palette[name] ?? 0xff00ff));
    });
    scatterGeometries.push(mergeGeometries(parts));
  }
}
