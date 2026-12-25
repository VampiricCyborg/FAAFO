import * as THREE from 'three';
import { config } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';
import { ParticleBox, pixelsPerMetre } from './ParticleBox';

export type WeatherKind = 'clear' | 'rain' | 'snow';

const KINDS: readonly WeatherKind[] = ['clear', 'rain', 'snow'];
const MAX_PARTICLES = Math.max(...Object.values(config.quality).map((q) => q.weatherParticles));

const cameraStep = new THREE.Vector3();
const white = new THREE.Color(0xffffff);

function approach(value: number, target: number, seconds: number, dt: number): number {
  return target + (value - target) * Math.exp(-dt / seconds);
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

  // A box around the camera, relative to it.
  private readonly box: ParticleBox;
  private readonly lastCamera = new THREE.Vector3();
  sheltered = false; // in a tunnel, where nothing falls

  constructor(
    scene: THREE.Scene,
    private readonly seed: number,
  ) {
    const { boxHalf, boxHalfHeight } = config.weather;
    this.box = new ParticleBox(scene, MAX_PARTICLES, boxHalf, boxHalfHeight, hashCoords(seed, 300, 0));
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
    const falling = this.kind !== 'clear' && count > 0 && !this.sheltered;
    this.box.points.visible = falling;
    cameraStep.subVectors(camera.position, this.lastCamera);
    this.lastCamera.copy(camera.position);
    if (!falling) return;

    this.clock += dt;
    const snow = this.kind === 'snow';
    const fall = snow ? w.snowFall : w.rainFall;
    const wind = snow ? w.snowWind : w.rainWind;
    this.box.advance(
      count,
      wind * dt - cameraStep.x,
      -fall * dt - cameraStep.y,
      wind * 0.4 * dt - cameraStep.z,
      snow ? w.snowDrift * dt : 0,
      this.clock * w.snowDriftRate,
    );
    this.box.points.position.copy(camera.position);

    const u = this.box.uniforms;
    u.streak.value = snow ? 0 : 1;
    u.slant.value = wind / fall;
    u.size.value = snow ? w.snowSize : w.rainLength;
    u.opacity.value = snow ? 0.9 : 0.42;
    u.pixels.value = pixelsPerMetre(camera, viewHeight);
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
