@tool
extends RefCounted
## scene.* methods: read the edited scene, open scenes, save scenes.

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const EditedScene := preload("res://addons/claude_bridge/edited_scene.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")
const ProjectPaths := preload("res://addons/claude_bridge/project_paths.gd")

const DEFAULT_DEPTH: int = 10
const MAX_DEPTH: int = 64
const SCENE_EXTENSIONS: PackedStringArray = ["tscn", "scn"]


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("scene.list_open", _list_open)
	dispatcher.register("scene.get_tree", _get_tree)
	dispatcher.register("scene.open", _open)
	dispatcher.register("scene.save", _save)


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
