extends Node2D

const SEND_HZ := 30.0
const HAZARD := Color("#ffcf2d")
const ARC := Color("#6ee7ff")
const DIM := Color("#8b9299")
const INK := Color("#e8e6e1")

var _send_at := 0.0
var _drop_queued := false
var _server_me := Vector2.ZERO
var _have_server_me := false

# Touch: left half steers, right half drops.
var _touch_id := -1
var _touch_origin := Vector2.ZERO
var _touch_vec := Vector2.ZERO

var ui: CanvasLayer
var menu: Control
var menu_title: Label
var menu_sub: Label
var play_btn: Button
var status_lbl: Label
var overlay: Label
var ping_lbl: Label


func _ready() -> void:
	_build_ui()
	Net.opened.connect(_on_open)
	Net.closed.connect(_on_close)
	Net.message.connect(_on_message)
	GameState.phase = "boot"
	_set_status("Connecting…")
	Net.connect_to_server()


## --- UI ------------------------------------------------------------------

func _mk_label(text: String, size: int, col: Color) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", col)
	return l


func _build_ui() -> void:
	ui = CanvasLayer.new()
	add_child(ui)

	# The scoreboard and clock are drawn by Arena.gd on the canvas itself.
	ping_lbl = _mk_label("", 11, DIM)
	ping_lbl.position = Vector2(640, 730)
	ui.add_child(ping_lbl)

	overlay = _mk_label("", 30, HAZARD)
	overlay.position = Vector2(0, 330)
	overlay.size = Vector2(720, 60)
	overlay.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	overlay.visible = false
	ui.add_child(overlay)

	# Menu
	menu = Control.new()
	menu.set_anchors_preset(Control.PRESET_FULL_RECT)
	menu.size = Vector2(720, 760)
	ui.add_child(menu)

	var bg := ColorRect.new()
	bg.color = Color("#14171a")
	bg.size = Vector2(720, 760)
	menu.add_child(bg)

	var tape := ColorRect.new()
	tape.color = Color(HAZARD.r, HAZARD.g, HAZARD.b, 0.85)
	tape.position = Vector2(0, 214)
	tape.size = Vector2(720, 3)
	menu.add_child(tape)

	menu_title = _mk_label("FUSEBOX", 62, HAZARD)
	menu_title.position = Vector2(0, 140)
	menu_title.size = Vector2(720, 70)
	menu_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	menu.add_child(menu_title)

	menu_sub = _mk_label("Three players. One grid. Everybody's holding a lit fuse.", 15, DIM)
	menu_sub.position = Vector2(0, 236)
	menu_sub.size = Vector2(720, 24)
	menu_sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	menu.add_child(menu_sub)

	play_btn = Button.new()
	play_btn.text = "FIND A MATCH"
	play_btn.position = Vector2(240, 330)
	play_btn.size = Vector2(240, 56)
	play_btn.add_theme_font_size_override("font_size", 18)
	play_btn.pressed.connect(_on_play)
	menu.add_child(play_btn)

	status_lbl = _mk_label("", 13, ARC)
	status_lbl.position = Vector2(0, 402)
	status_lbl.size = Vector2(720, 22)
	status_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	menu.add_child(status_lbl)

	var hint := _mk_label(
		"WASD / arrows to move  ·  space drops a fuse  ·  on a phone, drag left, tap right\n"
		+ "Blow open crates for power-ups. Last one standing wins the round. First to 3 wins the match.",
		12, DIM)
	hint.position = Vector2(0, 470)
	hint.size = Vector2(720, 60)
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	menu.add_child(hint)


func _set_status(s: String) -> void:
	GameState.status = s
	if status_lbl:
		status_lbl.text = s


## --- net -----------------------------------------------------------------

func _on_open() -> void:
	GameState.phase = "menu"
	_set_status("")


func _on_close(code: int) -> void:
	GameState.phase = "closed"
	menu.visible = true
	play_btn.disabled = true
	if code == 1006 or code == -1:
		_set_status("Lost the connection. Reload the page to get back in.")
	else:
		_set_status("Signed out. Reload the page to sign back in.")


func _on_play() -> void:
	play_btn.disabled = true
	_set_status("Looking for players…")
	GameState.phase = "queued"
	Net.send({"t": "queue"})


