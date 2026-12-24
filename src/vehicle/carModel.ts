import type * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { config } from '../config';
import type { Vehicle } from './Vehicle';

// Same order as Vehicle's wheels.
const WHEELS = ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'];

/** Hangs the SUV from Kenney's Car Kit (CC0) on the physics body. */
export async function loadCarModel(vehicle: Vehicle): Promise<void> {
  const m = config.carModel;
  const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}assets/car/car.glb`);
  const part = (name: string): THREE.Object3D => {
    const object = gltf.scene.getObjectByName(name);
    if (!object) throw new Error(`car.glb has no part named ${name}`);
    return object;
  };

  gltf.scene.traverse((object) => {
    object.castShadow = true;
    object.receiveShadow = true;
  });

  const body = part('body');
  body.scale.setScalar(m.scale);
  body.position.multiplyScalar(m.scale);
  body.position.y -= m.bodyHeight;
  body.position.z -= m.centreZ * m.scale;
  vehicle.visual.add(body);

  WHEELS.forEach((name, i) => {
    const wheel = part(name);
    wheel.scale.setScalar(m.scale);
    // The wheel's own origin is at its inner face; the pivot is at its middle.
    wheel.position.set((i % 2 === 0 ? -1 : 1) * m.wheelInset * m.scale, 0, 0);
    vehicle.wheelVisuals[i]!.add(wheel);
  });
}
