import * as THREE from 'three';
import { config } from '../config';
import { roadMaterial, tunnelRoadMaterial } from '../render/materials';
import { roadHeight } from './heightfield';
import type { RoadData } from './Roads';

const ACROSS = 5; // vertices from one edge to the other

function isClosed(line: Float32Array): boolean {
  const last = line.length - 3;
  return line[0] === line[last] && line[2] === line[last + 2];
}

/** The centre line in plan, evenly spaced: a share of it is the same share of the road's length. */
export function roadSpline(line: Float32Array): THREE.CatmullRomCurve3 {
  // A loop repeats its first point at the end; a closed spline must not.
  const closed = isClosed(line);
  const points = Array.from(
    { length: line.length / 3 - (closed ? 1 : 0) },
    (_, i) => new THREE.Vector3(line[i * 3], 0, line[i * 3 + 2]),
  );
  return new THREE.CatmullRomCurve3(points, closed);
}

/** Road surfaces, cut into pieces so the ones out of view can be culled. */
export function createRoadMeshes(data: RoadData): THREE.Group {
  const group = new THREE.Group();
  const { meshStep, pieceLength, halfWidth, textureLength } = config.roads;

  data.polylines.forEach((line, l) => {
    const tunnels = data.spans[l]!.filter((span) => span.kind === 'tunnel');
    const segments = line.length / 3 - 1;
    const closed = isClosed(line);
    const spline = roadSpline(line);
    const length = segments * config.roads.pointSpacing;
    const rows = Math.round(length / meshStep);
    const repeats = Math.round(length / textureLength); // whole, so a loop's dashes meet
    const rowsPerPiece = Math.round(pieceLength / meshStep);
    const point = new THREE.Vector3();
    const tangent = new THREE.Vector3();

    for (let start = 0; start < rows; start += rowsPerPiece) {
      const count = Math.min(rowsPerPiece, rows - start) + 1;
      const positions = new Float32Array(count * ACROSS * 3);
      const uvs = new Float32Array(count * ACROSS * 2);
      const index: number[] = [];
      const indexInTunnel: number[] = [];
      for (let j = 0; j < count; j++) {
        // A loop's last row must be exactly its first.
        const t = closed && start + j === rows ? 0 : (start + j) / rows;
        const triangles = tunnels.some((span) => t >= span.startT && t < span.endT) ? indexInTunnel : index;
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
          // The height the terrain is flattened to, so the two cannot disagree.
          positions[v * 3 + 1] = roadHeight(x, z) + config.roads.lift;
          positions[v * 3 + 2] = z;
          uvs[v * 2] = u;
          uvs[v * 2 + 1] = ((start + j) / rows) * repeats;
          if (j < count - 1 && i < ACROSS - 1) {
            triangles.push(v, v + ACROSS, v + 1, v + 1, v + ACROSS, v + ACROSS + 1);
          }
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geometry.setIndex([...index, ...indexInTunnel]);
      geometry.computeVertexNormals();
      let material: THREE.Material | THREE.Material[] = roadMaterial;
      if (indexInTunnel.length > 0) {
        geometry.addGroup(0, index.length, 0);
        geometry.addGroup(index.length, indexInTunnel.length, 1);
        material = [roadMaterial, tunnelRoadMaterial];
      }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  });
  return group;
}
