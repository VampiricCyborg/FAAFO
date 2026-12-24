import * as THREE from 'three';
import { config } from './config';
import { FlyCamera } from './camera/FlyCamera';
import { Input } from './core/Input';
import { Metrics } from './core/Metrics';
import { createRenderer, handleResize } from './render/renderer';
import { Chunk } from './world/Chunk';
import { initHeightfield } from './world/heightfield';
import { buildTerrainData } from './world/terrainData';

export class Game {
  private readonly input = new Input();
  private readonly metrics = new Metrics();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(
    config.camera.fov,
    1,
    config.camera.near,
    config.camera.far,
  );
  private readonly flyCamera: FlyCamera;

  private lastTime = -1; // -1: no previous frame to measure from
  private accumulator = 0;

  constructor(canvas: HTMLCanvasElement) {
    initHeightfield(config.world.seed);
    this.renderer = createRenderer(canvas);
    handleResize(this.renderer, this.camera);
    this.flyCamera = new FlyCamera(this.camera, canvas);

    const sun = new THREE.DirectionalLight(0xffffff, config.render.sunIntensity);
    sun.position.set(2, 2, 1);
    this.scene.add(sun, new THREE.AmbientLight(0xffffff, config.render.fillIntensity));

    for (let cx = -3; cx < 3; cx++) {
      for (let cz = -5; cz < 1; cz++) {
        const chunk = new Chunk(cx, cz, 0);
        const start = performance.now();
        const data = buildTerrainData(cx, cz);
        const built = performance.now();
        chunk.build(data);
        this.scene.add(chunk.mesh!);
        this.metrics.mark('worker gen', built - start);
        this.metrics.mark('integration', performance.now() - built);
      }
    }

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

    const { fixedDt } = config.loop;
    this.accumulator += delta;
    while (this.accumulator >= fixedDt) {
      this.step(fixedDt);
      this.accumulator -= fixedDt;
    }

    this.flyCamera.update(this.input, delta);
    this.renderer.render(this.scene, this.camera);

    this.metrics.count('draw calls', this.renderer.info.render.calls);
    this.metrics.count('triangles', this.renderer.info.render.triangles);
    this.metrics.count('geometries', this.renderer.info.memory.geometries);
    this.metrics.endFrame();
    this.metrics.render();
  };

  // Physics arrives in task 2.1.
  private step(_dt: number): void {}
}
