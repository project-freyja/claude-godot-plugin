@tool
extends RefCounted
## node.* methods over nodes in the edited scene. Every mutation is one
## EditorUndoRedoManager action in the scene's history, built the way the
## editor's Scene dock builds its own (decision 017).

const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const EditedScene := preload("res://addons/claude_bridge/edited_scene.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")
const PropertyWriter := preload("res://addons/claude_bridge/property_writer.gd")
const Codec := preload("res://addons/claude_bridge/codec.gd")


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("node.get_properties", _get_properties)
	dispatcher.register("node.create", _create)
	dispatcher.register("node.set_property", _set_property)
	dispatcher.register("node.move", _move)
	dispatcher.register("node.delete", _delete)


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


## Adds a node of a class under a parent. The new node is kept alive by the
## undo history (add_do_reference), so undo removes it and redo puts the
## same node back.
func _create(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return _no_scene()
	var parent_path: String = str(params.get("parent", "."))
	var parent: Node = EditedScene.find(parent_path)
	if parent == null:
		return _no_node(parent_path)
	var type: String = str(params.get("type", ""))
	if type.is_empty() or not ClassDB.class_exists(type):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Unknown node class '%s'" % type,
			"Use a built-in class name such as Node2D, Sprite2D or Label.")
	if not ClassDB.is_parent_class(type, "Node"):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "%s is not a Node class" % type,
			"Resources belong on properties; create them with the resource tools.")
	if not ClassDB.can_instantiate(type):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "%s cannot be instantiated" % type,
			"It is abstract. Pick a concrete subclass.")
	var node: Node = ClassDB.instantiate(type)
	var requested_name: String = str(params.get("name", ""))
	node.name = requested_name if not requested_name.is_empty() else type

	var raw_props: Variant = params.get("properties", {})
	if not (raw_props is Dictionary):
		node.free()
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "properties must be an object")
	var coerced: Dictionary = _coerce_all(node, raw_props)
	if coerced.has("__error"):
		node.free()
		return coerced
	for pname: String in coerced:
		node.set(pname, coerced[pname])

	var index: int = int(params.get("index", -1))
	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: create %s" % node.name)
	undo.add_do_method(parent, "add_child", node, true)
	undo.add_do_method(node, "set_owner", scene_root)
	if index >= 0:
		undo.add_do_method(parent, "move_child", node, index)
	undo.add_do_reference(node)
	undo.add_undo_method(parent, "remove_child", node)
	undo.commit_action()
	return {
		"path": String(scene_root.get_path_to(node)),
		"name": String(node.name),
		"type": type,
		"parent": String(scene_root.get_path_to(parent)),
		"index": node.get_index(),
		"properties_set": coerced.keys(),
		"renamed": String(node.name) != (requested_name if not requested_name.is_empty() else type),
	}


## Sets one or more properties as one undo step. Every value is checked
## before any is applied, so a bad one leaves the node untouched.
func _set_property(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return _no_scene()
	var path: String = str(params.get("path", ""))
	var node: Node = EditedScene.find(path)
	if node == null:
		return _no_node(path)
	var raw_props: Variant = params.get("properties", {})
	if not (raw_props is Dictionary) or (raw_props as Dictionary).is_empty():
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "properties must be a non-empty object",
			"Pass {\"property_name\": value, ...}.")
	var coerced: Dictionary = _coerce_all(node, raw_props)
	if coerced.has("__error"):
		return coerced
	var previous: Dictionary = {}
	for pname: String in coerced:
		previous[pname] = node.get(pname)
	var label: String = coerced.keys()[0] if coerced.size() == 1 else "%d properties" % coerced.size()
	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: set %s on %s" % [label, node.name])
	for pname: String in coerced:
		undo.add_do_property(node, pname, coerced[pname])
		undo.add_undo_property(node, pname, previous[pname])
	undo.commit_action()
	var applied: Dictionary = {}
	for pname: String in coerced:
		applied[pname] = Codec.encode(node.get(pname))
	return {
		"path": String(scene_root.get_path_to(node)),
		"set": applied,
		"previous": Codec.encode(previous),
	}


