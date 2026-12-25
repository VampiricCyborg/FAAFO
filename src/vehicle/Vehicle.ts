import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { config } from '../config';
import type { VehicleInputState } from './VehicleInput';

// One rigid body on four suspension rays. Local axes: +z forward, +x left, +y up.

const GRAVITY = 9.81;

interface Wheel {
  readonly x: number;
  readonly z: number;
  readonly front: boolean;
  length: number; // suspension length now, and one step ago for interpolation
  prevLength: number;
  spin: number;
  prevSpin: number;
  // Tyre tread deflection in metres. It acts as a spring, so a parked car holds
  // still on a slope, and it relaxes as the wheel rolls, which gives slip angles.
  slipSide: number;
  slipLong: number;
}

const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
const quat = new THREE.Quaternion();
const up = new THREE.Vector3();
const chassisForward = new THREE.Vector3();
const chassisLeft = new THREE.Vector3();
const linear = new THREE.Vector3();
const angular = new THREE.Vector3();
const centre = new THREE.Vector3();
const contact = new THREE.Vector3();
const pointVelocity = new THREE.Vector3();
const normal = new THREE.Vector3();
const forward = new THREE.Vector3();
const side = new THREE.Vector3();
const force = new THREE.Vector3();
const zero = { x: 0, y: 0, z: 0 };

export class Vehicle {
  readonly position = new THREE.Vector3();
  readonly rotation = new THREE.Quaternion();
  /** Interpolated transform for rendering; the car model hangs from this. */
  readonly visual = new THREE.Group();
  readonly wheelVisuals: THREE.Object3D[] = [];
  readonly body: RAPIER.RigidBody;

  /** Share of dry grip left by the weather, set before each step. */
  surfaceGrip = 1;
  /** Multiplies the pull of the engine. */
  enginePower = 1;

  private readonly prevPosition = new THREE.Vector3();
  private readonly prevRotation = new THREE.Quaternion();
  private readonly wheels: Wheel[] = [];
  private steerAngle = 0;
  private prevSteerAngle = 0;
  private grounded = 0;
  private forwardSpeed = 0;
  private sliding = 0;
  private readonly prevVelocity = new THREE.Vector3();
  private lastImpact = 0;

