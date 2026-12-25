import * as THREE from 'three';
import { config } from '../config';

// Shared by every chunk. Never dispose these when a chunk unloads.
export const terrainMaterial = new THREE.MeshStandardMaterial({
  color: config.render.terrainColor,
  roughness: 1,
});
