import { COLS, ROWS, T, SPAWNS, CRATE_DENSITY, idx } from './constants.js';

// Small deterministic PRNG so a match can be replayed from a seed if you ever want it.
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

export function makeGrid(seed) {
  const rand = rng(seed);
  const g = new Uint8Array(COLS * ROWS);

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const border = x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
      const pillar = x % 2 === 0 && y % 2 === 0;
      g[idx(x, y)] = border || pillar ? T.SOLID : T.EMPTY;
    }
  }

  // Keep the spawn pockets clear so nobody blows up on frame one.
  const safe = new Set();
  for (const s of SPAWNS) {
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (Math.abs(x - s.x) + Math.abs(y - s.y) <= 2) safe.add(idx(x, y));
      }
    }
  }

  for (let i = 0; i < g.length; i++) {
    if (g[i] === T.EMPTY && !safe.has(i) && rand() < CRATE_DENSITY) g[i] = T.CRATE;
  }
  return g;
}

// Inward spiral over the playable interior — the order walls drop in sudden death.
export function spiralOrder() {
  const out = [];
  let x0 = 1, y0 = 1, x1 = COLS - 2, y1 = ROWS - 2;
  while (x0 <= x1 && y0 <= y1) {
    for (let x = x0; x <= x1; x++) out.push([x, y0]);
    for (let y = y0 + 1; y <= y1; y++) out.push([x1, y]);
    if (y0 < y1) for (let x = x1 - 1; x >= x0; x--) out.push([x, y1]);
    if (x0 < x1) for (let y = y1 - 1; y > y0; y--) out.push([x0, y]);
    x0++; y0++; x1--; y1--;
  }
  return out;
}

// Pack the grid as a compact string (one char per tile) for the round-start message.
export function packGrid(g) {
  let s = '';
  for (let i = 0; i < g.length; i++) s += String.fromCharCode(48 + g[i]);
  return s;
}
