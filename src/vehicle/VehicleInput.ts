import { config } from '../config';
import type { Input } from '../core/Input';

export interface VehicleInputState {
  throttle: number; // 0..1
  brake: number; // 0..1; reverses once stopped
  steer: number; // -1 (right) .. 1 (left)
  handbrake: boolean;
}

function approach(value: number, target: number, maxChange: number): number {
  return value + Math.max(-maxChange, Math.min(maxChange, target - value));
}

/** Turns on/off keys into smooth pedals and steering. */
export class VehicleInput {
  readonly state: VehicleInputState = { throttle: 0, brake: 0, steer: 0, handbrake: false };

  update(input: Input, dt: number): void {
    const v = config.vehicle;
    const s = this.state;
    const pedal = v.pedalRate * dt;
    s.throttle = approach(s.throttle, input.isDown('KeyW') || input.isDown('ArrowUp') ? 1 : 0, pedal);
    s.brake = approach(s.brake, input.isDown('KeyS') || input.isDown('ArrowDown') ? 1 : 0, pedal);
    const left = input.isDown('KeyA') || input.isDown('ArrowLeft') ? 1 : 0;
    const right = input.isDown('KeyD') || input.isDown('ArrowRight') ? 1 : 0;
    const target = left - right;
    // Faster when returning to centre or changing direction than when turning in.
    const rate = target === 0 || target * s.steer < 0 ? v.steerReturnRate : v.steerRate;
    s.steer = approach(s.steer, target, rate * dt);
    s.handbrake = input.isDown('Space');
  }

  release(): void {
    this.state.throttle = 0;
    this.state.brake = 0;
    this.state.steer = 0;
    this.state.handbrake = false;
  }
}
