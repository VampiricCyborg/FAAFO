import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { config } from '../config';
import { terrainMaterial } from '../render/materials';
import { scatterGeometries, scatterMaterial } from '../render/scatterAssets';
import { chunkTriangles, type Lod, type TerrainData } from './terrainData';

export interface ChunkKey {
  cx: number;
  cz: number;
}

// Chunks of the same LOD have the same triangles, so they share an index buffer.
const sharedIndex = config.chunk.segments.map(
  (segments) => new THREE.BufferAttribute(chunkTriangles(segments, null, null).index, 1),
);

const colliderHeights = new Float32Array((config.chunk.segments[0]! + 1) ** 2);
const colliderScale = { x: config.chunk.size, y: 1, z: config.chunk.size };

export class Chunk {
  readonly key: ChunkKey;
  readonly lod: Lod;
  mesh: THREE.Mesh | null = null;
  collider: RAPIER.Collider | null = null;
  private readonly scatter: THREE.InstancedMesh[] = [];
  private solid: TerrainData['solid'] = null;
  private readonly tiles: RAPIER.Collider[] = []; // the rest, when the ground has a hole

  constructor(cx: number, cz: number, lod: Lod) {
    this.key = { cx, cz };
    this.lod = lod;
  }

  build(data: TerrainData): void {
    const { size } = config.chunk;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geometry.setAttribute('biome', new THREE.BufferAttribute(data.biome, 1));
    geometry.setIndex(data.index ? new THREE.BufferAttribute(data.index, 1) : sharedIndex[this.lod]!);
    this.solid = data.solid;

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
    if (this.solid) {
      this.addTiles(world, positions as Float32Array, this.solid);
      return;
    }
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

  /**
   * A heightfield cannot have the hole a tunnel needs, and triangles for a whole
   * chunk take too long. So only the tiles around the hole are triangles.
   */
  private addTiles(world: RAPIER.World, positions: Float32Array, solid: (Uint32Array | null)[]): void {
    const { size, solidTiles } = config.chunk;
    const chunkRow = config.chunk.segments[this.lod]! + 1;
    const cells = (chunkRow - 1) / solidTiles;
    const row = cells + 1;
    const width = size / solidTiles;
    const heights = colliderHeights.subarray(0, row * row);
    solid.forEach((triangles, t) => {
      const tx = t % solidTiles;
      const tz = Math.floor(t / solidTiles);
      const first = (tz * chunkRow + tx) * cells;
      let desc: RAPIER.ColliderDesc;
      if (triangles) {
        // Only this tile's own vertices.
        const vertices = new Float32Array(row * row * 3);
        for (let j = 0; j < row; j++) {
          const from = (first + j * chunkRow) * 3;
          vertices.set(positions.subarray(from, from + row * 3), j * row * 3);
        }
        const index = triangles.map((v) => {
          const local = v - first;
          return Math.floor(local / chunkRow) * row + (local % chunkRow);
        });
        desc = RAPIER.ColliderDesc.trimesh(vertices, index)
          .setTranslation(this.key.cx * size, 0, this.key.cz * size);
      } else {
        for (let i = 0; i < row; i++) {
          for (let j = 0; j < row; j++) heights[i * row + j] = positions[(first + j * chunkRow + i) * 3 + 1]!;
        }
        desc = RAPIER.ColliderDesc.heightfield(cells, cells, heights, { x: width, y: 1, z: width })
          .setTranslation(this.key.cx * size + (tx + 0.5) * width, 0, this.key.cz * size + (tz + 0.5) * width);
      }
      const collider = world.createCollider(desc.setFriction(config.physics.terrainFriction));
      if (this.collider) this.tiles.push(collider);
      else this.collider = collider;
    });
  }

  removeCollider(world: RAPIER.World): void {
    if (!this.collider) return;
    for (const tile of this.tiles) world.removeCollider(tile, false);
    this.tiles.length = 0;
    world.removeCollider(this.collider, false);
    this.collider = null;
  }

  /** Remove the collider first. Shared geometry and materials stay alive. */
  dispose(): void {
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    // Detach the index first: disposing would delete the index buffer other chunks use.
    for (const mesh of this.scatter) mesh.dispose();
    if (this.mesh.geometry.index === sharedIndex[this.lod]) this.mesh.geometry.setIndex(null);
    this.mesh.geometry.dispose();
    this.mesh = null;
  }
}
