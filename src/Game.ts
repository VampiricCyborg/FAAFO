import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { config, TERRAIN_VERSION } from './config';
import { ChaseCamera } from './camera/ChaseCamera';
import { FlyCamera } from './camera/FlyCamera';
import { Weather } from './environment/Weather';
import { Input } from './core/Input';
import { Metrics } from './core/Metrics';
import { CarAudio } from './audio/CarAudio';
import { groundWeather, setTerrainDetail } from './render/materials';
import { createRenderer, handleResize } from './render/renderer';
import { Sky } from './render/sky';
import { load, save, terrainChanged, type Quality } from './save/save';
import { Hud } from './ui/hud';
import { MapTiles } from './ui/mapTiles';
import { Minimap } from './ui/minimap';
import { createTuningPanel } from './ui/tuning';
import { WorldMap } from './ui/worldMap';
import { Vehicle } from './vehicle/Vehicle';
import { VehicleInput } from './vehicle/VehicleInput';
import { ChunkManager } from './world/ChunkManager';
import { City } from './world/City';
import { cityWeight, nearestStreetPoint } from './world/cityLayout';
import { biomeWeight, floorUnder, inTunnel, initHeightfield } from './world/heightfield';
import { RoadStructures } from './world/roadStructures';
import { RiverWater } from './world/riverMesh';
import { createRoadMeshes } from './world/roadMesh';
import { generateRoads } from './world/roadNetwork';
import { nearestRoadPoint, type RoadData } from './world/Roads';
import { Beacons } from './street/Beacons';
import { Street } from './street/Street';
import { StreetHud } from './ui/streetHud';

const scratch = new THREE.Vector3();

export class Game {
  readonly vehicle: Vehicle;
  readonly chunks: ChunkManager;
  readonly metrics = new Metrics();
  readonly roads: RoadData;
  readonly sky: Sky;
  readonly weather: Weather;
  private readonly rivers: RiverWater;
  private readonly structures: RoadStructures;
  private readonly city: City;
  readonly street: Street;
  private readonly beacons: Beacons;
  private readonly streetHud: StreetHud;
  private shownStreet = -1;
  private knock = 0; // the hardest since the last frame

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

  private readonly audio = new CarAudio();
  private readonly hud: Hud;
  private readonly minimap: Minimap;
  private readonly worldMap: WorldMap;
  private readonly applySize: () => void;
  private quality: Quality = config.session.defaultQuality;
  private volume = 0;
  private timeOfDay = config.sky.startTime;
  private biome = 0; // what the sky shows: 0 mountains, 1 desert
  private smog = 0; // and how much of the city's air
  private inCity = false;
  private playing = false; // false on the title screen and while paused
  private started = false; // nothing worth saving before the first drive
  private sinceSave = 0;
  private wasted = false;
  private roofTime = 0;
  private repositioned = false; // the save was from other terrain

  private lastTime = -1; // -1: no previous frame to measure from
  private accumulator = 0;

