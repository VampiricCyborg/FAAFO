/**
 * Every change to noise octaves, amplitudes, warping, shaping, or anything else
 * that alters sampleHeight output must increment this. Saves from another version
 * put the car back on a road, and the golden heights are recorded per version
 * (`npm run goldens:write`).
 */
export const TERRAIN_VERSION: number = 6;

// Every tunable constant lives here.
export interface ScatterAsset {
  model: string; // a file, or one of the shapes made in scatterAssets.ts
  colour?: number; // instead of the palette
  attempts: number;
  clumped: boolean;
  scaleMin: number;
  scaleMax: number;
  maxSlope: number;
  maxAltitude: number;
  roadGap: number;
  sink: number;
  solid: number;
}

// Noise is sampled at position times frequency. Far from the origin even a slight
// change of frequency from place to place would smear it, so wavelengths cannot be
// blended and every biome must share them.
const wavelengths = {
  warpWavelength: 900,
  rangeWavelength: 2600,
  ridgeWavelength: 1200,
  hillWavelength: 260,
  canyonWavelength: 1500,
  canyonWarpWavelength: 420,
};

const mountainShape = {
  ...wavelengths,
  warpAmplitude: 90,
  rangeLow: -0.55,
  rangeHigh: 0.45,
  foothill: 0.22, // share of mountain height left in the valleys
  mountainHeight: 260,
  ridgeOctaves: 5, // may be a fraction between biomes: the last octave is then faint
  ridgeGain: 0.36,
  ridgeDetailGain: 1.6,
  plateauHeight: 95,
  plateauBand: 30,
  plateauStrength: 0.6,
  hillOctaves: 3,
  hillGain: 0.4,
  hillHeight: 5,
  // Cliffs: steep ground is cut into flat benches with near-vertical faces between.
  cliffSlopeThreshold: 0.62, // radians, where terraces start to appear
  cliffSlopeBand: 0.25, // and how much steeper they are complete
  cliffSlopeStep: 10, // metres over which steepness is judged
  terraceHeight: 22,
  terraceFace: 0.3, // share of each step taken by its face; never 0, which would be vertical
  terraceWander: 9, // metres the levels rise and fall, so benches are not ruled lines
  terraceStrength: 0.85,
  // Canyons: long winding channels through the lower country.
  canyonWarp: 70,
  canyonDepth: 42,
  canyonFloorShare: 0.75, // of the broad land height, before the depth is taken off
  canyonFloorHalf: 24, // metres from the centre line to the foot of the wall
  canyonWall: 30, // metres over which the wall rises
  canyonMinGradient: 0.35, // keeps junctions, where the mask is level, from spreading
  canyonRangeLow: 0.25, // canyons fade out as the mountains rise
  canyonRangeHigh: 0.7,
  // Rivers
  riverDensity: 1, // share of possible sources that are used
  riverBedWidth: 9,
  riverBankWidth: 9,
  riverCut: 3.4, // bed below the natural ground
};

/** Everything that shapes land. All numbers, so any two can be blended. */
export type BiomeShape = typeof mountainShape;

export interface BiomeConfig {
  shape: BiomeShape;
  /** One asset of each group per chunk: indices into config.scatter.assets. */
  scatter: number[][];
  // Colours multiply those of the time of day.
  fogTint: number;
  skyTint: number;
  sunTint: number;
  fogDensity: number;
}

// All lengths in metres. Changing any shape moves the golden heights.
export const MOUNTAIN_CONFIG: BiomeConfig = {
  shape: mountainShape,
  scatter: [[0], [1, 2], [3, 4, 5]],
  fogTint: 0xffffff,
  skyTint: 0xffffff,
  sunTint: 0xffffff,
  fogDensity: 1,
};

