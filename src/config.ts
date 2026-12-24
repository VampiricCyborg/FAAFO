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
  // Placeholder scene for task 1.1.
  cube: {
    color: 0x808080,
    spin: 0.8, // radians per second
    sunIntensity: 3,
    fillIntensity: 0.6,
  },
};
