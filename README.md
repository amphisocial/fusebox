# Fusebox

Three players. One grid. Everybody's holding a lit fuse.

A browser arena game: drop fuses, blow open crates, grab what falls out, be the last
one breathing. Rounds last well under a minute. First to 3 wins the match.

**Deploying it? → [DEPLOY.md](DEPLOY.md).**

---

## How it plays

- **Move** with WASD or the arrow keys. **Space** drops a fuse. On a phone: drag on the
  left half to steer, tap the right half to drop.
- A fuse blows in 2.4s in a cross. It'll take out crates, other fuses (chain reactions
  are the whole game), and you.
- You can stand on your own fuse — but once you step off, it's solid. Plan the exit
  before you light it.
- Crates drop power-ups: **+1 fuse**, **longer blast**, **more speed**.
- At 65 seconds the walls start closing in a spiral. Nobody camps a corner.
- Last one standing takes the round. First to 3 takes the match.
- Bots fill any empty seats after 12 seconds, so a match always starts.

## Why it's built this way

The constraint was a shared EC2 box that's already running several apps, so the game
had to be cheap to run:

- **Node authoritative server, not headless Godot.** One `node` process does the
  simulation, Google sign-in, and static hosting. pm2 already knows how to run it.
- **~0.05% of a core per room.** Measured: 2000 ticks of full 3-bot simulation
  (100 seconds of gameplay) in ~52ms.
- **~7 KB/s per player.** The largest snapshot measured across 60 rounds was 370 bytes,
  at 20Hz. Short keys, integers where possible, and the grid is sent once per round —
  after that only the tiles that actually changed.
- **Rounds are bounded.** Sudden death guarantees termination; across 60 bot rounds,
  every single one was decisive, median 27s.
- **No image assets.** Everything is drawn with vector primitives, so the Godot export
  is small and there's no texture import step.

## Architecture

```
Browser ──HTTPS──▶ nginx ──▶ 127.0.0.1:4010 (node, pm2)
                     │            ├── Google OAuth  → session cookie (fusebox.sid)
                     └──/ws──────▶├── WebSocket     → authoritative sim @20Hz
                                  └── static        → landing page + Godot export
```

The Godot client is served from the same origin as the WebSocket, so the session cookie
rides along on the handshake — no tokens to juggle, and an unauthenticated socket is
rejected at the upgrade.

```
server/
  src/
    index.js          express: sessions, routes, static, ws bootstrap
    auth.js           Google OAuth 2.0 authorization-code flow (no SDK)
    session-store.js  file-backed session store (survives pm2 restart)
    config.js         env loading + validation
    net.js            websocket auth, routing, rate limiting, heartbeats
    lobby.js          matchmaking queue, bot fill, the one global game loop
    room.js           one match: rounds, scores, best-of-5
    game/
      constants.js    tuning knobs (client mirrors a few of these)
      grid.js         map generation, sudden-death spiral
      match.js        the authoritative simulation
      bot.js          bot AI
  public/
    index.html        landing page + sign-in
    game/             ← the Godot web export lands here
client/               Godot 4 project
nginx/                server block for fusebox.athenabot.ai
```

Three runtime dependencies: `express`, `express-session`, `ws`.

## Running it locally

**Server** (`DEV_NO_AUTH=1` skips Google entirely):

```bash
cd server
npm install
npm run dev
# → http://localhost:4010
```

**Client:** open `client/` in Godot 4.3+ and press Play. In the editor it connects to
`127.0.0.1:4010`; in a web export it uses whatever origin served the page, so there's
nothing to reconfigure between dev and prod.

To test multiplayer for real, export to web once and open
`http://localhost:4010/game` in three tabs.

## Tuning

Nearly everything lives in `server/src/game/constants.js`:

| Knob | Default | Effect |
|---|---|---|
| `TICK_HZ` | 20 | Server rate. Lower = cheaper, less responsive. |
| `FUSE_TIME` | 2.4 | Seconds before a fuse blows. |
| `ROUND_TIME` | 100 | Hard cap on a round. |
| `SUDDEN_DEATH_AT` | 65 | When walls start closing. |
| `CRATE_DENSITY` | 0.72 | How cluttered the map starts. |
| `ROUND_WINS_NEEDED` | 3 | Best of 5. |
| `MAX_PLAYERS` | 3 | Seats per room. |

> If you change `COLS`, `ROWS`, `HALF`, `BASE_SPEED` or `SPEED_STEP`, change them in
> `client/autoload/GameState.gd` too. The client mirrors those five to predict your own
> movement; if they drift apart, your player will rubber-band.

Bot difficulty is `THINK_EVERY` in `server/src/game/bot.js` — it's how long a bot
hesitates between decisions. Lower is meaner.