  constructor(canvas: HTMLCanvasElement) {
    const { seed } = config.world;
    initHeightfield(seed);
    this.roads = generateRoads(seed);
    initHeightfield(seed, this.roads);
    this.world.timestep = config.loop.fixedDt;
    this.renderer = createRenderer(canvas);
    this.applySize = handleResize(
      this.renderer,
      this.camera,
      () => config.quality[this.quality].maxPixelRatio,
    );

    this.sky = new Sky(this.scene);
    this.weather = new Weather(this.scene, seed);

    this.chunks = new ChunkManager(this.scene, this.world, this.metrics, seed, this.roads);
    this.scene.add(createRoadMeshes(this.roads));
    this.structures = new RoadStructures(this.scene, this.roads);
    this.rivers = new RiverWater(this.scene, this.roads.rivers);
    this.city = new City(this.scene, this.world, seed);
    this.street = new Street(seed, this.roads, (text) => this.hud.showNotice(text));
    this.beacons = new Beacons(this.scene);
    this.streetHud = new StreetHud(this.street);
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
      if (e.repeat || !this.playing) return;
      if (this.wasted && e.code !== 'KeyT') return;
      if (e.code === 'KeyR') this.recover();
      if (e.code === 'KeyT') this.returnToRoad();
      if (e.code === 'KeyM') this.openMap();
      if (e.code === 'KeyG') this.toggleFlying();
      if (e.code === 'KeyE') this.street.accept();
      if (/^Digit[1-9]$/.test(e.code)) this.street.buy(Number(e.code.slice(5)) - 1);
      if (e.code === 'F6') {
        e.preventDefault();
        this.colliderLines.visible = !this.colliderLines.visible;
      }
    });
    // The time spent hidden is not a frame.
    document.addEventListener('visibilitychange', () => {
      this.lastTime = -1;
      if (document.hidden) this.saveNow();
    });
    window.addEventListener('pagehide', () => this.saveNow());

    const tiles = new MapTiles(seed, this.roads);
    this.minimap = new Minimap(this.roads, tiles);
    this.worldMap = new WorldMap(this.roads, tiles, (x, z) => this.travelTo(x, z), (on) => this.hud.setCreative(on));
    this.hud = new Hud({
      onNew: () => {
        this.spawn();
        this.setTime(config.sky.startTime);
        this.play();
      },
      onContinue: () => {
        this.play();
        if (this.repositioned) this.hud.showNotice('Terrain changed, car repositioned');
        this.repositioned = false;
      },
      onPause: (paused) => {
        this.playing = !paused;
        this.saveNow();
      },
      onTime: (time) => this.setTime(time),
      onQuality: (quality) => this.setQuality(quality),
      onVolume: (volume) => {
        this.volume = volume;
        this.audio.setVolume(volume);
      },
      onWeather: (kind, intensity) => {
        this.weather.kind = kind;
        this.weather.intensity = intensity;
      },
      onCreative: (on) => {
        if (on) this.setWasted(false);
      },
    });

    // A save from another world cannot be continued in this one.
    const saved = load();
    const usable = saved !== null && saved.seed === seed;
    if (usable) {
      if (terrainChanged(saved)) {
        this.respawn(saved.car.p[0], saved.car.p[2]);
        this.repositioned = true;
      } else {
        this.vehicle.placeAt(scratch.fromArray(saved.car.p), new THREE.Quaternion(...saved.car.q));
      }
      this.timeOfDay = saved.timeOfDay;
      if (saved.weather) {
        this.weather.restore(saved.weather.kind, saved.weather.intensity);
        this.hud.setWeather(saved.weather.kind, saved.weather.intensity);
      }
      this.quality = saved.settings.quality;
      this.volume = saved.settings.volume;
      // Browsers allow sound only after a click; any click on the menu will do.
      window.addEventListener('click', () => this.audio.setVolume(this.volume), { once: true });
    }
    this.setTime(this.timeOfDay);
    this.setQuality(this.quality);
    this.hud.setSettings(this.quality, this.volume);
    this.hud.showTitle(usable);
  }

  start(): void {
    this.renderer.setAnimationLoop(this.frame);
  }

  private readonly frame = (now: number): void => {
    this.metrics.beginFrame();
    const interval = this.lastTime < 0 ? 0 : (now - this.lastTime) / 1000;
    this.lastTime = now;
    const delta = Math.min(interval, config.loop.maxFrameDelta);

    this.structures.update(
      this.world,
      this.camera.position,
      this.vehicle.position,
      config.quality[this.quality].viewRadius * config.chunk.size,
    );
    // Physics waits until there is terrain to stand on.
    const { fixedDt } = config.loop;
    const { position } = this.vehicle;
    const running = this.playing && !this.worldMap.isOpen; // the map pauses the drive
    if (running && this.chunks.hasGround(position.x, position.z)) {
      this.accumulator += delta;
    } else {
      this.accumulator = 0;
    }
    while (this.accumulator >= fixedDt) {
      this.step(fixedDt);
      this.accumulator -= fixedDt;
    }

    this.chunks.update(this.flying ? this.camera.position : this.vehicle.position, delta);
    if (running) {
      if (this.hud.autoTime) this.setTime((this.timeOfDay + delta / config.session.dayLength) % 1);
      this.sinceSave += delta;
      if (this.sinceSave >= config.session.autosaveSeconds) this.saveNow();
    }
    const { weather } = this;
    weather.automatic = this.hud.autoWeather;
    weather.update(running ? delta : 0);
    if (weather.automatic) this.hud.setWeather(weather.kind, weather.intensity);
    groundWeather.wetness.value = weather.wetness;
    groundWeather.snowCover.value = weather.snowCover;
    // Follows the camera, but slowly, so a fast crossing or a jump on the map does not snap.
    const desert = biomeWeight(this.camera.position.x, this.camera.position.z);
    const town = cityWeight(this.camera.position.x, this.camera.position.z);
    const follow = 1 - Math.exp(-delta / config.world.biomeSeconds);
    this.biome += (desert - this.biome) * follow;
    this.smog += (town - this.smog) * follow;
    if (Math.abs(desert - this.biome) < 0.001) this.biome = desert;
    if (Math.abs(town - this.smog) < 0.001) this.smog = town;
    this.sky.setPlace(this.biome, this.smog);
    this.city.update(this.camera.position, this.sky.night, running ? delta : 0);
    const inCity = cityWeight(position.x, position.z) === 1;
    if (inCity && !this.inCity && running) this.hud.showNotice(`${config.city.name} · you are now company property`);
    this.inCity = inCity;
    this.sky.setWeather(weather.wetness, weather.snowCover);
    this.sky.follow(position);
    this.vehicle.syncVisuals(this.accumulator / fixedDt);
    if (this.flying) this.flyCamera.update(this.input, delta);
    else this.chaseCamera.update(this.vehicle, delta);
    const eye = this.camera.position;
    weather.sheltered = inTunnel(eye.x, eye.y, eye.z);
    weather.updateParticles(
      this.camera, this.renderer.domElement.height, this.sky.horizon, running ? delta : 0,
    );
    this.rivers.update(
      this.camera,
      this.renderer.domElement.height,
      config.quality[this.quality].viewRadius * config.chunk.size,
      this.sky.horizon,
      running ? delta : 0,
    );
    this.updateStreet(running, delta);
    if (this.colliderLines.visible) this.updateColliderLines();

    this.audio.update(this.vehicle, this.vehicleInput.state.throttle, running && !this.wasted);
    this.hud.setSpeed(this.vehicle.speedKmh);
    const mapStart = performance.now();
    scratch.set(0, 0, 1).applyQuaternion(this.vehicle.visual.quaternion);
    this.minimap.update(position.x, position.z, Math.atan2(scratch.x, scratch.z), delta);
    this.metrics.mark('minimap', performance.now() - mapStart);

    this.renderer.render(this.scene, this.camera);

    this.metrics.count('km/h', Math.round(this.vehicle.speedKmh));
    this.metrics.count('draw calls', this.renderer.info.render.calls);
    this.metrics.count('triangles', this.renderer.info.render.triangles);
    this.metrics.count('geometries', this.renderer.info.memory.geometries);
    this.metrics.endFrame();
    this.metrics.render();
  };

  private updateStreet(running: boolean, delta: number): void {
    const { street, vehicle } = this;
    const { x, z } = vehicle.position;
    const s = config.street;
    vehicle.enginePower = street.has('THROTTLE NERVE') ? s.throttleNerve : 1;
    if (running && !this.wasted && !this.flying) street.update(x, z, vehicle.speedKmh, this.knock, delta);
    this.knock = 0;
    this.streetHud.update(x, z, this.playing, delta);
    if (this.shownStreet === street.version) return;
    this.shownStreet = street.version;
    // At work only the next stop matters.
    const spots = street.contract ? [street.contract.stops[street.stop]!] : street.spots;
    this.minimap.spots = spots;
    this.worldMap.spots = spots;
    this.beacons.show(spots);
  }

  private step(dt: number): void {
    if (this.flying || this.wasted) this.vehicleInput.release();
    else this.vehicleInput.update(this.input, dt);
    this.vehicle.surfaceGrip = this.weather.grip * (this.street.has('GYRO SPINE') ? config.street.gyroSpine : 1);
    this.vehicle.step(this.vehicleInput.state, this.world, dt);
    const start = performance.now();
    this.world.step();
    this.metrics.mark('rapier step', performance.now() - start);
    this.vehicle.afterStep();
    this.knock = Math.max(this.knock, this.vehicle.impact);
    if (!this.wasted && !this.flying && !this.hud.creative) this.checkCrash(dt);
  }

  private checkCrash(dt: number): void {
    const { vehicle } = this;
    const c = config.crash;
    this.roofTime = vehicle.uprightness < 0.2 ? this.roofTime + dt : 0;
    const tough = this.street.has('DERMAL PLATE') ? config.street.dermalPlate : 1;
    let wrecked = vehicle.impact > c.impact * tough || this.roofTime > c.roofSeconds;
    if (!wrecked && vehicle.speedKmh > c.scatterKmh) {
      const { x, y, z } = vehicle.position;
      scratch.set(0, 0, 1).applyQuaternion(vehicle.rotation).setY(0).normalize();
      if (this.chunks.hitsScatter(x, y, z, scratch.x, scratch.z)) {
        wrecked = true;
        vehicle.loseSpeed(c.scatterSpeedKept);
      }
    }
    if (wrecked) {
      this.setWasted(true);
      this.street.wrecked();
      this.audio.wreck();
    }
  }

  private setWasted(wasted: boolean): void {
    this.wasted = wasted;
    this.roofTime = 0;
    this.hud.showWasted(wasted);
  }

  private play(): void {
    this.playing = true;
    this.started = true;
    this.chaseCamera.snap();
  }

  private setTime(time: number): void {
    this.timeOfDay = time;
    this.sky.setTime(time);
    this.hud.setTime(time);
  }

  private setQuality(quality: Quality): void {
    this.quality = quality;
    const q = config.quality[quality];
    this.chunks.setQuality(q.viewRadius, q.scatterDensity);
    this.sky.setViewDistance(q.viewRadius * config.chunk.size);
    this.weather.setParticleLimit(q.weatherParticles);
    this.sky.setShadowMapSize(q.shadowMapSize);
    setTerrainDetail(q.detail);
    this.applySize();
  }

  private saveNow(): void {
    if (!this.started) return;
    this.sinceSave = 0;
    const { position: p, rotation: r } = this.vehicle;
    save({
      version: 2,
      terrainVersion: TERRAIN_VERSION,
      seed: config.world.seed,
      car: { p: [p.x, p.y, p.z], q: [r.x, r.y, r.z, r.w] },
      timeOfDay: this.timeOfDay,
      weather: { kind: this.weather.kind, intensity: this.weather.intensity },
      settings: { quality: this.quality, volume: this.volume },
    });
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
      floorUnder(position.x, position.y, position.z) + config.vehicle.spawnHeight,
      position.z,
    );
    this.vehicle.resetTo(scratch, heading);
    this.chaseCamera.snap();
  }

  /**
   * Puts the car at rest on the road nearest to a world position. It faces along
   * the road, whichever way is closer to (facingX, facingZ).
   */
  private respawn(wx: number, wz: number, facingX = 0, facingZ = 0): void {
    const { x, y, z, alongX, alongZ } =
      cityWeight(wx, wz) === 1
        ? { y: Infinity, ...nearestStreetPoint(wx, wz) }
        : nearestRoadPoint(this.roads, wx, wz);
    const way = facingX * alongX + facingZ * alongZ < 0 ? -1 : 1;
    scratch.set(x, floorUnder(x, y, z) + config.vehicle.spawnHeight, z);
    this.vehicle.resetTo(scratch, Math.atan2(alongX * way, alongZ * way));
  }

  private returnToRoad(): void {
    const { position, rotation } = this.vehicle;
    scratch.set(0, 0, 1).applyQuaternion(rotation);
    this.respawn(position.x, position.z, scratch.x, scratch.z);
    this.setWasted(false);
    this.chaseCamera.snap();
  }

  private openMap(): void {
    const { position, rotation } = this.vehicle;
    scratch.set(0, 0, 1).applyQuaternion(rotation);
    const heading = Math.atan2(scratch.x, scratch.z);
    this.worldMap.open({ x: position.x, z: position.z, heading }, this.hud.creative);
  }

  /** Drops the car anywhere in the world, facing the way it was. Physics waits for the ground to load. */
  private travelTo(x: number, z: number): void {
    scratch.set(0, 0, 1).applyQuaternion(this.vehicle.rotation);
    const heading = Math.atan2(scratch.x, scratch.z);
    if (cityWeight(x, z) === 1) ({ x, z } = nearestStreetPoint(x, z)); // not inside a building
    scratch.set(x, floorUnder(x, Infinity, z) + config.vehicle.spawnHeight, z); // on a bridge, not under it
    this.vehicle.resetTo(scratch, heading);
    if (this.flying) this.toggleFlying();
    this.street.abandon();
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
