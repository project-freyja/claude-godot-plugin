@tool
extends RefCounted
## project.* read methods. Everything here comes from ProjectSettings and
## Engine; nothing touches the scene tree.

const Codec := preload("res://addons/claude_bridge/codec.gd")


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("project.get_info", _get_info)


func _get_info(_params: Dictionary, _conn: RefCounted) -> Dictionary:
	var version: Dictionary = Engine.get_version_info()
	return Codec.encode({
		"name": ProjectSettings.get_setting("application/config/name", ""),
		"project_path": ProjectSettings.globalize_path("res://"),
		"godot_version": version.get("string", "unknown"),
		"main_scene": _setting_path("application/run/main_scene"),
		"features": ProjectSettings.get_setting("application/config/features", PackedStringArray()),
		"rendering_method": ProjectSettings.get_setting("rendering/renderer/rendering_method", ""),
		"viewport_size": {
			"width": ProjectSettings.get_setting("display/window/size/viewport_width", 0),
			"height": ProjectSettings.get_setting("display/window/size/viewport_height", 0),
		},
		"autoloads": _autoloads(),
		"editor_plugins": ProjectSettings.get_setting("editor_plugins/enabled", PackedStringArray()),
	})


## Autoload entries as the editor shows them. A leading "*" in the stored
## value means the autoload is a singleton (accessible by name from scripts).
func _autoloads() -> Array:
	var out: Array = []
	for prop: Dictionary in ProjectSettings.get_property_list():
		var key: String = str(prop.get("name", ""))
		if not key.begins_with("autoload/"):
			continue
		var raw: String = str(ProjectSettings.get_setting(key, ""))
		out.append({
			"name": key.trim_prefix("autoload/"),
			"path": _resolve_path(raw.trim_prefix("*")),
			"singleton": raw.begins_with("*"),
		})
	return out


func _setting_path(key: String) -> String:
	return _resolve_path(str(ProjectSettings.get_setting(key, "")))


## Settings may store uid:// references; report the res:// path when known.
func _resolve_path(path: String) -> String:
	if path.begins_with("uid://"):
		var id: int = ResourceUID.text_to_id(path)
		if id != ResourceUID.INVALID_ID and ResourceUID.has_id(id):
			return ResourceUID.get_id_path(id)
	return path
