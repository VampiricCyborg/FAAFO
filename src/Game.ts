import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { config } from './config';
import { ChaseCamera } from './camera/ChaseCamera';
import { FlyCamera } from './camera/FlyCamera';
import { Input } from './core/Input';
import { Metrics } from './core/Metrics';
import { createRenderer, handleResize } from './render/renderer';
import { createTuningPanel } from './ui/tuning';
import { Vehicle } from './vehicle/Vehicle';
import { VehicleInput } from './vehicle/VehicleInput';
import { ChunkManager } from './world/ChunkManager';
import { initHeightfield, sampleHeight, slopeAt } from './world/heightfield';

const scratch = new THREE.Vector3();

export class Game {
  readonly vehicle: Vehicle;
  readonly chunks: ChunkManager;
  readonly metrics = new Metrics();

  private readonly input = new Input();
  private readonly vehicleInput = new VehicleInput();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(
    config.camera.fov,
    1,
    config.camera.near,
    config.camera.far,
  );
  private readonly chaseCamera: ChaseCamera;
  private readonly flyCamera: FlyCamera;
  private flying = false;

  private readonly world = new RAPIER.World({ x: 0, y: config.physics.gravity, z: 0 });
  private readonly colliderLines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x00ff66 }),
  );

  private lastTime = -1; // -1: no previous frame to measure from
  private accumulator = 0;

  constructor(canvas: HTMLCanvasElement) {
    initHeightfield(config.world.seed);
    this.world.timestep = config.loop.fixedDt;
    this.renderer = createRenderer(canvas);
    handleResize(this.renderer, this.camera);

    const sun = new THREE.DirectionalLight(0xffffff, config.render.sunIntensity);
    sun.position.set(2, 2, 1);
    this.scene.add(sun, new THREE.AmbientLight(0xffffff, config.render.fillIntensity));

    this.chunks = new ChunkManager(this.scene, this.world, config.world.seed, this.metrics);
    this.vehicle = new Vehicle(this.world);
    this.addPlaceholderCar();
    this.spawn();
    this.chaseCamera = new ChaseCamera(this.camera, canvas);
    this.flyCamera = new FlyCamera(this.camera, canvas);
    createTuningPanel(() => this.vehicle.applyTuning());

    this.colliderLines.visible = false;
    this.colliderLines.frustumCulled = false;
    this.scene.add(this.colliderLines);

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.code === 'KeyR') this.recover();
      if (e.code === 'KeyG') this.toggleFlying();
      if (e.code === 'F6') {
        e.preventDefault();
        this.colliderLines.visible = !this.colliderLines.visible;
      }
    });
    // The time spent hidden is not a frame.
    document.addEventListener('visibilitychange', () => {
      this.lastTime = -1;
    });
  }

  start(): void {
    this.renderer.setAnimationLoop(this.frame);
  }

  private readonly frame = (now: number): void => {
    this.metrics.beginFrame();
    const interval = this.lastTime < 0 ? 0 : (now - this.lastTime) / 1000;
    this.lastTime = now;
    const delta = Math.min(interval, config.loop.maxFrameDelta);

    // Physics waits until there is terrain to stand on.
    const { fixedDt } = config.loop;
    if (this.chunks.hasGround(this.vehicle.position.x, this.vehicle.position.z)) {
      this.accumulator += delta;
    } else {
      this.accumulator = 0;
    }
    while (this.accumulator >= fixedDt) {
      this.step(fixedDt);
      this.accumulator -= fixedDt;
    }

    this.chunks.update(this.flying ? this.camera.position : this.vehicle.position, delta);
    this.vehicle.syncVisuals(this.accumulator / fixedDt);
    if (this.flying) this.flyCamera.update(this.input, delta);
    else this.chaseCamera.update(this.vehicle, delta);
    if (this.colliderLines.visible) this.updateColliderLines();

    this.renderer.render(this.scene, this.camera);

    this.metrics.count('km/h', Math.round(this.vehicle.speedKmh));
    this.metrics.count('draw calls', this.renderer.info.render.calls);
    this.metrics.count('triangles', this.renderer.info.render.triangles);
    this.metrics.count('geometries', this.renderer.info.memory.geometries);
    this.metrics.endFrame();
    this.metrics.render();
  };

  private step(dt: number): void {
    if (this.flying) this.vehicleInput.release();
    else this.vehicleInput.update(this.input, dt);
    this.vehicle.step(this.vehicleInput.state, this.world, dt);
    const start = performance.now();
    this.world.step();
    this.metrics.mark('rapier step', performance.now() - start);
    this.vehicle.afterStep();
  }

  /** Starts on the flattest ground near the origin. */
  private spawn(): void {
    let best = Infinity;
    let bestX = 0;
    let bestZ = 0;
    for (let x = -400; x <= 400; x += 25) {
      for (let z = -400; z <= 400; z += 25) {
        const slope =
          slopeAt(x, z) + slopeAt(x + 6, z) + slopeAt(x - 6, z) + slopeAt(x, z + 6) + slopeAt(x, z - 6);
        if (slope >= best) continue;
        best = slope;
        bestX = x;
        bestZ = z;
      }
    }
    scratch.set(bestX, sampleHeight(bestX, bestZ) + config.vehicle.spawnHeight, bestZ);
    this.vehicle.resetTo(scratch, 0);
  }

  /** Puts the car back on its wheels where it is. */
  private recover(): void {
    const { position, rotation } = this.vehicle;
    scratch.set(0, 0, 1).applyQuaternion(rotation);
    const heading = Math.atan2(scratch.x, scratch.z);
    scratch.set(
      position.x,
      sampleHeight(position.x, position.z) + config.vehicle.spawnHeight,
      position.z,
    );
    this.vehicle.resetTo(scratch, heading);
    this.chaseCamera.snap();
  }

  private toggleFlying(): void {
    this.flying = !this.flying;
    this.chaseCamera.enabled = !this.flying;
    this.flyCamera.enabled = this.flying;
    this.chaseCamera.snap();
  }

  private updateColliderLines(): void {
    const { vertices } = this.world.debugRender();
    this.colliderLines.geometry.dispose();
    this.colliderLines.geometry = new THREE.BufferGeometry();
    this.colliderLines.geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  }

  /** A box and four cylinders, until the car model arrives in task 2.6. */
  private addPlaceholderCar(): void {
    const v = config.vehicle;
    const paint = new THREE.MeshStandardMaterial({ color: 0xc8452d, roughness: 0.5 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.9 });
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(v.halfWidth * 2, v.halfHeight * 2, v.halfLength * 2),
      paint,
    );
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 1.8), rubber);
    cabin.position.set(0, v.halfHeight + 0.25, -0.2);
    this.vehicle.visual.add(body, cabin);
    const tyre = new THREE.CylinderGeometry(v.wheelRadius, v.wheelRadius, 0.25, 12);
    tyre.rotateZ(Math.PI / 2);
    for (const pivot of this.vehicle.wheelVisuals) pivot.add(new THREE.Mesh(tyre, rubber));
    this.scene.add(this.vehicle.visual);
  }
}
