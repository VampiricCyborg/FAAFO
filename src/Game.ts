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
import { initHeightfield, sampleHeight } from './world/heightfield';
import { createRoadMeshes } from './world/roadMesh';
import { generateRoads } from './world/roadNetwork';
import type { RoadData } from './world/Roads';

const scratch = new THREE.Vector3();

export class Game {
  readonly vehicle: Vehicle;
  readonly chunks: ChunkManager;
  readonly metrics = new Metrics();
  readonly roads: RoadData;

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
    const { seed } = config.world;
    initHeightfield(seed);
    this.roads = generateRoads(seed);
    initHeightfield(seed, this.roads);
    this.world.timestep = config.loop.fixedDt;
    this.renderer = createRenderer(canvas);
    handleResize(this.renderer, this.camera);

    const sun = new THREE.DirectionalLight(0xffffff, config.render.sunIntensity);
    sun.position.set(2, 2, 1);
    this.scene.add(sun, new THREE.AmbientLight(0xffffff, config.render.fillIntensity));

    this.chunks = new ChunkManager(this.scene, this.world, this.metrics, seed, this.roads);
    this.scene.add(createRoadMeshes(this.roads));
    this.vehicle = new Vehicle(this.world);
    this.scene.add(this.vehicle.visual);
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

  /** Starts on the loop road, facing along it. */
  private spawn(): void {
    const line = this.roads.polylines[0]!;
    const [x, y, z, nextX, , nextZ] = line as unknown as number[];
    scratch.set(x!, y! + config.vehicle.spawnHeight, z!);
    this.vehicle.resetTo(scratch, Math.atan2(nextX! - x!, nextZ! - z!));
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
}
