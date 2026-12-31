## Converts Input Map bindings between InputEvent resources and small JSON
## objects: key, mouse_button, joypad_button, joypad_motion. Used by the
## input handler for project settings, not for live game input.
extends RefCounted

const JOY_BUTTONS: Dictionary = {
	"a": JOY_BUTTON_A, "b": JOY_BUTTON_B, "x": JOY_BUTTON_X, "y": JOY_BUTTON_Y,
	"back": JOY_BUTTON_BACK, "guide": JOY_BUTTON_GUIDE, "start": JOY_BUTTON_START,
	"left_stick": JOY_BUTTON_LEFT_STICK, "right_stick": JOY_BUTTON_RIGHT_STICK,
	"left_shoulder": JOY_BUTTON_LEFT_SHOULDER, "right_shoulder": JOY_BUTTON_RIGHT_SHOULDER,
	"dpad_up": JOY_BUTTON_DPAD_UP, "dpad_down": JOY_BUTTON_DPAD_DOWN,
	"dpad_left": JOY_BUTTON_DPAD_LEFT, "dpad_right": JOY_BUTTON_DPAD_RIGHT,
	"misc1": JOY_BUTTON_MISC1, "paddle1": JOY_BUTTON_PADDLE1, "paddle2": JOY_BUTTON_PADDLE2,
	"paddle3": JOY_BUTTON_PADDLE3, "paddle4": JOY_BUTTON_PADDLE4, "touchpad": JOY_BUTTON_TOUCHPAD,
}
const JOY_AXES: Dictionary = {
	"left_x": JOY_AXIS_LEFT_X, "left_y": JOY_AXIS_LEFT_Y,
	"right_x": JOY_AXIS_RIGHT_X, "right_y": JOY_AXIS_RIGHT_Y,
	"trigger_left": JOY_AXIS_TRIGGER_LEFT, "trigger_right": JOY_AXIS_TRIGGER_RIGHT,
}
const MOUSE_BUTTONS: Dictionary = {
	"left": MOUSE_BUTTON_LEFT, "right": MOUSE_BUTTON_RIGHT, "middle": MOUSE_BUTTON_MIDDLE,
	"wheel_up": MOUSE_BUTTON_WHEEL_UP, "wheel_down": MOUSE_BUTTON_WHEEL_DOWN,
	"wheel_left": MOUSE_BUTTON_WHEEL_LEFT, "wheel_right": MOUSE_BUTTON_WHEEL_RIGHT,
	"xbutton1": MOUSE_BUTTON_XBUTTON1, "xbutton2": MOUSE_BUTTON_XBUTTON2,
}
## The Input Map editor binds new events to every device.
const ALL_DEVICES: int = -1


static func encode(event: InputEvent) -> Dictionary:
	if event is InputEventKey:
		var k: InputEventKey = event
		var physical: bool = k.keycode == KEY_NONE and k.physical_keycode != KEY_NONE
		var code: Key = k.physical_keycode if physical else k.keycode
		var out: Dictionary = {"type": "key", "key": OS.get_keycode_string(code), "physical": physical}
		var mods: Dictionary = {}
		if k.shift_pressed:
			mods["shift"] = true
		if k.ctrl_pressed:
			mods["ctrl"] = true
		if k.alt_pressed:
			mods["alt"] = true
		if k.meta_pressed:
			mods["meta"] = true
		if not mods.is_empty():
			out["modifiers"] = mods
		return out
	if event is InputEventMouseButton:
		var m: InputEventMouseButton = event
		return {"type": "mouse_button", "button": _name_of(MOUSE_BUTTONS, m.button_index)}
	if event is InputEventJoypadButton:
		var j: InputEventJoypadButton = event
		return {"type": "joypad_button", "button": _name_of(JOY_BUTTONS, j.button_index)}
	if event is InputEventJoypadMotion:
		var a: InputEventJoypadMotion = event
		return {"type": "joypad_motion", "axis": _name_of(JOY_AXES, a.axis), "axis_value": a.axis_value}
	return {"type": "other", "class": event.get_class(), "text": event.as_text()}


## {ok, event} or {ok: false, error, hint}.
static func decode(spec: Variant) -> Dictionary:
	if not (spec is Dictionary):
		return _err("an event must be an object with a type", "")
	var d: Dictionary = spec
	var kind: String = str(d.get("type", ""))
	match kind:
		"key":
			var name: String = str(d.get("key", ""))
			var code: Key = OS.find_keycode_from_string(name)
			if code == KEY_NONE:
				return _err("Unknown key '%s'" % name, "Use Godot key names such as A, Space, Escape, Left, Enter or F1.")
			var ev := InputEventKey.new()
			ev.device = ALL_DEVICES
			if bool(d.get("physical", true)):
				ev.physical_keycode = code
			else:
				ev.keycode = code
			var mods: Variant = d.get("modifiers", {})
			if mods is Dictionary:
				ev.shift_pressed = bool(mods.get("shift", false))
				ev.ctrl_pressed = bool(mods.get("ctrl", false))
				ev.alt_pressed = bool(mods.get("alt", false))
				ev.meta_pressed = bool(mods.get("meta", false))
			return {"ok": true, "event": ev}
		"mouse_button":
			var idx: Dictionary = _lookup(MOUSE_BUTTONS, d.get("button", "left"), "mouse button")
			if not idx["ok"]:
				return idx
			var ev := InputEventMouseButton.new()
			ev.device = ALL_DEVICES
			ev.button_index = idx["value"] as MouseButton
			return {"ok": true, "event": ev}
		"joypad_button":
			var idx: Dictionary = _lookup(JOY_BUTTONS, d.get("button", ""), "joypad button")
			if not idx["ok"]:
				return idx
			var ev := InputEventJoypadButton.new()
			ev.device = ALL_DEVICES
			ev.button_index = idx["value"] as JoyButton
			return {"ok": true, "event": ev}
		"joypad_motion":
			var idx: Dictionary = _lookup(JOY_AXES, d.get("axis", ""), "joypad axis")
			if not idx["ok"]:
				return idx
			var ev := InputEventJoypadMotion.new()
			ev.device = ALL_DEVICES
			ev.axis = idx["value"] as JoyAxis
			ev.axis_value = clampf(float(d.get("axis_value", 1.0)), -1.0, 1.0)
			if is_zero_approx(ev.axis_value):
				return _err("axis_value must not be 0", "Use -1 or 1 for a direction, or any value in between.")
			return {"ok": true, "event": ev}
		_:
			return _err("Unknown event type '%s'" % kind, "One of: key, mouse_button, joypad_button, joypad_motion.")


static func _lookup(table: Dictionary, raw: Variant, what: String) -> Dictionary:
	if raw is int or raw is float:
		return {"ok": true, "value": int(raw)}
	var name: String = str(raw)
	if table.has(name):
		return {"ok": true, "value": int(table[name])}
	return _err("Unknown %s '%s'" % [what, name], "One of: %s, or an index." % ", ".join(table.keys()))


static func _name_of(table: Dictionary, value: int) -> Variant:
	for name: String in table:
		if int(table[name]) == value:
			return name
	return value


static func _err(message: String, hint: String) -> Dictionary:
	return {"ok": false, "error": message, "hint": hint}
