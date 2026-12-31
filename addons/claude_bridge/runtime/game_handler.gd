extends RefCounted
## game.* methods, answered inside the running game: the live scene tree and
## a node's live properties. Unlike the editor's scene tools, these see every
## node, including those inside instanced scenes, and "/root/..." paths reach
## autoloads and the tree root.

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")
const PropertyWriter := preload("res://addons/claude_bridge/property_writer.gd")

const DEFAULT_DEPTH: int = 10
const MAX_DEPTH: int = 64
const DEFAULT_MAX_WIDTH: int = 800
const DEFAULT_HOLD_FRAMES: int = 6
const MAX_FRAMES: int = 600
const MAX_EVENTS: int = 64

const MOUSE_BUTTONS: Dictionary = {
	"left": MOUSE_BUTTON_LEFT,
	"right": MOUSE_BUTTON_RIGHT,
	"middle": MOUSE_BUTTON_MIDDLE,
	"wheel_up": MOUSE_BUTTON_WHEEL_UP,
	"wheel_down": MOUSE_BUTTON_WHEEL_DOWN,
	"wheel_left": MOUSE_BUTTON_WHEEL_LEFT,
	"wheel_right": MOUSE_BUTTON_WHEEL_RIGHT,
	"xbutton1": MOUSE_BUTTON_XBUTTON1,
	"xbutton2": MOUSE_BUTTON_XBUTTON2,
}


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("game.ping", _ping)
	dispatcher.register("game.get_tree", _get_tree)
	dispatcher.register("game.get_node", _get_node)
	dispatcher.register("game.capture_screenshot", _capture_screenshot)
	dispatcher.register("game.send_input", _send_input)
	dispatcher.register("game.pause", _pause)
	dispatcher.register("game.step", _step)
	dispatcher.register("game.set_property", _set_property)
	dispatcher.register("game.call_method", _call_method)


static func tree() -> SceneTree:
	return Engine.get_main_loop() as SceneTree


static func scene_root() -> Node:
	var t: SceneTree = tree()
	return t.current_scene if t != null else null


## "" and "." are the current scene; "/root/..." is absolute; anything else
## is relative to the current scene. Null when nothing matches.
static func find(path: String) -> Node:
	var t: SceneTree = tree()
	if t == null:
		return null
	if path.begins_with("/"):
		return t.root.get_node_or_null(NodePath(path))
	var root: Node = t.current_scene
	if root == null:
		return null
	if path.is_empty() or path == ".":
		return root
	return root.get_node_or_null(NodePath(path))


func _ping(_params: Dictionary, _conn: RefCounted) -> Dictionary:
	var root: Node = scene_root()
	return {
		"scene_file_path": root.scene_file_path if root != null else "",
		"frame": Engine.get_process_frames(),
		"uptime_ms": Time.get_ticks_msec(),
		"paused": tree().paused,
		"headless": DisplayServer.get_name() == "headless",
	}


func _get_tree(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var root: Node = scene_root()
	if root == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "The game has no current scene",
			"Ask for root \"/root\" to see the tree root and autoloads.")
	var depth: int = int(params.get("depth", DEFAULT_DEPTH))
	if depth < 0 or depth > MAX_DEPTH:
		depth = MAX_DEPTH
	var include_properties: bool = bool(params.get("include_properties", false))
	var root_path: String = str(params.get("root", ""))
	var start: Node = find(root_path)
	if start == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the running game" % root_path,
			"Paths are relative to the current scene; \"/root/...\" is absolute. Call godot_game_get_tree without root to list nodes.")
	return {
		"scene_file_path": root.scene_file_path,
		"frame": Engine.get_process_frames(),
		"root": node_to_dict(start, root, depth, include_properties),
	}


func _get_node(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var path: String = str(params.get("path", ""))
	var node: Node = find(path)
	if node == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the running game" % path,
			"Paths are relative to the current scene; \"/root/...\" is absolute. Call godot_game_get_tree to list nodes.")
	var only_modified: bool = bool(params.get("only_modified", false))
	var out: Dictionary = {
		"path": _path_of(node, scene_root()),
		"name": String(node.name),
		"type": node.get_class(),
		"frame": Engine.get_process_frames(),
		"properties": PropertyReader.describe(node, only_modified),
	}
	var script: Variant = node.get_script()
	if script is Script:
		var script_path: String = (script as Script).resource_path
		out["script"] = script_path if not script_path.is_empty() else "<built-in>"
	return out


