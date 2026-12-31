@tool
extends RefCounted
## scene.* read methods over the scene currently edited in the editor.

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const EditedScene := preload("res://addons/claude_bridge/edited_scene.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")

const DEFAULT_DEPTH: int = 10
const MAX_DEPTH: int = 64


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("scene.list_open", _list_open)
	dispatcher.register("scene.get_tree", _get_tree)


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
