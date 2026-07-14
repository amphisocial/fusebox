import { Room } from './room.js';
import { DT, TICK_HZ, MAX_PLAYERS } from './game/constants.js';
import { config } from './config.js';

const BOT_NAMES = ['Ash-9', 'Vex-7', 'Nyx-3', 'Rook-5', 'Zed-1'];

export class Lobby {
  constructor() {
    this.queue = [];   // connections waiting for a match
    this.rooms = new Set();
    // One loop for every room. Cheaper than a timer per room, and easier to reason about.
    this.loop = setInterval(() => this.tick(), 1000 / TICK_HZ);
    this.loop.unref?.();
  }

  enqueue(conn) {
    if (conn.room || this.queue.includes(conn)) return;
    conn.queuedAt = Date.now();
    this.queue.push(conn);
    this.broadcastQueue();
    this.tryMatch();
  }

  dequeue(conn) {
    const i = this.queue.indexOf(conn);
    if (i >= 0) { this.queue.splice(i, 1); this.broadcastQueue(); }
  }

  broadcastQueue() {
    for (const c of this.queue) {
      c.send({ t: 'queued', waiting: this.queue.length, need: MAX_PLAYERS });
    }
  }

  tryMatch() {
    while (this.queue.length >= MAX_PLAYERS) {
      this.spawnRoom(this.queue.splice(0, MAX_PLAYERS));
    }
  }

  // Nobody around? Don't make them stare at a spinner — send in the bots.
  fillWithBots() {
    if (!this.queue.length) return;
    const oldest = this.queue[0];
    if (Date.now() - oldest.queuedAt < config.botFillAfter * 1000) return;

    const humans = this.queue.splice(0, MAX_PLAYERS);
    this.spawnRoom(humans);
  }

  spawnRoom(conns) {
    const seats = conns.map((c) => ({ name: c.user.name, bot: false, conn: c }));
    const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
    while (seats.length < MAX_PLAYERS) {
      seats.push({ name: names.pop() || 'Bot', bot: true, conn: null });
    }
    const room = new Room(seats, (r) => this.rooms.delete(r));
    this.rooms.add(room);
    return room;
  }

  tick() {
    this.fillWithBots();
    for (const r of this.rooms) {
      try {
        r.tick(DT);
      } catch (e) {
        console.error('[fusebox] room tick failed', r.id, e);
        r.close();
      }
    }
  }

  stats() {
    return {
      rooms: this.rooms.size,
      queued: this.queue.length,
      players: [...this.rooms].reduce((n, r) => n + r.seats.filter((s) => s.conn).length, 0),
    };
  }
}
