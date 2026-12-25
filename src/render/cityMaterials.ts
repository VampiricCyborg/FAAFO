import * as THREE from 'three';
import { config } from '../config';
import { groundWeather } from './materials';

// Surfaces of the city. Windows, streets and puddles are drawn in the shaders, so
// a whole city is a handful of draw calls. Nothing here is a light: neon glows by
// itself, and a painted map of the glow lights up the streets and lower walls.

const c = config.city;

/** Shared by every city surface: how bright the lights are, and where they fall. */
export const cityLight = {
  neon: { value: 1 },
  glowMap: { value: null as THREE.Texture | null },
  /** World x, z of the glow map's corner, then 1 / its width. */
  glowArea: { value: new THREE.Vector3() },
};

const HASH = `
  float hash21(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }`;

const GLOW = `
  uniform float neon;
  uniform sampler2D glowMap;
  uniform vec3 glowArea;
  vec3 glowAt(vec2 p) { return texture2D(glowMap, (p - glowArea.xy) * glowArea.z).rgb; }`;

/** The skyline shows through more fog than the land does. */
const cityFog = THREE.ShaderChunk.fog_fragment.replaceAll('fogDensity', `(fogDensity * ${c.fogShare.toFixed(2)})`);

/** For boxes one metre wide, scaled per instance. The `look` of each: style and a random number. */
export const buildingMaterial = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.15 });
buildingMaterial.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, cityLight);
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
      attribute vec2 look;
      varying vec2 vLook;
      varying vec3 vBox, vSize, vFace, vAt;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vLook = look;
      vSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vBox = position * vSize;
      vFace = normal;
      vAt = (instanceMatrix * vec4(position, 1.0)).xyz;`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec2 vLook;
      varying vec3 vBox, vSize, vFace, vAt;
      ${HASH}
      ${GLOW}
      vec3 cityEmission = vec3(0.0);`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      bool wallX = abs(vFace.x) > 0.5;
      float isWall = step(abs(vFace.y), 0.5);
      vec2 wall = vec2(wallX ? vBox.z : vBox.x, vBox.y);
      float halfWidth = (wallX ? vSize.z : vSize.x) * 0.5;
      float corporate = step(1.5, vLook.x);
      float slum = 1.0 - step(0.5, vLook.x);
      vec2 pane = corporate > 0.5 ? vec2(1.9, 3.8) : slum > 0.5 ? vec2(2.7, 4.2) : vec2(3.1, 3.3);
      vec2 g = wall / pane;
      vec2 id = floor(g) + floor(vLook.y * 997.0) + (wallX ? 57.0 : 0.0);
      vec2 f = abs(fract(g) - 0.5);
      vec2 blur = max(fwidth(g), 1e-4);
      vec2 opening = corporate > 0.5 ? vec2(0.46, 0.36) : slum > 0.5 ? vec2(0.27, 0.17) : vec2(0.3, 0.24);
      vec2 inside = clamp((opening - f) / blur + 0.5, 0.0, 1.0);
      // Too small to draw one by one: fade to their average.
      float far = smoothstep(0.35, 1.1, max(blur.x, blur.y));
      float window = mix(inside.x * inside.y, opening.x * opening.y * 4.0, far) * isWall;
      float share = corporate > 0.5 ? 0.34 : slum > 0.5 ? 0.4 : 0.32;
      float roll = hash21(id);
      float lit = mix(step(1.0 - share, roll), share, far);
      vec3 warm = vec3(1.0, 0.62, 0.28);
      vec3 cold = vec3(0.35, 0.8, 1.0);
      float tone = hash21(id + 31.0);
      vec3 lamp = mix(corporate > 0.5 ? mix(cold, vec3(0.8, 0.9, 1.0), tone) : tone < 0.72 ? warm : cold,
        tone > 0.93 ? vec3(1.0, 0.2, 0.7) : warm, corporate > 0.5 ? step(0.93, tone) : step(0.93, tone));

      // Grime runs down the walls; storeys show as faint seams.
      float grime = hash21(vec2(floor(wall.x * 1.7), floor(vLook.y * 91.0)));
      float seams = smoothstep(0.0, 0.05, abs(fract(g.y) - 0.02));
      diffuseColor.rgb *= mix(1.0, (0.62 + 0.38 * grime) * mix(1.0, seams, 0.35 * (1.0 - far)), isWall);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02, 0.028, 0.04), window * 0.9);
      // A ceiling light, blinds drawn part of the way, and something dark standing in the room.
      vec2 room = (fract(g) - 0.5) / opening * 0.5 + 0.5;
      float blind = step(room.y, 1.0 - 0.7 * hash21(id + 13.0) * step(0.55, hash21(id + 17.0)));
      float slats = 0.55 + 0.45 * step(0.5, fract(room.y * 9.0));
      float shape_ = step(abs(room.x - hash21(id + 23.0)), 0.13) * step(room.y, 0.3 + 0.4 * hash21(id + 29.0));
      float inner = (0.35 + 0.75 * smoothstep(0.1, 1.0, room.y)) * mix(slats * 0.35, 1.0, blind) * (1.0 - 0.75 * shape_);
      inner = mix(inner, 0.62, far);
      cityEmission += lamp * lamp * window * lit * inner * (0.3 + 0.7 * hash21(id + 7.0)) * neon * 1.15;

      // Light strips up the corners of corporate towers.
      vec3 strip = 0.5 + 0.5 * cos(6.283 * (vLook.y + vec3(0.0, 0.33, 0.67)));
      float corner = halfWidth - abs(wall.x);
      float line = clamp((0.28 - corner) / max(fwidth(wall.x), 0.02) + 0.5, 0.0, 1.0);
      cityEmission += strip * line * corporate * isWall * step(0.35, vLook.y) * neon * 1.6;

      // What the street throws up onto the lowest floors.
      cityEmission += glowAt(vAt.xz + vFace.xz * 3.0) * exp(-max(vBox.y, 0.0) / 11.0) * 0.3 * neon * isWall;`,
    )
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.18, window);')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += cityEmission;')
    .replace('#include <fog_fragment>', cityFog);
};

/** Streets, pavements and yards, all from the position. Always damp. */
export const streetMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  roughness: 0.8,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -2,
});
streetMaterial.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, cityLight, { wetness: groundWeather.wetness, snowCover: groundWeather.snowCover });
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vAt;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = (modelMatrix * vec4(position, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vAt;
      uniform float wetness, snowCover;
      ${HASH}
      ${GLOW}
      float noise2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + 1.0), f.x), f.y);
      }
      float puddle;
      float band(float d, float half_, float w) { return clamp((half_ - abs(d)) / w + 0.5, 0.0, 1.0); }`,
    )
    .replace(
      '#include <map_fragment>',
      `const float PITCH = ${c.pitch.toFixed(1)};
      const float ROAD = ${c.streetHalf.toFixed(1)};
      const float WALK = ${(c.streetHalf + c.walk).toFixed(1)};
      vec2 p = vAt.xz - vec2(${c.x.toFixed(1)}, ${c.z.toFixed(1)}) + ${((c.blocks * c.pitch) / 2).toFixed(1)};
      vec2 street = p - PITCH * clamp(floor(p / PITCH + 0.5), 0.0, ${c.blocks.toFixed(1)}); // offset from the nearest streets
      vec2 px = max(fwidth(p), 1e-3);
      vec2 away = abs(street);
      float nearest = min(away.x, away.y);
      float road = clamp((ROAD - nearest) / max(px.x, px.y) + 0.5, 0.0, 1.0);
      float walk = clamp((WALK - nearest) / max(px.x, px.y) + 0.5, 0.0, 1.0);
      float grit = noise2(vAt.xz * 9.0) * 0.5 + noise2(vAt.xz * 1.3) * 0.5;
      vec3 asphalt = vec3(0.1, 0.103, 0.115) * (0.7 + grit * 0.7);
      vec2 slab = abs(fract(p / 2.0) - 0.5);
      float joints = 1.0 - 0.45 * step(0.485, max(slab.x, slab.y)) * (1.0 - smoothstep(0.02, 0.2, max(px.x, px.y)));
      vec3 paving = vec3(0.23, 0.225, 0.235) * (0.6 + grit * 0.7) * joints;
      vec3 yard = vec3(0.14, 0.135, 0.135) * (0.5 + grit);
      vec3 ground = mix(mix(yard, paving, walk), asphalt, road);
      // Markings stop short of the junctions, where stripes for walking cross.
      bool alongZ = away.x < away.y;
      float across = alongZ ? street.x : street.y;
      float ahead = alongZ ? away.y : away.x; // metres to the crossing street
      float run = alongZ ? p.y : p.x;
      float w = alongZ ? px.x : px.y;
      float open = step(ROAD + 6.0, ahead);
      float paint = band(across, 0.09, w) * step(0.45, fract(run / 7.0)) * open;
      paint += band(abs(across) - ROAD + 0.5, 0.07, w) * step(ROAD, ahead);
      paint += step(ROAD + 1.5, ahead) * step(ahead, ROAD + 4.5) * step(0.5, fract(across / 1.3)) * step(abs(across), ROAD - 0.9);
      ground = mix(ground, vec3(0.42, 0.4, 0.34), clamp(paint, 0.0, 1.0) * road * (0.35 + grit * 0.6));
      float kerb = band(nearest - ROAD, 0.13, max(px.x, px.y));
      ground = mix(ground, vec3(0.2), kerb * 0.6);

      puddle = smoothstep(0.42 - wetness * 0.2, 0.62, noise2(vAt.xz * 0.21) * 0.65 + noise2(vAt.xz * 0.9) * 0.35);
      ground *= mix(0.95, 0.5, puddle);
      ground = mix(ground, vec3(0.75, 0.78, 0.82), snowCover * 0.7 * (1.0 - road * 0.6));
      diffuseColor.rgb = ground;`,
    )
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.62, 0.12, puddle * (1.0 - snowCover));')
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      // Neon in the wet: the glow beyond this point, smeared towards the eye.
      vec2 view = vAt.xz - cameraPosition.xz;
      vec2 dir = view / max(length(view), 0.01);
      float reach = clamp(length(view) * 0.35, 1.5, 14.0);
      vec2 ripple = (vec2(noise2(vAt.xz * 2.3), noise2(vAt.zx * 2.3)) - 0.5) * 1.6;
      vec3 streak = vec3(0.0);
      for (int i = 1; i <= 4; i++) streak += glowAt(vAt.xz + dir * reach * float(i) * 0.5 + ripple);
      vec3 here = glowAt(vAt.xz);
      streak -= 0.75 * min(streak.r, min(streak.g, streak.b)); // or many colours together turn white
      totalEmissiveRadiance += (here * here * 0.3 + streak * streak * 0.32 * mix(0.15, 1.0, puddle)) * neon * (1.0 - snowCover * 0.6);`,
    );
};

/** Shapes with a colour and a glow at every vertex. */
export const propMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
propMaterial.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, cityLight);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float neon;\nvarying float vGlow;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vGlow * neon;')
    .replace('#include <fog_fragment>', cityFog);
};

/** Neon signs: quads that each show one cell of the lettering. */
export function createSignMaterial(): THREE.Material {
  const material = new THREE.MeshBasicMaterial({ map: lettering(), side: THREE.DoubleSide });
  const rows = Math.ceil(c.signs.length / 2);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, cityLight);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float cell;\nvarying vec2 vCell;\nvarying vec2 vLocal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLocal = uv;
        vCell = vec2(mod(cell, 2.0), ${(rows - 1).toFixed(1)} - floor(cell / 2.0));`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float neon;\nvarying vec2 vCell;\nvarying vec2 vLocal;')
      .replace(
        '#include <map_fragment>',
        `vec2 at = vec2(gl_FrontFacing ? vLocal.x : 1.0 - vLocal.x, vLocal.y);
        vec4 ink = texture2D(map, (vCell + at) / vec2(2.0, ${rows.toFixed(1)}));`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // White-hot tubes in a coloured haze on a dark board.
        vec3 tube = diffuseColor.rgb;
        diffuseColor.rgb = tube * 0.05 + (tube * ink.g * 1.1 + mix(tube, vec3(1.0), 0.55) * ink.r * 1.7) * mix(0.55, 1.0, neon);`,
      )
      .replace('#include <fog_fragment>', cityFog);
  };
  return material;
}

/** Every sign's text, two across. Red holds the letters, green the haze around them. */
function lettering(): THREE.CanvasTexture {
  const rows = Math.ceil(c.signs.length / 2);
  const [width, height] = [768, 192];
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * rows;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.globalCompositeOperation = 'lighter';
  c.signs.forEach((text, i) => {
    const x = (i % 2) * width;
    const y = Math.floor(i / 2) * height;
    let size = 118;
    do g.font = `800 ${size}px "Arial Narrow", Impact, system-ui, sans-serif`;
    while (g.measureText(text).width > width - 90 && (size -= 4) > 20);
    g.save();
    g.beginPath();
    g.rect(x, y, width, height);
    g.clip();
    g.shadowColor = '#0f0';
    g.shadowBlur = 34;
    g.fillStyle = '#0a0';
    g.fillText(text, x + width / 2, y + height / 2 + 4);
    g.shadowBlur = 0;
    g.fillStyle = '#f00';
    g.fillText(text, x + width / 2, y + height / 2 + 4);
    g.lineWidth = 7;
    g.strokeStyle = i % 3 === 0 ? '#c60' : '#030';
    g.strokeRect(x + 14, y + 14, width - 28, height - 28);
    g.restore();
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  return texture;
}
