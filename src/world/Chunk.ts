import * as THREE from 'three';
import { config } from '../config';
import { terrainMaterial } from '../render/materials';
import { borderVertex, type Lod, type TerrainData } from './terrainData';

export interface ChunkKey {
  cx: number;
  cz: number;
}

/** Triangles for the grid and its skirt, which hangs from the border facing out. */
function chunkIndex(segments: number): THREE.BufferAttribute {
  const row = segments + 1;
  const index = new Uint16Array(segments * segments * 6 + segments * 4 * 6);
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
  for (let k = 0; k < row * 4; k++) {
    if (k % row === segments) continue; // corner: the next side starts here
    const a = borderVertex(segments, k);
    const b = borderVertex(segments, k + 1);
    const below = row * row + k;
    index[o++] = a;
    index[o++] = b;
    index[o++] = below;
    index[o++] = b;
    index[o++] = below + 1;
    index[o++] = below;
  }
  return new THREE.BufferAttribute(index, 1);
}

// Chunks of the same LOD have the same triangles, so they share an index buffer.
const sharedIndex = config.chunk.segments.map(chunkIndex);

export class Chunk {
  readonly key: ChunkKey;
  readonly lod: Lod;
  mesh: THREE.Mesh | null = null;

  constructor(cx: number, cz: number, lod: Lod) {
    this.key = { cx, cz };
    this.lod = lod;
  }

  build(data: TerrainData): void {
    const { size } = config.chunk;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geometry.setIndex(sharedIndex[this.lod]!);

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
