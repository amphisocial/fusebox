extends Node2D
## Everything is drawn with primitives. No textures, no atlas, no import step —
## which keeps the web export tiny and the load instant on a phone.

const CELL := 46.0
const ORIGIN := Vector2(15, 100)

const C_FLOOR_A := Color("#1b2126")
const C_FLOOR_B := Color("#191e23")
const C_SOLID := Color("#39434b")
const C_SOLID_HI := Color("#4d5960")
const C_CRATE := Color("#c47a2c")
const C_CRATE_HI := Color("#e09a4a")
const C_CRATE_LO := Color("#8a5219")
const C_HAZARD := Color("#ffcf2d")
const C_ARC := Color("#6ee7ff")
const C_BOMB := Color("#0f1214")
const C_GRID := Color("#232b31")

var _t := 0.0


func _process(delta: float) -> void:
	_t += delta
	queue_redraw()


func cell_rect(cx: int, cy: int) -> Rect2:
	return Rect2(ORIGIN + Vector2(cx, cy) * CELL, Vector2(CELL, CELL))


func _draw() -> void:
	if not GameState.phase in ["playing", "roundover", "matchover"]:
		return
	_draw_hud()
	if GameState.grid.size() != GameState.COLS * GameState.ROWS:
		return
	_draw_board()
	_draw_powerups()
	_draw_bombs()
	_draw_fire()
	_draw_players()
	if GameState.sudden_death:
		_draw_sd_banner()


func _draw_board() -> void:
	for cy in GameState.ROWS:
		for cx in GameState.COLS:
			var r := cell_rect(cx, cy)
			match GameState.tile_at(cx, cy):
				GameState.Tile.SOLID:
					draw_rect(r, C_SOLID)
					draw_rect(Rect2(r.position, Vector2(CELL, 5)), C_SOLID_HI)
					draw_rect(Rect2(r.position + Vector2(0, CELL - 4), Vector2(CELL, 4)), Color("#242c32"))
				GameState.Tile.CRATE:
					draw_rect(r.grow(-2), C_CRATE)
					draw_rect(Rect2(r.position + Vector2(2, 2), Vector2(CELL - 4, 4)), C_CRATE_HI)
					draw_rect(Rect2(r.position + Vector2(2, CELL - 8), Vector2(CELL - 4, 6)), C_CRATE_LO)
					draw_line(r.position + Vector2(6, 6), r.position + Vector2(CELL - 6, CELL - 6), C_CRATE_LO, 2.0)
				GameState.Tile.WALL:
					# Sudden-death block. Every point stays inside the cell —
					# _draw has no clip, so anything wider bleeds onto neighbours.
					draw_rect(r, C_HAZARD)
					draw_rect(r.grow(-4), Color("#14171a"))
					var bc := r.get_center()
					draw_colored_polygon(PackedVector2Array([
						bc + Vector2(2, -13), bc + Vector2(-7, 1), bc + Vector2(-1, 1),
						bc + Vector2(-3, 13), bc + Vector2(7, -2), bc + Vector2(1, -2),
					]), C_HAZARD)
				_:
					draw_rect(r, C_FLOOR_A if (cx + cy) % 2 == 0 else C_FLOOR_B)
					draw_rect(r, C_GRID, false, 1.0)


