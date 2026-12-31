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
const ProjectPaths := preload("res://addons/claude_bridge/project_paths.gd")
const ScriptHandler := preload("res://addons/claude_bridge/handlers/script_handler.gd")

## The script handler, for the file side of attach_script and connect_signal
## (its undoable write helpers). Owned by the bridge server, like this one.
var _scripts: ScriptHandler


func _init(scripts: ScriptHandler = null) -> void:
	_scripts = scripts if scripts != null else ScriptHandler.new()


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("node.get_properties", _get_properties)
	dispatcher.register("node.create", _create)
	dispatcher.register("node.set_property", _set_property)
	dispatcher.register("node.move", _move)
	dispatcher.register("node.delete", _delete)
	dispatcher.register("node.list_signals", _list_signals)
	dispatcher.register("node.connect_signal", _connect_signal)
	dispatcher.register("node.attach_script", _attach_script)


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


## Signals the node can emit, with their arguments and where each is
## declared, plus the connections stored in the scene: from this node's
## signals and into this node's methods.
func _list_signals(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return _no_scene()
	var path: String = str(params.get("path", ""))
	var node: Node = EditedScene.find(path)
	if node == null:
		return _no_node(path)
	var include_internal: bool = bool(params.get("include_internal", false))
	var declared: Dictionary = _signal_sources(node)
	var signals: Array = []
	for sig: Dictionary in node.get_signal_list():
		var args: Array = []
		for a: Dictionary in sig["args"]:
			args.append({"name": str(a["name"]), "type": _arg_type(a)})
		signals.append({
			"name": str(sig["name"]),
			"args": args,
			"declared_in": declared.get(str(sig["name"]), node.get_class()),
		})
	signals.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a["name"] < b["name"])
	return {
		"path": String(scene_root.get_path_to(node)),
		"type": node.get_class(),
		"signals": signals,
		"connections": _connections_from(node, scene_root, include_internal),
		"incoming": _connections_to(node, scene_root, include_internal),
	}


## Connects a signal of one node to a method on another, stored in the
## scene (CONNECT_PERSIST), as one undo step. With create_method the stub
## is appended to the target's script in the same step.
func _connect_signal(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return _no_scene()
	var path: String = str(params.get("path", ""))
	var node: Node = EditedScene.find(path)
	if node == null:
		return _no_node(path)
	var signal_name: String = str(params.get("signal", ""))
	if not node.has_signal(signal_name):
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "%s has no signal '%s'" % [node.get_class(), signal_name],
			"Call godot_node_list_signals to see the signals this node emits.")
	var target_path: String = str(params.get("target", ""))
	var target: Node = EditedScene.find(target_path)
	if target == null:
		return _no_node(target_path)
	var method: String = str(params.get("method", ""))
	if method.is_empty():
		method = "_on_%s_%s" % [String(node.name).to_snake_case(), signal_name]
	var binds_raw: Variant = Codec.decode(params.get("binds", []))
	if not (binds_raw is Array):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "binds must be an array")
	var binds: Array = binds_raw
	var callable: Callable = Callable(target, method)
	if not binds.is_empty():
		callable = callable.bindv(binds)
	if node.is_connected(signal_name, callable):
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "%s.%s is already connected to %s.%s" % [node.name, signal_name, target.name, method])
	var flags: int = CONNECT_PERSIST
	if bool(params.get("deferred", false)):
		flags |= CONNECT_DEFERRED
	if bool(params.get("one_shot", false)):
		flags |= CONNECT_ONE_SHOT

	var stub: Dictionary = {}
	if not _has_method(target, method):
		if not bool(params.get("create_method", false)):
			var hint: String = "Pass create_method: true to add a stub to its script, or write the method with godot_script_write first."
			if target.get_script() == null:
				hint = "Attach a script to it with godot_node_attach_script first, then connect with create_method: true."
			return Dispatcher.make_error(
				Dispatcher.GODOT_ERROR, "%s has no method '%s'" % [target.name, method], hint)
		var script: Script = target.get_script() as Script
		if script == null or not script.resource_path.ends_with(".gd") or ProjectPaths.is_in_addon(script.resource_path):
			return Dispatcher.make_error(
				Dispatcher.GODOT_ERROR, "%s has no .gd script file to add '%s' to" % [target.name, method],
				"Attach a script with godot_node_attach_script first.")
		var before: String = FileAccess.get_file_as_string(script.resource_path)
		var sig_args: Array = []
		for sig: Dictionary in node.get_signal_list():
			if str(sig["name"]) == signal_name:
				sig_args = sig["args"]
		stub = {"path": script.resource_path, "before": before, "after": _with_stub(before, method, sig_args, binds)}

	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: connect %s to %s" % [signal_name, method], UndoRedo.MERGE_DISABLE, node)
	if not stub.is_empty():
		undo.add_do_method(_scripts, "_apply_write", stub["path"], stub["after"])
	undo.add_do_method(node, "connect", signal_name, callable, flags)
	undo.add_undo_method(node, "disconnect", signal_name, callable)
	if not stub.is_empty():
		undo.add_undo_method(_scripts, "_apply_write", stub["path"], stub["before"])
	_add_dock_refresh(undo)
	undo.commit_action()
	var out: Dictionary = {
		"source": String(scene_root.get_path_to(node)),
		"signal": signal_name,
		"target": String(scene_root.get_path_to(target)),
		"method": method,
		"binds": Codec.encode(binds),
		"deferred": (flags & CONNECT_DEFERRED) != 0,
		"one_shot": (flags & CONNECT_ONE_SHOT) != 0,
		"connected": true,
		"method_created": not stub.is_empty(),
	}
	if not stub.is_empty():
		out["script"] = stub["path"]
	return out


