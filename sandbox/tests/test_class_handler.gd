extends "res://tests/test_case.gd"
## handlers/class_handler.gd: ClassDB and script reflection shaping.

const ClassHandler := preload("res://addons/claude_bridge/handlers/class_handler.gd")


func test_engine_class_lists_own_members_and_chain() -> void:
	var info: Dictionary = ClassHandler.engine_class("Node2D", false, "")
	eq(info["parent"], "CanvasItem", "parent")
	eq(info["inherits"], ["CanvasItem", "Node", "Object"], "chain")
	ok(info["is_node"] and not info["is_resource"] and info["instantiable"], "flags")
	var names: Array = info["properties"].map(func(p: Dictionary) -> String: return p["name"])
	ok(names.has("position") and not names.has("visible"), "own properties only: %s" % [names])
	var move: Array = info["methods"].filter(func(m: Dictionary) -> bool: return m["name"] == "move_local_x")
	eq(move.size(), 1, "method found")
	eq(move[0]["args"], [{"name": "delta", "type": "float"}, {"name": "scaled", "type": "bool", "default": false}], "args with default")
	eq(move[0]["returns"], "void", "void return")
	var all: Dictionary = ClassHandler.engine_class("Node2D", true, "")
	ok(all["properties"].size() > names.size(), "inherited adds members")


func test_filter_enums_and_signals() -> void:
	var info: Dictionary = ClassHandler.engine_class("Node", false, "process")
	ok(info["enums"].has("ProcessMode"), "enum kept by filter")
	eq(info["enums"]["ProcessMode"]["PROCESS_MODE_ALWAYS"], 3, "enum value")
	ok(not info["enums"].has("DuplicateFlags"), "enum filtered out")
	var sig: Array = info["signals"].filter(func(s: Dictionary) -> bool: return s["name"] == "child_entered_tree")
	eq(sig.size(), 0, "signal filtered out")
	var unfiltered: Dictionary = ClassHandler.engine_class("Node", false, "")
	var entered: Array = unfiltered["signals"].filter(func(s: Dictionary) -> bool: return s["name"] == "child_entered_tree")
	eq(entered[0]["args"], [{"name": "node", "type": "Node"}], "signal args")
	ok(unfiltered["constants"].has("NOTIFICATION_READY"), "constants outside enums")
	ok(not unfiltered["constants"].has("PROCESS_MODE_ALWAYS"), "enum members are not repeated as constants")


func test_script_class() -> void:
	var script: Script = load("res://scripts/main.gd")
	var info: Dictionary = ClassHandler.script_class(script, "res://scripts/main.gd", false, "")
	eq(info["kind"], "script", "kind")
	eq(info["base_class"], "Node2D", "base")
	var methods: Array = info["methods"].map(func(m: Dictionary) -> String: return m["name"])
	ok(methods.has("_process"), "script methods: %s" % [methods])
	var props: Array = info["properties"].map(func(p: Dictionary) -> String: return p["name"])
	ok(props.has("speed_scale") and not props.has("main.gd"), "exported property, no category entry: %s" % [props])