## Relative to the scene root when the node is under it, else absolute.
static func _path_of(node: Node, root: Node) -> String:
	if root != null and (node == root or root.is_ancestor_of(node)):
		return String(root.get_path_to(node))
	return String(node.get_path()) if node.is_inside_tree() else String(node.name)


static func node_to_dict(node: Node, root: Node, depth: int, include_properties: bool) -> Dictionary:
	var out: Dictionary = {
		"name": String(node.name),
		"type": node.get_class(),
		"path": _path_of(node, root),
	}
	var script: Variant = node.get_script()
	if script is Script:
		var path: String = (script as Script).resource_path
		out["script"] = path if not path.is_empty() else "<built-in>"
	if node != root and not node.scene_file_path.is_empty():
		out["instance"] = node.scene_file_path
	var groups: Array = []
	for g: StringName in node.get_groups():
		if not String(g).begins_with("_"):
			groups.append(String(g))
	if not groups.is_empty():
		out["groups"] = groups
	if include_properties:
		var props: Dictionary = PropertyReader.modified(node)
		if not props.is_empty():
			out["properties"] = props
	if node.get_child_count() == 0:
		return out
	if depth <= 0:
		out["child_count"] = node.get_child_count()
		return out
	var children: Array = []
	for child: Node in node.get_children():
		children.append(node_to_dict(child, root, depth - 1, include_properties))
	out["children"] = children
	return out


## The root viewport as a PNG, downscaled to max_width. A coroutine: it
## waits for the next drawn frame so the image is what the player sees now.
func _capture_screenshot(params: Dictionary, _conn: RefCounted) -> Dictionary:
	if DisplayServer.get_name() == "headless":
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "A headless game renders nothing to capture",
			"Start the game without headless: true to take screenshots.")
	var max_width: int = int(params.get("max_width", DEFAULT_MAX_WIDTH))
	if max_width < 16:
		max_width = 16
	var t: SceneTree = tree()
	await RenderingServer.frame_post_draw
	var texture: ViewportTexture = t.root.get_texture()
	if texture == null:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "The root viewport has no texture")
	var image: Image = texture.get_image()
	if image == null or image.is_empty():
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "The root viewport image is empty")
	var original_width: int = image.get_width()
	var original_height: int = image.get_height()
	if original_width > max_width:
		var height: int = maxi(1, int(round(float(original_height) * float(max_width) / float(original_width))))
		image.resize(max_width, height, Image.INTERPOLATE_LANCZOS)
	var png: PackedByteArray = image.save_png_to_buffer()
	return {
		"format": "png",
		"width": image.get_width(),
		"height": image.get_height(),
		"original_width": original_width,
		"original_height": original_height,
		"bytes": png.size(),
		"frame": Engine.get_process_frames(),
		"png_base64": Marshalls.raw_to_base64(png),
	}


## Feeds input events through Input.parse_input_event, which updates action
## state and dispatches to the scene exactly as a device would. A tap is a
## press, a hold of `frames` process frames, and a release; `pressed` set
## explicitly sends just that half, so keys can be held across other calls.
## A coroutine: it waits the frames out before answering.
func _send_input(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var raw: Variant = params.get("events", [])
	if not (raw is Array) or (raw as Array).is_empty():
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "events must be a non-empty array")
	var specs: Array = raw
	if specs.size() > MAX_EVENTS:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "At most %d events per call" % MAX_EVENTS)
	# Validate everything first so a bad event late in the list changes nothing.
	var built: Array = []
	for i: int in specs.size():
		if not (specs[i] is Dictionary):
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "events[%d] must be an object" % i)
		var result: Dictionary = build_event(specs[i])
		if not result["ok"]:
			return Dispatcher.make_error(
				Dispatcher.GODOT_ERROR, "events[%d]: %s" % [i, result["error"]], str(result.get("hint", "")))
		built.append(result)
	var t: SceneTree = tree()
	var frame_start: int = Engine.get_process_frames()
	var frames_waited: int = 0
	for item: Dictionary in built:
		var frames: int = item["frames"]
		if item["kind"] == "wait":
			for _i: int in frames:
				await t.process_frame
			frames_waited += frames
			continue
		var press: InputEvent = item.get("press")
		var release: InputEvent = item.get("release")
		if press != null:
			Input.parse_input_event(press)
		if press != null and release != null:
			for _i: int in frames:
				await t.process_frame
			frames_waited += frames
		if release != null:
			Input.parse_input_event(release)
	# Let the last event be flushed and seen by one frame of the game.
	await t.process_frame
	frames_waited += 1
	return {
		"events": built.size(),
		"frames": frames_waited,
		"frame_start": frame_start,
		"frame_end": Engine.get_process_frames(),
		"paused": t.paused,
	}


