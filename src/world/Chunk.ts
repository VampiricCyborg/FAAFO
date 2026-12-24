import * as THREE from 'three';
import { config } from '../config';
import { terrainMaterial } from '../render/materials';
import type { TerrainData } from './terrainData';

export interface ChunkKey {
  cx: number;
  cz: number;
}

function gridIndex(segments: number): THREE.BufferAttribute {
  const row = segments + 1;
  const index = new Uint16Array(segments * segments * 6);
  let o = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * row + i;
      index[o++] = a;
      index[o++] = a + row;
      index[o++] = a + 1;
      index[o++] = a + 1;
      index[o++] = a + row;
      index[o++] = a + row + 1;
    }
  }
  return new THREE.BufferAttribute(index, 1);
}

// Every chunk has the same triangles, so they share one index buffer.
const sharedIndex = gridIndex(config.chunk.segments);

export class Chunk {
  readonly key: ChunkKey;
  readonly lod: 0 | 1;
  mesh: THREE.Mesh | null = null;

  constructor(cx: number, cz: number, lod: 0 | 1) {
    this.key = { cx, cz };
    this.lod = lod;
  }

  build(data: TerrainData): void {
    const { size } = config.chunk;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geometry.setIndex(sharedIndex);

    // Known bounds, so three.js does not scan every vertex on this thread.
    const halfHeight = (data.maxY - data.minY) / 2;
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(size / 2, data.minY + halfHeight, size / 2),
      Math.hypot(size / 2, halfHeight, size / 2),
    );

    this.mesh = new THREE.Mesh(geometry, terrainMaterial);
    this.mesh.position.set(this.key.cx * size, 0, this.key.cz * size);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
  }

  /** Frees the geometry. Materials are shared and stay alive. */
  dispose(): void {
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    // Detach first: disposing would delete the index buffer other chunks use.
    this.mesh.geometry.setIndex(null);
    this.mesh.geometry.dispose();
    this.mesh = null;
  }
}
