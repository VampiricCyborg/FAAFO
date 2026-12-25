import * as THREE from 'three';
import { config } from '../config';
import { mulberry32 } from '../core/rng';

// Shared by every chunk. Never dispose these when a chunk unloads.

const textures = new Map<string, THREE.Texture>();

/** Must finish before the first frame, or the terrain renders black. */
export async function loadTerrainTextures(): Promise<void> {
  const loader = new THREE.TextureLoader();
  await Promise.all(
    ['grass', 'rock', 'snow', 'grass_normal', 'rock_normal'].map(async (name) => {
      const texture = await loader.loadAsync(
        `${import.meta.env.BASE_URL}assets/terrain/${name}.jpg`,
      );
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = config.terrainMaterial.anisotropy;
      if (!name.endsWith('_normal')) texture.colorSpace = THREE.SRGBColorSpace;
      textures.set(name, texture);
    }),
  );
}

/** Grass, rock and snow, blended by slope and altitude in the fragment shader. */
export const terrainMaterial = new THREE.MeshStandardMaterial({ roughness: 1 });
const defines: Record<string, string> = { DETAIL: '' };
terrainMaterial.defines = defines;

/** Wetness and snow cover, 0..1, shared with every terrain chunk. */
export const groundWeather = { wetness: { value: 0 }, snowCover: { value: 0 } };

/** Bump maps and extra rock samples, off on low quality. */
export function setTerrainDetail(on: boolean): void {
  if (on === 'DETAIL' in defines) return;
  if (on) defines.DETAIL = '';
  else delete defines.DETAIL;
  terrainMaterial.needsUpdate = true;
}

