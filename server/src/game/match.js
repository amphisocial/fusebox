import {
  COLS, ROWS, T, PU, HALF, FUSE_TIME, BLAST_TIME, BASE_SPEED, SPEED_STEP,
  MAX_SPEED_LVL, MAX_BOMBS, MAX_RANGE, START_BOMBS, START_RANGE,
  ROUND_TIME, SUDDEN_DEATH_AT, SD_INTERVAL, POWERUP_CHANCE,
  SPAWNS, idx, inBounds,
} from './constants.js';
import { makeGrid, spiralOrder, rng } from './grid.js';

const EPS = 1e-4;
const SPIRAL = spiralOrder();

export class Match {
  constructor(players, seed) {
    this.players = players; // [{pid, name, bot, slot}]
    this.seed = seed >>> 0;
    this.rand = rng(this.seed ^ 0x9e3779b9);
    this.round = 0;
    this.tick = 0;
    this.startRound(1);
  }

  startRound(n) {
    this.round = n;
    this.elapsed = 0;
    this.tick = 0;
    this.over = false;
    this.winner = null;
    this.grid = makeGrid(this.seed + n * 7919);
    this.fire = new Float32Array(COLS * ROWS);
    this.bombs = [];
    this.powerups = new Map(); // "x,y" -> kind
    this.diffs = [];
    this.sdIndex = 0;
    this.sdTimer = 0;

    for (const p of this.players) {
      const s = SPAWNS[p.slot];
      p.x = s.x + 0.5;
      p.y = s.y + 0.5;
      p.dir = 2;
      p.alive = true;
      p.maxBombs = START_BOMBS;
      p.range = START_RANGE;
      p.speedLvl = 0;
      p.live = 0;
      p.in = { ax: 0, ay: 0, drop: false };
      p.bot = p.bot || false;
      p.botPath = [];
      p.botTimer = 0;
    }
  }

  tileAt(x, y) { return inBounds(x, y) ? this.grid[idx(x, y)] : T.SOLID; }

  setTile(x, y, t) {
    this.grid[idx(x, y)] = t;
    this.diffs.push([x, y, t]);
  }

  bombAt(x, y) {
    for (const b of this.bombs) if (b.x === x && b.y === y) return b;
    return null;
  }

  speedOf(p) { return BASE_SPEED + p.speedLvl * SPEED_STEP; }

  // --- collision -----------------------------------------------------------

  blockedFor(p, cx, cy) {
    const t = this.tileAt(cx, cy);
    if (t !== T.EMPTY) return true;
    const b = this.bombAt(cx, cy);
    if (b && !b.ghost.has(p.pid)) return true;
    return false;
  }

  slide(p, dx, dy, dist) {
    let nx = p.x + dx * dist;
    let ny = p.y + dy * dist;

    if (dx !== 0) {
      const edge = nx + dx * HALF;
      const cx = Math.floor(edge);
      const c1 = Math.floor(ny - HALF + EPS);
      const c2 = Math.floor(ny + HALF - EPS);
      if (this.blockedFor(p, cx, c1) || this.blockedFor(p, cx, c2)) {
        nx = dx > 0 ? cx - HALF - EPS : cx + 1 + HALF + EPS;
      }
    } else {
      const edge = ny + dy * HALF;
      const cy = Math.floor(edge);
      const c1 = Math.floor(nx - HALF + EPS);
      const c2 = Math.floor(nx + HALF - EPS);
      if (this.blockedFor(p, c1, cy) || this.blockedFor(p, c2, cy)) {
        ny = dy > 0 ? cy - HALF - EPS : cy + 1 + HALF + EPS;
      }
    }
    p.x = nx; p.y = ny;
  }

  static snapToward(v, target, maxStep) {
    const d = target - v;
    if (Math.abs(d) <= maxStep) return target;
    return v + Math.sign(d) * maxStep;
  }

  stepPlayer(p, dt) {
    let ax = p.in.ax | 0, ay = p.in.ay | 0;
    if (ax !== 0 && ay !== 0) ay = 0; // 4-directional, like the classics
    if (ax === 0 && ay === 0) return;

    const step = this.speedOf(p) * dt;
    if (ax !== 0) {
      // Pull into the middle of the row first — this is what makes corners forgiving.
      p.y = Match.snapToward(p.y, Math.floor(p.y) + 0.5, step);
      this.slide(p, Math.sign(ax), 0, step);
      p.dir = ax > 0 ? 1 : 3;
    } else {
      p.x = Match.snapToward(p.x, Math.floor(p.x) + 0.5, step);
      this.slide(p, 0, Math.sign(ay), step);
      p.dir = ay > 0 ? 2 : 0;
    }
  }

  // --- bombs ---------------------------------------------------------------

  dropBomb(p) {
    if (!p.alive || p.live >= p.maxBombs) return;
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    if (this.bombAt(cx, cy)) return;
    if (this.tileAt(cx, cy) !== T.EMPTY) return;

    const ghost = new Set();
    for (const q of this.players) {
      if (q.alive && this.overlapsCell(q, cx, cy)) ghost.add(q.pid);
    }
    this.bombs.push({ x: cx, y: cy, fuse: FUSE_TIME, owner: p.pid, range: p.range, ghost });
    p.live++;
  }

  overlapsCell(q, cx, cy) {
    return q.x + HALF > cx && q.x - HALF < cx + 1 && q.y + HALF > cy && q.y - HALF < cy + 1;
  }

