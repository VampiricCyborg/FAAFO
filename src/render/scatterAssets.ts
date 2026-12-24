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

/** Loads Kenney's nature models (CC0), baking material colours into vertices. */
export async function loadScatterAssets(): Promise<void> {
  const loader = new GLTFLoader();
  const loaded = await Promise.all(
    config.scatter.assets.map((asset) =>
      loader.loadAsync(`${import.meta.env.BASE_URL}assets/nature/${asset.model}.glb`),
    ),
  );
  const palette: Record<string, number> = config.scatter.palette;
  for (const gltf of loaded) {
    const parts: THREE.BufferGeometry[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const geometry = (object.geometry as THREE.BufferGeometry).clone();
      geometry.applyMatrix4(object.matrixWorld);
      geometry.deleteAttribute('uv');
      const name = (object.material as THREE.Material).name;
      const colour = new THREE.Color(palette[name] ?? 0xff00ff);
      const count = geometry.getAttribute('position').count;
      const colours = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) colour.toArray(colours, i * 3);
      geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
      parts.push(geometry);
    });
    scatterGeometries.push(mergeGeometries(parts));
  }
}
