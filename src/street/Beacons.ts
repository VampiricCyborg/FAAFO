import * as THREE from 'three';
import { config } from '../config';
import { sampleHeight } from '../world/heightfield';
import type { Spot } from './Street';

export const SPOT_COLOURS: Record<Spot['kind'], number> = { fixer: 0x18d8ff, doctor: 0xff3048, stop: 0xffd21a };
const MAX = config.street.fixers.length + config.street.doctors.length + 1;
const matrix = new THREE.Matrix4();
const colour = new THREE.Color();

/** Columns of light over the places that matter. */
export class Beacons {
  private readonly mesh: THREE.InstancedMesh;

  constructor(scene: THREE.Scene) {
    const { reach } = config.street;
    const column = new THREE.CylinderGeometry(reach * 0.45, reach * 0.45, 1, 20, 1, true).translate(0, 0.5, 0);
    const material = new THREE.MeshBasicMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vUpward;\nvarying float vAway;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUpward = position.y;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvAway = length(mvPosition.xyz);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vUpward;\nvarying float vAway;')
        // Faint up close, or parking in one would tint the whole view.
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\ndiffuseColor.a = pow(1.0 - vUpward, 3.0) * mix(0.05, 0.5, smoothstep(14.0, 50.0, vAway));',
        );
    };
    this.mesh = new THREE.InstancedMesh(column, material, MAX);
    this.mesh.setColorAt(0, colour); // makes room for the colours before the first frame
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  show(spots: readonly Spot[]): void {
    spots.forEach((spot, i) => {
      const height = spot.kind === 'stop' ? 90 : 28;
      matrix.makeScale(1, height, 1).setPosition(spot.x, sampleHeight(spot.x, spot.z), spot.z);
      this.mesh.setMatrixAt(i, matrix);
      this.mesh.setColorAt(i, colour.set(SPOT_COLOURS[spot.kind]));
    });
    this.mesh.count = spots.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
