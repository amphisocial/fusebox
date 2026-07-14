import { Match } from './game/match.js';
import { botThink } from './game/bot.js';
import { packGrid } from './game/grid.js';
import {
  COLS, ROWS, COLORS, ROUND_WINS_NEEDED, ROUND_INTERMISSION,
  MATCH_END_LINGER, MAX_PLAYERS,
} from './game/constants.js';

let nextRoomId = 1;

export class Room {
  constructor(seats, onClosed) {
    this.id = 'r' + nextRoomId++;
    this.onClosed = onClosed;
    this.closed = false;
    this.phase = 'live'; // live | intermission | done
    this.timer = 0;
    this.scores = {};

    this.seats = seats.map((s, i) => ({
      pid: i,
      slot: i,
      name: s.name,
      bot: s.bot,
      conn: s.conn || null,
      color: COLORS[i],
    }));
    for (const s of this.seats) {
      this.scores[s.pid] = 0;
      if (s.conn) { s.conn.room = this; s.conn.pid = s.pid; }
    }

    this.match = new Match(
      this.seats.map((s) => ({ pid: s.pid, name: s.name, bot: s.bot, slot: s.slot })),
      (Math.random() * 0xffffffff) >>> 0,
    );

    const roster = this.seats.map((s) => ({ pid: s.pid, name: s.name, color: s.color, bot: s.bot }));
    for (const s of this.seats) {
      this.sendTo(s.pid, {
        t: 'match',
        room: this.id,
        you: s.pid,
        players: roster,
        cols: COLS, rows: ROWS, wins: ROUND_WINS_NEEDED,
      });
    }
    this.sendRoundStart();
  }

  seatOf(pid) { return this.seats.find((s) => s.pid === pid); }

  send(msg, exceptPid = null) {
    const text = JSON.stringify(msg);
    for (const s of this.seats) {
      if (s.conn && s.pid !== exceptPid && s.conn.socket.readyState === 1) {
        s.conn.socket.send(text);
      }
    }
  }

  sendTo(pid, msg) {
    const s = this.seatOf(pid);
    if (s?.conn && s.conn.socket.readyState === 1) s.conn.socket.send(JSON.stringify(msg));
  }

  sendRoundStart() {
    this.send({
      t: 'round',
      n: this.match.round,
      grid: packGrid(this.match.grid),
      scores: this.scores,
    });
  }

  onInput(pid, msg) {
    const p = this.match.players.find((q) => q.pid === pid);
    if (!p || p.bot) return;
    p.in.ax = Math.max(-1, Math.min(1, msg.ax | 0));
    p.in.ay = Math.max(-1, Math.min(1, msg.ay | 0));
    if (msg.drop) p.in.drop = true;
  }

  // A human bailing shouldn't end everyone else's match — hand their body to a bot.
  onLeave(pid) {
    const s = this.seatOf(pid);
    if (!s) return;
    s.conn = null;
    s.bot = true;
    s.name = s.name + ' (bot)';
    const p = this.match.players.find((q) => q.pid === pid);
    if (p) { p.bot = true; p.botTimer = 0; p.botPath = []; }
    this.send({ t: 'left', pid, name: s.name });
    if (!this.seats.some((x) => x.conn)) this.close();
  }

  tick(dt) {
    if (this.closed) return;

    if (this.phase === 'live') {
      for (const p of this.match.players) {
        if (p.bot && p.alive) botThink(this.match, p, dt);
      }
      this.match.step(dt);
      this.send(this.match.snapshot());

      if (this.match.over) {
        if (this.match.winner !== null) this.scores[this.match.winner]++;
        const champ = Object.entries(this.scores).find(([, v]) => v >= ROUND_WINS_NEEDED);
        this.send({
          t: 'roundEnd',
          winner: this.match.winner,
          scores: this.scores,
          final: !!champ,
        });
        if (champ) {
          this.phase = 'done';
          this.timer = MATCH_END_LINGER;
          this.send({ t: 'matchEnd', winner: Number(champ[0]), scores: this.scores });
        } else {
          this.phase = 'intermission';
          this.timer = ROUND_INTERMISSION;
        }
      }
      return;
    }

    this.timer -= dt;
    if (this.timer > 0) return;

    if (this.phase === 'intermission') {
      this.match.startRound(this.match.round + 1);
      this.phase = 'live';
      this.sendRoundStart();
    } else {
      this.close();
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const s of this.seats) {
      if (s.conn) {
        this.sendTo(s.pid, { t: 'closed' });
        s.conn.room = null;
        s.conn.pid = null;
      }
    }
    this.onClosed(this);
  }
}

export const ROOM_CAP = MAX_PLAYERS;