## Turns one event spec into {ok, kind, press, release, frames} or
## {ok: false, error, hint}. Static and tree-free so it can be tested.
static func build_event(spec: Dictionary) -> Dictionary:
	var kind: String = str(spec.get("type", ""))
	var frames: int = int(spec.get("frames", DEFAULT_HOLD_FRAMES))
	if frames < 0 or frames > MAX_FRAMES:
		return {"ok": false, "error": "frames must be 0..%d" % MAX_FRAMES}
	var pressed: Variant = spec.get("pressed", null)
	if pressed != null and not (pressed is bool):
		return {"ok": false, "error": "pressed must be true, false or absent"}
	match kind:
		"wait":
			return {"ok": true, "kind": kind, "frames": frames}
		"action":
			var action: String = str(spec.get("action", ""))
			if not InputMap.has_action(action):
				return {"ok": false, "error": "Unknown action '%s'" % action,
					"hint": "Actions come from the project's Input Map; built-ins include ui_left, ui_right, ui_up, ui_down and ui_accept."}
			var strength: float = clampf(float(spec.get("strength", 1.0)), 0.0, 1.0)
			return _halves(kind, pressed, frames, func(down: bool) -> InputEvent:
				var ev := InputEventAction.new()
				ev.action = action
				ev.pressed = down
				ev.strength = strength if down else 0.0
				return ev)
		"key":
			var name: String = str(spec.get("key", ""))
			var keycode: Key = OS.find_keycode_from_string(name)
			if keycode == KEY_NONE:
				return {"ok": false, "error": "Unknown key '%s'" % name,
					"hint": "Use Godot key names such as A, Space, Escape, Left, Enter or F1."}
			var mods: Dictionary = spec.get("modifiers", {}) if spec.get("modifiers") is Dictionary else {}
			return _halves(kind, pressed, frames, func(down: bool) -> InputEvent:
				var ev := InputEventKey.new()
				ev.keycode = keycode
				ev.physical_keycode = keycode
				ev.key_label = keycode
				ev.pressed = down
				ev.shift_pressed = bool(mods.get("shift", false))
				ev.ctrl_pressed = bool(mods.get("ctrl", false))
				ev.alt_pressed = bool(mods.get("alt", false))
				ev.meta_pressed = bool(mods.get("meta", false))
				return ev)
		"mouse_button":
			var button_name: String = str(spec.get("button", "left"))
			if not MOUSE_BUTTONS.has(button_name):
				return {"ok": false, "error": "Unknown mouse button '%s'" % button_name,
					"hint": "One of: %s" % ", ".join(MOUSE_BUTTONS.keys())}
			var pos: Dictionary = _vector2(spec.get("position", [0, 0]))
			if not pos["ok"]:
				return pos
			var position: Vector2 = pos["value"]
			var button: MouseButton = MOUSE_BUTTONS[button_name]
			return _halves(kind, pressed, frames, func(down: bool) -> InputEvent:
				var ev := InputEventMouseButton.new()
				ev.button_index = button
				ev.position = position
				ev.global_position = position
				ev.pressed = down
				return ev)
		"mouse_motion":
			var pos: Dictionary = _vector2(spec.get("position", [0, 0]))
			if not pos["ok"]:
				return pos
			var rel: Dictionary = _vector2(spec.get("relative", [0, 0]))
			if not rel["ok"]:
				return rel
			var ev := InputEventMouseMotion.new()
			ev.position = pos["value"]
			ev.global_position = pos["value"]
			ev.relative = rel["value"]
			return {"ok": true, "kind": kind, "press": ev, "release": null, "frames": 0}
		_:
			return {"ok": false, "error": "Unknown event type '%s'" % kind,
				"hint": "One of: action, key, mouse_button, mouse_motion, wait."}


## A tap (pressed absent) gets both halves; pressed true or false gets one.
static func _halves(kind: String, pressed: Variant, frames: int, make: Callable) -> Dictionary:
	if pressed == null:
		return {"ok": true, "kind": kind, "press": make.call(true), "release": make.call(false), "frames": frames}
	if bool(pressed):
		return {"ok": true, "kind": kind, "press": make.call(true), "release": null, "frames": 0}
	return {"ok": true, "kind": kind, "press": null, "release": make.call(false), "frames": 0}


