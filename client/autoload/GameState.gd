extends Node
## Mirror of the server world. The server is authoritative; everything here is
## either a copy of the last snapshot or a short-lived local prediction.

const COLS := 15
const ROWS := 13

# These four must match server/src/game/constants.js or prediction will drift.
const HALF := 0.32
const BASE_SPEED := 4.6
const SPEED_STEP := 0.7
const EPS := 0.0001

enum Tile { EMPTY, SOLID, CRATE, WALL }
enum Pu { NONE, FUSE, BLAST, SPEED }

var phase := "boot" # boot | menu | queued | playing | roundover | matchover | closed
var status := ""

var my_name := ""
var my_pid := -1
var players := {}   # pid -> {name, color, bot, x, y, alive, dir, bombs, range, speed, disp:Vector2}
var scores := {}
var round_no := 0
var wins_needed := 3

var grid := PackedByteArray()
var bombs: Array = []      # [x, y, fuse, range]
var fire: Array = []       # [x, y]
var powerups: Array = []   # [x, y, kind]
var time_left := 0.0
var sudden_death := false

var last_winner = null
var final_winner = null

# Local prediction for our own player only.
var pred := Vector2.ZERO
var pred_ready := false


func reset_match() -> void:
	players.clear()
	scores.clear()
	bombs.clear()
	fire.clear()
	powerups.clear()
	grid = PackedByteArray()
	pred_ready = false
	last_winner = null
	final_winner = null


func tile_at(cx: int, cy: int) -> int:
	if cx < 0 or cy < 0 or cx >= COLS or cy >= ROWS:
		return Tile.SOLID
	if grid.size() != COLS * ROWS:
		return Tile.SOLID
	return grid[cy * COLS + cx]


func bomb_at(cx: int, cy: int):
	for b in bombs:
		if int(b[0]) == cx and int(b[1]) == cy:
			return b
	return null


func fire_at(cx: int, cy: int) -> bool:
	for f in fire:
		if int(f[0]) == cx and int(f[1]) == cy:
			return true
	return false


## --- prediction ----------------------------------------------------------
## Deliberately the same shape as Match.stepPlayer on the server. We never roll
## back; we just nudge the prediction toward the authoritative position.

func _overlaps(p: Vector2, cx: int, cy: int) -> bool:
	return p.x + HALF > cx and p.x - HALF < cx + 1 and p.y + HALF > cy and p.y - HALF < cy + 1


func _blocked(pos: Vector2, cx: int, cy: int) -> bool:
	if tile_at(cx, cy) != Tile.EMPTY:
		return true
	var b = bomb_at(cx, cy)
	# We can only stand on a fuse we're already standing on — same rule as the server.
	if b != null and not _overlaps(pos, cx, cy):
		return true
	return false


func _snap_toward(v: float, target: float, max_step: float) -> float:
	var d := target - v
	if absf(d) <= max_step:
		return target
	return v + signf(d) * max_step


func _slide(pos: Vector2, dx: int, dy: int, dist: float) -> Vector2:
	var n := pos + Vector2(dx, dy) * dist
	if dx != 0:
		var edge := n.x + dx * HALF
		var cx := int(floor(edge))
		var c1 := int(floor(n.y - HALF + EPS))
		var c2 := int(floor(n.y + HALF - EPS))
		if _blocked(pos, cx, c1) or _blocked(pos, cx, c2):
			n.x = (cx - HALF - EPS) if dx > 0 else (cx + 1 + HALF + EPS)
	else:
		var edge2 := n.y + dy * HALF
		var cy := int(floor(edge2))
		var d1 := int(floor(n.x - HALF + EPS))
		var d2 := int(floor(n.x + HALF - EPS))
		if _blocked(pos, d1, cy) or _blocked(pos, d2, cy):
			n.y = (cy - HALF - EPS) if dy > 0 else (cy + 1 + HALF + EPS)
	return n


func predict(ax: int, ay: int, delta: float) -> void:
	if not pred_ready or my_pid < 0:
		return
	var me = players.get(my_pid)
	if me == null or not me.alive:
		return
	if ax != 0 and ay != 0:
		ay = 0
	if ax == 0 and ay == 0:
		return

	var step: float = (BASE_SPEED + me.speed * SPEED_STEP) * delta
	if ax != 0:
		pred.y = _snap_toward(pred.y, floor(pred.y) + 0.5, step)
		pred = _slide(pred, signi(ax), 0, step)
	else:
		pred.x = _snap_toward(pred.x, floor(pred.x) + 0.5, step)
		pred = _slide(pred, 0, signi(ay), step)


func reconcile(server_pos: Vector2, delta: float) -> void:
	if not pred_ready:
		pred = server_pos
		pred_ready = true
		return
	var err := pred.distance_to(server_pos)
	if err > 1.2:
		pred = server_pos  # we were badly wrong (death, teleport, packet loss)
	else:
		pred = pred.lerp(server_pos, 1.0 - exp(-6.0 * delta))
