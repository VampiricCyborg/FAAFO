# FAAFO — one-month build plan

Dec 24, 2026 · @Madhav

A 150-hour, agent-driven scope reduction of the FAAFO brief. Car-only, one biome, CC0 assets permitted. Every task ends in a measurable gate.

## The cut

In 30 days at 35–40 hours a week you can ship **a car driving through one procedurally generated mountain region, at 60 FPS, with roads, scatter, weather-free atmosphere, a minimap, and a local save**. That is the whole scope. Everything else in the original brief moves to month 2 or later.

This is not a reduced version of FAAFO. It is the one subsystem stack that proves FAAFO is possible: deterministic terrain → streaming → physics → a vehicle that feels good on it. If that stack holds at 60 FPS, every remaining feature is additive content work. If it does not hold, nothing else was ever going to matter.

| Area | Original brief | This month |
| --- | --- | --- |
| Regions | 4 (city, rainforest, mountains, snowlands) | 1 (mountains) |
| World size | 8–16 km² | Infinite streamed terrain; roads only within a \~4 × 4 km region |
| On foot | Walk, run, jump, animated protagonist | Cut entirely |
| Vehicle | 1 procedural car | 1 CC0 car mesh, procedural wheels + raycast physics |
| Interiors | 4 enterable | None |
| NPCs / traffic | Pedestrians, ambient traffic, wildlife | None |
| Weather | Rain, snow, mist, fog, wind per region | Fog + sky only |
| Day/night | 60-minute automatic cycle | Player-controlled sun, optional slow auto |
| Save | IndexedDB, versioned schema | localStorage, versioned schema |
| UI | Menu, HUD, minimap, settings, pause | Minimap, speed, time slider, quality preset, pause |
| Audio | Regional ambience, reactive engine, footsteps | Engine pitch + wind, or cut (see Cut lines) |
| Stack | React + R3F + Drei + Zustand + Rapier | TypeScript + three.js + Rapier, DOM overlay for UI |

Mountains is the right single biome: it is the hardest terrain to generate, so it proves the noise pipeline; it needs no building generator; and winding roads through elevation are the most enjoyable thing to drive in a game with no objectives.

## Rules for the coding agent

Paste this section at the top of every session. A coding agent will quietly rewrite your architecture, add abstractions nobody asked for, and report a broken build as working. These rules exist to stop that.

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

## Stack

Pin every version in `package.json` with exact numbers, no carets. An agent that silently upgrades three.js mid-month will break your material code in ways that compile fine.

| Role | Package | Notes |
| --- | --- | --- |
| Language | typescript | Strict mode on, `noUncheckedIndexedAccess` on |
| Build | vite | Nothing else; no SSR, no framework plugin |
| 3D | three | Verify the current version at install time and pin it exactly |
| Physics | @dimforge/rapier3d-compat | The `-compat` build; WASM init is async, handle it in bootstrap |
| Noise | simplex-noise | Takes an injectable PRNG — required for determinism |
| PRNG | alea or a 20-line mulberry32 | Seedable, serializable |
| Tests | vitest | Determinism tests only |
| Styling | Plain CSS in one file | No Tailwind; the UI is five elements |

Check actual published versions when you install — do not let the agent write version numbers from memory, and do not take mine on faith either.

### What was removed and why

**React, R3F, Drei.** Chunk streaming adds and removes hundreds of meshes per second. A declarative reconciler is pure overhead for that, and four of the original brief’s eight architectural principles were instructions on how to work around React. For a solo agent-driven build, every abstraction layer is another place the agent can get confused about where state lives. The UI is a minimap canvas, a speed readout, a time slider, and a pause overlay — that is 60 lines of DOM.

**Zustand.** There is one game object graph. It does not need a store.

**Tailwind.** Five UI elements.

**Playwright.** For a WebGL game it verifies that the canvas exists. Not worth the setup cost this month.

**IndexedDB.** The save payload is under 1 KB. `localStorage` with a version field is the correct tool; migrate to IndexedDB when you actually persist world edits.

## Project structure

Twenty-two files, flat where possible. Create each one only when its task arrives — an empty directory tree invites the agent to fill it.

