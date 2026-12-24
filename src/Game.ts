import * as THREE from 'three';
import { config } from './config';
import { Input } from './core/Input';
import { createRenderer, handleResize } from './render/renderer';

export class Game {
  private readonly input = new Input();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(
    config.camera.fov,
    1,
    config.camera.near,
    config.camera.far,
  );

  private readonly cube: THREE.Mesh;
  private prevAngle = 0;
  private angle = 0;

  private lastTime = -1; // -1: no previous frame to measure from
  private accumulator = 0;

  // Console frame report, until the metrics HUD arrives in task 1.6.
  private frames = 0;
  private steps = 0;
  private intervalSum = 0;
  private intervalMax = 0;
  private cpuSum = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = createRenderer(canvas);
    handleResize(this.renderer, this.camera);

    this.cube = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: config.cube.color }),
    );
    const sun = new THREE.DirectionalLight(0xffffff, config.cube.sunIntensity);
    sun.position.set(2, 3, 1.5);
    this.scene.add(this.cube, sun, new THREE.AmbientLight(0xffffff, config.cube.fillIntensity));
    this.camera.position.set(0, 1.2, 3);
    this.camera.lookAt(0, 0, 0);

    // The time spent hidden is not a frame.
    document.addEventListener('visibilitychange', () => {
      this.lastTime = -1;
    });
  }

  start(): void {
    this.renderer.setAnimationLoop(this.frame);
  }

  private readonly frame = (now: number): void => {
    const cpuStart = performance.now();
    const interval = this.lastTime < 0 ? 0 : (now - this.lastTime) / 1000;
    this.lastTime = now;

    const { fixedDt, maxFrameDelta } = config.loop;
    this.accumulator += Math.min(interval, maxFrameDelta);
    while (this.accumulator >= fixedDt) {
      this.step(fixedDt);
      this.accumulator -= fixedDt;
      this.steps++;
    }

    this.syncVisuals(this.accumulator / fixedDt);
    this.renderer.render(this.scene, this.camera);

    if (interval > 0) this.report(interval, performance.now() - cpuStart);
  };

  private step(dt: number): void {
    this.prevAngle = this.angle;
    const direction = this.input.isDown('ArrowLeft') ? -1 : 1;
    this.angle += direction * config.cube.spin * dt;
  }

  private syncVisuals(alpha: number): void {
    this.cube.rotation.y = this.prevAngle + (this.angle - this.prevAngle) * alpha;
  }

  private report(interval: number, cpuMs: number): void {
    this.frames++;
    this.intervalSum += interval;
    this.intervalMax = Math.max(this.intervalMax, interval);
    this.cpuSum += cpuMs;
    if (this.intervalSum < config.loop.reportInterval) return;

    console.info(
      `frame mean ${((this.intervalSum / this.frames) * 1000).toFixed(2)}ms` +
        ` max ${(this.intervalMax * 1000).toFixed(2)}ms` +
        ` | cpu mean ${(this.cpuSum / this.frames).toFixed(2)}ms` +
        ` | physics ${(this.steps / this.intervalSum).toFixed(1)} steps/s`,
    );
    this.frames = 0;
    this.steps = 0;
    this.intervalSum = 0;
    this.intervalMax = 0;
    this.cpuSum = 0;
  }
}