/** Rolling sand between broad mesas, with wide dry washes. */
export const DESERT_CONFIG: BiomeConfig = {
  shape: {
    ...wavelengths,
    warpAmplitude: 130,
    rangeLow: -0.3,
    rangeHigh: 0.6,
    foothill: 0.13,
    mountainHeight: 190,
    ridgeOctaves: 3,
    ridgeGain: 0.26,
    ridgeDetailGain: 1.3,
    plateauHeight: 78,
    plateauBand: 42,
    plateauStrength: 0.85,
    hillOctaves: 2,
    hillGain: 0.22,
    hillHeight: 8,
    cliffSlopeThreshold: 0.36,
    cliffSlopeBand: 0.2,
    cliffSlopeStep: 10,
    terraceHeight: 28,
    terraceFace: 0.34,
    terraceWander: 6,
    terraceStrength: 0.92,
    canyonWarp: 70,
    canyonDepth: 32,
    canyonFloorShare: 0.75,
    canyonFloorHalf: 34,
    canyonWall: 24,
    canyonMinGradient: 0.35,
    canyonRangeLow: 0.2,
    canyonRangeHigh: 0.6,
    riverDensity: 0.45,
    riverBedWidth: 15,
    riverBankWidth: 13,
    riverCut: 2.2,
  },
  scatter: [[6], [7, 8], [9, 10]],
  fogTint: 0xffe6c4,
  skyTint: 0xfff2e2,
  sunTint: 0xffecd2,
  fogDensity: 1.12,
};

