@tool
extends RefCounted
## scene.* methods: read the edited scene, open scenes, save scenes.

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const EditedScene := preload("res://addons/claude_bridge/edited_scene.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")
const ProjectPaths := preload("res://addons/claude_bridge/project_paths.gd")
const PropertyWriter := preload("res://addons/claude_bridge/property_writer.gd")

const DEFAULT_DEPTH: int = 10
const MAX_DEPTH: int = 64
const SCENE_EXTENSIONS: PackedStringArray = ["tscn", "scn"]


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("scene.list_open", _list_open)
	dispatcher.register("scene.get_tree", _get_tree)
	dispatcher.register("scene.open", _open)
	dispatcher.register("scene.save", _save)
	dispatcher.register("scene.create", _create)
	dispatcher.register("scene.instantiate", _instantiate)
	dispatcher.register("scene.close", _close)


func _list_open(_params: Dictionary, _conn: RefCounted) -> Dictionary:
	var edited: Node = EditedScene.root()
	return {
		"scenes": Codec.encode(EditorInterface.get_open_scenes()),
		"current": edited.scene_file_path if edited != null else "",
	}


func _get_tree(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No scene is open in the editor",
			"Open a scene in the editor first.")
	var depth: int = int(params.get("depth", DEFAULT_DEPTH))
	if depth < 0 or depth > MAX_DEPTH:
		depth = MAX_DEPTH
	var include_properties: bool = bool(params.get("include_properties", false))
	var root_path: String = str(params.get("root", ""))
	var start: Node = EditedScene.find(root_path)
	if start == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the edited scene" % root_path,
			"Paths are relative to the scene root. Call godot_scene_get_tree without root to list nodes.")
	return {
		"scene_file_path": scene_root.scene_file_path,
		"root": _node_to_dict(start, scene_root, depth, include_properties),
	}


func _node_to_dict(node: Node, scene_root: Node, depth: int, include_properties: bool) -> Dictionary:
	var out: Dictionary = {
		"name": String(node.name),
		"type": node.get_class(),
		"path": String(scene_root.get_path_to(node)),
	}
	var script: Variant = node.get_script()
	if script is Script:
		var path: String = (script as Script).resource_path
		out["script"] = path if not path.is_empty() else "<built-in>"
	if node != scene_root and not node.scene_file_path.is_empty():
		out["instance"] = node.scene_file_path
	if node.unique_name_in_owner:
		out["unique_name"] = true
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

	var shown: Array[Node] = []
	var hidden: int = 0
	for child: Node in node.get_children():
		if child == scene_root or child.owner == scene_root:
			shown.append(child)
		else:
			hidden += 1
	if hidden > 0:
		out["instanced_children"] = hidden
	if shown.is_empty():
		return out
	if depth <= 0:
		out["child_count"] = shown.size()
		return out
	var children: Array = []
	for child: Node in shown:
		children.append(_node_to_dict(child, scene_root, depth - 1, include_properties))
	out["children"] = children
	return out


## Opens a scene in an editor tab and makes it the edited scene. Opening is
## not a project mutation, so it is not an undo step.
func _open(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var raw: String = str(params.get("path", ""))
	var path: String = ProjectPaths.normalize(raw)
	if path.is_empty() or path == "res://":
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a file inside the project: %s" % raw,
			"Use a res:// path or one relative to the project root, such as scenes/main.tscn.")
	if not path.get_extension().to_lower() in SCENE_EXTENSIONS:
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a scene file: %s" % path,
			"Scenes end in .tscn or .scn. Call godot_project_list_files with type PackedScene to find them.")
	if not FileAccess.file_exists(path):
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No file at %s" % path,
			"Call godot_project_list_files with type PackedScene to find scenes.")
	var already_open: bool = path in EditorInterface.get_open_scenes()
	EditorInterface.open_scene_from_path(path)
	var scene_root: Node = EditedScene.root()
	if scene_root == null or scene_root.scene_file_path != path:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "The editor did not make %s the current scene" % path,
			"The scene may have failed to load. Call godot_editor_get_log for the error.")
	return {
		"path": path,
		"already_open": already_open,
		"current": path,
		"root": {"name": String(scene_root.name), "type": scene_root.get_class()},
		"scenes": Codec.encode(EditorInterface.get_open_scenes()),
	}


