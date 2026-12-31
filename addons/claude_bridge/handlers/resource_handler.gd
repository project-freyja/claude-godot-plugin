## resource.read, resource.create, resource.set_property,
## resource.get_import_settings. Writes save .tres/.res files as
## global-history undo steps, the way script writes do.
extends RefCounted

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const ProjectPaths := preload("res://addons/claude_bridge/project_paths.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")
const PropertyWriter := preload("res://addons/claude_bridge/property_writer.gd")

const SAVE_EXTENSIONS: PackedStringArray = ["tres", "res"]

## Result of the last save or removal, since undo callbacks cannot return.
var _last: Dictionary = {}


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("resource.read", _read)
	dispatcher.register("resource.create", _create)
	dispatcher.register("resource.set_property", _set_property)
	dispatcher.register("resource.get_import_settings", _get_import_settings)


func _read(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var path: String = ProjectPaths.normalize(str(params.get("path", "")))
	if path.is_empty():
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "path must be inside the project")
	if not ResourceLoader.exists(path):
		return Dispatcher.make_error(Dispatcher.NOT_FOUND, "No resource at %s" % path,
			"godot_project_list_files lists resources by type.")
	var res: Resource = ResourceLoader.load(path)
	if res == null:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Cannot load %s" % path)
	return describe(res, path, bool(params.get("only_modified", false)))


static func describe(res: Resource, path: String, only_modified: bool) -> Dictionary:
	var out: Dictionary = {
		"path": path,
		"class": res.get_class(),
		"script": (res.get_script() as Script).resource_path if res.get_script() != null else null,
		"name": res.resource_name,
		"properties": PropertyReader.describe(res, only_modified),
	}
	var uid: int = ResourceLoader.get_resource_uid(path)
	if uid != ResourceUID.INVALID_ID:
		out["uid"] = ResourceUID.id_to_text(uid)
	return out


func _create(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var type: String = str(params.get("type", ""))
	if type.is_empty() or not ClassDB.class_exists(type):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Unknown class '%s'" % type,
			"Use an engine resource class such as StandardMaterial3D, TileSet, Gradient or Curve.")
	if not ClassDB.is_parent_class(type, "Resource"):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s is not a Resource" % type,
			"Nodes are made with godot_node_create.")
	if not ClassDB.can_instantiate(type):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s is abstract and cannot be instantiated" % type,
			"Pick a concrete subclass; ClassDB lists them.")
	var checked: Dictionary = _save_path(str(params.get("path", "")))
	if checked.has("__error"):
		return checked
	var path: String = checked["path"]
	if FileAccess.file_exists(path):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s already exists" % path,
			"Change it with godot_resource_set_property, or pick another path.")
	var res: Resource = ClassDB.instantiate(type)
	var raw: Variant = params.get("properties", {})
	if not (raw is Dictionary):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "properties must be an object")
	var coerced: Dictionary = _coerce_all(res, raw)
	if coerced.has("__error"):
		return coerced
	for pname: String in coerced:
		res.set(pname, coerced[pname])
	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: create %s" % path.get_file())
	undo.add_do_method(self, "_apply_save", res, path)
	undo.add_undo_method(self, "_remove_saved", path)
	undo.commit_action()
	if _last.get("error", OK) != OK:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Cannot save %s: %s" % [path, error_string(_last["error"])])
	var out: Dictionary = describe(res, path, true)
	out["created"] = true
	return out


