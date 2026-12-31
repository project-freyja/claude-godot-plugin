extends "res://tests/test_case.gd"
## runtime/game_handler.gd and runtime/claude_runtime.gd: the live tree
## encoding and the launch argument, without a running game.

const GameHandler := preload("res://addons/claude_bridge/runtime/game_handler.gd")
const ClaudeRuntime := preload("res://addons/claude_bridge/runtime/claude_runtime.gd")


func test_tree_lists_every_node_and_honours_depth() -> void:
	var root := Node2D.new()
	root.name = "Main"
	var a := Node.new()
	a.name = "A"
	root.add_child(a)
	var b := Sprite2D.new()
	b.name = "B"
	a.add_child(b)
	b.add_to_group("enemies")
	var d: Dictionary = GameHandler.node_to_dict(root, root, 10, false)
	eq(d["name"], "Main", "root name")
	eq(d["path"], ".", "root path")
	var children: Array = d["children"]
	eq(children.size(), 1, "one child")
	var deep: Dictionary = children[0]["children"][0]
	eq(deep["path"], "A/B", "relative path")
	eq(deep["type"], "Sprite2D", "type")
	eq(deep["groups"], ["enemies"], "groups")
	var shallow: Dictionary = GameHandler.node_to_dict(root, root, 0, false)
	eq(shallow["child_count"], 1, "depth 0 counts")
	ok(not shallow.has("children"), "depth 0 lists nothing")
	var withProps: Dictionary = GameHandler.node_to_dict(b, root, 0, true)
	ok(not withProps.has("properties"), "defaults are not listed")
	root.free()


func test_path_outside_the_scene_is_absolute() -> void:
	var root := Node.new()
	root.name = "Scene"
	var other := Node.new()
	other.name = "Other"
	GameHandler.tree().root.add_child(other)
	var d: Dictionary = GameHandler.node_to_dict(other, root, 1, false)
	eq(d["path"], "/root/Other", "a node outside the scene reports its absolute path")
	root.free()
	other.free()


func test_port_from_args() -> void:
	eq(ClaudeRuntime.port_from_args(PackedStringArray(["--claude-bridge-port=6505"])), 6505, "port")
	eq(ClaudeRuntime.port_from_args(PackedStringArray(["--other", "--claude-bridge-port=70000"])), 0, "out of range")
	eq(ClaudeRuntime.port_from_args(PackedStringArray(["--claude-bridge-port=abc"])), 0, "not a number")
	eq(ClaudeRuntime.port_from_args(PackedStringArray()), 0, "absent")


func test_build_event_taps_holds_and_releases() -> void:
	var tap: Dictionary = GameHandler.build_event({"type": "action", "action": "ui_right"})
	ok(tap["ok"], "tap builds")
	eq(tap["frames"], 6, "default hold")
	ok(tap["press"] is InputEventAction and (tap["press"] as InputEventAction).pressed, "press half")
	ok(tap["release"] is InputEventAction and not (tap["release"] as InputEventAction).pressed, "release half")
	var hold: Dictionary = GameHandler.build_event({"type": "key", "key": "Space", "pressed": true})
	ok(hold["ok"], "hold builds")
	ok(hold["release"] == null and hold["press"] is InputEventKey, "press only")
	eq((hold["press"] as InputEventKey).keycode, KEY_SPACE, "keycode from name")
	var release: Dictionary = GameHandler.build_event({"type": "key", "key": "A", "pressed": false, "modifiers": {"shift": true}})
	ok(release["press"] == null and release["release"] is InputEventKey, "release only")
	ok((release["release"] as InputEventKey).shift_pressed, "modifier")
	var click: Dictionary = GameHandler.build_event({"type": "mouse_button", "button": "left", "position": [10, 20], "frames": 2})
	ok(click["ok"], "click builds")
	eq((click["press"] as InputEventMouseButton).position, Vector2(10, 20), "click position")
	eq(click["frames"], 2, "click hold")
	var motion: Dictionary = GameHandler.build_event({"type": "mouse_motion", "position": {"x": 1, "y": 2}, "relative": [3, 4]})
	ok(motion["ok"] and motion["release"] == null, "motion is one event")
	eq((motion["press"] as InputEventMouseMotion).relative, Vector2(3, 4), "relative")
	var wait: Dictionary = GameHandler.build_event({"type": "wait", "frames": 3})
	ok(wait["ok"] and wait["kind"] == "wait", "wait builds")


func test_build_event_refuses_bad_specs() -> void:
	ok(not GameHandler.build_event({"type": "action", "action": "nope"})["ok"], "unknown action")
	ok(not GameHandler.build_event({"type": "key", "key": "NotAKey"})["ok"], "unknown key")
	ok(not GameHandler.build_event({"type": "mouse_button", "button": "pinky"})["ok"], "unknown button")
	ok(not GameHandler.build_event({"type": "mouse_button", "position": "here"})["ok"], "bad position")
	ok(not GameHandler.build_event({"type": "teleport"})["ok"], "unknown type")
	ok(not GameHandler.build_event({"type": "wait", "frames": 100000})["ok"], "too many frames")
	ok(not GameHandler.build_event({"type": "action", "action": "ui_up", "pressed": "yes"})["ok"], "pressed not bool")


func test_apply_properties_is_all_or_nothing() -> void:
	var node := Sprite2D.new()
	node.position = Vector2(1, 2)
	var r: Dictionary = GameHandler.apply_properties(node, {"position": [10, 20], "visible": false})
	ok(not r.has("__error"), "applies")
	eq(node.position, Vector2(10, 20), "position set")
	eq(node.visible, false, "visible set")
	eq(r["previous"]["position"], {"$type": "Vector2", "x": 1.0, "y": 2.0}, "previous encoded")
	var bad: Dictionary = GameHandler.apply_properties(node, {"visible": true, "position": "nowhere"})
	ok(bad.has("__error"), "bad value refused")
	eq(node.visible, false, "nothing applied when one value is bad")
	var refused: Dictionary = GameHandler.apply_properties(node, {"script": null})
	ok(refused.has("__error"), "script is refused")
	node.free()
