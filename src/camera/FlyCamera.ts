import * as THREE from 'three';
import { config } from '../config';
import type { Input } from '../core/Input';
import { sampleHeight } from '../world/heightfield';

// Debug camera. WASD to move, Q/E for down/up, Shift to go faster, drag to look.
// F toggles autopilot: level flight at a fixed ground speed, for soak tests.
export class FlyCamera {
  private yaw = config.fly.yaw;
  private pitch = config.fly.pitch;
  private autopilot = false;
  private readonly move = new THREE.Vector3();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    canvas: HTMLCanvasElement,
  ) {
    camera.rotation.order = 'YXZ';
    camera.position.set(0, sampleHeight(0, 0) + config.fly.clearance, 0);
    canvas.addEventListener('pointerdown', (e) => canvas.setPointerCapture(e.pointerId));
    canvas.addEventListener('pointermove', (e) => {
      if (e.buttons === 0) return;
      this.yaw -= e.movementX * config.fly.lookSpeed;
      this.pitch -= e.movementY * config.fly.lookSpeed;
      this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch));
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyF' && !e.repeat) this.autopilot = !this.autopilot;
    });
  }

  update(input: Input, dt: number): void {
    const { position, rotation } = this.camera;
    rotation.set(this.pitch, this.yaw, 0);

    if (this.autopilot) {
      const dx = -Math.sin(this.yaw);
      const dz = -Math.cos(this.yaw);
      position.x += dx * config.fly.speed * dt;
      position.z += dz * config.fly.speed * dt;
      // Climb early for terrain ahead.
      const look = config.fly.lookAhead;
      const ground = Math.max(
        sampleHeight(position.x, position.z),
        sampleHeight(position.x + dx * look, position.z + dz * look),
      );
      const target = ground + config.fly.clearance;
      position.y += (target - position.y) * (1 - Math.exp(-config.fly.climbRate * dt));
      return;
    }

    this.move.set(
      Number(input.isDown('KeyD')) - Number(input.isDown('KeyA')),
      Number(input.isDown('KeyE')) - Number(input.isDown('KeyQ')),
      Number(input.isDown('KeyS')) - Number(input.isDown('KeyW')),
    );
    if (this.move.lengthSq() === 0) return;
    const boost = input.isDown('ShiftLeft') ? config.fly.boost : 1;
    this.move
      .normalize()
      .multiplyScalar(config.fly.speed * boost * dt)
      .applyEuler(rotation);
    position.add(this.move);
  }
}