func _on_message(msg: Dictionary) -> void:
	match msg.get("t", ""):
		"hello":
			GameState.my_name = str(msg.get("name", "Player"))
			menu_sub.text = "Welcome, %s. Three players, one grid, everybody's holding a lit fuse." % GameState.my_name

		"queued":
			var waiting := int(msg.get("waiting", 1))
			var need := int(msg.get("need", 3))
			_set_status("Looking for players… %d/%d. Bots fill in if nobody shows." % [waiting, need])

		"match":
			GameState.reset_match()
			GameState.my_pid = int(msg.get("you", -1))
			GameState.wins_needed = int(msg.get("wins", 3))
			for p in msg.get("players", []):
				GameState.players[int(p.pid)] = {
					"name": str(p.name),
					"color": Color(str(p.color)),
					"bot": bool(p.bot),
					"x": 0.0, "y": 0.0, "alive": true, "dir": 2,
					"fuses": 1, "blast": 2, "speed": 0,
					"disp": Vector2.ZERO,
				}
				GameState.scores[int(p.pid)] = 0
			menu.visible = false
			overlay.visible = false
			GameState.phase = "playing"

		"round":
			_unpack_grid(str(msg.get("grid", "")))
			GameState.round_no = int(msg.get("n", 1))
			_read_scores(msg.get("scores", {}))
			GameState.pred_ready = false
			_have_server_me = false
			for pid in GameState.players:
				GameState.players[pid].alive = true
				GameState.players[pid].disp = Vector2.ZERO  # snap, don't glide, to the new spawn
			GameState.bombs.clear()
			GameState.fire.clear()
			GameState.powerups.clear()
			overlay.visible = false
			GameState.phase = "playing"

		"s":
			_apply_snapshot(msg)

		"roundEnd":
			GameState.last_winner = msg.get("winner", null)
			_read_scores(msg.get("scores", {}))
			if not bool(msg.get("final", false)):
				GameState.phase = "roundover"
				overlay.text = _winner_text(GameState.last_winner, "takes the round")
				overlay.visible = true

		"matchEnd":
			GameState.final_winner = msg.get("winner", null)
			_read_scores(msg.get("scores", {}))
			GameState.phase = "matchover"
			overlay.text = _winner_text(GameState.final_winner, "WINS THE MATCH")
			overlay.visible = true

		"left":
			var pid := int(msg.get("pid", -1))
			if GameState.players.has(pid):
				GameState.players[pid].name = str(msg.get("name", "bot"))
				GameState.players[pid].bot = true

		"closed":
			GameState.phase = "menu"
			menu.visible = true
			overlay.visible = false
			play_btn.disabled = false
			_set_status("Match over. Go again?")


func _winner_text(pid, suffix: String) -> String:
	if pid == null:
		return "Nobody made it out. Draw."
	var p = GameState.players.get(int(pid))
	if p == null:
		return suffix
	if int(pid) == GameState.my_pid:
		return "You %s" % suffix
	return "%s %s" % [p.name, suffix]


func _read_scores(src) -> void:
	if typeof(src) != TYPE_DICTIONARY:
		return
	for k in src:
		GameState.scores[int(str(k))] = int(src[k])


func _unpack_grid(packed: String) -> void:
	var g := PackedByteArray()
	g.resize(GameState.COLS * GameState.ROWS)
	for i in mini(packed.length(), g.size()):
		g[i] = packed.unicode_at(i) - 48
	GameState.grid = g


func _apply_snapshot(msg: Dictionary) -> void:
	GameState.time_left = float(msg.get("tl", 0.0))
	GameState.sudden_death = int(msg.get("sd", 0)) == 1
	GameState.bombs = msg.get("b", [])
	GameState.fire = msg.get("f", [])
	GameState.powerups = msg.get("u", [])

	for d in msg.get("d", []):
		var i := int(d[1]) * GameState.COLS + int(d[0])
		if i >= 0 and i < GameState.grid.size():
			GameState.grid[i] = int(d[2])

	for row in msg.get("p", []):
		var pid := int(row[0])
		if not GameState.players.has(pid):
			continue
		var p = GameState.players[pid]
		p.x = float(row[1])
		p.y = float(row[2])
		p.alive = int(row[3]) == 1
		p.dir = int(row[4])
		p.fuses = int(row[5])
		p.blast = int(row[6])
		p.speed = int(row[7])
		if pid == GameState.my_pid:
			_server_me = Vector2(p.x, p.y)
			_have_server_me = true
			if not GameState.pred_ready:
				GameState.pred = _server_me
				GameState.pred_ready = true
				p.disp = _server_me


## --- input & loop --------------------------------------------------------

func _read_axes() -> Vector2i:
	var ax := 0
	var ay := 0
	if _touch_id != -1 and _touch_vec.length() > 14.0:
		if absf(_touch_vec.x) > absf(_touch_vec.y):
			ax = signi(int(_touch_vec.x))
		else:
			ay = signi(int(_touch_vec.y))
	else:
		ax = int(roundf(Input.get_axis("move_left", "move_right")))
		ay = int(roundf(Input.get_axis("move_up", "move_down")))
		if ax != 0 and ay != 0:
			ay = 0
	return Vector2i(ax, ay)


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventScreenTouch:
		if event.pressed:
			if event.position.x < 360:
				_touch_id = event.index
				_touch_origin = event.position
				_touch_vec = Vector2.ZERO
			else:
				_drop_queued = true
		elif event.index == _touch_id:
			_touch_id = -1
			_touch_vec = Vector2.ZERO
	elif event is InputEventScreenDrag and event.index == _touch_id:
		_touch_vec = event.position - _touch_origin


func _process(delta: float) -> void:
	if ping_lbl:
		ping_lbl.text = "%d ms" % Net.rtt_ms

	if GameState.phase == "playing":
		if Input.is_action_just_pressed("drop_fuse"):
			_drop_queued = true

		var axes := _read_axes()
		GameState.predict(axes.x, axes.y, delta)

		_send_at -= delta
		if _send_at <= 0.0:
			_send_at = 1.0 / SEND_HZ
			Net.send({"t": "input", "ax": axes.x, "ay": axes.y, "drop": _drop_queued})
			_drop_queued = false

	if _have_server_me and GameState.pred_ready:
		GameState.reconcile(_server_me, delta)

	# Smooth what we draw: our own body follows the prediction, everyone else
	# eases toward their last known server position.
	for pid in GameState.players:
		var p = GameState.players[pid]
		var target := Vector2(p.x, p.y)
		if int(pid) == GameState.my_pid and GameState.pred_ready:
			target = GameState.pred
		if p.disp == Vector2.ZERO:
			p.disp = target
		p.disp = p.disp.lerp(target, 1.0 - exp(-22.0 * delta))
