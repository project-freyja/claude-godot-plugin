extends "res://tests/test_case.gd"
## input_event_codec.gd: Input Map bindings to and from JSON.

const InputEventCodec := preload("res://addons/claude_bridge/input_event_codec.gd")


func test_key_round_trips_with_modifiers() -> void:
	var r: Dictionary = InputEventCodec.decode({"type": "key", "key": "Space", "modifiers": {"shift": true}})
	ok(r["ok"], "decodes")
	var ev: InputEventKey = r["event"]
	eq(ev.physical_keycode, KEY_SPACE, "physical by default")
	eq(ev.keycode, KEY_NONE, "no unicode keycode")
	eq(ev.device, -1, "all devices")
	eq(InputEventCodec.encode(ev), {"type": "key", "key": "Space", "physical": true, "modifiers": {"shift": true}}, "encodes")
	var r2: Dictionary = InputEventCodec.decode({"type": "key", "key": "A", "physical": false})
	eq(InputEventCodec.encode(r2["event"]), {"type": "key", "key": "A", "physical": false}, "non-physical")


func test_other_bindings_round_trip() -> void:
	var mb: Dictionary = InputEventCodec.decode({"type": "mouse_button", "button": "right"})
	eq(InputEventCodec.encode(mb["event"]), {"type": "mouse_button", "button": "right"}, "mouse")
	var jb: Dictionary = InputEventCodec.decode({"type": "joypad_button", "button": "a"})
	eq(InputEventCodec.encode(jb["event"]), {"type": "joypad_button", "button": "a"}, "joypad button")
	var jm: Dictionary = InputEventCodec.decode({"type": "joypad_motion", "axis": "left_x", "axis_value": -1})
	eq(InputEventCodec.encode(jm["event"]), {"type": "joypad_motion", "axis": "left_x", "axis_value": -1.0}, "joypad motion")
	var by_index: Dictionary = InputEventCodec.decode({"type": "joypad_button", "button": 3})
	eq((by_index["event"] as InputEventJoypadButton).button_index, JOY_BUTTON_Y, "index accepted")


func test_bad_specs_are_refused() -> void:
	ok(not InputEventCodec.decode({"type": "key", "key": "NotAKey"})["ok"], "unknown key")
	ok(not InputEventCodec.decode({"type": "joypad_button", "button": "pinky"})["ok"], "unknown button")
	ok(not InputEventCodec.decode({"type": "joypad_motion", "axis": "left_x", "axis_value": 0})["ok"], "zero axis")
	ok(not InputEventCodec.decode({"type": "touch"})["ok"], "unknown type")
	ok(not InputEventCodec.decode("key")["ok"], "not an object")
