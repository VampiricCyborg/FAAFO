// The only source of randomness in src/. Both functions are pure integer maths,
// so results are identical on every machine.

export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return h ^ (h >>> 16);
}

/** Stable unsigned 32-bit seed for a pair of integer coordinates. */
export function hashCoords(seed: number, x: number, z: number): number {
  let h = mix((seed | 0) ^ 0x9e3779b9);
  h = mix((h + Math.imul(x | 0, 0x27d4eb2f)) | 0);
  h = mix((h + Math.imul(z | 0, 0x165667b1)) | 0);
  return h >>> 0;
}
