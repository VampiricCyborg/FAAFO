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
    near: 0.3,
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
  roads: {
    regionHalf: 2000, // roads exist within this distance of the origin
    halfWidth: 4,
    shoulder: 3, // flat ground beside the road
    falloff: 28, // over which terrain returns to its natural height
    loopNodes: 6,
    loopRadius: 1250,
    nodeSearch: 220,
    crossRoadSpread: -0.2, // cosine: how directly opposite the cross road's ends are
    gridStep: 20,
    comfortGrade: 0.045, // grade at which a metre of road costs twice as much
    separation: 80,
    crossingPenalty: 40,
    pointSpacing: 8,
    smoothPasses: 12,
    minRadius: 16,
    bendRounds: 200,
    heightPasses: 30,
    finalHeightPasses: 6,
    maxGrade: 0.14,
    lift: 0.04, // road surface above the terrain it lies on
    meshStep: 2,
    pieceLength: 200,
    textureLength: 16,
  },
  physics: {
    gravity: -9.81,
    colliderRings: 2, // chunks around the player with physics terrain
    terrainFriction: 0.8,
  },
  // SI units. Editable live in the tuning panel (F4).
  vehicle: {
    mass: 1200,
    spawnHeight: 1, // above the ground
    inertiaScale: 1.2,
    rollInertiaScale: 1.6,
    centreOfMassY: -0.3, // below the middle of the body
    angularDamping: 0.6,
    halfWidth: 1.05,
    halfHeight: 0.5,
    halfLength: 1.95,
    bodyFriction: 0.25,
    wheelX: 0.66,
    wheelY: 0.042, // where the suspension rays start
    wheelZFront: 1.02,
    wheelZRear: -1.02,
    wheelbase: 2.04,
    wheelRadius: 0.465,
    suspensionLength: 0.5,
    suspensionTravel: 0.36,
    springStiffness: 26000,
    damperBump: 2600,
    damperRebound: 3400,
    bumpStopStiffness: 120000,
    maxWheelLoad: 24000,
    droopRate: 2,
    engineForce: 7600,
    reverseForce: 4500,
    reverseSpeed: 9,
    topSpeedKmh: 140,
    driveFront: 0.4, // share of engine force; the rest goes to the rear
    airDrag: 0.6,
    coastDeceleration: 0.9,
    brakeForce: 13000,
    brakeFront: 0.6,
    handbrakeForce: 9000,
    handbrakeGrip: 0.55, // sliding grip of the locked rear wheels
    holdSpeed: 0.7, // m/s
    tyreGrip: 1.15,
    tyreStiffness: 27, // per metre of tread deflection, times load
    tyreDamping: 2.2,
    tyreRelaxation: 0.4,
    rollInfluence: 0.35, // 0: never leans, 1: full physical lever arm
    maxSteer: 0.6,
    steerSlip: 0.05,
    steerRate: 3,
    steerReturnRate: 6,
    pedalRate: 6,
  },
  // Fits Kenney's SUV to the physics body above.
  carModel: {
    scale: 1.55,
    bodyHeight: 0.81, // body centre above the ground at rest
    centreZ: 0.1, // model units: midpoint between the axles
    wheelInset: 0.125, // model units
  },
  chase: {
    distance: 6.5,
    distancePerSpeed: 0.05, // extra metres per m/s
    height: 2.4,
    lookHeight: 1.1,
    lookAhead: 0.12, // seconds of travel
    positionTime: 0.12, // spring time constants, seconds
    yawTime: 0.18,
    fov: 58,
    fovPerSpeed: 0.45, // extra degrees per m/s
    fovMax: 78,
    fovTime: 0.35,
    orbitSpeed: 0.005,
    orbitHold: 1.5, // seconds before the view swings back behind the car
    orbitReturn: 0.5,
    clearance: 0.8, // above the terrain
    cockpitY: 0.75,
    cockpitZ: 0.15,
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
    timings: ['worker gen', 'integration', 'collider', 'rapier step'],
    counters: [
      'km/h',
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
