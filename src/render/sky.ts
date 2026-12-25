import * as THREE from 'three';
import { config, DESERT_CONFIG as desert, MOUNTAIN_CONFIG as mountain } from '../config';

// Sky dome, sun, fill light and fog, all driven by one time of day in 0..1:
// 0 is midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset.

interface Look {
  elevation: number; // sine of the sun's height
  zenith: THREE.Color;
  horizon: THREE.Color; // also the fog colour, so distant terrain melts into it
  sun: THREE.Color;
  sunIntensity: number;
  fillIntensity: number;
}

const looks: Look[] = config.sky.looks.map((look) => ({
  ...look,
  zenith: new THREE.Color(look.zenith),
  horizon: new THREE.Color(look.horizon),
  sun: new THREE.Color(look.sun),
}));

const tints = [mountain, desert].map((biome) => ({
  fog: new THREE.Color(biome.fogTint),
  sky: new THREE.Color(biome.skyTint),
  sun: new THREE.Color(biome.sunTint),
}));
const tint = new THREE.Color();
const smog = new THREE.Color(config.city.smog);
const haze = new THREE.Color(config.city.haze);
const white = new THREE.Color(0xffffff);

const lightRight = new THREE.Vector3();
const lightUp = new THREE.Vector3();
const focus = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

export class Sky {
  readonly sun = new THREE.DirectionalLight();
  private readonly fill = new THREE.HemisphereLight();
  private readonly fog = new THREE.FogExp2(0, 0.002);
  private clearDensity = 0.002;
  private time = config.sky.startTime;
  private biome = 0; // 0 mountains, 1 desert
  private city = 0; // 0 in the country, 1 in the city
  private readonly direction = new THREE.Vector3(); // towards the sun
  private readonly lightDirection = new THREE.Vector3(); // never below the horizon
  private readonly dome: THREE.Mesh;
  private readonly uniforms = {
    zenith: { value: new THREE.Color() },
    horizon: { value: new THREE.Color() },
    glow: { value: new THREE.Color() },
    sunDirection: { value: this.direction },
    night: { value: 0 },
  };