  constructor(world: RAPIER.World) {
    const v = config.vehicle;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true),
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(v.halfWidth, v.halfHeight, v.halfLength)
        .setDensity(0)
        .setFriction(v.bodyFriction),
      this.body,
    );
    this.applyTuning();

    for (const front of [true, false]) {
      for (const sign of [1, -1]) {
        this.wheels.push({
          x: sign * v.wheelX,
          z: front ? v.wheelZFront : v.wheelZRear,
          front,
          length: v.suspensionLength,
          prevLength: v.suspensionLength,
          spin: 0,
          prevSpin: 0,
          slipSide: 0,
          slipLong: 0,
        });
        const pivot = new THREE.Group();
        pivot.rotation.order = 'YXZ';
        this.wheelVisuals.push(pivot);
        this.visual.add(pivot);
      }
    }
  }

  get speedKmh(): number {
    return Math.abs(this.forwardSpeed) * 3.6;
  }

  get wheelsGrounded(): number {
    return this.grounded;
  }

  /** 0..1: how many of the tyres are sliding, for sound. */
  get skid(): number {
    return this.sliding;
  }

  /** Speed gained or lost in the last physics step, in m/s: large only when the body hits something. */
  get impact(): number {
    return this.lastImpact;
  }

  /** 1 upright, 0 on its side, -1 on its roof. */
  get uprightness(): number {
    return 1 - 2 * (this.rotation.x * this.rotation.x + this.rotation.z * this.rotation.z);
  }

  /** Pushes mass into Rapier. Call after editing those values. */
  applyTuning(): void {
    const v = config.vehicle;
    const m = v.mass / 3;
    const w = v.halfWidth;
    const h = v.halfHeight;
    const l = v.halfLength;
    this.body.setAdditionalMassProperties(
      v.mass,
      { x: 0, y: v.centreOfMassY, z: 0 },
      {
        x: m * (h * h + l * l) * v.inertiaScale,
        y: m * (w * w + l * l) * v.inertiaScale,
        z: m * (w * w + h * h) * v.inertiaScale * v.rollInertiaScale,
      },
      { x: 0, y: 0, z: 0, w: 1 },
      true,
    );
  }

  step(input: VehicleInputState, world: RAPIER.World, dt: number): void {
    const v = config.vehicle;
    this.prevPosition.copy(this.position);
    this.prevRotation.copy(this.rotation);
    this.prevSteerAngle = this.steerAngle;

    this.body.translation(this.position);
    this.body.rotation(quat);
    this.body.linvel(linear);
    this.prevVelocity.copy(linear);
    this.body.angvel(angular);
    this.body.worldCom(centre);
    up.set(0, 1, 0).applyQuaternion(quat);
    chassisForward.set(0, 0, 1).applyQuaternion(quat);
    chassisLeft.set(1, 0, 0).applyQuaternion(quat);
    const speed = linear.dot(chassisForward);

    // Pedals: the brake key reverses once the car has stopped.
    const top = v.topSpeedKmh / 3.6;
    const drag = v.airDrag * speed * speed;
    let engine = 0;
    let brake = 0;
    if (input.throttle > 0) {
      if (speed < -1) brake = input.throttle;
      else engine = input.throttle * (v.engineForce * this.enginePower * this.surfaceGrip * (1 - (Math.max(0, speed) / top) ** 3) + drag);
    }
    if (input.brake > 0) {
      if (speed > 1) brake = input.brake;
      else if (input.throttle === 0) {
        engine = -input.brake * v.reverseForce * this.surfaceGrip * Math.max(0, 1 + speed / v.reverseSpeed);
      }
    }
    const coasting = input.throttle === 0 && input.brake === 0;
    // Nearly stopped with no pedals pressed: hold still, even on a slope.
    const slow = linear.lengthSq() < v.holdSpeed * v.holdSpeed;
    const parked = slow && (coasting || input.handbrake);

    // At speed, allow only as much lock as the tyres can use.
    const grip = Math.atan((v.wheelbase * v.steerGrip * this.surfaceGrip * GRAVITY) / Math.max(1, speed * speed));
    this.steerAngle = input.steer * Math.min(v.maxSteer, grip + v.steerSlip);

    // Forces, not impulses: Rapier then spreads them over its substeps exactly
    // as it does gravity, so a parked car does not creep.
    this.body.resetForces(true);
    this.body.resetTorques(true);
    force.copy(linear).multiplyScalar(-v.airDrag * linear.length());
    this.body.addForce(force, true);

    const reach = v.suspensionLength + v.wheelRadius;
    this.grounded = 0;
    let sliding = 0;
    for (const wheel of this.wheels) {
      wheel.prevLength = wheel.length;
      wheel.prevSpin = wheel.spin;

      contact
        .copy(this.position)
        .addScaledVector(chassisLeft, wheel.x)
        .addScaledVector(up, v.wheelY)
        .addScaledVector(chassisForward, wheel.z);
      ray.origin.x = contact.x;
      ray.origin.y = contact.y;
      ray.origin.z = contact.z;
      ray.dir.x = -up.x;
      ray.dir.y = -up.y;
      ray.dir.z = -up.z;
      const hit = world.castRayAndGetNormal(
        ray, reach, true, undefined, undefined, undefined, this.body,
      );
      if (!hit) {
        wheel.length = Math.min(v.suspensionLength, wheel.length + v.droopRate * dt);
        wheel.slipSide = 0;
        wheel.slipLong = 0;
        wheel.spin += (speed / v.wheelRadius) * dt;
        continue;
      }
      this.grounded++;
      wheel.length = Math.max(0, hit.timeOfImpact - v.wheelRadius);
      contact.addScaledVector(up, -hit.timeOfImpact);
      normal.set(hit.normal.x, hit.normal.y, hit.normal.z);
      // Every wheel uses the velocity from the start of the step.
      pointVelocity.subVectors(contact, centre);
      pointVelocity.crossVectors(angular, pointVelocity).add(linear);

      // Suspension: spring, damper, and a stiff stop at the end of its travel.
      const compression = reach - hit.timeOfImpact;
      const closing = -pointVelocity.dot(normal);
      const damping = closing > 0 ? v.damperBump : v.damperRebound;
      let load = v.springStiffness * compression + damping * closing;
      const bottomed = compression - v.suspensionTravel;
      if (bottomed > 0) load += v.bumpStopStiffness * bottomed;
      load = Math.max(0, Math.min(v.maxWheelLoad, load));

      // Tyre axes, in the plane of the ground.
      const steer = wheel.front ? this.steerAngle : 0;
      forward
        .copy(chassisForward)
        .multiplyScalar(Math.cos(steer))
        .addScaledVector(chassisLeft, Math.sin(steer));
      forward.addScaledVector(normal, -forward.dot(normal)).normalize();
      side.crossVectors(normal, forward);
      const vLong = pointVelocity.dot(forward);
      const vSide = pointVelocity.dot(side);
      wheel.spin += (vLong / v.wheelRadius) * dt;

      const stiffness = load * v.tyreStiffness;
      const treadDamping = (load * v.tyreDamping) / (1 + Math.abs(vLong));

      wheel.slipSide =
        (wheel.slipSide + vSide * dt) / (1 + (Math.abs(vLong) * dt) / v.tyreRelaxation);
      let forceSide = -(stiffness * wheel.slipSide + treadDamping * vSide);

      const locked = input.handbrake && !wheel.front;
      let brakeLimit = (brake * v.brakeForce * (wheel.front ? v.brakeFront : 1 - v.brakeFront)) / 2;
      if (locked) brakeLimit += v.handbrakeForce / 2;
      if (parked) brakeLimit = Infinity;
      let forceLong: number;
      if (brakeLimit > 0) {
        wheel.slipLong += vLong * dt;
        forceLong = -(stiffness * wheel.slipLong + treadDamping * vLong);
        forceLong = Math.max(-brakeLimit, Math.min(brakeLimit, forceLong));
      } else {
        wheel.slipLong = 0;
        forceLong = (engine * (wheel.front ? v.driveFront : 1 - v.driveFront)) / 2;
        if (coasting) {
          forceLong -= (v.mass / 4) * v.coastDeceleration * Math.max(-1, Math.min(1, vLong));
        }
      }

      // Friction circle: braking, driving and cornering share the same grip.
      const limit = load * v.tyreGrip * this.surfaceGrip * (locked && !slow ? v.handbrakeGrip : 1);
      const total = Math.hypot(forceLong, forceSide);
      if (total > limit) {
        if (!slow) sliding += 0.25;
        const scale = limit / total;
        forceLong *= scale;
        forceSide *= scale;
      }
      if (stiffness > 0) {
        // Tread cannot deflect further than the force it carries.
        const maxSlip = limit / stiffness;
        wheel.slipSide = Math.max(-maxSlip, Math.min(maxSlip, wheel.slipSide));
        const maxLong = Math.min(limit, brakeLimit) / stiffness;
        wheel.slipLong = Math.max(-maxLong, Math.min(maxLong, wheel.slipLong));
      }

      force.copy(normal).multiplyScalar(load);
      this.body.addForceAtPoint(force, contact, true);

      // Raise the point where tyre forces act towards the centre of mass:
      // the car leans into corners but does not trip over its own grip.
      const lever = up.dot(centre) - up.dot(contact);
      contact.addScaledVector(up, lever * (1 - v.rollInfluence));
      force.copy(forward).multiplyScalar(forceLong).addScaledVector(side, forceSide);
      this.body.addForceAtPoint(force, contact, true);
    }
    this.sliding = sliding;

    const airborne = this.grounded === 0;
    const wild = (linear.length() * 3.6 - v.airCalmKmh) / (v.airWildKmh - v.airCalmKmh);
    const calm = 1 - Math.max(0, Math.min(1, wild));
    this.body.setAngularDamping(airborne ? v.airAngularDamping * calm : v.angularDamping);
    if (airborne) {
      force.set(-up.z, 0, up.x).multiplyScalar(v.airLevelling * calm); // up x world up
      this.body.addTorque(force, true);
    }
  }

  /** Stops the car short, keeping this share of its speed. */
  loseSpeed(kept: number): void {
    this.body.linvel(linear);
    this.body.setLinvel(linear.multiplyScalar(kept), true);
  }

  /** Reads the result of the physics step. Call straight after world.step(). */
  afterStep(): void {
    this.body.translation(this.position);
    this.body.rotation(this.rotation);
    this.body.linvel(linear);
    chassisForward.set(0, 0, 1).applyQuaternion(this.rotation);
    this.forwardSpeed = linear.dot(chassisForward);
    this.lastImpact = linear.distanceTo(this.prevVelocity);
  }

  syncVisuals(alpha: number): void {
    const v = config.vehicle;
    this.visual.position.lerpVectors(this.prevPosition, this.position, alpha);
    this.visual.quaternion.slerpQuaternions(this.prevRotation, this.rotation, alpha);
    const steer = this.prevSteerAngle + (this.steerAngle - this.prevSteerAngle) * alpha;
    for (let i = 0; i < this.wheels.length; i++) {
      const wheel = this.wheels[i]!;
      const pivot = this.wheelVisuals[i]!;
      const length = wheel.prevLength + (wheel.length - wheel.prevLength) * alpha;
      pivot.position.set(wheel.x, v.wheelY - length, wheel.z);
      pivot.rotation.y = wheel.front ? steer : 0;
      pivot.rotation.x = wheel.prevSpin + (wheel.spin - wheel.prevSpin) * alpha;
    }
  }

  resetTo(position: THREE.Vector3, heading: number): void {
    quat.set(0, Math.sin(heading / 2), 0, Math.cos(heading / 2));
    this.placeAt(position, quat);
  }

  /** Puts the car somewhere at rest, with no interpolation from where it was. */
  placeAt(position: THREE.Vector3, rotation: THREE.Quaternion): void {
    this.body.setTranslation(position, true);
    this.body.setRotation(rotation, true);
    this.body.setLinvel(zero, true);
    this.body.setAngvel(zero, true);
    this.position.copy(position);
    this.rotation.copy(rotation);
    this.prevPosition.copy(position);
    this.prevRotation.copy(rotation);
    this.forwardSpeed = 0;
    for (const wheel of this.wheels) {
      wheel.slipSide = 0;
      wheel.slipLong = 0;
    }
  }
}