```text
faafo/
├─ public/
│  └─ assets/          car.glb, tree_*.glb, rock_*.glb, textures
├─ src/
│  ├─ main.ts          bootstrap, Rapier init, canvas, start loop
│  ├─ Game.ts          owns loop, fixed timestep, update order
│  ├─ config.ts        every tunable constant, one object, no magic numbers elsewhere
│  ├─ core/
│  │  ├─ rng.ts        mulberry32 + hashCoords(seed, x, z)
│  │  ├─ Input.ts      keyboard state, no game logic
│  │  └─ Metrics.ts    frame histogram, p99, counters, the HUD
│  ├─ world/
│  │  ├─ heightfield.ts  sampleHeight(wx, wz) — the single source of truth
│  │  ├─ Chunk.ts        one chunk's mesh, collider, scatter, dispose()
│  │  ├─ ChunkManager.ts load/unload ring, budget enforcement
│  │  ├─ Roads.ts        spline network, road mesh, terrain flattening
│  │  └─ Scatter.ts      instanced trees and rocks, placement rules
│  ├─ workers/
│  │  └─ terrain.worker.ts  returns Float32Array positions + normals
│  ├─ vehicle/
│  │  ├─ Vehicle.ts      chassis body, wheel raycasts, forces
│  │  └─ VehicleInput.ts throttle/brake/steer smoothing
│  ├─ render/
│  │  ├─ renderer.ts     WebGLRenderer, tone mapping, resize
│  │  ├─ sky.ts          sky dome, sun, fog, time-of-day driving them
│  │  └─ materials.ts    shared material instances, created once
│  ├─ camera/
│  │  └─ ChaseCamera.ts  spring-damper follow + cockpit mode
│  ├─ ui/
│  │  ├─ hud.ts          speed, time slider, quality select, pause
│  │  └─ minimap.ts      2D canvas, roads + player arrow
│  └─ save/
│     └─ save.ts         serialize/deserialize, version field
├─ tests/
│  └─ determinism.test.ts
└─ index.html
```

`config.ts` matters more than it looks. Every number the agent would otherwise scatter through the codebase — chunk size, view radius, suspension stiffness, engine torque, fog density, scatter density — lives in one exported object. You will spend the last week tuning these, and you want one file open, not twelve.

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

## Week 1 — Terrain streaming (\~38 h)

**Goal: a free-fly camera moving at 30 m/s over infinite deterministic mountain terrain, holding every budget.** No car, no textures, no trees. Grey terrain and a numbers panel. This week answers whether FAAFO is feasible at all, and it is the week you must not rush.

- [x] **1.1 — Project skeleton (2 h).** Vite + TypeScript strict, `index.html` with a full-bleed canvas, `renderer.ts` with ACES tone mapping and resize handling, `Game.ts` with a fixed-timestep loop (accumulator at 1/60, interpolated render), `config.ts` with placeholder constants, `Input.ts`. *Gate: a grey cube renders, resizes cleanly, and the loop reports a stable frame time.*
- [x] **1.2 — Seeded RNG and noise (3 h).** `rng.ts`: mulberry32 plus `hashCoords(seed, x, z)` producing a stable per-coordinate seed. `heightfield.ts`: `sampleHeight(wx, wz)` from 5–6 fBm octaves with ridged noise for peaks and domain warping. World coordinates only. *Gate: `determinism.test.ts` passes — the same coordinates return bit-identical heights across runs, and two adjacent chunks agree exactly on their shared edge vertices.*
- [x] **1.3 — Terrain shaping (4 h).** Tune the noise into mountains that are actually drivable: ridges, valleys, plateaus, and slopes under 30° across a reasonable fraction of the map. Add a `slopeAt(wx, wz)` helper. *Gate: a top-down debug render shows recognisable ridge-and-valley structure, not uniform noise bumps.*
**Order change:** do 1.6 before 1.4, because the gates from 1.4 onward need its numbers.