## Attaches an existing script, creates and attaches a new one, or
## detaches. Creating is part of the same undo step as attaching, so one
## Ctrl+Z removes both the script from the node and the new file.
func _attach_script(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return _no_scene()
	var path: String = str(params.get("path", ""))
	var node: Node = EditedScene.find(path)
	if node == null:
		return _no_node(path)
	var previous: Variant = node.get_script()
	var previous_path: Variant = null
	if previous is Script:
		previous_path = (previous as Script).resource_path
	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()

	if bool(params.get("detach", false)):
		if previous == null:
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s has no script to detach" % node.name)
		undo.create_action("Claude: detach script from %s" % node.name)
		undo.add_do_method(node, "set_script", null)
		undo.add_undo_method(node, "set_script", previous)
		_add_dock_refresh(undo)
		undo.commit_action()
		return {"path": path, "script": null, "previous_script": previous_path, "detached": true}

	var raw: String = str(params.get("script", ""))
	var script_path: String = ProjectPaths.normalize(raw)
	if script_path.is_empty() or script_path == "res://":
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a file inside the project: %s" % raw,
			"Use a res:// path or one relative to the project root, such as scripts/player.gd.")
	if script_path.get_extension() != "gd":
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a GDScript file: %s" % script_path, "Scripts end in .gd.")
	if ProjectPaths.is_in_addon(script_path):
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Refusing to attach the bridge's own scripts")
	var existed: bool = FileAccess.file_exists(script_path)
	if existed:
		var res: Resource = ResourceLoader.load(script_path)
		if not (res is Script):
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s did not load as a script" % script_path)
		if res == previous:
			return {"path": path, "script": script_path, "created": false, "previous_script": previous_path, "changed": false}
		undo.create_action("Claude: attach %s to %s" % [script_path.get_file(), node.name])
		undo.add_do_method(node, "set_script", res)
		undo.add_undo_method(node, "set_script", previous)
		_add_dock_refresh(undo)
		undo.commit_action()
		return {"path": path, "script": script_path, "created": false, "previous_script": previous_path, "changed": true}

	var text_value: Variant = params.get("text", null)
	var text: String = text_value if text_value is String else _script_template(node)
	undo.create_action("Claude: attach new %s to %s" % [script_path.get_file(), node.name], UndoRedo.MERGE_DISABLE, node)
	undo.add_do_method(self, "_do_attach_new", node, script_path, text)
	undo.add_undo_method(self, "_undo_attach_new", node, script_path, previous)
	_add_dock_refresh(undo)
	undo.commit_action()
	if _scripts._last_write.get("error", OK) != OK:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Cannot write %s: %s" % [script_path, error_string(_scripts._last_write["error"])])
	var out: Dictionary = {
		"path": path, "script": script_path, "created": true, "changed": true,
		"previous_script": previous_path, "text": text,
	}
	if _scripts._last_write.has("reload_error"):
		out["reload_error"] = _scripts._last_write["reload_error"]
	return out


func _do_attach_new(node: Node, script_path: String, text: String) -> void:
	_scripts._apply_write(script_path, text)
	var script: Script = ResourceLoader.load(script_path) as Script
	if script != null:
		node.set_script(script)


func _undo_attach_new(node: Node, script_path: String, previous: Variant) -> void:
	node.set_script(previous)
	_scripts._remove_written(script_path)


static func _script_template(node: Node) -> String:
	return "extends %s\n\n\nfunc _ready() -> void:\n\tpass\n" % node.get_class()


