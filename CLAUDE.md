# FAAFO — agent instructions

Full plan and task list: `FAAFO.md`. Read only the task you were given. The rules, budgets and contracts below are copied from it; if one changes, update both.

## Workflow

- One numbered task per session. Stop at its gate and report the measured number.
- One branch per major piece of work (e.g. `feat/week-1-terrain-streaming`), merged to `main` by PR. Commit as you go, with the gate number in the message.
- Visual quality, driving feel and final performance numbers need the user's sign-off.
- `npm run dev` to run, `npm run build` to type-check and build.

## Rules for the coding agent

A coding agent will quietly rewrite your architecture, add abstractions nobody asked for, and report a broken build as working. These rules exist to stop that.

1. **No framework additions.** No React, no React Three Fiber, no Drei, no Zustand, no state library, no ECS library, no animation library. Plain TypeScript classes and plain DOM. If a task seems to need a new dependency, stop and ask.
2. **No abstraction before the third use.** Do not write a `BaseGenerator`, a `SystemManager`, an event bus, or a plugin registry. Concrete code until something is genuinely needed three times.
3. **One task at a time, and stop.** Implement exactly the numbered task given. Do not continue to the next one, do not “also fix” adjacent code, do not refactor files the task did not name.
4. **Every task ends with its gate measured and reported as a number.** Not “performance is good” — the actual value from the HUD, e.g. `p99 frame 14.2ms, chunk build 38ms, draw calls 310`. If the gate was not measured, the task is not done.
5. **Never delete or weaken the instrumentation HUD or the determinism tests to make a gate pass.** If a gate fails, report the number and stop.
6. **No `new` in the frame loop.** No vector, quaternion, array, or object allocation per frame. Reuse scratch objects declared at module scope. This single rule prevents most GC stutter.
7. **All randomness goes through the seeded RNG.** `Math.random()` is banned in `src/` outside of `main.ts` bootstrapping. Every generator takes an explicit seed derived from world seed plus global coordinates.
8. **World-space sampling only.** Never sample noise from chunk-local coordinates. Every height query uses absolute world x/z, or you get seams and the whole month is wasted.
9. **Do not change the public interfaces in “Module contracts” without asking.** Internals are yours; signatures are not.
10. **Fixed physics timestep, interpolated render.** Physics steps at 1/60s accumulated; rendering interpolates. Never step physics with a variable delta.
11. **Say when you are unsure.** If a Rapier or three.js API is uncertain, say so instead of inventing a method name. Check the installed version’s types in `node_modules`.
12. **Do not touch files outside the task’s scope**, and never commit without the gate number in the commit message.

A practical note: run one agent session per task, and start a fresh session at every week boundary. Context rot is the main reason long agent projects collapse — by hour 20 of a session the agent is working from a summary of a summary of your architecture.

## Performance budgets

These are the numbers. Every task gate in this document refers to them, and the HUD displays them live from day two. Measure on your own machine at 1080p in Chrome, with devtools closed.

| Metric | Budget | Why this number |
| --- | --- | --- |
| p99 frame time | ≤ 20 ms | Measured on the interval between frames; catches stutter that average FPS hides |
| Mean CPU frame time | ≤ 14 ms | Measured as main-thread work per frame, because vsync pins the interval; leaves headroom for later weeks |
| Main-thread chunk integration | ≤ 4 ms per chunk | Mesh upload + collider creation; anything more must be sliced across frames |
| Worker chunk generation | ≤ 60 ms per chunk | Off-thread, so a larger budget is fine; must sustain 6/sec |
| Streaming capacity | ≥ 6 chunks/sec, backlog not growing | Derived below; this is the make-or-break number |
| Draw calls | ≤ 400 | Instanced scatter must keep this flat as density rises |
| Triangles on screen | ≤ 2.5 M | Terrain is \~1 M of it at a 5-chunk radius |
| Rapier step time | ≤ 3 ms | One vehicle plus nearby heightfield colliders only |
| Resident colliders | ≤ 25 chunks | Collider radius is 2 chunks, not the full view radius |
| GC pauses | None causing a visible hitch while driving | Streaming and Rapier calls allocate, so zero is unrealistic; verified by hand in the Performance panel, not on the HUD |
| Heap growth over 20 min | < 50 MB | Catches leaked geometries and materials on chunk unload |

### Where the streaming number comes from

With 128 × 128 unit chunks and a car at 100 km/h (27.8 m/s), you cross a chunk boundary every 4.6 seconds. At a 5-chunk view radius you have 121 chunks resident, and crossing a boundary demands a fresh row of about 11 chunks. That is **11 chunks per 4.6 s ≈ 2.4 chunks/sec**, and diagonal travel needs √2 times that, ≈ 3.4 chunks/sec.