## Saves the current scene, a named open scene (which becomes current), or
## every open scene. Saving is the editor's own save, not an undo step.
func _save(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var unsaved_before: PackedStringArray = EditorInterface.get_unsaved_scenes()
	if bool(params.get("all", false)):
		EditorInterface.save_all_scenes()
		var unsaved_after: PackedStringArray = EditorInterface.get_unsaved_scenes()
		var saved: Array = []
		for scene_path: String in unsaved_before:
			if not scene_path in unsaved_after:
				saved.append(scene_path)
		return {"all": true, "saved": saved, "unsaved_scenes": Array(unsaved_after)}

	var raw: String = str(params.get("path", ""))
	var scene_root: Node = EditedScene.root()
	var path: String = ""
	if raw.is_empty():
		if scene_root == null:
			return Dispatcher.make_error(
				Dispatcher.NOT_FOUND, "No scene is open in the editor",
				"Call godot_scene_open first.")
		path = scene_root.scene_file_path
		if path.is_empty():
			return Dispatcher.make_error(
				Dispatcher.GODOT_ERROR, "The current scene has never been saved",
				"Save it once from the editor's Scene menu to give it a path; the bridge does not show the Save As dialog.")
	else:
		path = ProjectPaths.normalize(raw)
		if path.is_empty() or path == "res://":
			return Dispatcher.make_error(
				Dispatcher.INVALID_PATH, "Not a file inside the project: %s" % raw,
				"Use a res:// path or one relative to the project root, such as scenes/main.tscn.")
		if not path in EditorInterface.get_open_scenes():
			return Dispatcher.make_error(
				Dispatcher.NOT_FOUND, "%s is not open in the editor" % path,
				"godot_scene_save saves open scenes. Call godot_scene_open first, or omit path to save the current scene.")
		if scene_root == null or scene_root.scene_file_path != path:
			EditorInterface.open_scene_from_path(path)
			scene_root = EditedScene.root()
			if scene_root == null or scene_root.scene_file_path != path:
				return Dispatcher.make_error(
					Dispatcher.GODOT_ERROR, "The editor did not switch to %s" % path)
	var err: Error = EditorInterface.save_scene()
	if err != OK:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Cannot save %s: %s" % [path, error_string(err)],
			"Call godot_editor_get_log for the editor's message.")
	return {
		"path": path,
		"saved": true,
		"was_unsaved": path in unsaved_before,
		"current": path,
		"unsaved_scenes": Array(EditorInterface.get_unsaved_scenes()),
	}


## Creates a new scene file with one root node and opens it. Not an undo
## step: it creates a file that did not exist, like saving a new scene
## from the editor (decision 019).
func _create(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var raw: String = str(params.get("path", ""))
	var path: String = ProjectPaths.normalize(raw)
	if path.is_empty() or path == "res://":
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a file inside the project: %s" % raw,
			"Use a res:// path or one relative to the project root, such as scenes/enemy.tscn.")
	if not path.get_extension().to_lower() in SCENE_EXTENSIONS:
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a scene file: %s" % path, "Scenes end in .tscn or .scn.")
	if ProjectPaths.is_in_addon(path):
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "Refusing to write inside %s" % ProjectPaths.ADDON_DIR)
	if FileAccess.file_exists(path) or DirAccess.dir_exists_absolute(path):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "%s already exists" % path,
			"godot_scene_create only makes new files. Open it with godot_scene_open, or pick another path.")
	var root_type: String = str(params.get("root_type", "Node2D"))
	if not ClassDB.class_exists(root_type) or not ClassDB.is_parent_class(root_type, "Node"):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Unknown node class '%s'" % root_type,
			"Use a built-in Node class such as Node2D, Node3D or Control.")
	if not ClassDB.can_instantiate(root_type):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s is abstract" % root_type)
	var root: Node = ClassDB.instantiate(root_type)
	var root_name: String = str(params.get("root_name", ""))
	if root_name.is_empty():
		root_name = path.get_file().get_basename().to_pascal_case()
	root.name = root_name
	var packed: PackedScene = PackedScene.new()
	var err: Error = packed.pack(root)
	if err == OK:
		var dir: String = path.get_base_dir()
		if not DirAccess.dir_exists_absolute(dir):
			err = DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir))
	if err == OK:
		err = ResourceSaver.save(packed, path)
	root.free()
	if err != OK:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Cannot create %s: %s" % [path, error_string(err)])
	EditorInterface.get_resource_filesystem().update_file(path)
	var out: Dictionary = {
		"path": path,
		"root": {"name": root_name, "type": root_type},
		"opened": false,
	}
	if bool(params.get("open", true)):
		EditorInterface.open_scene_from_path(path)
		var edited: Node = EditedScene.root()
		out["opened"] = edited != null and edited.scene_file_path == path
	out["current"] = EditedScene.root().scene_file_path if EditedScene.root() != null else ""
	return out