## Appends a method stub in the editor's style, typed from the signal's
## arguments followed by one parameter per bound value.
static func _with_stub(before: String, method: String, sig_args: Array, binds: Array) -> String:
	var parts: PackedStringArray = PackedStringArray()
	for a: Dictionary in sig_args:
		var t: String = _arg_type(a)
		parts.append(str(a["name"]) if t == "Variant" else "%s: %s" % [a["name"], t])
	for i: int in binds.size():
		var b: Variant = binds[i]
		# JSON numbers arrive as float; an integral one is almost surely an int.
		var t: String = "int" if b is float and is_equal_approx(b, roundf(b)) else type_string(typeof(b))
		parts.append("bind_%d: %s" % [i, t])
	var text: String = before
	if not text.is_empty() and not text.ends_with("\n"):
		text += "\n"
	return text + "\n\nfunc %s(%s) -> void:\n\tpass # Replace with function body.\n" % [method, ", ".join(parts)]


static func _arg_type(a: Dictionary) -> String:
	var t: int = int(a.get("type", TYPE_NIL))
	if t == TYPE_OBJECT and not str(a.get("class_name", "")).is_empty():
		return str(a["class_name"])
	if t == TYPE_NIL:
		return "Variant"
	return type_string(t)


## Signal name -> the class or script path that declares it. Base classes
## and base scripts are visited first so a redeclaration wins nothing.
static func _signal_sources(node: Node) -> Dictionary:
	var out: Dictionary = {}
	var classes: Array[String] = []
	var cls: String = node.get_class()
	while not cls.is_empty():
		classes.push_front(cls)
		cls = ClassDB.get_parent_class(cls)
	for c: String in classes:
		for sig: Dictionary in ClassDB.class_get_signal_list(c, true):
			out[str(sig["name"])] = c
	var scripts: Array[Script] = []
	var script: Script = node.get_script() as Script
	while script != null:
		scripts.push_front(script)
		script = script.get_base_script()
	for sc: Script in scripts:
		var label: String = sc.resource_path if not sc.resource_path.is_empty() else "<built-in>"
		for sig: Dictionary in sc.get_script_signal_list():
			if not out.has(str(sig["name"])):
				out[str(sig["name"])] = label
	return out


static func _has_method(target: Object, method: String) -> bool:
	if target.has_method(method) or ClassDB.class_has_method(target.get_class(), method):
		return true
	var script: Script = target.get_script() as Script
	while script != null:
		for m: Dictionary in script.get_script_method_list():
			if str(m["name"]) == method:
				return true
		script = script.get_base_script()
	return false


static func _connections_from(node: Node, scene_root: Node, include_internal: bool) -> Array:
	var out: Array = []
	for sig: Dictionary in node.get_signal_list():
		for c: Dictionary in node.get_signal_connection_list(str(sig["name"])):
			if include_internal or (int(c["flags"]) & CONNECT_PERSIST) != 0:
				out.append(_describe_connection(node, c, scene_root))
	return out


static func _connections_to(node: Node, scene_root: Node, include_internal: bool) -> Array:
	var out: Array = []
	var nodes: Array[Node] = [scene_root]
	nodes.append_array(scene_root.find_children("*", "", true, true))
	for other: Node in nodes:
		if other == node:
			continue
		for sig: Dictionary in other.get_signal_list():
			for c: Dictionary in other.get_signal_connection_list(str(sig["name"])):
				var callable: Callable = c["callable"]
				if callable.get_object() != node:
					continue
				if include_internal or (int(c["flags"]) & CONNECT_PERSIST) != 0:
					out.append(_describe_connection(other, c, scene_root))
	return out


static func _describe_connection(source: Node, c: Dictionary, scene_root: Node) -> Dictionary:
	var callable: Callable = c["callable"]
	var flags: int = int(c["flags"])
	var target_obj: Object = callable.get_object()
	var target: String = ""
	if target_obj is Node and (scene_root == target_obj or scene_root.is_ancestor_of(target_obj)):
		target = String(scene_root.get_path_to(target_obj))
	elif target_obj != null:
		target = "<%s>" % target_obj.get_class()
	return {
		"signal": String((c["signal"] as Signal).get_name()),
		"source": String(scene_root.get_path_to(source)),
		"target": target,
		"method": String(callable.get_method()),
		"binds": Codec.encode(callable.get_bound_arguments()),
		"persistent": (flags & CONNECT_PERSIST) != 0,
		"deferred": (flags & CONNECT_DEFERRED) != 0,
		"one_shot": (flags & CONNECT_ONE_SHOT) != 0,
	}


## The Scene dock and the Node dock's Signals tab do not watch for script
## or connection changes made by code; the editor's own dialogs refresh
## them as part of the undo action, so do the same where the method exists.
static func _add_dock_refresh(undo: EditorUndoRedoManager) -> void:
	var base: Control = EditorInterface.get_base_control()
	if base == null:
		return
	for cls: String in ["SceneTreeEditor", "ConnectionsDock"]:
		for dock: Node in base.find_children("*", cls, true, false):
			if dock.has_method("update_tree"):
				undo.add_do_method(dock, "update_tree")
				undo.add_undo_method(dock, "update_tree")
