# FAAFO

Drive an SUV through an endless, procedurally generated mountain range in the browser. No objectives: there is a 12.6 km loop road, a 4.2 km road across the middle, and wilderness in every direction.

Built with TypeScript, three.js and Rapier. No framework and no game engine.

![Driving through a pine forest below snowy peaks](docs/forest-road.jpg)
![The same mountains at golden hour](docs/golden-hour.jpg)

## Run it

```bash
npm install
npm run dev      # development server
npm test         # determinism and save tests
npm run build    # type-check and build to dist/
```

| Key | Action |
| --- | --- |
| W A S D / arrows | Drive |
| Space | Handbrake |
| Mouse drag | Look around |
| C | Hood view |
| R | Put the car back on its wheels |
| Esc | Pause |
| F3 | Performance numbers |
| F4 | Tune the car live |
| F6 | Show physics terrain |
| G, then F | Free camera, then autopilot |

If Chrome feels slow on a laptop with two graphics chips, set it to "High performance" in Windows Settings > System > Display > Graphics.

## How it works

**One source of height.** `sampleHeight(x, z)` in `src/world/heightfield.ts` is a pure function of the seed and world coordinates. The mesh, physics, trees, roads and camera all ask it, so they cannot disagree. Neighbouring chunks match bit for bit because nothing is ever sampled in chunk-local coordinates.

**Streaming.** A worker builds 128 m chunks and transfers the arrays back. The main thread only uploads them, one per frame, nearest first. Distant chunks use a quarter of the triangles, with skirts hiding the joins. Only the 25 chunks around the car have physics.

**Roads.** A* finds routes between valley floors on a grid where steepness costs more than distance. Lines are then smoothed to a minimum bend radius, given a limited gradient, and the terrain is bent to meet them. The road surface takes its height from the terrain, never the reverse.

**The car.** One rigid body on four suspension rays. Each tyre is modelled as a tread that deflects like a spring and relaxes as it rolls. That one idea gives slip angles at speed and a car that holds still on a slope.

**Fixed timestep.** Physics always runs at 60 steps per second and rendering interpolates between steps, so the car handles the same at any frame rate.

Every constant is in `src/config.ts`.

## Measured performance

High preset, 1540 x 788 window at 1.25x scaling, Chrome, RTX 3050 Laptop, 144 Hz display. Taken from a 24-second automated drive along the loop road.

| Metric | Budget | Measured |
| --- | --- | --- |
| p99 frame time | ≤ 20 ms | 7.5 ms |
| Mean CPU frame time | ≤ 14 ms | 3.5 ms |
| Chunk integration, main thread | ≤ 4 ms | 0.15 ms (max 0.6) |
| Chunk generation, worker | ≤ 60 ms | 16 ms mean (one took 83) |
| Streaming capacity | ≥ 6 chunks/s | 42 chunks/s |
| Draw calls | ≤ 400 | 300 to 353 |
| Triangles | ≤ 2.5 M | 0.76 M |
| Rapier step | ≤ 3 ms | 0.15 ms (max 0.3) |
| Chunks with colliders | ≤ 25 | 25 |
| Heap growth over 20 minutes | < 50 MB | **not yet measured on the full game** |
| GC pauses causing a hitch | none | **not yet measured on the full game** |

The 20-minute driving soak was cut short after two minutes when the test machine ran low on memory. The same test on terrain streaming alone passed: the heap went from 13.1 to 12.9 MB, and the longest GC pause in its last minute was 8.6 ms.

On integrated Intel UHD graphics, short drives averaged 9.6 ms per frame on Low (p99 21 ms, slightly over budget; its resolution has since been reduced but not re-measured) and 18.6 ms on Medium (p99 28 ms, over budget).

## Not implemented

- Trees and rocks have no collision; you can drive through them.
- One biome, one vehicle, no traffic, no weather, no water, no interiors.
- The hood view replaces a cockpit, because the car model has no interior.
- Headlights. Night is lit by the moon.
- Touch and gamepad input.

## Credits

All assets are CC0: the car, trees and rocks are by [Kenney](https://kenney.nl), and the terrain textures are from [Poly Haven](https://polyhaven.com). Details are in `public/assets/CREDITS.md`.