At 160 km/h that becomes \~3.8 straight and \~5.4 diagonal, so the gate is a **capacity of 6 chunks/sec**. Measure capacity while the queue is non-empty: steady flight at 30 m/s only requests \~2.6/sec, so the observed rate says nothing about the limit. Decide the top speed in week 2 and re-derive this number rather than hoping.

### The two traps

**Collider creation, not mesh generation, is the likely bottleneck.** Rapier heightfield colliders are much cheaper than trimesh colliders — use heightfields, and only within 2 chunks of the player. Terrain more than 256 m away needs no physics.

**Disposal.** Every chunk unload must call `geometry.dispose()` and release its collider. Materials are shared and must never be disposed per chunk. An agent will forget this, and the symptom is a slow heap climb that looks fine for five minutes and dies at twenty. This is why the 20-minute heap test is a gate and not a nice-to-have.

## Module contracts

These signatures are fixed. The agent owns every implementation detail behind them and may not change a signature without asking you first. Giving an agent the interface up front is the single most effective way to stop it inventing its own architecture halfway through week 3.

```ts
// core/rng.ts
export function mulberry32(seed: number): () => number;
export function hashCoords(seed: number, x: number, z: number): number;

// world/heightfield.ts — the single source of truth for terrain height.
// Called by the mesher, the collider, the scatter placer and the road
// flattener. All four MUST agree, so none of them may compute height
// any other way.
// initHeightfield must run once per realm (main thread AND worker) first.
// RoadData is plain transferable data, defined in task 3.1.
export function initHeightfield(seed: number, roads?: RoadData): void;
// Terrain before road flattening. ONLY road generation may call this.
export function baseHeight(wx: number, wz: number): number;
export function sampleHeight(wx: number, wz: number): number;
export function slopeAt(wx: number, wz: number): number;      // radians
export function biomeBlend(wx: number, wz: number): number;    // 0 rock .. 1 snow

// world/Chunk.ts
export interface ChunkKey { cx: number; cz: number; }
export class Chunk {
  readonly key: ChunkKey;
  readonly lod: 0 | 1;
  mesh: THREE.Mesh | null;
  collider: RAPIER.Collider | null;
  build(data: TerrainData): void;      // main thread, must stay under 4 ms
  addCollider(world: RAPIER.World): void;
  removeCollider(world: RAPIER.World): void;
  dispose(): void;                     // geometry + instances; never materials
}

// world/ChunkManager.ts
export class ChunkManager {
  update(centre: THREE.Vector3, dt: number): void;
  readonly residentCount: number;
  readonly pendingCount: number;
  heightAt(wx: number, wz: number): number;
}

// world/Roads.ts
export interface RoadSample { position: THREE.Vector3; tangent: THREE.Vector3; }
export class Roads {
  nearestDistance(wx: number, wz: number): number;   // metres to centre line
  influence(wx: number, wz: number): number;         // 0..1 flattening weight
  polylinesNear(wx: number, wz: number, radius: number): Float32Array[];
}

// vehicle/Vehicle.ts
export class Vehicle {
  readonly position: THREE.Vector3;   // read-only view, never reallocated
  readonly speedKmh: number;
  readonly wheelsGrounded: number;    // 0..4
  step(input: VehicleInputState, world: RAPIER.World, dt: number): void;
  syncVisuals(alpha: number): void;   // interpolation factor, 0..1
  resetTo(position: THREE.Vector3, heading: number): void;
}

// core/Metrics.ts
export class Metrics {
  beginFrame(): void;
  endFrame(): void;
  mark(label: string, ms: number): void;
  count(label: string, n: number): void;
  readonly p99: number;
  render(): void;                     // writes the HUD overlay
}

// save/save.ts
export interface SaveV1 {
  version: 1;
  seed: number;
  car: { p: [number, number, number]; q: [number, number, number, number] };
  timeOfDay: number;
  settings: { quality: 'low' | 'medium' | 'high'; volume: number };
}
// terrainVersion is TERRAIN_VERSION from config.ts. On a mismatch the car is put
// back on the nearest road; seed, time and settings are kept.
export interface SaveV2 extends Omit<SaveV1, 'version'> {
  version: 2;
  terrainVersion: number;
  weather?: { kind: 'clear' | 'rain' | 'snow'; intensity: number };
}
export function save(s: SaveV2): void;
export function load(): SaveV2 | null;   // reads V1 too; null on absent or corrupt
```

The `sampleHeight` comment is the most important one in the file. Four separate systems query terrain height, and if any of them computes it independently — an agent will be tempted to, for speed — you get a car floating above the visible ground, or trees sunk into it, and the cause is extremely hard to find.