static func _vector2(raw: Variant) -> Dictionary:
	if raw is Array and (raw as Array).size() == 2 and (raw[0] is float or raw[0] is int) and (raw[1] is float or raw[1] is int):
		return {"ok": true, "value": Vector2(float(raw[0]), float(raw[1]))}
	if raw is Dictionary and (raw as Dictionary).has("x") and (raw as Dictionary).has("y"):
		return {"ok": true, "value": Vector2(float(raw["x"]), float(raw["y"]))}
	return {"ok": false, "error": "position and relative must be [x, y]"}


## Pauses or resumes the scene tree. The runtime itself keeps running.
func _pause(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var t: SceneTree = tree()
	var was: bool = t.paused
	t.paused = bool(params.get("paused", true))
	return {"paused": t.paused, "was_paused": was, "frame": Engine.get_process_frames()}


## Runs the paused game for N process frames, then pauses it again. A
## coroutine. A running game is paused first, so the call always ends paused.
func _step(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var frames: int = int(params.get("frames", 1))
	if frames < 1 or frames > MAX_FRAMES:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "frames must be 1..%d" % MAX_FRAMES)
	var t: SceneTree = tree()
	var was: bool = t.paused
	var frame_start: int = Engine.get_process_frames()
	t.paused = false
	for _i: int in frames:
		await t.process_frame
	t.paused = true
	return {
		"frames": frames,
		"was_paused": was,
		"paused": true,
		"frame_start": frame_start,
		"frame_end": Engine.get_process_frames(),
	}


## Sets properties on a live node, all or nothing, with the same coercion
## as the editor's godot_node_set_property. Not an undo step: the game is
## running, and the scene file is untouched.
func _set_property(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var path: String = str(params.get("path", ""))
	var node: Node = find(path)
	if node == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the running game" % path,
			"Call godot_game_get_tree to list nodes.")
	var raw: Variant = params.get("properties", {})
	if not (raw is Dictionary) or (raw as Dictionary).is_empty():
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "properties must be a non-empty object")
	var result: Dictionary = apply_properties(node, raw)
	if result.has("__error"):
		return result
	result["path"] = _path_of(node, scene_root())
	result["frame"] = Engine.get_process_frames()
	return result


## Coerces every value first, then sets them; returns {set, previous} or an
## error naming the first bad one. Static so it can be tested without a tree.
static func apply_properties(node: Node, raw: Dictionary) -> Dictionary:
	var coerced: Dictionary = {}
	for key: Variant in raw:
		var pname: String = str(key)
		var r: Dictionary = PropertyWriter.coerce(node, pname, raw[key])
		if not r["ok"]:
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, r["error"], r["hint"])
		coerced[pname] = r["value"]
	var previous: Dictionary = {}
	var applied: Dictionary = {}
	for pname: String in coerced:
		previous[pname] = Codec.encode(node.get(pname))
	for pname: String in coerced:
		node.set(pname, coerced[pname])
		applied[pname] = Codec.encode(node.get(pname))
	return {"set": applied, "previous": previous}


## Calls a method on a live node with decoded args and returns the encoded
## result. A coroutine result is awaited.
func _call_method(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var path: String = str(params.get("path", ""))
	var node: Node = find(path)
	if node == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the running game" % path,
			"Call godot_game_get_tree to list nodes.")
	var method: String = str(params.get("method", ""))
	if method.is_empty() or not node.has_method(method):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "%s (%s) has no method '%s'" % [node.name, node.get_class(), method],
			"Methods come from the node's class and its script; property setters work too (set_text, set_position).")
	var raw_args: Variant = params.get("args", [])
	if not (raw_args is Array):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "args must be an array")
	var args: Array = []
	for a: Variant in raw_args:
		args.append(Codec.decode(a))
	var frame_start: int = Engine.get_process_frames()
	var result: Variant = node.callv(method, args)
	if result is Object and (result as Object).has_signal("completed"):
		result = await (result as Object).completed
	return {
		"path": _path_of(node, scene_root()),
		"method": method,
		"result": Codec.encode(result),
		"result_type": type_string(typeof(result)),
		"frame_start": frame_start,
		"frame_end": Engine.get_process_frames(),
	}
