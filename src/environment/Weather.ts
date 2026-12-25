import * as THREE from 'three';
import { config } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';

export type WeatherKind = 'clear' | 'rain' | 'snow';

const KINDS: readonly WeatherKind[] = ['clear', 'rain', 'snow'];
const MAX_PARTICLES = Math.max(...Object.values(config.quality).map((q) => q.weatherParticles));

const cameraStep = new THREE.Vector3();
const white = new THREE.Color(0xffffff);

function approach(value: number, target: number, seconds: number, dt: number): number {
  return target + (value - target) * Math.exp(-dt / seconds);
}

/** The remainder that is never negative. */
function wrap(value: number, size: number): number {
  return value - Math.floor(value / size) * size;
}

/**
 * Rain and snow, and what they leave on the ground. Reads nothing from the
 * terrain and changes nothing in it, so it cannot affect generation.
 */
export class Weather {
  kind: WeatherKind = 'clear';
  intensity = 0;
  /** How wet and how snowed over the ground is, 0..1. */
  wetness = 0;
  snowCover = 0;
  /** Follows a slow cycle fixed by the world seed instead of the player's choice. */
  automatic = false;

  private clock = 0;
  private cycleTime = 0;
  private particleLimit = MAX_PARTICLES;

  // One set of points in a box around the camera, relative to it. A particle
  // that leaves through one face comes back through the opposite one.
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly attribute = new THREE.BufferAttribute(this.positions, 3);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly points: THREE.Points;
  private readonly lastCamera = new THREE.Vector3();
  private readonly uniforms = {
    snow: { value: 0 },
    slant: { value: 0 },
    pixels: { value: 1 },
    colour: { value: new THREE.Color() },
  };

  constructor(
    scene: THREE.Scene,
    private readonly seed: number,
  ) {
    const { boxHalf, boxHalfHeight } = config.weather;
    const random = mulberry32(hashCoords(seed, 300, 0));
    for (let i = 0; i < MAX_PARTICLES * 3; i += 3) {
      this.positions[i] = (random() * 2 - 1) * boxHalf;
      this.positions[i + 1] = (random() * 2 - 1) * boxHalfHeight;
      this.positions[i + 2] = (random() * 2 - 1) * boxHalf;
    }
    this.attribute.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.attribute);
    this.points = new THREE.Points(
      this.geometry,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: `
          uniform float snow, pixels;
          varying float vFade;
          void main() {
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * view;
            gl_PointSize = min(pixels * mix(0.55, 0.075, snow) / max(0.5, -view.z), 160.0);
            vFade = smoothstep(0.6, 2.5, -view.z);
          }`,
        // Rain is a thin slanted streak inside its square, snow a soft dot.
        fragmentShader: `
          uniform float snow, slant;
          uniform vec3 colour;
          varying float vFade;
          void main() {
            vec2 p = gl_PointCoord - 0.5;
            float streak = (1.0 - smoothstep(0.012, 0.03, abs(p.x + p.y * slant))) * (1.0 - smoothstep(0.2, 0.5, abs(p.y))) * 0.42;
            float flake = (1.0 - smoothstep(0.2, 0.5, length(p))) * 0.9;
            gl_FragColor = vec4(colour, mix(streak, flake, snow) * vFade);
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

  /** The most particles this quality level draws. */
  setParticleLimit(limit: number): void {
    this.particleLimit = Math.min(MAX_PARTICLES, limit);
  }

  /** Restores a saved sky with the ground already as wet or white as it would be. */
  restore(kind: WeatherKind, intensity: number): void {
    this.kind = kind;
    this.intensity = intensity;
    this.wetness = kind === 'rain' ? intensity : 0;
    this.snowCover = kind === 'snow' ? intensity : 0;
  }

  /** Share of dry grip the tyres have now. */
  get grip(): number {
    const { clear, wet, snow } = config.vehicle.gripMultiplier;
    const damp = clear + (wet - clear) * this.wetness;
    return damp + (snow - damp) * this.snowCover;
  }

  /** The ground. `dt` is zero while the game is paused. */
  update(dt: number): void {
    const w = config.weather;
    if (this.automatic) this.followCycle(dt);
    const rain = this.kind === 'rain' ? this.intensity : 0;
    const snow = this.kind === 'snow' ? this.intensity : 0;
    this.wetness = approach(this.wetness, rain, rain > this.wetness ? w.wetSeconds : w.drySeconds, dt);
    this.snowCover = approach(this.snowCover, snow, snow > this.snowCover ? w.coverSeconds : w.meltSeconds, dt);
  }

  /** The air. Call after the camera has moved. */
  updateParticles(camera: THREE.PerspectiveCamera, viewHeight: number, sky: THREE.Color, dt: number): void {
    const w = config.weather;
    const count = Math.floor(this.particleLimit * this.intensity);
    const falling = this.kind !== 'clear' && count > 0;
    this.points.visible = falling;
    cameraStep.subVectors(camera.position, this.lastCamera);
    this.lastCamera.copy(camera.position);
    if (!falling) return;

    this.clock += dt;
    const snow = this.kind === 'snow';
    const fall = snow ? w.snowFall : w.rainFall;
    const wind = snow ? w.snowWind : w.rainWind;
    const drift = snow ? w.snowDrift : 0;
    const moveX = wind * dt - cameraStep.x;
    const moveY = -fall * dt - cameraStep.y;
    const moveZ = wind * 0.4 * dt - cameraStep.z;
    const { boxHalf: half, boxHalfHeight: halfHeight } = w;
    const p = this.positions;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const sway = drift === 0 ? 0 : Math.sin(this.clock * w.snowDriftRate + i) * drift * dt;
      p[o] = wrap(p[o]! + moveX + sway + half, half * 2) - half;
      p[o + 1] = wrap(p[o + 1]! + moveY + halfHeight, halfHeight * 2) - halfHeight;
      p[o + 2] = wrap(p[o + 2]! + moveZ + half, half * 2) - half;
    }
    this.attribute.needsUpdate = true;
    this.geometry.setDrawRange(0, count);
    this.points.position.copy(camera.position);

    const u = this.uniforms;
    u.snow.value = snow ? 1 : 0;
    u.slant.value = wind / fall;
    u.pixels.value = viewHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
    u.colour.value.copy(sky).lerp(white, snow ? 0.6 : 0.35);
  }

  /** Each stretch of time has its own weather, eased in and out through clear. */
  private followCycle(dt: number): void {
    const { cycleSeconds, changeSeconds } = config.weather;
    this.cycleTime += dt;
    const random = mulberry32(hashCoords(this.seed, 301, Math.floor(this.cycleTime / cycleSeconds)));
    const target = KINDS[Math.floor(random() * KINDS.length)]!;
    const strength = target === 'clear' ? 0 : 0.3 + random() * 0.7;
    const change = dt / changeSeconds;
    if (this.kind !== target && this.intensity > 0) {
      this.intensity = Math.max(0, this.intensity - change);
      return;
    }
    this.kind = target;
    this.intensity += Math.max(-change, Math.min(change, strength - this.intensity));
  }
}
