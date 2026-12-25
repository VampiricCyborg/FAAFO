// Every tunable constant lives here.
export const config = {
  loop: {
    fixedDt: 1 / 60,
    maxFrameDelta: 0.1, // seconds; longer frames slow the game instead of spiralling
  },
  render: {
    maxPixelRatio: 2,
    exposure: 1,
    clearColor: 0x9fb4c8,
    terrainColor: 0x808080,
    sunIntensity: 3,
    fillIntensity: 0.5,
  },
  camera: {
    fov: 60,
    near: 0.1,
    far: 2000,
  },
  world: {
    seed: 20261224,
  },
  chunk: {
    size: 128,
    segments: [64, 32], // grid cells per side, by LOD
    normalEpsilon: 2, // same for every LOD, so lighting matches across them
    skirtDepth: 10, // hides cracks where two LODs meet
    viewRadius: 5, // chunks, as a square ring
    lodRings: 3, // rings drawn at full detail
    maxInFlight: 4, // requests queued in the worker
    integrationsPerFrame: 1,
  },
  // All lengths in metres. Changing any of these moves the golden heights.
  terrain: {
    warpWavelength: 900,
    warpAmplitude: 90,
    rangeWavelength: 2600,
    rangeLow: -0.55,
    rangeHigh: 0.45,
    foothill: 0.22, // share of mountain height left in the valleys
    mountainHeight: 260,
    ridgeWavelength: 1200,
    ridgeOctaves: 5,
    ridgeGain: 0.36,
    ridgeDetailGain: 1.6,
    plateauHeight: 95,
    plateauBand: 30,
    plateauStrength: 0.6,
    hillWavelength: 260,
    hillOctaves: 3,
    hillGain: 0.4,
    hillHeight: 5,
    slopeEpsilon: 1,
  },
  // Debug free-fly camera.
  fly: {
    speed: 30, // m/s
    boost: 5,
    yaw: Math.PI / 4, // diagonal to the chunk grid: the worst case for streaming
    pitch: -0.25,
    clearance: 60,
    lookAhead: 100,
    climbRate: 1.5,
    lookSpeed: 0.003,
  },
  metrics: {
    refreshMs: 250,
    rateWindow: 5, // seconds averaged for chunks/s
    // HUD rows, in order. Rows with no data yet read n/a.
    timings: ['worker gen', 'integration', 'rapier step'],
    counters: [
      'draw calls',
      'triangles',
      'geometries',
      'chunks',
      'pending',
      'chunks/s',
      'capacity/s',
      'colliders',
    ],
  },
};