func _set_property(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var path: String = ProjectPaths.normalize(str(params.get("path", "")))
	if path.is_empty() or ProjectPaths.is_in_addon(path):
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "path must be inside the project and outside the addon")
	if not (path.get_extension().to_lower() in SAVE_EXTENSIONS):
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "%s is not a .tres or .res file" % path,
			"Imported assets are changed through their import settings; scenes through the scene tools.")
	if not ResourceLoader.exists(path):
		return Dispatcher.make_error(Dispatcher.NOT_FOUND, "No resource at %s" % path)
	var res: Resource = ResourceLoader.load(path)
	if res == null:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Cannot load %s" % path)
	var raw: Variant = params.get("properties", {})
	if not (raw is Dictionary) or (raw as Dictionary).is_empty():
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "properties must be a non-empty object")
	var coerced: Dictionary = _coerce_all(res, raw)
	if coerced.has("__error"):
		return coerced
	var previous: Dictionary = {}
	for pname: String in coerced:
		previous[pname] = res.get(pname)
	var label: String = coerced.keys()[0] if coerced.size() == 1 else "%d properties" % coerced.size()
	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: set %s on %s" % [label, path.get_file()])
	undo.add_do_method(self, "_apply_properties", res, path, coerced)
	undo.add_undo_method(self, "_apply_properties", res, path, previous)
	undo.commit_action()
	if _last.get("error", OK) != OK:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Cannot save %s: %s" % [path, error_string(_last["error"])])
	var applied: Dictionary = {}
	for pname: String in coerced:
		applied[pname] = Codec.encode(res.get(pname))
	return {"path": path, "class": res.get_class(), "set": applied, "previous": Codec.encode(previous), "saved": true}


func _get_import_settings(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var path: String = ProjectPaths.normalize(str(params.get("path", "")))
	if path.is_empty():
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "path must be inside the project")
	var import_path: String = path + ".import"
	if not FileAccess.file_exists(import_path):
		var hint: String = "Only imported assets (textures, audio, models, fonts) have import settings." \
			if FileAccess.file_exists(path) else "godot_project_list_files lists the project's files."
		return Dispatcher.make_error(Dispatcher.NOT_FOUND, "%s has no import settings" % path, hint)
	var cfg := ConfigFile.new()
	var err: Error = cfg.load(import_path)
	if err != OK:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "Cannot read %s: %s" % [import_path, error_string(err)])
	var out: Dictionary = {
		"path": path,
		"importer": cfg.get_value("remap", "importer", ""),
		"type": cfg.get_value("remap", "type", ""),
		"uid": cfg.get_value("remap", "uid", ""),
		"imported_files": Codec.encode(cfg.get_value("deps", "dest_files", [])),
		"params": {},
	}
	if cfg.has_section("params"):
		for key: String in cfg.get_section_keys("params"):
			out["params"][key] = Codec.encode(cfg.get_value("params", key))
	return out


## A .tres/.res path inside the project and outside the addon, as res://.
func _save_path(raw: String) -> Dictionary:
	var path: String = ProjectPaths.normalize(raw)
	if path.is_empty():
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "path must be inside the project")
	if ProjectPaths.is_in_addon(path):
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "%s is inside the bridge addon" % path)
	if not (path.get_extension().to_lower() in SAVE_EXTENSIONS):
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "%s must end in .tres or .res" % path)
	return {"path": path}


func _coerce_all(res: Resource, raw: Dictionary) -> Dictionary:
	var out: Dictionary = {}
	for key: Variant in raw:
		var pname: String = str(key)
		var r: Dictionary = PropertyWriter.coerce(res, pname, raw[key])
		if not r["ok"]:
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, r["error"], r["hint"])
		out[pname] = r["value"]
	return out


func _apply_save(res: Resource, path: String) -> void:
	_last = {"error": OK}
	var dir: String = path.get_base_dir()
	if not DirAccess.dir_exists_absolute(dir):
		var made: Error = DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir))
		if made != OK:
			_last["error"] = made
			return
	var err: Error = ResourceSaver.save(res, path)
	if err != OK:
		_last["error"] = err
		return
	res.take_over_path(path)
	EditorInterface.get_resource_filesystem().update_file(path)


func _apply_properties(res: Resource, path: String, values: Dictionary) -> void:
	_last = {"error": OK}
	for pname: String in values:
		res.set(pname, values[pname])
	var err: Error = ResourceSaver.save(res, path)
	if err != OK:
		_last["error"] = err
		return
	EditorInterface.get_resource_filesystem().update_file(path)


func _remove_saved(path: String) -> void:
	_last = {"error": OK}
	if FileAccess.file_exists(path):
		DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
	# Detach the cached resource from its path so a later save of anything
	# that references it does not recreate the file (as for scripts).
	if ResourceLoader.has_cached(path):
		var cached: Resource = ResourceLoader.load(path)
		if cached != null:
			cached.resource_path = ""
	EditorInterface.get_resource_filesystem().update_file(path)