terrainMaterial.onBeforeCompile = (shader) => {
  const m = config.terrainMaterial;
  Object.assign(shader.uniforms, groundWeather, {
    wetTint: { value: new THREE.Color(config.weather.wetTint) },
    wetRoughness: { value: config.weather.wetRoughness },
    snowLineDrop: { value: config.weather.snowLineDrop },
    grassMap: { value: textures.get('grass') },
    rockMap: { value: textures.get('rock') },
    snowMap: { value: textures.get('snow') },
    grassNormal: { value: textures.get('grass_normal') },
    rockNormal: { value: textures.get('rock_normal') },
    grassTint: { value: new THREE.Color(m.grassTint) },
    dryTint: { value: new THREE.Color(m.dryTint) },
    rockTint: { value: new THREE.Color(m.rockTint) },
    snowTint: { value: new THREE.Color(m.snowTint) },
    sandTint: { value: new THREE.Color(m.sandTint) },
    sandDarkTint: { value: new THREE.Color(m.sandDarkTint) },
    redRockTint: { value: new THREE.Color(m.redRockTint) },
    desertSnowLine: { value: m.desertSnowLine },
    rippleScale: { value: (Math.PI * 2) / m.rippleLength },
    snowLine: { value: new THREE.Vector2(m.snowLow, m.snowHigh) },
    rockSlope: { value: new THREE.Vector2(Math.cos(m.rockSlopeHigh), Math.cos(m.rockSlopeLow)) },
    tiling: { value: new THREE.Vector3(1 / m.grassSize, 1 / m.rockSize, 1 / m.snowSize) },
  });
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float biome;\nvarying float vBiome;\nvarying vec3 vWorld;\nvarying vec3 vUp;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
      vUp = normal;
      vBiome = biome;`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vWorld;
      varying vec3 vUp;
      varying float vBiome;
      uniform vec3 sandTint, sandDarkTint, redRockTint;
      uniform float desertSnowLine, rippleScale;
      uniform sampler2D grassMap, rockMap, snowMap, grassNormal, rockNormal;
      uniform vec3 grassTint, dryTint, rockTint, snowTint, tiling;
      uniform vec2 snowLine, rockSlope;
      uniform vec3 wetTint;
      uniform float wetness, snowCover, wetRoughness, snowLineDrop;
      // Rock is projected along three axes, so cliffs do not stretch it.
      vec3 triplanarWeights(vec3 n) {
        vec3 w = pow(abs(n), vec3(5.0));
        return w / (w.x + w.y + w.z);
      }
      vec3 rockAt(vec3 p, vec3 w) {
        return texture2D(rockMap, p.zy).rgb * w.x
          + texture2D(rockMap, p.xz).rgb * w.y
          + texture2D(rockMap, p.xy).rgb * w.z;
      }`,
    )
    .replace(
      '#include <map_fragment>',
      `vec3 upN = normalize(vUp);
      vec3 axes = triplanarWeights(upN);
      vec2 gUv = vWorld.xz * tiling.x;
      vec3 rPos = vWorld * tiling.y;
      // A second, larger sample of each texture hides its repetition.
      vec3 grassFine = texture2D(grassMap, gUv).rgb;
      vec3 grassFar = texture2D(grassMap, gUv.yx * 0.137 + 0.37).rgb;
      vec3 rockTex = rockAt(rPos, axes);
      #ifdef DETAIL
      // Far cliffs show many repeats at once: fade to a much larger scale.
      float far = smoothstep(60.0, 260.0, length(vViewPosition));
      rockTex = mix(rockTex, rockAt(rPos.zxy * 0.173 + 0.31, axes.zxy), 0.25 + 0.6 * far);
      #endif
      float broad = grassFar.g * 2.0;
      float patches = texture2D(snowMap, vWorld.xz * 0.0021).g;

      vec3 grass = grassFine * (0.45 + broad) * mix(grassTint, dryTint, smoothstep(0.35, 0.75, broad));
      vec3 rock = rockTex * (0.6 + broad * 0.7) * rockTint;
      vec3 grain = texture2D(snowMap, vWorld.xz * tiling.z).rgb;
      vec3 snow = grain * snowTint;

      // Desert takes over in ragged patches rather than as an even fade.
      float desert = smoothstep(0.0, 1.0, vBiome * 1.5 - 0.25 + (broad - 0.5) * 0.5 * (1.0 - abs(vBiome * 2.0 - 1.0)));
      vec3 sand = grain * (0.72 + broad * 0.45) * mix(sandTint, sandDarkTint, smoothstep(0.45, 0.8, patches));
      grass = mix(grass, sand, desert);
      // Red rock lies in level layers.
      float layer = sin(vWorld.y * 0.9 + broad * 2.0) * 0.5 + sin(vWorld.y * 0.31 + 1.3) * 0.5;
      rock = mix(rock, rockTex * (0.75 + broad * 0.5) * redRockTint * (1.0 + layer * 0.2), desert);

      float detail = (grassFine.g - 0.25) * 0.25 + (patches - 0.6) * 0.1;
      float rockiness = 1.0 - smoothstep(rockSlope.x, rockSlope.y, upN.y + detail);
      float snowiness = smoothstep(snowLine.x, snowLine.y, vWorld.y - desert * desertSnowLine + detail * 120.0 + snowCover * snowLineDrop)
        * smoothstep(0.55, 0.8, upN.y);
      vec3 bare = mix(grass, rock, rockiness) * mix(vec3(1.0), wetTint, wetness);
      diffuseColor.rgb = mix(bare, snow, snowiness);`,
    )
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, wetRoughness, wetness * (1.0 - snowiness));`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#ifdef DETAIL
      vec3 gn = texture2D(grassNormal, gUv).xyz * 2.0 - 1.0;
      vec3 rx = texture2D(rockNormal, rPos.zy).xyz * 2.0 - 1.0;
      vec3 ry = texture2D(rockNormal, rPos.xz).xyz * 2.0 - 1.0;
      vec3 rz = texture2D(rockNormal, rPos.xy).xyz * 2.0 - 1.0;
      vec3 rockBump = vec3(0.0, rx.y, rx.x) * axes.x
        + vec3(ry.x, 0.0, ry.y) * axes.y
        + vec3(rz.x, rz.y, 0.0) * axes.z;
      // Wind ripples in the sand, gone before they are too fine to draw.
      float phase = (vWorld.x * 0.8 + vWorld.z * 0.6 + broad * 1.6) * rippleScale;
      float ripple = cos(phase) * 0.16 * (1.0 - smoothstep(15.0, 55.0, length(vViewPosition)));
      vec3 loose = mix(vec3(gn.x, 0.0, gn.y) * 0.6, vec3(gn.x * 0.15 + ripple * 0.8, 0.0, gn.y * 0.15 + ripple * 0.6), desert);
      vec3 bump = mix(loose, rockBump * 1.1, rockiness) * (1.0 - snowiness * 0.8);
      normal = normalize((viewMatrix * vec4(normalize(upN + bump), 0.0)).xyz);
      #endif`,
    );
};

