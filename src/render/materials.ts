import * as THREE from 'three';
import { config } from '../config';
import { mulberry32 } from '../core/rng';

// Shared by every chunk. Never dispose these when a chunk unloads.
export const terrainMaterial = new THREE.MeshStandardMaterial({
  color: config.render.terrainColor,
  roughness: 1,
});

/** Asphalt with edge lines and a dashed centre line, drawn once at startup. */
function roadTexture(): THREE.CanvasTexture {
  const width = 256;
  const height = 512; // one textureLength of road
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#4b4b4e';
  g.fillRect(0, 0, width, height);
  const random = mulberry32(1);
  for (let i = 0; i < 9000; i++) {
    const shade = Math.floor(55 + random() * 50);
    g.fillStyle = `rgb(${shade} ${shade} ${shade + 2} / 45%)`;
    g.fillRect(random() * width, random() * height, 2, 2);
  }
  g.fillStyle = '#d8d6cc';
  g.fillRect(10, 0, 5, height);
  g.fillRect(width - 15, 0, 5, height);
  g.fillStyle = '#e0b84a';
  g.fillRect(width / 2 - 3, 0, 6, height * 0.45);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export const roadMaterial = new THREE.MeshStandardMaterial({
  map: roadTexture(),
  roughness: 0.9,
  // Wins against the terrain directly beneath it, near and far.
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -4,
});
