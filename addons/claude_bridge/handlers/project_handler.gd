@tool
extends RefCounted
## project.* read methods: ProjectSettings and the project's files.

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const ProjectPaths := preload("res://addons/claude_bridge/project_paths.gd")

const DEFAULT_LIMIT: int = 500
const MAX_LIMIT: int = 5000


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("project.get_info", _get_info)
	dispatcher.register("project.list_files", _list_files)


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


func _list_files(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var dir_path: String = ProjectPaths.normalize(str(params.get("path", "")))
	if dir_path.is_empty():
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Path is outside the project: %s" % str(params.get("path", "")),
			"Use a res:// path or one relative to the project root.")
	if not DirAccess.dir_exists_absolute(dir_path):
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No directory at %s" % dir_path,
			"Call godot_project_list_files without path to see the project root.")
	var glob: String = str(params.get("glob", ""))
	var type_filter: String = str(params.get("type", ""))
	var recursive: bool = bool(params.get("recursive", true))
	var include_sidecars: bool = bool(params.get("include_sidecars", false))
	var limit: int = clampi(int(params.get("limit", DEFAULT_LIMIT)), 1, MAX_LIMIT)

	var fs: EditorFileSystem = EditorInterface.get_resource_filesystem()
	var files: Array = []
	var matched: int = 0
	for full: String in ProjectPaths.walk(dir_path, recursive, include_sidecars):
		var rel: String = ProjectPaths.relative(full)
		var type: String = fs.get_file_type(full)
		if (glob.is_empty() or rel.match(glob)) and (type_filter.is_empty() or type == type_filter):
			matched += 1
			if files.size() < limit:
				var info: Dictionary = {"path": full}
				if not type.is_empty():
					info["type"] = type
				files.append(info)
	return {
		"path": dir_path,
		"files": files,
		"total": matched,
		"truncated": matched > files.size(),
	}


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