- [x] **1.4 — Single chunk mesh (4 h).** `Chunk.ts` builds a 65×65 vertex plane over a 128×128 unit footprint, with correct normals computed from `sampleHeight` rather than from the mesh (so edges match neighbours). One shared `MeshStandardMaterial`. *Gate: one chunk renders with correct lighting; a second chunk placed beside it shows no visible seam and no normal discontinuity.*
- [x] **1.5 — Move generation into a worker (5 h).** `terrain.worker.ts` receives `(seed, chunkX, chunkZ)` and transfers back `Float32Array` positions and normals. The main thread only uploads to a `BufferGeometry`. *Gate: generation time reported separately for worker and main thread; main-thread integration ≤ 4 ms.*
- [x] **1.6 — Metrics HUD (3 h).** `Metrics.ts`: rolling frame-time histogram with mean and p99, draw calls and triangles from `renderer.info`, resident chunk count, chunks generated per second, worker and integration times, JS heap size. Fixed overlay, toggled with F3. *Gate: every budget metric that page code can measure is visible live; Rapier step and collider rows read “n/a” until week 2; GC is checked in the Performance panel.*
- [x] **1.7 — Chunk streaming ring (6 h).** `ChunkManager.ts`: maintain chunks within a radius of the camera, load nearest-first from a priority queue, unload beyond radius + 1 with full disposal. Cap integrations at one or two per frame so a burst never blows the frame budget. *Gate: fly at 30 m/s for 3 minutes — chunk count stays constant, no hitch above 25 ms.*
- [x] **1.8 — Two-level LOD (5 h).** Chunks beyond 3 rings use a 33×33 mesh. Skirts or a one-vertex overlap to hide crack seams. *Gate: triangles on screen drop by roughly half with no visible popping at the LOD boundary.*
- [x] **1.9 — Soak test and fixes (6 h).** Fly continuously for 20 minutes. Watch heap, chunk count, and p99. Fix every leak found — undisposed geometries, retained worker messages, growing arrays. *Gate: heap growth < 50 MB over 20 minutes, no GC pause causing a visible hitch while moving.*

**Hard decision point at the end of week 1.** If streaming capacity sits below 6 chunks/sec or p99 is above 20 ms, do not proceed to week 2. Fix it by raising chunk size to 192 or 256 units, dropping the view radius to 4, or reducing the vertex grid to 49×49. Changing these is cheap now and impossible later.

## Week 2 — The car (\~38 h)

**Goal: a car that is genuinely enjoyable to drive across streaming terrain.** This is the week that decides whether anyone plays your game for more than 30 seconds. Budget real time for feel tuning — it is not polish, it is the product.

- [x] **2.1 — Rapier integration (3 h).** Async WASM init in `main.ts` before the loop starts. Physics world with gravity, stepped once per fixed tick. A debug render mode that draws collider wireframes. *Gate: a dropped box falls, lands, and comes to rest; Rapier step time visible in the HUD.*
- [x] **2.2 — Heightfield colliders (4 h).** `Chunk.ts` gains a Rapier heightfield collider built from the same height data as the mesh, created only within 2 chunks of the player and removed outside it. *Gate: the box rests on terrain at the correct height anywhere on the map; collider count ≤ 25; Rapier step ≤ 3 ms.*
- [x] **2.3 — Raycast suspension (6 h).** Chassis as a single dynamic cuboid body. Four wheels as downward raycasts from fixed local offsets. Each applies a spring force (`-k · compression - c · compressionVelocity`) at its contact point. No wheel colliders. *Gate: the chassis settles at ride height, stays level on flat ground, and leans into slopes without jitter.*
- [x] **2.4 — Drive and steer (5 h).** Forward force at grounded wheels, lateral friction opposing sideways velocity per wheel (this is what creates grip and slide), Ackermann-ish front steering with speed-sensitive steering limit, brake and handbrake. *Gate: the car accelerates, corners, and stops; top speed matches the value chosen in `config.ts`.*
- [ ] **2.5 — Driving feel pass (8 h).** The most important eight hours of the month. Tune suspension stiffness and damping, mass and centre of mass height, grip curves, steering rate, and engine torque curve until the car is fun. Expose every value as a live-editable debug panel so you can tune without rebuilding. *Gate: you can drive a slalom down a mountainside without fighting the controls, and the car does not flip on ordinary terrain.*
- [x] **2.6 — Car model (3 h).** Load a CC0 car `.glb`, align it to the chassis, parent wheel meshes to the raycast positions, and rotate them by travelled distance. Steer the front wheel meshes visually. *Gate: wheels sit in the arches at all suspension compressions and turn with steering.*
- [x] **2.7 — Chase camera (5 h).** `ChaseCamera.ts` with critically damped spring position and look-ahead that scales with speed, pulling back and widening FOV as velocity rises. Mouse orbit around the car. A cockpit camera on a key toggle. *Gate: no visible camera jitter at any speed, no clipping through terrain on steep descents.*
- [x] **2.8 — Streaming under driving load (4 h).** Re-run the soak test, now driving at top speed rather than flying. Physics plus streaming together is strictly worse than either alone. *Gate: all week 1 budgets still hold with the vehicle active — re-measure every one.*

