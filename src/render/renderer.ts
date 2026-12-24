import * as THREE from 'three';
import { config } from '../config';

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance', // only a hint; Windows may still pick the integrated GPU
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = config.render.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

/** Keeps the canvas matched to the window. Call the result once to apply. */
export function handleResize(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  maxPixelRatio: () => number,
): () => void {
  const resize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    if (width === 0 || height === 0) return; // minimised
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxPixelRatio()));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  return resize;
}