## Reparents or reorders a node, keeping ownership so the scene file still
## stores it, and the global transform unless told otherwise.
func _move(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return _no_scene()
	var path: String = str(params.get("path", ""))
	var node: Node = EditedScene.find(path)
	if node == null:
		return _no_node(path)
	if node == scene_root:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "The scene root cannot be moved")
	var old_parent: Node = node.get_parent()
	var old_index: int = node.get_index()
	var new_parent: Node = old_parent
	if params.has("new_parent"):
		var parent_path: String = str(params["new_parent"])
		new_parent = EditedScene.find(parent_path)
		if new_parent == null:
			return _no_node(parent_path)
	if new_parent == node:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "A node cannot be moved under itself")
	if node.is_ancestor_of(new_parent):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "A node cannot be moved under its own descendant")
	var index: int = int(params.get("index", -1))
	var reparenting: bool = new_parent != old_parent
	if reparenting and new_parent.has_node(NodePath(String(node.name))):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "%s already has a child named '%s'" % [scene_root.get_path_to(new_parent), node.name],
			"Rename one of them with godot_node_set_property {\"name\": ...} first.")
	if not reparenting and index < 0:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Nothing to do: give new_parent, index or both")
	var keep_transform: bool = bool(params.get("keep_global_transform", true))
	var owned: Array[Node] = []
	_owned_by(node, scene_root, owned)

	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: move %s" % node.name)
	if reparenting:
		undo.add_do_method(node, "reparent", new_parent, keep_transform)
		for owned_node: Node in owned:
			undo.add_do_method(owned_node, "set_owner", scene_root)
	if index >= 0:
		undo.add_do_method(new_parent, "move_child", node, index)
	if reparenting:
		undo.add_undo_method(node, "reparent", old_parent, keep_transform)
		for owned_node: Node in owned:
			undo.add_undo_method(owned_node, "set_owner", scene_root)
	undo.add_undo_method(old_parent, "move_child", node, old_index)
	undo.commit_action()
	return {
		"path": String(scene_root.get_path_to(node)),
		"previous_path": path,
		"parent": String(scene_root.get_path_to(new_parent)),
		"index": node.get_index(),
		"previous_index": old_index,
	}


## Removes a node and its subtree. The subtree stays alive in the undo
## history and undo puts it back at the same index with its owners.
func _delete(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return _no_scene()
	var path: String = str(params.get("path", ""))
	var node: Node = EditedScene.find(path)
	if node == null:
		return _no_node(path)
	if node == scene_root:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "The scene root cannot be deleted",
			"Delete its children, or close the scene in the editor.")
	var parent: Node = node.get_parent()
	var index: int = node.get_index()
	var owned: Array[Node] = []
	_owned_by(node, scene_root, owned)
	var descendants: int = _count_descendants(node)

	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: delete %s" % node.name)
	undo.add_do_method(parent, "remove_child", node)
	undo.add_undo_method(parent, "add_child", node, true)
	undo.add_undo_method(parent, "move_child", node, index)
	for owned_node: Node in owned:
		undo.add_undo_method(owned_node, "set_owner", scene_root)
	undo.add_undo_reference(node)
	undo.commit_action()
	return {
		"path": path,
		"type": node.get_class(),
		"deleted": true,
		"descendants": descendants,
		"parent": String(scene_root.get_path_to(parent)),
	}


## Coerces every entry of raw for node; a Dictionary of name -> value, or
## an error response for the first bad entry.
func _coerce_all(node: Node, raw: Dictionary) -> Dictionary:
	var out: Dictionary = {}
	for key: Variant in raw:
		var pname: String = str(key)
		var result: Dictionary = PropertyWriter.coerce(node, pname, raw[key])
		if not result["ok"]:
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, result["error"], result["hint"])
		out[pname] = result["value"]
	return out


## node and its descendants that the scene root owns, so a reparent or an
## undone delete can give them back to the scene file.
static func _owned_by(node: Node, scene_root: Node, out: Array[Node]) -> void:
	if node.owner == scene_root:
		out.append(node)
	for child: Node in node.get_children():
		_owned_by(child, scene_root, out)


static func _count_descendants(node: Node) -> int:
	var count: int = 0
	for child: Node in node.get_children():
		count += 1 + _count_descendants(child)
	return count


static func _no_scene() -> Dictionary:
	return Dispatcher.make_error(
		Dispatcher.NOT_FOUND, "No scene is open in the editor", "Call godot_scene_open first.")


static func _no_node(path: String) -> Dictionary:
	return Dispatcher.make_error(
		Dispatcher.NOT_FOUND, "No node at '%s' in the edited scene" % path,
		"Paths are relative to the scene root. Call godot_scene_get_tree to list nodes.")
