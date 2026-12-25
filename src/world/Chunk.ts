import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { config } from '../config';
import { terrainMaterial } from '../render/materials';
import { scatterGeometries, scatterMaterial } from '../render/scatterAssets';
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

const colliderHeights = new Float32Array((config.chunk.segments[0]! + 1) ** 2);
const colliderScale = { x: config.chunk.size, y: 1, z: config.chunk.size };

export class Chunk {
  readonly key: ChunkKey;
  readonly lod: Lod;
  mesh: THREE.Mesh | null = null;
  collider: RAPIER.Collider | null = null;
  private readonly scatter: THREE.InstancedMesh[] = [];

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
    this.mesh.receiveShadow = true;

    data.scatter.forEach((matrices, type) => {
      if (matrices.length === 0) return;
      const mesh = new THREE.InstancedMesh(scatterGeometries[type], scatterMaterial, 0);
      mesh.userData.solid = config.scatter.assets[type]!.solid;
      mesh.instanceMatrix = new THREE.InstancedBufferAttribute(matrices, 16);
      mesh.boundingSphere = geometry.boundingSphere!.clone();
      mesh.boundingSphere.radius += config.scatter.maxHeight;
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = true;
      this.scatter.push(mesh);
      this.mesh!.add(mesh);
    });
  }

  /** Thins trees and rocks with distance. Their order is random, so any prefix is even. */
  setRing(ring: number, density: number): void {
    const s = config.scatter;
    const share = (s.densityByRing[ring] ?? 0) * density;
    for (const mesh of this.scatter) {
      mesh.count = Math.ceil((mesh.instanceMatrix.count * share) - 1e-6);
      mesh.visible = mesh.count > 0;
      mesh.castShadow = ring <= s.shadowRings;
    }
  }

  /**
   * Whether a car at this world position, facing (fx, fz), overlaps a visible tree or rock.
   * `halfWidth` and `halfLength` are the car's.
   */
  hitsScatter(
    x: number, y: number, z: number, fx: number, fz: number, halfWidth: number, halfLength: number,
  ): boolean {
    const px = x - this.key.cx * config.chunk.size;
    const pz = z - this.key.cz * config.chunk.size;
    for (const mesh of this.scatter) {
      const m = mesh.instanceMatrix.array;
      const solid = mesh.userData.solid as number;
      for (let i = 0; i < mesh.count * 16; i += 16) {
        const dx = m[i + 12]! - px;
        const dz = m[i + 14]! - pz;
        const scale = m[i + 5]!;
        const radius = solid * scale;
        if (
          Math.abs(dx * fx + dz * fz) < halfLength + radius &&
          Math.abs(dx * fz - dz * fx) < halfWidth + radius &&
          y < m[i + 13]! + scale
        ) return true;
      }
    }
    return false;
  }

  /** Physics terrain with the same vertices and triangles as the mesh. */
  addCollider(world: RAPIER.World): void {
    if (this.collider || !this.mesh) return;
    const { size } = config.chunk;
    const segments = config.chunk.segments[this.lod]!;
    const row = segments + 1;
    const positions = this.mesh.geometry.getAttribute('position').array;
    // Rapier wants the matrix column by column: columns run along x, rows along z.
    for (let i = 0; i < row; i++) {
      for (let j = 0; j < row; j++) {
        colliderHeights[i * row + j] = positions[(j * row + i) * 3 + 1]!;
      }
    }
    // Heightfields are centred on their origin; chunks start at their corner.
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.heightfield(
        segments,
        segments,
        colliderHeights.subarray(0, row * row),
        colliderScale,
      )
        .setTranslation((this.key.cx + 0.5) * size, 0, (this.key.cz + 0.5) * size)
        .setFriction(config.physics.terrainFriction),
    );
  }

  removeCollider(world: RAPIER.World): void {
    if (!this.collider) return;
    world.removeCollider(this.collider, false);
    this.collider = null;
  }

  /** Remove the collider first. Shared geometry and materials stay alive. */
  dispose(): void {
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    // Detach the index first: disposing would delete the index buffer other chunks use.
    for (const mesh of this.scatter) mesh.dispose();
    this.mesh.geometry.setIndex(null);
    this.mesh.geometry.dispose();
    this.mesh = null;
  }
}
