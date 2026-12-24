// Every tunable constant lives here.
export const config = {
  loop: {
    fixedDt: 1 / 60,
    maxFrameDelta: 0.1, // seconds; longer frames slow the game instead of spiralling
    reportInterval: 2, // seconds between console frame-time reports
  },
  render: {
    maxPixelRatio: 2,
    exposure: 1,
    clearColor: 0x20242a,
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
    segments: 64, // 65 x 65 vertices
  },
  // All lengths in metres. Changing any of these moves the golden heights.
  terrain: {
    warpWavelength: 900,
    warpAmplitude: 90,
    rangeWavelength: 2600,
    rangeLow: -0.55,
    rangeHigh: 0.45,
    foothill: 0.22, // share of mountain height left in the valleys
    mountainHeight: 300,
    ridgeWavelength: 1100,
    ridgeOctaves: 5,
    ridgeGain: 0.42,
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
  // Placeholder scene for task 1.1.
  cube: {
    color: 0x808080,
    spin: 0.8, // radians per second
    sunIntensity: 3,
    fillIntensity: 0.6,
  },
};
