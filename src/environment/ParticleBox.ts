import * as THREE from 'three';
import { mulberry32 } from '../core/rng';

/**
 * A fixed set of points in a box. A point that leaves through one face comes
 * back through the opposite one, so nothing is ever created or destroyed and
 * the whole box is one draw call.
 */
export class ParticleBox {
  readonly points: THREE.Points;
  readonly uniforms = {
    streak: { value: 0 }, // 1 draws thin slanted lines, 0 round dots
    slant: { value: 0 },
    size: { value: 0.1 }, // metres
    opacity: { value: 1 },
    pixels: { value: 1 }, // of a metre, one metre away
    fadeEdges: { value: 0 }, // 1 thins points out towards the sides and top
    box: { value: new THREE.Vector2() },
    colour: { value: new THREE.Color() },
  };
  private readonly positions: Float32Array;
  private readonly attribute: THREE.BufferAttribute;
  private readonly geometry = new THREE.BufferGeometry();

  constructor(
    scene: THREE.Scene,
    private readonly capacity: number,
    private readonly half: number,
    private readonly halfHeight: number,
    seed: number,
  ) {
    this.positions = new Float32Array(capacity * 3);
    const random = mulberry32(seed);
    for (let i = 0; i < capacity * 3; i += 3) {
      this.positions[i] = (random() * 2 - 1) * half;
      this.positions[i + 1] = (random() * 2 - 1) * halfHeight;
      this.positions[i + 2] = (random() * 2 - 1) * half;
    }
    this.attribute = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.attribute);
    this.uniforms.box.value.set(half, halfHeight);
    this.points = new THREE.Points(
      this.geometry,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: `
          uniform float size, pixels, fadeEdges;
          uniform vec2 box;
          varying float vFade;
          void main() {
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * view;
            gl_PointSize = min(pixels * size / max(0.5, -view.z), 160.0);
            float edge = max(length(position.xz) / box.x, position.y / box.y * 0.5 + 0.5);
            vFade = smoothstep(0.6, 2.5, -view.z) * mix(1.0, 1.0 - smoothstep(0.3, 1.0, edge), fadeEdges);
          }`,
        fragmentShader: `
          uniform float streak, slant, opacity;
          uniform vec3 colour;
          varying float vFade;
          void main() {
            vec2 p = gl_PointCoord - 0.5;
            float line = (1.0 - smoothstep(0.012, 0.03, abs(p.x + p.y * slant))) * (1.0 - smoothstep(0.2, 0.5, abs(p.y)));
            float dot = 1.0 - smoothstep(0.2, 0.5, length(p));
            gl_FragColor = vec4(colour, mix(dot, line, streak) * vFade * opacity);
            if (gl_FragColor.a < 0.01) discard;
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }

  /** Moves the first `count` points and draws only those. `sway` is a sideways drift, in metres this frame. */
  advance(count: number, moveX: number, moveY: number, moveZ: number, sway: number, phase: number): void {
    const { positions: p, half, halfHeight } = this;
    const shown = Math.min(this.capacity, count);
    for (let i = 0; i < shown; i++) {
      const o = i * 3;
      const drift = sway === 0 ? 0 : Math.sin(phase + i) * sway;
      p[o] = wrap(p[o]! + moveX + drift + half, half * 2) - half;
      p[o + 1] = wrap(p[o + 1]! + moveY + halfHeight, halfHeight * 2) - halfHeight;
      p[o + 2] = wrap(p[o + 2]! + moveZ + half, half * 2) - half;
    }
    this.attribute.needsUpdate = true;
    this.geometry.setDrawRange(0, shown);
  }
}

/** The remainder that is never negative. */
function wrap(value: number, size: number): number {
  return value - Math.floor(value / size) * size;
}

/** Pixels that one metre covers, one metre from the camera. */
export function pixelsPerMetre(camera: THREE.PerspectiveCamera, viewHeight: number): number {
  return viewHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
}
