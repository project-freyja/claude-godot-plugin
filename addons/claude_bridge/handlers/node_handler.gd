@tool
extends RefCounted
## node.* methods over nodes in the edited scene. Read-only for now.

const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const EditedScene := preload("res://addons/claude_bridge/edited_scene.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("node.get_properties", _get_properties)


func _get_properties(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No scene is open in the editor",
			"Open a scene in the editor first.")
	var path: String = str(params.get("path", ""))
	var node: Node = EditedScene.find(path)
	if node == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the edited scene" % path,
			"Paths are relative to the scene root. Call godot_scene_get_tree to list nodes.")
	var only_modified: bool = bool(params.get("only_modified", false))
	var out: Dictionary = {
		"path": String(scene_root.get_path_to(node)),
		"name": String(node.name),
		"type": node.get_class(),
		"properties": PropertyReader.describe(node, only_modified),
	}
	var script: Variant = node.get_script()
	if script is Script:
		var script_path: String = (script as Script).resource_path
		out["script"] = script_path if not script_path.is_empty() else "<built-in>"
	return out