func _draw_powerups() -> void:
	var bob: float = sin(_t * 4.0) * 2.5
	for u in GameState.powerups:
		var c := cell_rect(int(u[0]), int(u[1])).get_center() + Vector2(0, bob)
		var kind := int(u[2])
		var col := C_ARC
		var glyph := "+1"
		match kind:
			GameState.Pu.FUSE:
				col = Color("#ff9f1c"); glyph = "+1"
			GameState.Pu.BLAST:
				col = Color("#ff4d6d"); glyph = "><"
			GameState.Pu.SPEED:
				col = C_ARC; glyph = ">>"
		draw_circle(c, 15.0, Color(col.r, col.g, col.b, 0.18))
		draw_circle(c, 11.0, Color("#101418"))
		draw_arc(c, 11.0, 0, TAU, 24, col, 2.5)
		var f := ThemeDB.fallback_font
		var w := f.get_string_size(glyph, HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x
		draw_string(f, c + Vector2(-w / 2.0, 4), glyph, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, col)


func _draw_bombs() -> void:
	for b in GameState.bombs:
		var c := cell_rect(int(b[0]), int(b[1])).get_center()
		var fuse: float = float(b[2])
		var urgency: float = clampf(1.0 - fuse / 2.4, 0.0, 1.0)
		var pulse: float = 1.0 + sin(_t * (8.0 + urgency * 22.0)) * (0.05 + urgency * 0.09)
		var r: float = 15.0 * pulse

		draw_circle(c + Vector2(0, 3), r, Color(0, 0, 0, 0.35))
		draw_circle(c, r, C_BOMB)
		draw_arc(c, r, 0, TAU, 28, Color("#3a444c"), 2.0)
		# hot core builds as the fuse burns down
		draw_circle(c, r * 0.42, Color(1.0, 0.35 + 0.4 * (1.0 - urgency), 0.2, 0.25 + 0.6 * urgency))

		# the fuse itself
		var tip := c + Vector2(7, -r - 7)
		draw_line(c + Vector2(4, -r + 2), tip, Color("#7a6a4a"), 2.5)
		var spark: float = 3.0 + sin(_t * 30.0) * 1.4
		draw_circle(tip, spark + 3.0, Color(C_HAZARD.r, C_HAZARD.g, C_HAZARD.b, 0.3))
		draw_circle(tip, spark, C_HAZARD)


func _draw_fire() -> void:
	var flicker: float = 0.86 + sin(_t * 40.0) * 0.14
	for f in GameState.fire:
		var r := cell_rect(int(f[0]), int(f[1]))
		draw_rect(r.grow(-1), Color(1.0, 0.42, 0.12, 0.92 * flicker))
		draw_rect(r.grow(-7), Color(1.0, 0.82, 0.3, flicker))
		draw_rect(r.grow(-14), Color(1.0, 1.0, 0.92, flicker))


func _draw_players() -> void:
	var f := ThemeDB.fallback_font
	for pid in GameState.players:
		var p = GameState.players[pid]
		if not p.alive:
			continue
		var c: Vector2 = ORIGIN + p.disp * CELL
		var col: Color = p.color

		draw_circle(c + Vector2(0, 4), 15.0, Color(0, 0, 0, 0.3))
		draw_circle(c, 15.0, col)
		draw_arc(c, 15.0, 0, TAU, 28, Color("#0b0d0f"), 2.5)

		# facing pip — small, but you need to know where you're pointed
		var dirs := [Vector2(0, -1), Vector2(1, 0), Vector2(0, 1), Vector2(-1, 0)]
		draw_circle(c + dirs[int(p.dir) % 4] * 9.0, 3.5, Color("#0b0d0f"))

		var initial: String = String(p.name).substr(0, 1).to_upper()
		var w := f.get_string_size(initial, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x
		draw_string(f, c + Vector2(-w / 2.0, -18), initial, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color("#e8e6e1"))

		if int(pid) == GameState.my_pid:
			draw_arc(c, 21.0, 0, TAU, 32, Color(1, 1, 1, 0.28 + sin(_t * 5.0) * 0.14), 2.0)


func _draw_sd_banner() -> void:
	var f := ThemeDB.fallback_font
	var txt := "THE WALLS ARE CLOSING"
	var w := f.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x
	var a: float = 0.55 + sin(_t * 6.0) * 0.35
	draw_string(f, Vector2(360 - w / 2.0, 96), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, 13,
		Color(C_HAZARD.r, C_HAZARD.g, C_HAZARD.b, a))


func _draw_hud() -> void:
	var f := ThemeDB.fallback_font
	var pids := GameState.players.keys()
	pids.sort()
	for i in pids.size():
		var pid = pids[i]
		var p = GameState.players[pid]
		var x: float = 18.0 + i * 238.0
		var col: Color = p.color if p.alive else Color("#4c545a")

		var label: String = String(p.name)
		if int(pid) == GameState.my_pid:
			label += "  (you)"
		elif p.bot:
			label += "  ·bot"
		draw_string(f, Vector2(x, 30), label, HORIZONTAL_ALIGNMENT_LEFT, 210, 14, col)

		# Round pips, drawn rather than typed — the default font has no dependable
		# filled-circle glyph, and a missing glyph in the HUD looks broken.
		var won := int(GameState.scores.get(pid, 0))
		for k in GameState.wins_needed:
			var c := Vector2(x + 6 + k * 15, 47)
			if k < won:
				draw_circle(c, 5.0, col)
			else:
				draw_arc(c, 5.0, 0, TAU, 14, Color(col.r, col.g, col.b, 0.35), 1.5)

		if not p.alive:
			draw_line(Vector2(x, 25), Vector2(x + f.get_string_size(label, HORIZONTAL_ALIGNMENT_LEFT, -1, 14).x, 25),
				Color("#4c545a"), 1.0)

	var t := int(ceil(GameState.time_left))
	var clock := "%d:%02d" % [t / 60, t % 60]
	var col2 := Color("#ff4d6d") if GameState.sudden_death else C_HAZARD
	var w := f.get_string_size(clock, HORIZONTAL_ALIGNMENT_LEFT, -1, 24).x
	draw_string(f, Vector2(360 - w / 2.0, 78), clock, HORIZONTAL_ALIGNMENT_LEFT, -1, 24, col2)
