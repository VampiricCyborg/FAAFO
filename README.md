# FAAFO

Drive an SUV through an endless, procedurally generated world in the browser: snowy mountains that fade into red desert, and Kessler Null, a neon city where fixers pay for fast, quiet driving. Take their contracts, or ignore them and follow the 10 km loop road into the wilderness.

**[Play it in your browser](https://vampiriccyborg.github.io/FAAFO/)** (desktop, with a keyboard)

[![Thirty seconds of driving: pine mountains, a river bridge, snowfall, a desert canyon and tunnel, red cliffs, the road to the city at dusk, and neon streets in the rain](docs/driving.webp)](docs/driving.mp4)

*30 seconds through every kind of terrain. Click it for the full-quality video.*

Built with TypeScript, three.js and Rapier. No framework and no game engine.

## Pictures

| | |
| --- | --- |
| ![Kessler Null at night, seen from the desert](docs/city-night.jpg) Kessler Null at night | ![A city street in the rain, under neon signs](docs/city-street.jpg) Its streets in the rain |
| ![The road through the desert, below a red cliff](docs/desert.jpg) Desert | ![Driving through a pine forest below snowy peaks](docs/forest-road.jpg) Pine forest |
| ![A curved bridge over a river valley](docs/river-bridge.jpg) River bridge | ![A mountain road in snowfall](docs/snow.jpg) Snowfall |
| ![A canyon road leading into a tunnel](docs/tunnel.jpg) Canyon and tunnel | ![The road to the city at sunset](docs/dusk.jpg) The city road at dusk |

## What is in it

- **The land:** mountains, desert, cliffs, canyons, rivers and waterfalls, with bridges and tunnels where the road needs them.
- **Kessler Null:** pull up to a blue light to meet a fixer and take a timed contract for money and street cred. Red lights are doctors, whose implants improve the car and cost you humanity.
- **Weather and time:** rain, snow, and any time of day. Wet and snowy roads are slippery.
- **Maps:** a minimap you can drag and zoom, and a world map with names.

## Run it

```bash
npm install
npm run dev      # development server
npm test         # terrain, road, city, contract and save tests
npm run build    # type-check and build to dist/
```

| Key | Action |
| --- | --- |
| W A S D / arrows | Drive |
| Space | Handbrake |
| Mouse drag | Look around |
| C | Hood view |
| R | Put the car back on its wheels |
| T | Return to the nearest road, or resume after a crash |
| E, then 1 to 5 | Take a fixer’s contract, buy from a doctor |
| M | World map |
| Esc | Pause |
| F3 | Performance numbers |
| F4 | Tune the car live |
| F6 | Show physics terrain |
| G, then F | Free camera, then autopilot |

If Chrome feels slow on a laptop with two graphics chips, set it to "High performance" in Windows Settings > System > Display > Graphics.

Drive too fast and you can wreck the car. **Creative mode**, in the menu, turns that off and lets you travel by clicking the map.

## How it works

**Kessler Null.** The city in the desert is an original one: its layout is a pure function of the seed (`src/world/cityLayout.ts`), its windows, streets and puddles are drawn in shaders, and its contracts, implants and street cred are plain rules in `src/street/Street.ts`. Its buildings are solid but cannot be entered. Progress there is kept in the browser, apart from the save.

**One source of height.** `sampleHeight(x, z)` in `src/world/heightfield.ts` is a pure function of the seed and world coordinates. The mesh, physics, trees, roads and camera all ask it, so they cannot disagree. Neighbouring chunks match bit for bit because nothing is ever sampled in chunk-local coordinates.

**Streaming.** A worker builds 128 m chunks and transfers the arrays back. The main thread only uploads them, one per frame, nearest first. Distant chunks use a quarter of the triangles, with skirts hiding the joins. Only the 25 chunks around the car have physics.

**Roads.** A* finds routes between valley floors on a grid where steepness costs more than distance. Lines are then smoothed to a minimum bend radius, given a limited gradient, and the terrain is bent to meet them. The road surface takes its height from the terrain, never the reverse.

**The car.** One rigid body on four suspension rays. Each tyre is modelled as a tread that deflects like a spring and relaxes as it rolls. That one idea gives slip angles at speed and a car that holds still on a slope.

**Fixed timestep.** Physics always runs at 60 steps per second and rendering interpolates between steps, so the car handles the same at any frame rate.

Every constant is in `src/config.ts`.

## Measured performance

High preset at 1920 x 1080 (rendered pixels), Chrome, RTX 3050 Laptop on mains power, 144 Hz display. The table is from one 20-minute automated drive **before weather, rivers, the desert and the city were added**, and has not been repeated since: 26.8 km around the loop road, averaging 80 km/h and peaking at 136, with the time of day passing.

| Metric | Budget | Measured |
| --- | --- | --- |
| p99 frame time | ≤ 20 ms | 9.6 ms |
| Mean CPU frame time | ≤ 14 ms | 4.0 ms |
| Chunk integration, main thread | ≤ 4 ms | 0.24 ms (max 3.8) |
| Chunk generation, worker | ≤ 60 ms | 12 ms mean (1.8% took longer than 60, max 237) |
| Streaming capacity | ≥ 6 chunks/s | 127 chunks/s median, 9.4 at worst |
| Draw calls | ≤ 400 | 398 at most |
| Triangles | ≤ 2.5 M | 1.12 M at most |
| Rapier step | ≤ 3 ms | 0.16 ms (p99 0.6, max 6.2) |
| Chunks with colliders | ≤ 25 | 25 |
| Heap growth over 20 minutes | < 50 MB | none: 12.7 MB before, 9.3 MB after |
| Frames over 25 ms | none noticeable | 11 of 172,272, the longest 48 ms, all in the last two minutes |

Shorter checks of the current version, on the same computer: p99 of 9 to 14 ms in the city and 9.9 ms in the desert, with at most 348 draw calls where the desert begins and 40 of 40 tests passing. Chunks in the mountains take 14% longer to generate than before the desert.

Draw calls have little room left, so anything new in the scene has to be instanced or replace something.

The same drive on battery, with other programs busy, had a p99 of 20.4 ms, just over budget. Chunk generation averaged 287 ms, so distant terrain sometimes arrived late. The heap still did not grow.

On integrated Intel UHD graphics, in one-minute drives with the window at 1080p, also before those additions:

| Preset | Rendered at | Mean frame | p99 |
| --- | --- | --- | --- |
| Low | 1075 x 604 | 10.6 ms | 17.6 ms |
| Medium | 1536 x 864 | 25.1 ms | 39.2 ms (over budget) |

The game starts on Medium, so choose Low on integrated graphics. The build also runs without errors in Zen, which uses Firefox's engine (Gecko 162). It has not been tested in Firefox itself or on a second computer.

## Not implemented

- Trees and rocks have no real collision: below 110 km/h you drive through them, above it they wreck the car.
- One vehicle, no traffic on the roads, no interiors. People in the city stand still.
- Tunnels cut the terrain only at their entrances. The hill above stays whole and can be driven on.
- Buoyancy and water drag are not implemented: the car drives along the river bed. A drop down a waterfall can leave it on its side; press T.
- The hood view replaces a cockpit, because the car model has no interior.
- Headlights. Night is lit by the moon.
- Touch and gamepad input.

## Credits

All assets are CC0: the car, trees and rocks are by [Kenney](https://kenney.nl), and the terrain textures are from [Poly Haven](https://polyhaven.com). Details are in `public/assets/CREDITS.md`.
