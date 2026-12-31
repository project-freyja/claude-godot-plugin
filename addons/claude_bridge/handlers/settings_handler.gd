## project.get_setting, project.list_settings, project.set_setting,
## input.list_actions, input.set_action, input.remove_action.
## Every write is a global-history undo step and saves project.godot.
extends RefCounted

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const InputEventCodec := preload("res://addons/claude_bridge/input_event_codec.gd")

const LIST_LIMIT: int = 500
const INPUT_PREFIX: String = "input/"
const DEFAULT_DEADZONE: float = 0.2
const MAX_EVENTS: int = 32

## The result of the last save, read back after an undo step ran.
var _last_save: Error = OK


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("project.get_setting", _get_setting)
	dispatcher.register("project.list_settings", _list_settings)
	dispatcher.register("project.set_setting", _set_setting)
	dispatcher.register("input.list_actions", _list_actions)
	dispatcher.register("input.set_action", _set_action)
	dispatcher.register("input.remove_action", _remove_action)


func _get_setting(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var name: String = str(params.get("name", ""))
	if not ProjectSettings.has_setting(name):
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No project setting '%s'" % name,
			"Names are section/key, such as display/window/size/viewport_width. godot_project_list_settings lists them by prefix.")
	return describe(name)


## {name, value, default?, modified}. A setting with no initial value (a
## custom one) has no default and counts as modified.
static func describe(name: String) -> Dictionary:
	var value: Variant = ProjectSettings.get_setting(name)
	var out: Dictionary = {"name": name, "value": Codec.encode(value)}
	# A custom setting has a null initial value: no default, always modified.
	var initial: Variant = ProjectSettings.property_get_revert(name) if ProjectSettings.property_can_revert(name) else null
	if initial != null:
		out["default"] = Codec.encode(initial)
		out["modified"] = value != initial
	else:
		out["modified"] = true
	return out


func _list_settings(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var prefix: String = str(params.get("prefix", ""))
	var modified_only: bool = bool(params.get("modified_only", false))
	var settings: Array = []
	var total: int = 0
	for prop: Dictionary in ProjectSettings.get_property_list():
		var name: String = str(prop["name"])
		if not name.contains("/") or not name.begins_with(prefix):
			continue
		var d: Dictionary = describe(name)
		if modified_only and not d["modified"]:
			continue
		total += 1
		if settings.size() < LIST_LIMIT:
			settings.append(d)
	return {"prefix": prefix, "settings": settings, "total": total, "truncated": total > settings.size()}


func _set_setting(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var name: String = str(params.get("name", ""))
	if not name.contains("/") or name.begins_with("/") or name.ends_with("/"):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Setting names are section/key, got '%s'" % name,
			"For a custom setting use your own section, such as game/start_level.")
	if not params.has("value"):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "value is required; null removes a custom setting")
	var value: Variant = Codec.decode(params["value"])
	var existed: bool = ProjectSettings.has_setting(name)
	if value == null and not existed:
		return Dispatcher.make_error(Dispatcher.NOT_FOUND, "No project setting '%s' to remove" % name)
	var previous: Variant = ProjectSettings.get_setting(name) if existed else null
	# JSON has one number type: a whole number for a new setting is an int.
	if not existed and typeof(value) == TYPE_FLOAT and is_equal_approx(value, floorf(value)):
		value = int(value)
	if existed and value != null and typeof(value) != typeof(previous):
		# Ints arrive as floats over JSON; everything else must keep its type.
		if typeof(previous) == TYPE_INT and typeof(value) == TYPE_FLOAT and is_equal_approx(value, floorf(value)):
			value = int(value)
		elif not (typeof(previous) == TYPE_FLOAT and typeof(value) == TYPE_INT):
			return Dispatcher.make_error(
				Dispatcher.GODOT_ERROR, "%s holds a %s, got a %s" % [name, type_string(typeof(previous)), type_string(typeof(value))],
				"Send a value of the setting's type; tagged Variants ({\"$type\": ...}) decode.")
	var label: String = "remove setting %s" % name if value == null else "set setting %s" % name
	_undo_step("Claude: " + label, name, value, previous)
	if _last_save != OK:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Cannot save project.godot: %s" % error_string(_last_save))
	return {
		"name": name,
		"value": Codec.encode(ProjectSettings.get_setting(name)) if ProjectSettings.has_setting(name) else null,
		"previous": Codec.encode(previous),
		"removed": value == null,
		"created": not existed,
		"saved": true,
	}