/** Ripples that tile: a sum of waves with whole numbers of crests across the texture. */
function rippleNormals(): THREE.DataTexture {
  const size = 128;
  const random = mulberry32(2);
  const waves = Array.from({ length: 14 }, () => {
    const angle = random() * Math.PI * 2;
    const count = 2 + random() * 9;
    return { x: Math.round(Math.cos(angle) * count), y: Math.round(Math.sin(angle) * count), phase: random() * 6.28 };
  });
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let dx = 0;
      let dy = 0;
      for (const w of waves) {
        const slope = Math.cos(((i * w.x + j * w.y) / size) * Math.PI * 2 + w.phase) * 0.055;
        dx += slope * w.x;
        dy += slope * w.y;
      }
      const scale = 127 / Math.hypot(dx, dy, 1);
      data.set([128 - dx * scale, 128 - dy * scale, 128 + scale, 255], (j * size + i) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** One material for all rivers. The texture runs along the stream, so scrolling it flows downhill. */
export function createWaterMaterial(time: { value: number }): THREE.Material {
  const material = new THREE.MeshStandardMaterial({
    color: 0x2c6478,
    roughness: 0.18,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    normalMap: rippleNormals(),
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float foam;\nvarying float vFoam;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFoam = foam;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float time;\nvarying float vFoam;')
      .replace(
        '#include <normal_fragment_maps>',
        `float rush = mix(0.35, 1.4, vFoam);
        vec3 ripple = texture2D(normalMap, vNormalMapUv - vec2(0.0, time * rush)).xyz
          + texture2D(normalMap, vNormalMapUv * 2.3 - vec2(time * 0.04, time * rush * 1.7)).xyz - 1.0;
        normal = normalize(tbn * vec3(ripple.xy * 0.3, 1.0));
        float edge = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
        #ifdef USE_FOG
        diffuseColor.rgb = mix(diffuseColor.rgb, fogColor, edge * 0.6);
        #endif
        float froth = vFoam * (0.55 + 0.45 * smoothstep(-0.25, 0.35, ripple.x + ripple.y));
        diffuseColor = mix(diffuseColor, vec4(0.92, 0.96, 1.0, 0.95), froth);`,
      )
      .replace('#include <fog_pars_fragment>', '')
      .replace('uniform float time;', '#include <fog_pars_fragment>\nuniform float time;');
  };
  return material;
}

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

/** Bridges and tunnel entrances. */
export const concreteMaterial = new THREE.MeshStandardMaterial({
  color: 0xa7a59d,
  roughness: 0.95,
  side: THREE.DoubleSide,
  shadowSide: THREE.FrontSide, // the far side of each box, or lit faces would shade themselves
  flatShading: true,
  vertexColors: true,
});

/** Inside tunnels. The light is painted on, so the sun does not shine through the hill. */
export const tunnelMaterial = new THREE.MeshBasicMaterial({
  color: 0xb3ab99,
  side: THREE.DoubleSide,
  vertexColors: true,
});

export const roadMaterial = new THREE.MeshStandardMaterial({
  map: roadTexture(),
  roughness: 0.9,
  // Wins against the terrain directly beneath it, near and far.
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -4,
});

/** The road inside tunnels. */
export const tunnelRoadMaterial = new THREE.MeshBasicMaterial({
  map: roadMaterial.map,
  color: 0xc4bfb2,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -4,
});