**Note on 2.5.** An agent will declare driving “complete” after 2.4 because the car moves. It will not be fun. The difference between a car that moves and a car that feels good is entirely in these constants, and no agent can judge it for you — this is the one task where you are the only possible reviewer.

## Week 3 — A world worth driving through (\~38 h)

**Goal: roads to follow, trees and rocks to drive past, terrain that looks like rock and grass rather than grey clay.** This is where “Vibrant Stylized Realism” either appears or does not.

- [x] **3.1 — Road network (7 h).** `Roads.ts`: a deterministic spline network generated from the world seed — a few long routes that follow valleys and switchback up slopes. Sample the spline to a polyline, query road proximity by world position. *Gate: the same seed always produces the same network; roads are continuous across chunk boundaries.*
- [x] **3.2 — Road meshes and terrain flattening (6 h).** Extrude a ribbon mesh along each spline with a centre line. Critically, `sampleHeight` must flatten terrain toward the road height within a falloff radius — the road conforms to the land and the land conforms back. *Gate: drive a full route end to end with no terrain poking through the road surface and no sudden vertical steps.*
- [x] **3.3 — Terrain material (5 h).** A custom shader or `onBeforeCompile` patch blending rock, grass, and snow by height and slope, with triplanar projection on steep faces to kill texture stretching. Sourced CC0 albedo/normal/roughness maps. *Gate: cliffs read as rock, flats as grass, peaks as snow, with no visible tiling at driving speed.*
- [x] **3.4 — Scatter system (7 h).** `Scatter.ts`: per-chunk instanced trees and rocks placed from `hashCoords`, respecting slope limits, altitude bands (no trees above the treeline), and road exclusion zones. One `InstancedMesh` per asset type per ring, or scatter limited to nearby chunks: six types across 121 chunks would be up to 726 draw calls. *Gate: draw calls stay under 400 with scatter enabled; placement is identical across runs; nothing grows in the road.*
- [x] **3.5 — Scatter LOD and density (4 h).** Reduce instance count with distance, cull entirely beyond the mid ring, and wire density to the quality preset. *Gate: all frame budgets hold with scatter at high density.*
- [x] **3.6 — Sky, sun, and fog (5 h).** `sky.ts`: a gradient sky dome or three.js `Sky`, one directional sun with a tight shadow cascade around the player only, hemisphere fill light, exponential-squared fog tuned to hide the chunk horizon. *Gate: the streaming boundary is invisible — no chunks visibly popping in at the fog line.*
- [ ] **3.7 — Visual pass (4 h).** Exposure, fog colour and density, sun angle and colour, material roughness values, light intensities. No post-processing yet — get the base image right first. *Gate: take three screenshots from different viewpoints; they should look like somewhere you would want to drive.*

**On shadows.** A full cascaded shadow map across a streaming world is a week of work by itself. Use a single directional light with its shadow camera tightly fitted to a 60–100 m box around the car. Distant terrain gets no shadows, and with fog nobody notices. If shadows cost more than 3 ms, cut them to the low quality preset and move on.

## Week 4 — Session, save, ship (\~36 h)

**Goal: something a stranger can open, play for ten minutes, close, and come back to.** Reserve the last six hours for the build and the write-up — do not spend them on features.

