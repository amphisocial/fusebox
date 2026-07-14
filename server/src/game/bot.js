import { COLS, ROWS, T, idx, inBounds } from './constants.js';

// A deliberately fallible bot. It escapes blasts, farms crates and pressures
// players — but it hesitates, so a human can beat it.
const THINK_EVERY = 0.35;

function dangerMap(m) {
  const d = new Uint8Array(COLS * ROWS);
  for (let i = 0; i < d.length; i++) if (m.fire[i] > 0) d[i] = 1;
  for (const b of m.bombs) {
    d[idx(b.x, b.y)] = 1;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let r = 1; r <= b.range; r++) {
        const x = b.x + dx * r, y = b.y + dy * r;
        if (!inBounds(x, y)) break;
        const t = m.grid[idx(x, y)];
        if (t === T.SOLID || t === T.WALL) break;
        d[idx(x, y)] = 1;
        if (t === T.CRATE) break;
      }
    }
  }
  return d;
}

function walkable(m, p, x, y) {
  if (!inBounds(x, y)) return false;
  if (m.grid[idx(x, y)] !== T.EMPTY) return false;
  const b = m.bombAt(x, y);
  if (b && !b.ghost.has(p.pid)) return false;
  return true;
}

// Breadth-first search from the bot's cell.
//   accept(x, y) -> is this a goal?
//   avoid(x, y)  -> refuse to walk onto this cell
// Escaping a blast means walking *through* threatened cells, so the caller
// decides what counts as impassable — not this function.
function bfs(m, p, accept, avoid) {
  const sx = Math.floor(p.x), sy = Math.floor(p.y);
  const prev = new Int32Array(COLS * ROWS).fill(-1);
  const seen = new Uint8Array(COLS * ROWS);
  const q = [[sx, sy]];
  seen[idx(sx, sy)] = 1;
  let head = 0;
  while (head < q.length) {
    const [x, y] = q[head++];
    if ((x !== sx || y !== sy) && accept(x, y)) {
      const path = [];
      let cur = idx(x, y);
      while (cur !== idx(sx, sy)) {
        path.push([cur % COLS, Math.floor(cur / COLS)]);
        cur = prev[cur];
      }
      return path.reverse();
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!inBounds(nx, ny) || seen[idx(nx, ny)]) continue;
      if (!walkable(m, p, nx, ny)) continue;
      if (avoid && avoid(nx, ny)) continue;
      seen[idx(nx, ny)] = 1;
      prev[idx(nx, ny)] = idx(x, y);
      q.push([nx, ny]);
    }
  }
  return null;
}

// Walking into live fire is instant death; walking across a cell some fuse will
// eventually reach is just Tuesday.
const onFire = (m) => (x, y) => m.fire[idx(x, y)] > 0;

function escapeRoute(m, p, danger) {
  return bfs(m, p, (x, y) => !danger[idx(x, y)], onFire(m));
}

function nextToCrate(m, x, y) {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (m.tileAt(x + dx, y + dy) === T.CRATE) return true;
  }
  return false;
}

function nextToEnemy(m, p, x, y) {
  for (const q of m.players) {
    if (q.pid === p.pid || !q.alive) continue;
    if (Math.abs(Math.floor(q.x) - x) + Math.abs(Math.floor(q.y) - y) <= 2) return true;
  }
  return false;
}

// Would dropping here leave us a way out?
function hasEscape(m, p) {
  const cx = Math.floor(p.x), cy = Math.floor(p.y);
  const fake = { x: cx, y: cy, fuse: 1, owner: p.pid, range: p.range, ghost: new Set([p.pid]) };
  m.bombs.push(fake);
  const d = dangerMap(m);
  const out = escapeRoute(m, p, d);
  m.bombs.pop();
  return !!out && out.length <= 8;
}

export function botThink(m, p, dt) {
  p.botTimer -= dt;
  if (p.botTimer > 0) { follow(m, p); return; }
  p.botTimer = THINK_EVERY;

  const danger = dangerMap(m);
  const here = idx(Math.floor(p.x), Math.floor(p.y));

  // 1. On fire? Run.
  if (danger[here]) {
    p.botPath = escapeRoute(m, p, danger) || [];
    follow(m, p);
    return;
  }

  // 2. Somewhere useful to bomb, with a way out?
  const cx = Math.floor(p.x), cy = Math.floor(p.y);
  const worthBombing = nextToCrate(m, cx, cy) || nextToEnemy(m, p, cx, cy);
  if (worthBombing && p.live < p.maxBombs && !m.bombAt(cx, cy) && hasEscape(m, p)) {
    p.in.drop = true;
    p.botPath = [];
    p.botTimer = 0.12; // re-plan almost immediately so we actually flee
    return;
  }

  // 3. Go shopping: power-ups first, then crates, then hunt.
  const unsafe = (x, y) => danger[idx(x, y)] !== 0;
  p.botPath =
    bfs(m, p, (x, y) => m.powerups.has(`${x},${y}`), unsafe) ||
    bfs(m, p, (x, y) => nextToCrate(m, x, y), unsafe) ||
    bfs(m, p, (x, y) => nextToEnemy(m, p, x, y), unsafe) ||
    [];
  follow(m, p);
}

function follow(m, p) {
  p.in.ax = 0; p.in.ay = 0;
  if (!p.botPath || !p.botPath.length) return;
  const [tx, ty] = p.botPath[0];
  const gx = tx + 0.5, gy = ty + 0.5;
  if (Math.abs(p.x - gx) < 0.12 && Math.abs(p.y - gy) < 0.12) {
    p.botPath.shift();
    return;
  }
  if (Math.abs(gx - p.x) > 0.08) p.in.ax = Math.sign(gx - p.x);
  else if (Math.abs(gy - p.y) > 0.08) p.in.ay = Math.sign(gy - p.y);
}