export const config = {
  loop: {
    fixedDt: 1 / 60,
    maxFrameDelta: 0.1, // seconds; longer frames slow the game instead of spiralling
  },
  render: {
    exposure: 1,
  },
  camera: {
    fov: 60,
    near: 0.3,
    far: 2000,
  },
  world: {
    seed: 20261224,
    biomeWavelength: 5200,
    biomeWarp: 140, // metres the border wanders
    biomeBlendWidth: 400, // metres from pure mountains to pure desert; narrower shows as a seam
    biomeShiftX: 800, // moves the border, so the loop road runs through both
    biomeShiftZ: 5200,
    biomeSeconds: 2.5, // for the sky and fog to follow the ground
  },
  chunk: {
    size: 128,
    segments: [64, 32], // grid cells per side, by LOD
    normalEpsilon: 2, // same for every LOD, so lighting matches across them
    solidTiles: 4, // per side, where a tunnel makes a hole in the ground
    skirtDepth: 10, // hides cracks where two LODs meet
    lodRings: 3, // rings drawn at full detail
    maxInFlight: 4, // requests queued in the worker
    integrationsPerFrame: 1,
  },
  terrain: {
    slopeEpsilon: 1,
    maxRoadGradient: 0.18,
  },
  rivers: {
    regionHalf: 3000, // rivers exist within this distance of the origin
    sourceSpacing: 1000, // one possible source per square this wide
    sourceTries: 6,
    sourceMin: 55, // altitudes a source may have
    sourceMax: 130,
    stepLength: 32, // metres walked at a time, to the lowest of a ring of points
    ringPoints: 24,
    maxTurn: 0.1, // cosine of the sharpest turn in one step
    minDrop: 0.03, // metres every step and every point goes down by, at least
    escapeSteps: 14, // how far to look for a way out of a hollow, in steps
    maxCut: 16, // deepest trench it may dig to get out of a hollow
    maxLength: 6000,
    minLength: 700,
    mergeRadius: 45,
    smoothPasses: 3,
    pointSpacing: 8,
    depth: 1.1, // water above the bed
    freeboard: 0.4, // banks above the water
    leveeWidth: 14,
    leveeSlope: 0.55,
    minRadius: 26,
    bendRounds: 200,
    bankRounds: 12,
    rapidDrop: 2.6, // a steeper fall than this between points is gathered into waterfalls
    fallHeight: 11,
    waterfallThreshold: 4,
    waterReach: 0.7, // share of the bank the water runs under
    pieceSegments: 40,
    maxSprays: 3, // waterfalls with spray at once
    sprayParticles: 220,
    sprayHalf: 6, // metres
    sprayHalfHeight: 4,
    sprayRise: 1.6, // m/s
    spraySize: 1.6,
    sprayDistance: 220,
    lipStart: 0.32, // where between two points a waterfall's face stands
    lipEnd: 0.68,
  },
  // Kessler Null: a company town with no country around it.
  city: {
    name: 'KESSLER NULL',
    x: 960,
    z: 1200,
    blocks: 8, // per side
    pitch: 90, // metres from street to street
    streetHalf: 8,
    walk: 4,
    margin: 14, // level ground outside the last street
    falloff: 110, // over which the land returns to its natural height
    lift: 0.02,
    roadPenalty: 40, // keeps the country roads out
    marketShare: 0.22, // of the blocks at the edge
    flyers: 70,
    glowPixels: 1024,
    fogShare: 0.6, // of the fog, for the skyline
    viewDistance: 1100,
    dayNeon: 0.5,
    haze: 0x3b1d4a, // what the lights make of the sky at night
    smog: 0xb9a596, // multiplies the sky by day
    sunShare: 0.75,
    dayFill: 0.8, // extra light from all sides between the walls
    nightFill: 0.25,
    fogDensity: 1.35,
    corporateColours: [0x74849c, 0x5f6a80, 0x857e92, 0x6a858f],
    houseColours: [0xa39a8f, 0x8a969e, 0xa98a7e, 0x84848f],
    slumColours: [0xb26a4e, 0x6b8d96, 0x9a8f6c, 0x7e7e84, 0xb89658, 0x6a7f63],
    neon: [0xff2a8a, 0x18d8ff, 0xffd21a, 0xff5a1f, 0x8a4bff, 0x38ff9a],
    corporateSigns: 5, // the first ones are companies
    marketSign: 5,
    signs: [
      'OKORO HEAVY', 'VANTABLOC', 'HALCYON BIO', 'MERIDIAN DEBT', 'SABLE & VOSS',
      'NIGHT MARKET', 'RIPPERDOC', 'CHROME · CASH ONLY', 'NOODLES 24H', 'DATA BOUGHT',
      'SPARE LIMBS', 'COFFIN HOTEL', 'NO QUESTIONS', 'GHOST BAR', 'SYNTH-SKIN SALE', 'YOU ARE LEASED',
    ],
  },
  // Who lives in the city, what they want, and what they sell.
  street: {
    reach: 9, // metres from a place that count as being there
    talkKmh: 12,
    minTrip: 180,
    awayReach: 2600, // metres round the loop that contracts out of the city go
    startSeconds: 16,
    cityPace: 12.5, // m/s expected in the streets, and on the open road
    awayPace: 16,
    payPerMetre: 0.12,
    payPerCred: 0.04,
    slowClock: 1.25,
    fragileImpact: 5,
    startMoney: 100,
    wreckBill: 150,
    uneasy: 60, // humanity below which it starts to show
    hollow: 30,
    thoughtSeconds: 75,
    therapyPrice: 300,
    therapyGain: 10,
    ranks: [
      { cred: 0, name: 'Nobody' },
      { cred: 4, name: 'Errand' },
      { cred: 10, name: 'Runner' },
      { cred: 20, name: 'Known name' },
      { cred: 35, name: 'Untouchable' },
    ],
    // `at`: which street from the west, which block from the north.
    fixers: [
      {
        name: 'MAMA FERRO', at: [1, 3],
        about: 'Sells noodles at the front and people at the back. Remembers every debt.',
        jobs: [
          { title: 'Hot soup', brief: 'The bowl is real. What is under the noodles is none of your business.', stops: ['The hungry man'], pay: 120, cred: 1, away: false, fragile: false },
          { title: 'Three envelopes', brief: 'Three doors, three envelopes. Nobody signs, nobody saw you.', stops: ['First door', 'Second door', 'Third door'], pay: 160, cred: 2, away: false, fragile: false },
        ],
      },
      {
        name: 'QUILL', at: [4, 6],
        about: 'Trades in secrets. Knew your name before you had parked.',
        jobs: [
          { title: 'Listening post', brief: 'Sable & Voss leak data in three places. Drive past each one and let my box drink.', stops: ['Tap one', 'Tap two', 'Tap three'], pay: 220, cred: 2, away: false, fragile: false },
          { title: 'Dead man’s memory', brief: 'A neural core, still warm. It has a buyer in the hills and a timer inside.', stops: ['The buyer'], pay: 320, cred: 3, away: true, fragile: true },
        ],
      },
      {
        name: 'DEACON ROOK', at: [6, 1],
        about: 'Did security for Okoro Heavy until they downsized his spine.',
        jobs: [
          { title: 'Early retirement', brief: 'An accountant wants out of a lifetime contract. Get them past the city line before payroll notices.', stops: ['The safe road'], pay: 300, cred: 3, away: true, fragile: false },
          { title: 'There and back', brief: 'Collect a crate from the badlands and bring it home. If it hums, drive faster.', stops: ['The crate', 'The drop'], pay: 420, cred: 4, away: true, fragile: false },
        ],
      },
      {
        name: 'SISTER VOLT', at: [7, 5],
        about: 'Finds parts for people who cannot wait. Never asks who had them first.',
        jobs: [
          { title: 'One careful owner', brief: 'A pair of lungs on ice. Halcyon wants them back; a child wants them more.', stops: ['The clinic'], pay: 260, cred: 2, away: false, fragile: true },
          { title: 'Cold chain', brief: 'Two hearts, two tables, one cooler. Any knock and they are meat.', stops: ['First table', 'Second table'], pay: 340, cred: 3, away: false, fragile: true },
        ],
      },
    ],
    doctors: [
      { name: 'DOC MARROW', at: [2, 6], about: 'Clean hands, dirty tools. Everything is second-hand, including the hands.' },
      { name: 'DOC HALFPENNY', at: [5, 2], about: 'Lost a licence, kept the scalpel. Payment before anaesthetic.' },
    ],
    implants: [
      { name: 'THROTTLE NERVE', does: 'the engine pulls 25% harder', price: 500, humanity: 20, after: 'The car is a limb now. The other limbs feel borrowed.' },
      { name: 'GYRO SPINE', does: 'the tyres grip 15% better', price: 650, humanity: 20, after: 'You will never be dizzy again. You will miss it.' },
      { name: 'DERMAL PLATE', does: 'survive crashes 35% harder', price: 800, humanity: 25, after: 'You press your arm. Nobody answers.' },
      { name: 'SLOW CLOCK', does: 'contracts allow 25% more time', price: 900, humanity: 25, after: 'Seconds stretch. Friends talk so slowly now.' },
    ],
    throttleNerve: 1.25,
    gyroSpine: 1.15,
    dermalPlate: 1.35,
    praise: [
      'Do not spend it on rent.',
      'You were never here.',
      'They will ask for you again. That is not a compliment.',
      'Somebody is worse off. It is not you.',
      'Your name is worth a little more tonight.',
    ],
    thoughts: [
      'Whose hands are on the wheel?',
      'You try to remember your mother’s face. File not found.',
      'An advert plays behind your eyes. You cannot look away.',
      'Your heartbeat has a licence agreement.',
      'The rain feels like data.',
      'You laugh. It takes a moment to load.',
    ],
  },
  roads: {
    riverClearance: 27, // metres from a river where building costs extra
    riverPenalty: 10,
    regionHalf: 2000, // roads exist within this distance of the origin
    halfWidth: 4,
    shoulder: 3, // flat ground beside the road
    falloff: 28, // over which terrain returns to its natural height
    canyonFalloff: 60, // the same where a road crosses a canyon: a wide ramp
    loopNodes: 6,
    loopRadius: 1000,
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
    // Bridges and tunnels: stretches where the terrain is left alone.
    bridgeThreshold: 7, // metres of road above the ground
    tunnelThreshold: 8, // and below it, on both sides
    digDepth: 6.5, // a road this deep in a hill is lowered to make a tunnel
    maxDig: 5, // by at most this much
    shiftGrade: 0.022, // extra gradient this may add
    minSpanLength: 32,
    spanCheckWidth: 6.5, // the ground this far to each side must be clear too
    spanSpacing: 36, // from any other road, or another arm of the same one
    bridgeClearance: 1.6, // least height above the ground beside a river
    waterClearance: 3, // road above the water
    bridgeRamp: 8, // over which the ground falls away under a bridge
    tunnelRamp: 3, // and rises over a tunnel
    deckHalfWidth: 5,
    deckThickness: 0.9,
    parapetHeight: 0.9,
    pierSpacing: 24,
    pierMaxHeight: 45,
    boreHalfWidth: 5.2,
    boreWall: 3.4, // straight part of the wall, below the arch
    boreHeight: 6.4,
    boreMargin: 0.8, // terrain is cut this much wider than the bore
    boreFront: 1.1, // and from this far in front of the entrance
    portalHalfWidth: 9.5, // concrete block around each entrance, hiding the cut
    portalHeight: 9,
    portalOut: 4, // metres it reaches out of the hill, and into it
    portalIn: 8,
    lampSpacing: 12,
    structureDistance: 256, // metres within which bridges and tunnels are solid
    lift: 0.07, // road surface above the terrain it lies on
    meshStep: 2,
    pieceLength: 200,
    textureLength: 16,
  },
  terrainMaterial: {
    anisotropy: 4,
    grassSize: 9, // metres covered by one repeat
    rockSize: 14,
    snowSize: 12,
    grassTint: 0xd6ff70,
    dryTint: 0xf2e08a,
    rockTint: 0xc9bfb4,
    snowTint: 0xf4f8ff,
    sandTint: 0xe0b074,
    sandDarkTint: 0xc78a55,
    redRockTint: 0xd98a5c,
    desertSnowLine: 130, // metres higher than in the mountains
    rippleLength: 1.1, // metres between ripples in the sand
    snowLow: 150, // altitude where snow starts, and where it covers everything
    snowHigh: 185,
    rockSlopeLow: 0.5, // radians: grass below, rock above
    rockSlopeHigh: 0.72,
  },
  scatter: {
    // Share of instances drawn, by distance in chunks from the player.
    densityByRing: [1, 1, 1, 0.8, 0.6, 0.4, 0.25],
    maxHeight: 16, // tallest asset, for culling
    shadowRings: 1,
    forestWavelength: 420,
    treelineBand: 60,
    // Slopes in radians, altitudes and gaps in metres. Solid: radius the car can hit, times scale.
    assets: [
      { model: 'tree_pineTallA_detailed', attempts: 80, clumped: true, scaleMin: 5, scaleMax: 9, maxSlope: 0.55, maxAltitude: 165, roadGap: 4, sink: 0.03, solid: 0.05 },
      { model: 'tree_pineRoundC', attempts: 90, clumped: true, scaleMin: 5, scaleMax: 8, maxSlope: 0.5, maxAltitude: 130, roadGap: 5, sink: 0.03, solid: 0.05 },
      { model: 'tree_pineDefaultA', attempts: 90, clumped: true, scaleMin: 4, scaleMax: 8, maxSlope: 0.55, maxAltitude: 155, roadGap: 4, sink: 0.03, solid: 0.05 },
      { model: 'rock_largeA', attempts: 22, clumped: false, scaleMin: 2, scaleMax: 5, maxSlope: 0.5, maxAltitude: 230, roadGap: 5, sink: 0.12, solid: 0.3 },
      { model: 'rock_largeC', attempts: 22, clumped: false, scaleMin: 1.5, scaleMax: 4, maxSlope: 0.5, maxAltitude: 230, roadGap: 5, sink: 0.12, solid: 0.3 },
      { model: 'rock_tallC', attempts: 16, clumped: false, scaleMin: 2, scaleMax: 5, maxSlope: 0.45, maxAltitude: 230, roadGap: 6, sink: 0.14, solid: 0.3 },
      { model: 'cactus', attempts: 34, clumped: false, scaleMin: 3, scaleMax: 6.5, maxSlope: 0.4, maxAltitude: 140, roadGap: 4, sink: 0.03, solid: 0.09 },
      { model: 'cactusSmall', attempts: 40, clumped: false, scaleMin: 0.8, scaleMax: 1.8, maxSlope: 0.45, maxAltitude: 160, roadGap: 4, sink: 0.05, solid: 0.3 },
      { model: 'dryBush', attempts: 60, clumped: false, scaleMin: 0.7, scaleMax: 1.6, maxSlope: 0.5, maxAltitude: 180, roadGap: 4, sink: 0.05, solid: 0 },
      { model: 'rock_largeA', colour: 0xb0714a, attempts: 16, clumped: false, scaleMin: 2, scaleMax: 6, maxSlope: 0.5, maxAltitude: 230, roadGap: 5, sink: 0.12, solid: 0.3 },
      { model: 'rock_tallC', colour: 0xb8794f, attempts: 14, clumped: false, scaleMin: 2, scaleMax: 7, maxSlope: 0.45, maxAltitude: 230, roadGap: 6, sink: 0.14, solid: 0.3 },
    ] as ScatterAsset[],
    // Colours for the models' materials, by name.
    palette: {
      leafsDark: 0x3f6b3a,
      woodBarkDark: 0x5b4332,
      dirt: 0x8d857c,
      grass: 0x7d8f4e,
      _defaultMat: 0x8d857c,
    },
  },
  sky: {
    startTime: 0.36,
    fogReach: 1.75, // fog thickness at the edge of the loaded terrain
    sunTilt: 0.35,
    moonElevation: -0.14,
    minLightElevation: 0.12, // keeps shadows finite at dawn and dusk
    shadowHalf: 45, // metres around the car
    shadowDistance: 150,
    // Blended by the sine of the sun's elevation.
    looks: [
      // Direct light is zero at moonElevation, where the sun hands over to the moon.
      { elevation: -0.4, zenith: 0x0d1730, horizon: 0x24344f, sun: 0xa9c0ea, sunIntensity: 1.5, fillIntensity: 4 },
      { elevation: -0.14, zenith: 0x16223f, horizon: 0x4a4a62, sun: 0xff8a4a, sunIntensity: 0, fillIntensity: 2.6 },
      { elevation: -0.03, zenith: 0x24365f, horizon: 0x9a6a62, sun: 0xff8a4a, sunIntensity: 0.6, fillIntensity: 1.5 },
      { elevation: 0.08, zenith: 0x3f659f, horizon: 0xf0a878, sun: 0xffa056, sunIntensity: 2.6, fillIntensity: 1 },
      { elevation: 0.35, zenith: 0x3a7bc8, horizon: 0xc3d6e4, sun: 0xffe2b8, sunIntensity: 3.6, fillIntensity: 1.3 },
      { elevation: 1, zenith: 0x2a6cc0, horizon: 0xb9d3e8, sun: 0xfff4e2, sunIntensity: 4, fillIntensity: 1.5 },
    ],
  },
  weather: {
    // Seconds for the ground to cover about two thirds of a change.
    wetSeconds: 12,
    drySeconds: 60,
    coverSeconds: 20,
    meltSeconds: 75,
    boxHalf: 24, // metres around the camera that hold particles
    boxHalfHeight: 14,
    rainFall: 26, // m/s
    rainWind: 3.5,
    rainLength: 0.55, // metres
    snowSize: 0.075,
    snowFall: 1.7,
    snowWind: 0.8,
    snowDrift: 1.1,
    snowDriftRate: 1.3,
    wetFog: 1.5, // share of extra fog when soaked
    snowFog: 1,
    wetTint: 0x8f979e, // multiplies the ground colour
    wetRoughness: 0.35,
    snowLineDrop: 210, // metres the snow line comes down under full cover
    defaultIntensity: 0.6,
    cycleSeconds: 200, // automatic weather
    changeSeconds: 25,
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
    angularDamping: 2.5,
    // Only with all four wheels off the ground: stops jumps turning into rollovers.
    airAngularDamping: 4,
    airLevelling: 8000, // N m, towards upright
    airCalmKmh: 85, // both fade out between these speeds: fast jumps are dangerous
    airWildKmh: 125,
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
    brakeForce: 17000,
    brakeFront: 0.6,
    handbrakeForce: 9000,
    handbrakeGrip: 0.55, // sliding grip of the locked rear wheels
    holdSpeed: 0.7, // m/s
    tyreGrip: 1.6,
    gripMultiplier: { clear: 1, wet: 0.78, snow: 0.55 }, // blended by wetness and snow cover
    tyreStiffness: 27, // per metre of tread deflection, times load
    tyreDamping: 2.2,
    tyreRelaxation: 0.4,
    rollInfluence: 0.35, // 0: never leans, 1: full physical lever arm
    maxSteer: 0.6,
    steerGrip: 1.35, // cornering, in g, that a held key asks for; below tyreGrip, so it rarely slides
    steerSlip: 0.05,
    steerRate: 5,
    steerReturnRate: 9,
    pedalRate: 6,
  },
  // What wrecks the car, outside creative mode.
  crash: {
    impact: 19, // m/s lost in one physics step
    roofSeconds: 2,
    scatterHalfWidth: 0.6, // narrower than the car, so clipping one is forgiven
    scatterKmh: 110, // slower than this, the car passes through trees and rocks
    scatterSpeedKept: 0.15,
    lines: [
      'The mountain always wins.',
      'Speed has a price. You just paid it.',
      'Fast. Fearless. Finished.',
      'Gravity sends its regards.',
      'Legends never brake. That is why they are legends, and not drivers.',
    ],
  },
  // Fits Kenney's SUV to the physics body above.
  carModel: {
    scale: 1.55,
    bodyHeight: 0.81, // body centre above the ground at rest
    centreZ: 0.1, // model units: midpoint between the axles
    wheelInset: 0.125, // model units
  },
  chase: {
    distance: 7.5,
    distancePerSpeed: 0.05, // extra metres per m/s
    height: 2.8,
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
    hoodY: 0.75,
    hoodZ: 1.15,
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
  quality: {
    low: { weatherParticles: 1500, viewRadius: 5, scatterDensity: 0.4, shadowMapSize: 0, maxPixelRatio: 0.7, detail: false },
    medium: { weatherParticles: 4000, viewRadius: 6, scatterDensity: 0.75, shadowMapSize: 1024, maxPixelRatio: 1, detail: true },
    high: { weatherParticles: 8000, viewRadius: 8, scatterDensity: 1, shadowMapSize: 2048, maxPixelRatio: 1.25, detail: true },
  },
  session: {
    defaultQuality: 'medium' as const,
    autosaveSeconds: 30,
    dayLength: 1200, // seconds, when time is set to pass
  },
  minimap: {
    size: 180, // pixels
    range: 420, // metres from the middle to the edge
    minRange: 150,
    maxRange: 2500,
    holdSeconds: 3, // after dragging, before it goes back to the car
    returnSeconds: 0.35,
  },
  // The full-screen map, opened with M.
  worldMap: {
    tilePixels: 128,
    startScale: 4, // metres per pixel
    minScale: 0.75,
    maxScale: 24,
    minLevel: 0, // tiles are drawn at 2^level metres per pixel
    maxLevel: 5,
    zoomSpeed: 0.0012,
    maxTiles: 500,
    maxWorkers: 4,
    maxInFlight: 3, // per worker
    clickSlack: 6, // pixels the pointer may move and still count as a click
    low: [124, 150, 74],
    high: [168, 160, 104],
    forest: [54, 92, 52],
    rock: [138, 124, 108],
    snow: [240, 245, 252],
    sandLow: [222, 184, 124],
    sandHigh: [206, 150, 96],
    redRock: [168, 98, 66],
    street: [84, 88, 104],
    cityBlock: [44, 40, 58],
    tower: [150, 70, 190],
    water: [62, 118, 150],
  },
  audio: {
    gearTops: [35, 65, 95, 125, 150], // km/h
    gearOverlap: 0.55,
    idleHz: 50,
    topHz: 105,
    partials: [1, 2.005, 3], // slightly off, so the tone drifts instead of droning
    partialGains: [0.4, 0.35, 0.25],
    engineGain: 0.26, // idling; revs and throttle add to it
    engineRevGain: 0.02,
    engineThrottleGain: 0.04,
    engineCutoff: 320, // Hz; higher is brighter and buzzier
    engineRevCutoff: 180,
    engineThrottleCutoff: 120,
    engineSmoothing: 0.22, // seconds; softens gear changes and the pedal
    windGain: 0.11,
  },
  metrics: {
    refreshMs: 250,
    rateWindow: 5, // seconds averaged for chunks/s
    // HUD rows, in order. Rows with no data yet read n/a.
    timings: ['worker gen', 'integration', 'collider', 'rapier step', 'minimap'],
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
