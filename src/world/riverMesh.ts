import * as THREE from 'three';
import { config } from '../config';
import { ParticleBox, pixelsPerMetre } from '../environment/ParticleBox';
import { createWaterMaterial } from '../render/materials';
import { biomeWeight } from './heightfield';
import { isWaterfall, riverShape, waterDepth } from './Rivers';

// The water of every river: ribbons along the bed lines, cut into pieces that can
// be culled. Waterfalls are part of the ribbon, and the nearest ones get spray.

const r = config.rivers;
/** A waterfall's profile: share of the way along, share of the drop. It leaps clear of the rock. */
const FALL = [[r.lipStart, 0], [0.5, 0.1], [0.68, 0.45], [0.78, 1]] as const;

const white = new THREE.Color(0xffffff);

export class RiverWater {
  private readonly pieces: THREE.Mesh[] = [];
  private readonly time = { value: 0 };
  private readonly falls: number[] = []; // x, y, z at each foot
  private readonly sprays: ParticleBox[] = [];
  private readonly nearest: number[] = new Array(r.maxSprays).fill(-1);
  private readonly distances: number[] = new Array(r.maxSprays).fill(Infinity);

  constructor(scene: THREE.Scene, lines: Float32Array[]) {
    const material = createWaterMaterial(this.time);
    for (const line of lines) {
      for (let from = 0; from + 5 < line.length; from += r.pieceSegments * 3) {
        const ribbon = this.ribbon(line, from);
        if (!ribbon) continue; // a dry wash
        const mesh = new THREE.Mesh(ribbon, material);
        mesh.matrixAutoUpdate = false;
        this.pieces.push(mesh);
        scene.add(mesh);
      }
    }
    for (let i = 0; i < r.maxSprays; i++) {
      const spray = new ParticleBox(scene, r.sprayParticles, r.sprayHalf, r.sprayHalfHeight, 500 + i);
      spray.uniforms.fadeEdges.value = 1;
      spray.uniforms.size.value = r.spraySize;
      spray.uniforms.opacity.value = 0.45;
      spray.points.renderOrder = 1; // after the water, which would cover it
      this.sprays.push(spray);
    }
  }

  /** Flows, hides water lost in fog, and moves the spray to the nearest waterfalls. */
  update(
    camera: THREE.PerspectiveCamera, viewHeight: number, viewDistance: number, sky: THREE.Color, dt: number,
  ): void {
    this.time.value = (this.time.value + dt) % 1000;
    const { position } = camera;
    for (const piece of this.pieces) {
      const { center, radius } = piece.geometry.boundingSphere!;
      piece.visible = Math.hypot(center.x - position.x, center.z - position.z) - radius < viewDistance;
    }

    const { nearest, distances, falls } = this;
    nearest.fill(-1);
    distances.fill(r.sprayDistance);
    for (let f = 0; f < falls.length; f += 3) {
      const d = Math.hypot(falls[f]! - position.x, falls[f + 1]! - position.y, falls[f + 2]! - position.z);
      let slot = distances.length;
      while (slot > 0 && d < distances[slot - 1]!) slot--;
      for (let k = distances.length - 1; k > slot; k--) {
        distances[k] = distances[k - 1]!;
        nearest[k] = nearest[k - 1]!;
      }
      if (slot < distances.length) {
        distances[slot] = d;
        nearest[slot] = f;
      }
    }
    for (let i = 0; i < this.sprays.length; i++) {
      const spray = this.sprays[i]!;
      const f = nearest[i]!;
      spray.points.visible = f >= 0;
      if (f < 0) continue;
      spray.points.position.set(falls[f]!, falls[f + 1]! + r.sprayHalfHeight * 0.8, falls[f + 2]!);
      spray.uniforms.pixels.value = pixelsPerMetre(camera, viewHeight);
      spray.uniforms.colour.value.copy(sky).lerp(white, 0.6);
      spray.advance(r.sprayParticles, 0, r.sprayRise * dt, 0, dt * 1.5, this.time.value);
    }
  }

  private ribbon(line: Float32Array, from: number): THREE.BufferGeometry | null {
    const last = Math.min(line.length - 3, from + r.pieceSegments * 3);
    const positions: number[] = [];
    const uvs: number[] = [];
    const foams: number[] = [];
    const wet: boolean[] = [];
    let run = (from / 3) * r.pointSpacing; // texture length so far, so pieces join up
    let depth = 0;
    const row = (x: number, y: number, z: number, i: number, half: number, foam: number): void => {
      const a = Math.max(0, i - 3);
      const b = Math.min(line.length - 3, i + 3);
      const dx = line[b]! - line[a]!;
      const dz = line[b + 2]! - line[a + 2]!;
      const scale = half / (Math.hypot(dx, dz) || 1);
      positions.push(x + dz * scale, y, z - dx * scale, x - dz * scale, y, z + dx * scale);
      uvs.push(0.5 + half / 8, run / 8, 0.5 - half / 8, run / 8);
      foams.push(foam, foam);
      wet.push(depth > 0);
    };
    for (let i = from; i <= last; i += 3) {
      const x = line[i]!;
      const z = line[i + 2]!;
      const desert = biomeWeight(x, z);
      depth = waterDepth(desert);
      const y = line[i + 1]! + depth;
      const { bed, crest } = riverShape(desert);
      const half = bed + (crest - bed) * r.waterReach;
      row(x, y, z, i, half, 0);
      if (i === last) break;
      run += r.pointSpacing;
      if (depth <= 0 || !isWaterfall(line, i)) continue;
      const drop = line[i + 1]! - line[i + 4]!;
      const dx = line[i + 3]! - x;
      const dz = line[i + 5]! - z;
      run -= r.pointSpacing;
      for (const [along, down] of FALL) {
        row(x + dx * along, y - drop * down, z + dz * along, i, half * 0.8, down === 0 ? 0.3 : 1);
        run += drop / 3;
      }
      this.falls.push(x + dx * 0.8, y - drop, z + dz * 0.8);
      // Whole tiles, so the next piece can work out where this one ended.
      run = (i / 3 + 1) * r.pointSpacing;
    }
    const rows = positions.length / 6;
    const index: number[] = [];
    for (let k = 0; k + 1 < rows; k++) {
      if (!wet[k] && !wet[k + 1]) continue;
      const v = k * 2;
      index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    }
    if (index.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('foam', new THREE.Float32BufferAttribute(foams, 1));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}