func _undo_step(label: String, name: String, value: Variant, previous: Variant) -> void:
	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action(label)
	undo.add_do_method(self, "_apply", name, value)
	undo.add_undo_method(self, "_apply", name, previous)
	undo.commit_action()


## Sets (or with null erases) one setting and saves project.godot.
func _apply(name: String, value: Variant) -> void:
	ProjectSettings.set_setting(name, value)
	_last_save = ProjectSettings.save()
	if _last_save != OK:
		push_error("[claude_bridge] project.godot save failed: %s" % error_string(_last_save))


# ---- input map ------------------------------------------------------------

func _list_actions(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var include_builtin: bool = bool(params.get("include_builtin", false))
	var actions: Array = []
	for prop: Dictionary in ProjectSettings.get_property_list():
		var name: String = str(prop["name"])
		if not name.begins_with(INPUT_PREFIX):
			continue
		var action: String = name.trim_prefix(INPUT_PREFIX)
		var builtin: bool = action.begins_with("ui_")
		if builtin and not include_builtin:
			continue
		actions.append(describe_action(action))
	return {"actions": actions, "count": actions.size()}


static func describe_action(action: String) -> Dictionary:
	var name: String = INPUT_PREFIX + action
	var raw: Variant = ProjectSettings.get_setting(name)
	var events: Array = []
	var deadzone: float = DEFAULT_DEADZONE
	if raw is Dictionary:
		var d: Dictionary = raw
		deadzone = float(d.get("deadzone", DEFAULT_DEADZONE))
		for ev: Variant in d.get("events", []):
			if ev is InputEvent:
				events.append(InputEventCodec.encode(ev))
	var out: Dictionary = {"name": action, "builtin": action.begins_with("ui_"), "deadzone": deadzone, "events": events}
	out["modified"] = describe(name)["modified"]
	return out


func _set_action(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var action: String = str(params.get("name", ""))
	if action.is_empty() or action.contains("/") or action.contains(" ") or action.begins_with("."):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Invalid action name '%s'" % action, "Use a plain name such as jump or move_left.")
	var raw_events: Variant = params.get("events", [])
	if not (raw_events is Array):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "events must be an array")
	var specs: Array = raw_events
	if specs.size() > MAX_EVENTS:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "At most %d events per action" % MAX_EVENTS)
	var events: Array = []
	for i: int in specs.size():
		var r: Dictionary = InputEventCodec.decode(specs[i])
		if not r["ok"]:
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "events[%d]: %s" % [i, r["error"]], r["hint"])
		events.append(r["event"])
	var name: String = INPUT_PREFIX + action
	var existed: bool = ProjectSettings.has_setting(name)
	var previous: Variant = ProjectSettings.get_setting(name) if existed else null
	var mode: String = str(params.get("mode", "replace"))
	if mode == "append" and previous is Dictionary:
		var kept: Array = []
		for ev: Variant in (previous as Dictionary).get("events", []):
			kept.append(ev)
		events = kept + events
	elif mode != "replace" and mode != "append":
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "mode must be replace or append")
	if events.is_empty():
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "An action needs at least one event", "Call godot_input_remove_action to delete one.")
	var deadzone: float = clampf(float(params.get("deadzone",
		(previous as Dictionary).get("deadzone", DEFAULT_DEADZONE) if previous is Dictionary else DEFAULT_DEADZONE)), 0.0, 1.0)
	var value: Dictionary = {"deadzone": deadzone, "events": events}
	_undo_step("Claude: %s input action %s" % ["update" if existed else "add", action], name, value, previous)
	if _last_save != OK:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Cannot save project.godot: %s" % error_string(_last_save))
	var out: Dictionary = describe_action(action)
	out["created"] = not existed
	out["saved"] = true
	return out


func _remove_action(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var action: String = str(params.get("name", ""))
	var name: String = INPUT_PREFIX + action
	if not ProjectSettings.has_setting(name):
		return Dispatcher.make_error(Dispatcher.NOT_FOUND, "No input action '%s'" % action, "godot_input_list_actions lists them.")
	if action.begins_with("ui_"):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "'%s' is a built-in action and cannot be removed" % action,
			"Rebind it with godot_input_set_action instead.")
	var previous: Variant = ProjectSettings.get_setting(name)
	_undo_step("Claude: remove input action %s" % action, name, null, previous)
	if _last_save != OK:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Cannot save project.godot: %s" % error_string(_last_save))
	return {"name": action, "removed": true, "saved": true}
