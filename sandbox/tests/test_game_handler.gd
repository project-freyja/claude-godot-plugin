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
