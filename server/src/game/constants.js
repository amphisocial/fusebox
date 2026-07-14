// Fusebox — authoritative game constants.
// Keep in sync with client/autoload/GameState.gd (the client mirrors a few of these
// for local prediction only; the server is always the source of truth).

export const COLS = 15;
export const ROWS = 13;

export const TICK_HZ = 20;
export const DT = 1 / TICK_HZ;

// Tile ids
export const T = { EMPTY: 0, SOLID: 1, CRATE: 2, WALL: 3 };

// Power-up ids
export const PU = { FUSE: 1, BLAST: 2, SPEED: 3 };

export const HALF = 0.32; // player hitbox half-extent, in cells

export const FUSE_TIME = 2.4;   // seconds before a fuse blows
export const BLAST_TIME = 0.45; // seconds a blast cell stays lethal

export const BASE_SPEED = 4.6;  // cells / second
export const SPEED_STEP = 0.7;
export const MAX_SPEED_LVL = 4;
export const MAX_BOMBS = 6;
export const MAX_RANGE = 7;

export const START_BOMBS = 1;
export const START_RANGE = 2;

export const ROUND_TIME = 100;      // hard cap, seconds
export const SUDDEN_DEATH_AT = 65;  // elapsed seconds when the walls start closing
export const SD_INTERVAL = 0.28;    // seconds between each wall drop

export const ROUND_WINS_NEEDED = 3; // best of 5
export const ROUND_INTERMISSION = 2.2;
export const MATCH_END_LINGER = 9;

export const CRATE_DENSITY = 0.72;
export const POWERUP_CHANCE = 0.34;

export const MAX_PLAYERS = 3;

// Triangle spawn: top-left, top-right, bottom-centre.
export const SPAWNS = [
  { x: 1, y: 1 },
  { x: COLS - 2, y: 1 },
  { x: 7, y: ROWS - 2 },
];

export const COLORS = ['#ff4d6d', '#4dd2ff', '#ffd24d'];

export const idx = (x, y) => y * COLS + x;
export const inBounds = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
