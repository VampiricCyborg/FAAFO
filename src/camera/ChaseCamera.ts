import * as THREE from 'three';
import { config } from '../config';
import type { Vehicle } from '../vehicle/Vehicle';
import { boreFloor, floorUnder, inTunnel, sampleHeight } from '../world/heightfield';

// Follows the car with critically damped springs, so it never overshoots.
// Drag to orbit, C for the hood view.

const forward = new THREE.Vector3();
const target = new THREE.Vector3();
const look = new THREE.Vector3();

/** Shortest signed angle, in -PI..PI. */
function wrap(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export class ChaseCamera {
  private onHood = false;
  private started = false;
  private yaw = 0;
  private yawVelocity = 0;
  private lift = 0; // height of the camera's anchor, smoothed to absorb bumps
  private liftVelocity = 0;
  private speed = 0;
  private orbitYaw = 0;
  private orbitPitch = 0;
  private sinceOrbit = Infinity;
  /** False while another camera is in control. */
  enabled = true;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    canvas: HTMLCanvasElement,
  ) {
    canvas.addEventListener('pointermove', (e) => {
      if (e.buttons === 0 || !this.enabled) return;
      this.orbitYaw = wrap(this.orbitYaw - e.movementX * config.chase.orbitSpeed);
      this.orbitPitch += e.movementY * config.chase.orbitSpeed;
      this.orbitPitch = Math.max(-0.25, Math.min(1.1, this.orbitPitch));
      this.sinceOrbit = 0;
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyC' && !e.repeat && this.enabled) this.onHood = !this.onHood;
    });
  }

  /** Jump straight to the car instead of gliding there. */
  snap(): void {
    this.started = false;
  }

  update(vehicle: Vehicle, dt: number): void {
    const c = config.chase;
    const { position, quaternion } = vehicle.visual;
    forward.set(0, 0, 1).applyQuaternion(quaternion);
    // Pointing straight up or down leaves no heading to follow.
    const heading =
      Math.hypot(forward.x, forward.z) > 0.2 ? Math.atan2(forward.x, forward.z) : this.yaw;

    if (!this.started) {
      this.started = true;
      this.yaw = heading;
      this.yawVelocity = 0;
      this.lift = position.y;
      this.liftVelocity = 0;
      this.speed = 0;
      this.orbitYaw = 0;
      this.orbitPitch = 0;
    }

    this.sinceOrbit += dt;
    if (this.sinceOrbit > c.orbitHold && vehicle.speedKmh > 5) {
      const keep = Math.exp(-dt / c.orbitReturn);
      this.orbitYaw *= keep;
      this.orbitPitch *= keep;
    }

    this.speed += (vehicle.speedKmh / 3.6 - this.speed) * (1 - Math.exp(-dt / c.fovTime));
    const fov = Math.min(c.fovMax, c.fov + this.speed * c.fovPerSpeed);
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    // Exact step of a critically damped spring: stable at any frame rate.
    let w = 1 / c.yawTime;
    let decay = Math.exp(-w * dt);
    const yawError = wrap(this.yaw - heading);
    let k = this.yawVelocity + w * yawError;
    this.yaw = heading + (yawError + k * dt) * decay;
    this.yawVelocity = (this.yawVelocity - w * k * dt) * decay;

    w = 1 / c.positionTime;
    decay = Math.exp(-w * dt);
    const liftError = this.lift - position.y;
    k = this.liftVelocity + w * liftError;
    this.lift = position.y + (liftError + k * dt) * decay;
    this.liftVelocity = (this.liftVelocity - w * k * dt) * decay;

    if (this.onHood) {
      target.set(0, c.hoodY, c.hoodZ).applyQuaternion(quaternion).add(position);
      this.camera.position.copy(target);
      look
        .set(Math.sin(this.orbitYaw), -this.orbitPitch, Math.cos(this.orbitYaw))
        .applyQuaternion(quaternion)
        .add(target);
      this.camera.up.set(0, 1, 0).applyQuaternion(quaternion);
      this.camera.lookAt(look);
      return;
    }

    const yaw = this.yaw + this.orbitYaw;
    const distance = c.distance + this.speed * c.distancePerSpeed;
    const pitch = Math.atan2(c.height, distance) + this.orbitPitch;
    target.set(
      position.x - Math.sin(yaw) * Math.cos(pitch) * distance,
      this.lift + Math.sin(pitch) * distance,
      position.z - Math.cos(yaw) * Math.cos(pitch) * distance,
    );

    if (inTunnel(position.x, position.y, position.z) || inTunnel(target.x, target.y, target.z)) this.stayInTunnel();
    // Rise over any terrain between the car and the camera.
    look.set(position.x, this.lift + c.lookHeight, position.z);
    for (let i = 1; i <= 4; i++) {
      const s = i / 4;
      const x = look.x + (target.x - look.x) * s;
      const z = look.z + (target.z - look.z) * s;
      const line = look.y + (target.y - look.y) * s;
      const floor = floorUnder(x, line, z) + c.clearance;
      if (line < floor) target.y += (floor - line) / s;
    }

    this.camera.position.copy(target);
    look.addScaledVector(forward, this.speed * c.lookAhead);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(look);
  }

  /** Moves the camera towards the car until nothing but the bore is around it. */
  private stayInTunnel(): void {
    const roof = config.roads.boreHeight - 0.9;
    let clear = 0;
    for (let i = 1; i <= 12; i++) {
      const s = i / 12;
      const x = look.x + (target.x - look.x) * s;
      const y = look.y + (target.y - look.y) * s;
      const z = look.z + (target.z - look.z) * s;
      if (Number.isNaN(boreFloor(x, z)) && sampleHeight(x, z) > y) break;
      clear = s;
    }
    target.sub(look).multiplyScalar(clear).add(look);
    const floor = boreFloor(target.x, target.z);
    if (target.y > floor + roof) target.y = floor + roof; // never true for NaN
  }
}
