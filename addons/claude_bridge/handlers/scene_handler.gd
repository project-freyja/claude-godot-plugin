@tool
extends RefCounted
## scene.* read methods over the scene currently edited in the editor.

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")

const DEFAULT_DEPTH: int = 10
const MAX_DEPTH: int = 64
## Properties reported elsewhere in the node entry or never useful to list.
const SKIPPED_PROPERTIES: PackedStringArray = [
	"name", "owner", "script", "scene_file_path", "unique_name_in_owner",
	"editor_description", "multiplayer", "process_mode", "process_priority",
	"process_physics_priority", "process_thread_group",
]


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("scene.list_open", _list_open)
	dispatcher.register("scene.get_tree", _get_tree)


func _list_open(_params: Dictionary, _conn: RefCounted) -> Dictionary:
	var edited: Node = EditorInterface.get_edited_scene_root()
	return {
		"scenes": Codec.encode(EditorInterface.get_open_scenes()),
		"current": edited.scene_file_path if edited != null else "",
	}


func _get_tree(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditorInterface.get_edited_scene_root()
	if scene_root == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No scene is open in the editor",
			"Open a scene in the editor first.")
	var depth: int = int(params.get("depth", DEFAULT_DEPTH))
	if depth < 0 or depth > MAX_DEPTH:
		depth = MAX_DEPTH
	var include_properties: bool = bool(params.get("include_properties", false))
	var root_path: String = str(params.get("root", ""))
	var start: Node = scene_root
	if not root_path.is_empty() and root_path != ".":
		start = scene_root.get_node_or_null(NodePath(root_path))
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
		var props: Dictionary = _modified_properties(node)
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


## Editor-visible properties whose value differs from the class or script
## default, which is what the scene file stores.
func _modified_properties(node: Node) -> Dictionary:
	var out: Dictionary = {}
	var script: Script = node.get_script() as Script
	var script_props: Dictionary = {}
	if script != null:
		for p: Dictionary in script.get_script_property_list():
			script_props[str(p.get("name", ""))] = true
	for p: Dictionary in node.get_property_list():
		var usage: int = int(p.get("usage", 0))
		if usage & (PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP):
			continue
		if not (usage & PROPERTY_USAGE_EDITOR):
			continue
		var pname: String = str(p.get("name", ""))
		if pname.is_empty() or pname in SKIPPED_PROPERTIES:
			continue
		var value: Variant = node.get(pname)
		var fallback: Variant = _default_value(node, script, script_props, pname)
		if _same(value, fallback):
			continue
		out[pname] = Codec.encode(value)
	return out


func _default_value(node: Node, script: Script, script_props: Dictionary, pname: String) -> Variant:
	if script != null and script_props.has(pname):
		return script.get_property_default_value(pname)
	return ClassDB.class_get_property_default_value(node.get_class(), pname)


func _same(a: Variant, b: Variant) -> bool:
	if typeof(a) == TYPE_OBJECT or typeof(b) == TYPE_OBJECT:
		return a == b
	return is_same(a, b) or a == b
