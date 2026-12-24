import * as THREE from 'three';
import { config } from '../config';
import { roadMaterial } from '../render/materials';
import { sampleHeight } from './heightfield';
import type { RoadData } from './Roads';

const ACROSS = 5; // vertices from one edge to the other

/** Road surfaces, cut into pieces so the ones out of view can be culled. */
export function createRoadMeshes(data: RoadData): THREE.Group {
  const group = new THREE.Group();
  const { meshStep, pieceLength, halfWidth, textureLength } = config.roads;

  for (const line of data.polylines) {
    const spline = new THREE.CatmullRomCurve3(
      Array.from({ length: line.length / 3 }, (_, i) =>
        new THREE.Vector3(line[i * 3], 0, line[i * 3 + 2]),
      ),
    );
    const segments = line.length / 3 - 1;
    const length = segments * config.roads.pointSpacing;
    const rows = Math.round(length / meshStep);
    const rowsPerPiece = Math.round(pieceLength / meshStep);
    const point = new THREE.Vector3();
    const tangent = new THREE.Vector3();

    for (let start = 0; start < rows; start += rowsPerPiece) {
      const count = Math.min(rowsPerPiece, rows - start) + 1;
      const positions = new Float32Array(count * ACROSS * 3);
      const uvs = new Float32Array(count * ACROSS * 2);
      const index: number[] = [];
      for (let j = 0; j < count; j++) {
        const t = (start + j) / rows;
        spline.getPoint(t, point);
        spline.getTangent(t, tangent);
        const flat = Math.hypot(tangent.x, tangent.z);
        for (let i = 0; i < ACROSS; i++) {
          const u = i / (ACROSS - 1);
          const offset = (u * 2 - 1) * halfWidth;
          const x = point.x + (tangent.z / flat) * offset;
          const z = point.z - (tangent.x / flat) * offset;
          const v = j * ACROSS + i;
          positions[v * 3] = x;
          // Height comes from the terrain, so the two cannot disagree.
          positions[v * 3 + 1] = sampleHeight(x, z) + config.roads.lift;
          positions[v * 3 + 2] = z;
          uvs[v * 2] = u;
          uvs[v * 2 + 1] = ((start + j) * meshStep) / textureLength;
          if (j < count - 1 && i < ACROSS - 1) {
            index.push(v, v + ACROSS, v + 1, v + 1, v + ACROSS, v + ACROSS + 1);
          }
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geometry.setIndex(index);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, roadMaterial);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  return group;
}