- [x] **4.1 — Time of day (4 h).** Sun elevation and azimuth, sky tint, fog colour, light intensity and colour all driven by one `timeOfDay` value in 0–1. A slider in the HUD sets it directly, plus an optional auto-advance at a slow rate. *Gate: dragging the slider sweeps dawn through night with no popping, and golden hour genuinely looks good.*
- [x] **4.2 — Minimap (5 h).** `minimap.ts`: a 2D canvas drawing the road polylines in view-space around the player, plus a heading arrow and a north marker. No render-to-texture — lines on a canvas are far cheaper. *Gate: costs under 0.5 ms per frame and stays correct across the whole map.*
- [x] **4.3 — Save and load (4 h).** `save.ts`: the `SaveV1` contract to `localStorage`; the car resumes at rest. Autosave every 30 s and on page hide. Load restores the car and resumes streaming around it. Invalid or old-version saves are discarded safely, never crashed on. *Gate: reload the page and resume within one metre of where you stopped; corrupt the stored JSON by hand and confirm a clean new session.*
- [x] **4.4 — UI shell (5 h).** Title screen with New / Continue, pause overlay on Esc that actually halts the physics accumulator, a settings panel with quality presets (low/medium/high driving view radius, scatter density, shadow resolution, pixel ratio), and a controls legend. *Gate: switching presets takes effect immediately and each one holds its own frame budget.*
- [x] **4.5 — Audio (4 h, cuttable).** Engine tone whose pitch and gain follow RPM derived from wheel speed, wind noise scaled by velocity, a tyre layer on contact. Web Audio directly, no library. Muted by default with an unmute button, since autoplay is blocked. *Gate: pitch tracks speed without audible stepping.*
- [x] **4.6 — Final soak and fixes (6 h).** Twenty minutes of continuous driving at the highest preset. Fix whatever surfaces. Re-measure every budget and record the numbers. *Gate: the full budget table, with your actual values, written into the README.*
- [ ] **4.7 — Build and publish (4 h).** `vite build`, verify asset paths, deploy to GitHub Pages or Netlify. Test in Chrome and Firefox, and on one lower-spec machine. *Gate: a stranger can open the URL and drive.*
- [x] **4.8 — README and demo capture (4 h).** Architecture overview, the measured budget table, a 30-second capture of driving, and an honest list of what is not implemented. *Gate: a reader understands the engineering without running it.*

**A note on what to do with the remaining time if a week finishes early.** Do not start a second biome. Spend it on 2.5 — driving feel — or on 3.7, the visual pass. A game with one beautiful region that drives well beats two mediocre ones, and the brief’s own pillar is that the environment is the reward.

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

*Diagram: Physics steps at a fixed rate while rendering interpolates (frame update order · fixed-step physics, interpolated render)*

+ Order inside Game.ts for one animation frame
+ Fixed step, repeated while the accumulator holds 1/60 s
  + Read input
  + Vehicle forces
  + Rapier step (highlighted)
  + Drain accumulator
+ Chunk update
+ Integrate meshes
+ Collider ring
+ Sky and sun
+ Sync visuals
+ Chase camera
+ Render and HUD
+ alpha = leftover / (1/60)
+ once per frame
+ Read input → Vehicle forces
+ Vehicle forces → Rapier step
+ Rapier step → Drain accumulator
+ Drain accumulator → Chunk update
+ Chunk update → Integrate meshes
+ Integrate meshes → Collider ring
+ Collider ring → Sky and sun
+ Sky and sun → Sync visuals
+ Sync visuals → Chase camera
+ Chase camera → Render and HUD

Vehicle forces are applied before the Rapier step, never after. Chunk streaming runs once per animation frame rather than once per physics tick, and mesh integration is capped so a burst of ready chunks cannot blow the frame budget.

## Determinism and testing

Write almost no tests. Write these four — the first two in week 1, scatter with 3.4, save with 4.3 — and never delete them — they are the only ones that pay for themselves on a project this size, and they catch the exact failures an agent introduces.

1. **Golden heights.** Twenty fixed world coordinates, their heights recorded to a snapshot file. Any change to the noise pipeline that alters them fails loudly. Recorded per `TERRAIN_VERSION` in `tests/goldens/`; a new version needs `npm run goldens:write`. This is what stops an agent “improving” the terrain shaping and silently breaking your saves. Re-record the snapshot only in tasks 1.3 and 3.2, each time with explicit approval.
2. **Chunk edge continuity.** For a set of adjacent chunk pairs, every vertex on the shared edge must match to within a floating-point epsilon. This is the seam test, and it will fail the first time someone passes a local coordinate where a world coordinate belongs.
3. **Scatter determinism.** Generate the scatter set for one chunk twice, in different orders, and assert identical positions. Catches shared mutable RNG state — a very common agent bug, since the natural implementation is one module-level generator.
4. **Save round-trip.** Serialize, deserialize, assert deep equality; then feed in malformed JSON, a missing field, and a wrong version, and assert `load()` returns null rather than throwing.

### What not to test

No tests for rendering, camera behaviour, driving feel, or UI. They would be slow to write, brittle, and would still not tell you whether the game is good. Your eyes and the HUD are the test for those.