  explode(bomb, queue) {
    const owner = this.players.find((p) => p.pid === bomb.owner);
    if (owner) owner.live = Math.max(0, owner.live - 1);

    this.ignite(bomb.x, bomb.y, queue);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) {
      for (let r = 1; r <= bomb.range; r++) {
        const x = bomb.x + dx * r, y = bomb.y + dy * r;
        const t = this.tileAt(x, y);
        if (t === T.SOLID || t === T.WALL) break;
        if (t === T.CRATE) {
          this.setTile(x, y, T.EMPTY);
          // Ignite first: ignite() clears power-ups off a cell, so revealing the
          // drop before the flame lands would wipe it the instant it appeared.
          this.ignite(x, y, queue);
          this.maybeDropPowerup(x, y);
          break;
        }
        this.ignite(x, y, queue);
      }
    }
  }

  ignite(x, y, queue) {
    if (!inBounds(x, y)) return;
    this.fire[idx(x, y)] = BLAST_TIME;
    this.powerups.delete(`${x},${y}`);
    const chained = this.bombAt(x, y);
    if (chained && !chained.done) {
      chained.done = true;
      queue.push(chained);
    }
  }

  maybeDropPowerup(x, y) {
    if (this.rand() >= POWERUP_CHANCE) return;
    const r = this.rand();
    const kind = r < 0.4 ? PU.FUSE : r < 0.8 ? PU.BLAST : PU.SPEED;
    this.powerups.set(`${x},${y}`, kind);
  }

  // --- sudden death --------------------------------------------------------

  stepSuddenDeath(dt) {
    if (this.elapsed < SUDDEN_DEATH_AT) return;
    this.sdTimer -= dt;
    while (this.sdTimer <= 0 && this.sdIndex < SPIRAL.length) {
      const [x, y] = SPIRAL[this.sdIndex++];
      this.sdTimer += SD_INTERVAL;
      if (this.tileAt(x, y) === T.SOLID) continue;
      this.setTile(x, y, T.WALL);
      this.powerups.delete(`${x},${y}`);
      const b = this.bombAt(x, y);
      if (b) {
        const owner = this.players.find((p) => p.pid === b.owner);
        if (owner) owner.live = Math.max(0, owner.live - 1);
        this.bombs = this.bombs.filter((q) => q !== b);
      }
      for (const p of this.players) {
        if (p.alive && Math.floor(p.x) === x && Math.floor(p.y) === y) this.kill(p);
      }
    }
  }

  kill(p) {
    if (!p.alive) return;
    p.alive = false;
    p.in = { ax: 0, ay: 0, drop: false };
  }

  // --- main tick -----------------------------------------------------------

  step(dt) {
    if (this.over) return;
    this.tick++;
    this.elapsed += dt;

    for (const p of this.players) if (p.alive) this.stepPlayer(p, dt);

    // Ghosting expires once you've actually stepped off your own fuse.
    for (const b of this.bombs) {
      if (!b.ghost.size) continue;
      for (const pid of [...b.ghost]) {
        const q = this.players.find((p) => p.pid === pid);
        if (!q || !this.overlapsCell(q, b.x, b.y)) b.ghost.delete(pid);
      }
    }

    for (const p of this.players) {
      if (p.alive && p.in.drop) { this.dropBomb(p); p.in.drop = false; }
    }

    const queue = [];
    for (const b of this.bombs) {
      b.fuse -= dt;
      if (b.fuse <= 0 && !b.done) { b.done = true; queue.push(b); }
    }
    while (queue.length) this.explode(queue.shift(), queue);
    this.bombs = this.bombs.filter((b) => !b.done);

    for (let i = 0; i < this.fire.length; i++) {
      if (this.fire[i] > 0) this.fire[i] = Math.max(0, this.fire[i] - dt);
    }

    this.stepSuddenDeath(dt);

    for (const p of this.players) {
      if (!p.alive) continue;
      const cx = Math.floor(p.x), cy = Math.floor(p.y);
      if (this.fire[idx(cx, cy)] > 0) { this.kill(p); continue; }
      const key = `${cx},${cy}`;
      const pu = this.powerups.get(key);
      if (pu) {
        this.powerups.delete(key);
        if (pu === PU.FUSE) p.maxBombs = Math.min(MAX_BOMBS, p.maxBombs + 1);
        else if (pu === PU.BLAST) p.range = Math.min(MAX_RANGE, p.range + 1);
        else p.speedLvl = Math.min(MAX_SPEED_LVL, p.speedLvl + 1);
      }
    }

    const alive = this.players.filter((p) => p.alive);
    if (alive.length <= 1) {
      this.over = true;
      this.winner = alive.length === 1 ? alive[0].pid : null;
    } else if (this.elapsed >= ROUND_TIME) {
      this.over = true;
      this.winner = null;
    }
  }

  // --- wire format ---------------------------------------------------------

  snapshot() {
    const r2 = (v) => Math.round(v * 100) / 100;
    const blast = [];
    for (let y = 1; y < ROWS - 1; y++) {
      for (let x = 1; x < COLS - 1; x++) {
        if (this.fire[idx(x, y)] > 0) blast.push([x, y]);
      }
    }
    const up = [];
    for (const [k, v] of this.powerups) {
      const [x, y] = k.split(',');
      up.push([+x, +y, v]);
    }
    const snap = {
      t: 's',
      k: this.tick,
      tl: r2(Math.max(0, ROUND_TIME - this.elapsed)),
      sd: this.elapsed >= SUDDEN_DEATH_AT ? 1 : 0,
      p: this.players.map((p) => [p.pid, r2(p.x), r2(p.y), p.alive ? 1 : 0, p.dir, p.maxBombs, p.range, p.speedLvl]),
      b: this.bombs.map((b) => [b.x, b.y, r2(b.fuse), b.range]),
      f: blast,
      u: up,
      d: this.diffs,
    };
    this.diffs = [];
    return snap;
  }
}