  constructor(scene: THREE.Scene) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 24),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        vertexShader: `
          varying vec3 vDirection;
          void main() {
            vDirection = position;
            gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 zenith, horizon, glow, sunDirection;
          uniform float night;
          varying vec3 vDirection;
          float hash(vec3 p) {
            p = fract(p * 0.3183099 + 0.1);
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
          }
          void main() {
            vec3 d = normalize(vDirection);
            vec3 colour = mix(horizon, zenith, smoothstep(0.02, 0.55, d.y));
            float facing = max(dot(d, sunDirection), 0.0);
            colour += glow * (pow(facing, 8.0) * 0.18 + pow(facing, 90.0) * 0.45);
            colour += glow * smoothstep(0.9994, 0.9997, facing) * 12.0;
            vec3 cell = floor(d * 220.0);
            float star = step(0.9985, hash(cell)) * smoothstep(0.5, 0.1, length(fract(d * 220.0) - 0.5));
            colour += star * night * smoothstep(0.05, 0.3, d.y);
            gl_FragColor = vec4(colour, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.dome.renderOrder = -1;
    this.dome.frustumCulled = false;

    const { shadowHalf } = config.sky;
    this.sun.shadow.camera.left = -shadowHalf;
    this.sun.shadow.camera.right = shadowHalf;
    this.sun.shadow.camera.top = shadowHalf;
    this.sun.shadow.camera.bottom = -shadowHalf;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = config.sky.shadowDistance * 2;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;

    scene.fog = this.fog;
    scene.add(this.dome, this.sun, this.sun.target, this.fill);
  }

  /** Fog thick enough that terrain fades out before it ends. */
  setViewDistance(metres: number): void {
    this.clearDensity = config.sky.fogReach / metres;
  }

  /** Bad weather thickens the fog. Both are 0..1. */
  setWeather(wetness: number, snowCover: number): void {
    const { wetFog, snowFog } = config.weather;
    const dust = mountain.fogDensity + (desert.fogDensity - mountain.fogDensity) * this.biome;
    const smoke = 1 + (config.city.fogDensity - 1) * this.city;
    this.fog.density = this.clearDensity * dust * smoke * (1 + wetness * wetFog + snowCover * snowFog);
  }

  get horizon(): THREE.Color {
    return this.fog.color;
  }

  /** 0 by day, 1 at night. */
  get night(): number {
    return this.uniforms.night.value;
  }

  /** Zero turns shadows off. */
  setShadowMapSize(size: number): void {
    this.sun.castShadow = size > 0;
    if (size === 0 || size === this.sun.shadow.mapSize.x) return;
    this.sun.shadow.mapSize.setScalar(size);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
  }

  /** Colours for the land the camera is over: 0 mountains, 1 desert, and how much of it is city. */
  setPlace(biome: number, city: number): void {
    if (biome === this.biome && city === this.city) return;
    this.biome = biome;
    this.city = city;
    this.setTime(this.time);
  }

  setTime(time: number): void {
    this.time = time;
    const angle = (time - 0.25) * Math.PI * 2;
    const { sunTilt, minLightElevation } = config.sky;
    this.direction.set(Math.cos(angle), Math.sin(angle), sunTilt).normalize();
    this.lightDirection.copy(this.direction);
    if (this.direction.y < config.sky.moonElevation) {
      this.lightDirection.set(-this.direction.x, -this.direction.y, this.direction.z);
    }
    this.lightDirection.y = Math.max(minLightElevation, this.lightDirection.y);
    this.lightDirection.normalize();

    const elevation = this.direction.y;
    let i = 0;
    while (i < looks.length - 2 && elevation > looks[i + 1]!.elevation) i++;
    const a = looks[i]!;
    const b = looks[i + 1]!;
    const t = THREE.MathUtils.smoothstep(elevation, a.elevation, b.elevation);

    this.uniforms.zenith.value.lerpColors(a.zenith, b.zenith, t);
    this.uniforms.horizon.value.lerpColors(a.horizon, b.horizon, t);
    this.sun.color.lerpColors(a.sun, b.sun, t);
    const [from, to] = [tints[0]!, tints[1]!];
    this.uniforms.zenith.value.multiply(tint.lerpColors(from.sky, to.sky, this.biome));
    this.uniforms.horizon.value.multiply(tint.lerpColors(from.fog, to.fog, this.biome));
    this.sun.color.multiply(tint.lerpColors(from.sun, to.sun, this.biome));
    this.sun.intensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
    // The city's smog dims the day, and its lights colour the night.
    const night = 1 - THREE.MathUtils.smoothstep(elevation, -0.1, 0.12);
    tint.lerpColors(white, smog, this.city * (1 - night));
    this.uniforms.zenith.value.multiply(tint).lerp(haze, this.city * night * 0.45);
    this.uniforms.horizon.value.multiply(tint).lerp(haze, this.city * night * 0.8);
    this.sun.intensity *= 1 + (config.city.sunShare - 1) * this.city;
    this.uniforms.glow.value.copy(this.sun.color).multiplyScalar(THREE.MathUtils.smoothstep(elevation, -0.14, -0.02));
    this.uniforms.night.value = 1 - THREE.MathUtils.smoothstep(elevation, -0.25, -0.02);
    this.fog.color.copy(this.uniforms.horizon.value);
    this.fill.color.copy(this.uniforms.zenith.value).lerp(this.uniforms.horizon.value, 0.5);
    this.fill.groundColor.copy(this.uniforms.horizon.value).multiplyScalar(0.45);
    this.fill.intensity = a.fillIntensity + (b.fillIntensity - a.fillIntensity) * t;
    this.fill.intensity *= 1 + this.city * (config.city.dayFill + (config.city.nightFill - config.city.dayFill) * night);
    this.fill.color.lerp(white, this.city * 0.35);
  }

  /** Keeps the shadow box on the player, moving in whole texels to stop shimmer. */
  follow(target: THREE.Vector3): void {
    const { shadowHalf, shadowDistance } = config.sky;
    const texel = (shadowHalf * 2) / this.sun.shadow.mapSize.x;
    lightRight.crossVectors(Y, this.lightDirection).normalize();
    lightUp.crossVectors(this.lightDirection, lightRight);
    const right = Math.round(target.dot(lightRight) / texel) * texel;
    const up = Math.round(target.dot(lightUp) / texel) * texel;
    focus
      .copy(this.lightDirection)
      .multiplyScalar(target.dot(this.lightDirection))
      .addScaledVector(lightRight, right)
      .addScaledVector(lightUp, up);
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.lightDirection, shadowDistance);
  }
}