### Verifying the agent’s claims

An agent will tell you a task is done. Treat these as the things to check yourself, because they are where its self-reports are least reliable.

| Claim | How you actually verify it |
| --- | --- |
| “Performance is good” | Read the HUD. Demand the p99 number in the report |
| “No memory leaks” | Chrome Performance panel, 20-minute recording, look at the heap slope |
| “Chunks unload correctly” | Resident chunk count in the HUD stays flat over a long drive |
| “The physics is stable” | Park on a 25° slope and watch for 30 s — jitter shows immediately |
| “Terrain is deterministic” | `npm test`, not the agent’s word |
| “It builds” | Run `vite build` yourself, then open the built output |
| “Draw calls are low” | `renderer.info.render.calls` on the HUD, at high quality preset |

## Assets

Download everything in week 1 so no task ever stalls waiting for art. All CC0, no attribution legally required.

| Need | Source | Notes |
| --- | --- | --- |
| Car | [Kenney Car Kit](https://kenney.nl/assets/car-kit) | \<cite index="4-1">Over 40 models in OBJ, FBX and glTF, CC0 1.0 Universal\</cite>; take one sedan, delete the rest |
| Trees, rocks | [Quaternius Stylized Nature MegaKit](https://quaternius.com/packs/stylizednaturemegakit.html) | \<cite index="26-1">110+ models: 40 trees, 35 plants and flowers, 27 rocks, grass and bushes\</cite> — use 3 trees and 3 rocks, no more |
| Alternative nature set | [Kenney Nature Kit](https://opengameart.org/content/nature-kit) | \<cite index="31-1">330+ nature objects including trees, rocks, stones, terrain elements and waterfalls\</cite> |
| Terrain textures | [Poly Haven](https://polyhaven.com/textures) and [ambientCG](https://ambientcg.com) | Rock, grass, snow, gravel; albedo + normal + roughness at 1K, never 4K |
| Audio | [freesound.org](https://freesound.org) filtered to CC0 | Engine loop, wind; only if 4.5 survives |

**Budget the asset work at three hours, not three days.** The failure mode here is browsing. Pick one car and six nature models in a single sitting, convert them to `.glb` with Draco compression, and never revisit the choice.

### The honest tension

Kenney and Quaternius assets are stylized low-poly, which is not “Vibrant Stylized Realism” — they are flat-shaded and deliberately toy-like, exactly the look your brief says to avoid. You have three options and should pick now rather than discovering this in week 3:

1. **Accept stylized low-poly for month 1 — decided.** Fastest. Terrain and lighting still carry the atmosphere, and the art direction becomes a month-2 problem. The two options below are recorded as rejected, not open.
2. **Procedural trees and rocks instead.** A decent tree generator (trunk cylinder, tapered branches, leaf cards) is 4–6 hours and gives you varied, better-proportioned silhouettes at the cost of that time coming out of week 3.
3. **Hunt for realistic CC0 assets.** Possible on Sketchfab with the CC0 filter, but quality is uneven and you will lose a day to it.

Whichever you pick, keep it consistent. A photoreal rock beside a flat-shaded tree looks far worse than either style applied uniformly.

## Cut lines

A week will run over. When it does, cut from the top of this list and keep going — do not extend the week and do not compress a later one. The order is deliberate: everything above the line can be removed without harming the core experience, and everything below it cannot.

1. **Audio (4.5).** First to go. A silent driving game is still a driving game.
2. **Cockpit camera.** The chase camera is what people use anyway.
3. **Scatter LOD (3.5).** Instead, just lower the base density. Costs visual richness, saves four hours.
4. **Terrain LOD (1.8).** Shrink the view radius to 4 and rely on fog. Costs draw distance, which fog hides.
5. **Title screen.** Boot straight into the world with a Continue prompt if a save exists.
6. **Settings panel.** Ship one fixed quality level tuned to your own machine.
7. **Snow blending in the terrain material.** Rock and grass alone still read correctly.
8. **Minimap (4.2).** Painful to lose in a world with no objectives, but survivable.

--- do not cut below this line ---

9. Road generation. Without roads there is nothing to drive on and nowhere to go.
10. Driving feel tuning (2.5). Cutting this means shipping a game nobody enjoys.
11. The soak tests (1.9, 4.6). Cutting these means shipping a game that crashes at minute twenty.
12. Save/load. Cutting this means nobody returns.

### If week 1 overruns

This is the dangerous case, because week 1 is foundational and the instinct is to push on. Do not. Instead reduce the terrain itself: chunk size up to 192 or 256 units, view radius down to 4, vertex grid down to 49×49, LOD threshold in closer. Each of these buys real budget, costs only draw distance, and is nearly free to change in week 1 versus very expensive in week 3.

### If week 2 overruns

Cut the visual car model and drive a box for another few days. A well-tuned box is far better than an untuned sedan, and 2.6 is only three hours whenever you come back to it.

## Daily working loop

One task per agent session. The loop:

1. Open a fresh session. Paste the agent rules, the module contracts, the budget table, and the single numbered task — nothing else from this document.
2. Let it implement. Do not accept scope expansion mid-task; if it proposes a refactor, say no and note the idea for later.
3. **Run it yourself.** Not the agent’s test output — your browser, your eyes, the HUD.
4. Check the gate and demand the number.
5. Commit with the gate number in the message: `1.7 streaming ring — p99 17.4ms, 2.9 chunks/s, 121 resident`.
6. Close the session. Start the next task fresh.

That commit log becomes your performance history. When week 3 suddenly runs at 40 FPS, `git bisect` against those numbers tells you which task did it in ten minutes instead of a day.

### Failure patterns to watch for

These are the specific ways an agent will break this project, in rough order of likelihood.

| Pattern | How it shows up | Catch it by |
| --- | --- | --- |
| Silent dependency creep | `package.json` grows a state library or a helper framework | Review every dependency change |
| Allocation in the loop | Frame time fine, then periodic 40 ms spikes | GC markers in the Performance panel |
| Duplicated height logic | Car floats above or sinks into visible terrain | The determinism tests; grep for stray noise calls |
| Forgotten disposal | Fine for five minutes, dies at twenty | The 20-minute soak, every week |
| Chunk-local coordinates | Visible seams, scatter shifting at boundaries | The edge continuity test |
| Variable physics timestep | Driving feel changes with frame rate | Cap the renderer to 30 FPS and check the car behaves the same |
| Gate declared without measuring | “Performance looks good” with no number | Refuse the task until a number arrives |
| Quiet architecture rewrite | A new `managers/` folder you did not ask for | `git diff --stat` before every commit |

### The one thing to protect

The metrics HUD. An agent under pressure to make a gate pass will, given the chance, reduce what the HUD measures rather than fix what it measures. If a number ever improves suspiciously between tasks, check that it is still being computed the same way. This has a way of happening right at the point where you most need the numbers to be true.

## Out of scope, and month 2

Not in this month, in any form, however small it looks: the city, rainforest and snowlands; biome transitions; on-foot movement and any character; building generation and interiors; NPCs, traffic and wildlife; rain, snow and mist; bridges and tunnels; water, lakes, rivers and waterfalls; post-processing including bloom; the 60-minute automatic day cycle; multiple vehicles; IndexedDB; mobile support.

Each of these is a week or more on its own. The brief’s “lightly populated” city alone is a building generator plus a traffic system plus LOD for both.

### What month 2 should be, if month 1 succeeds

In priority order, and the reasoning matters more than the list:

1. **A second biome, reusing the terrain engine.** Snowlands is the cheapest second region — same geometry pipeline, different material blending and scatter set, no new systems. It proves the engine generalises, which is the thing the brief’s whole architecture rests on.
2. **Biome transition.** A blend mask between the two regions. This is the genuinely hard remaining world-generation problem and is better solved with two regions than postponed until four.
3. **Water.** Lakes and rivers change the look of everything and are a self-contained system.
4. **Weather.** Pooled, localised particles around the player, plus wet-surface material response. Visually high-impact for the effort.
5. **On foot.** Only after the world is worth standing in. By then you will also know whether you actually want it — you may find the game is better as a driving game.

### A reasonable expectation

The original brief describes 8–12 months of solo work, probably more with agent-driven development, since you will spend real time reviewing and correcting rather than writing. That is not an argument against it. It is an argument for shipping something playable at the end of every month, which is what this plan is for.

At the end of this month you should have a real engineering artefact: a procedural streaming world with measured performance budgets, a physics vehicle, and a public URL. That is a considerably stronger portfolio piece than a half-finished four-biome open world, and it is the only version of this project that is still alive in February.