## Instances a PackedScene under a parent of the edited scene, as one undo
## step, the way the Scene dock does it.
func _instantiate(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No scene is open in the editor", "Call godot_scene_open or godot_scene_create first.")
	var raw: String = str(params.get("scene", ""))
	var path: String = ProjectPaths.normalize(raw)
	if path.is_empty() or path == "res://" or not path.get_extension().to_lower() in SCENE_EXTENSIONS:
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a scene file: %s" % raw, "Scenes end in .tscn or .scn.")
	if not FileAccess.file_exists(path):
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No file at %s" % path,
			"Call godot_project_list_files with type PackedScene to find scenes.")
	if path == scene_root.scene_file_path:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "A scene cannot be instanced inside itself")
	var parent_path: String = str(params.get("parent", "."))
	var parent: Node = EditedScene.find(parent_path)
	if parent == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the edited scene" % parent_path,
			"Paths are relative to the scene root. Call godot_scene_get_tree to list nodes.")
	var packed: PackedScene = ResourceLoader.load(path, "PackedScene") as PackedScene
	if packed == null or not packed.can_instantiate():
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s did not load as a scene" % path)
	var instance: Node = packed.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	if instance == null:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s could not be instantiated" % path)
	if _contains_scene(instance, scene_root.scene_file_path):
		instance.free()
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "%s contains the edited scene; instancing it would be cyclic" % path)
	instance.scene_file_path = path
	var requested_name: String = str(params.get("name", ""))
	if not requested_name.is_empty():
		instance.name = requested_name
	var raw_props: Variant = params.get("properties", {})
	if not (raw_props is Dictionary):
		instance.free()
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "properties must be an object")
	var values: Dictionary = {}
	for key: Variant in raw_props:
		var result: Dictionary = PropertyWriter.coerce(instance, str(key), raw_props[key])
		if not result["ok"]:
			instance.free()
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, result["error"], result["hint"])
		values[str(key)] = result["value"]
	for pname: String in values:
		instance.set(pname, values[pname])
	var before_name: String = String(instance.name)

	var index: int = int(params.get("index", -1))
	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: instance %s" % path.get_file())
	undo.add_do_method(parent, "add_child", instance, true)
	undo.add_do_method(instance, "set_owner", scene_root)
	if index >= 0:
		undo.add_do_method(parent, "move_child", instance, index)
	undo.add_do_reference(instance)
	undo.add_undo_method(parent, "remove_child", instance)
	undo.commit_action()
	return {
		"path": String(scene_root.get_path_to(instance)),
		"name": String(instance.name),
		"type": instance.get_class(),
		"instance": path,
		"parent": String(scene_root.get_path_to(parent)),
		"index": instance.get_index(),
		"children": instance.get_child_count(),
		"properties_set": values.keys(),
		"renamed": String(instance.name) != before_name,
	}


## Closes an open scene tab. Refuses a scene with unsaved changes unless
## discard_changes is set, in which case it is reloaded from disk first so
## the editor does not ask.
func _close(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	var raw: String = str(params.get("path", ""))
	var path: String = ""
	if raw.is_empty():
		if scene_root == null:
			return Dispatcher.make_error(Dispatcher.NOT_FOUND, "No scene is open in the editor")
		path = scene_root.scene_file_path
	else:
		path = ProjectPaths.normalize(raw)
		if not path in EditorInterface.get_open_scenes():
			return Dispatcher.make_error(
				Dispatcher.NOT_FOUND, "%s is not open in the editor" % path,
				"Call godot_scene_list_open to see the open scenes.")
		if scene_root == null or scene_root.scene_file_path != path:
			EditorInterface.open_scene_from_path(path)
			scene_root = EditedScene.root()
			if scene_root == null or scene_root.scene_file_path != path:
				return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "The editor did not switch to %s" % path)
	var unsaved: bool = path in EditorInterface.get_unsaved_scenes()
	if unsaved and path.is_empty():
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "The current scene was never saved",
			"Save it from the editor, or close it there.")
	if unsaved:
		if not bool(params.get("discard_changes", false)):
			return Dispatcher.make_error(
				Dispatcher.GODOT_ERROR, "%s has unsaved changes" % path,
				"Call godot_scene_save first, or pass discard_changes: true to drop them.")
		EditorInterface.reload_scene_from_path(path)
	EditorInterface.close_scene()
	var now: Node = EditedScene.root()
	return {
		"path": path,
		"closed": not path in EditorInterface.get_open_scenes(),
		"discarded": unsaved,
		"current": now.scene_file_path if now != null else "",
		"scenes": Codec.encode(EditorInterface.get_open_scenes()),
	}


static func _contains_scene(node: Node, scene_path: String) -> bool:
	if scene_path.is_empty():
		return false
	if node.scene_file_path == scene_path:
		return true
	for child: Node in node.get_children():
		if _contains_scene(child, scene_path):
			return true
	return false
