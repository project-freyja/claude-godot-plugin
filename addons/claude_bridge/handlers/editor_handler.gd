@tool
extends RefCounted
## editor.* methods: the editor itself rather than the project.

const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const EditedScene := preload("res://addons/claude_bridge/edited_scene.gd")

const DEFAULT_COUNT: int = 50
const MAX_COUNT: int = 500
const DEFAULT_STEPS: int = 1
const MAX_STEPS: int = 50


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("editor.get_log", _get_log)
	dispatcher.register("editor.undo", _undo)
	dispatcher.register("editor.redo", _redo)
	dispatcher.register("editor.select_nodes", _select_nodes)
	dispatcher.register("editor.scan_sources", _scan_sources)


## Last N lines of the Output panel. The panel's text is read from the
## editor's own log control, which is not a scripting API, so when it
## cannot be found the bridge's ring buffer is returned instead and
## "source" says which one you got.
func _get_log(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var count: int = clampi(int(params.get("count", DEFAULT_COUNT)), 1, MAX_COUNT)
	var want_bridge: bool = str(params.get("source", "editor")) == "bridge"
	var lines: PackedStringArray = PackedStringArray()
	var source: String = "bridge"
	if not want_bridge:
		lines = _output_panel_lines()
		if not lines.is_empty():
			source = "editor"
	if source == "bridge":
		lines = ClaudeBridgeLog.recent(MAX_COUNT)
	var total: int = lines.size()
	var tail: PackedStringArray = lines.slice(maxi(0, total - count))
	return {"lines": tail, "source": source, "total": total}


func _output_panel_lines() -> PackedStringArray:
	var base: Control = EditorInterface.get_base_control()
	if base == null:
		return PackedStringArray()
	var logs: Array[Node] = base.find_children("*", "EditorLog", true, false)
	if logs.is_empty():
		return PackedStringArray()
	var labels: Array[Node] = logs[0].find_children("*", "RichTextLabel", true, false)
	if labels.is_empty():
		return PackedStringArray()
	var text: String = (labels[0] as RichTextLabel).get_parsed_text()
	var lines: PackedStringArray = text.split("\n")
	while not lines.is_empty() and lines[lines.size() - 1].strip_edges().is_empty():
		lines.remove_at(lines.size() - 1)
	return lines


func _undo(params: Dictionary, _conn: RefCounted) -> Dictionary:
	return _step_history(params, true)


func _redo(params: Dictionary, _conn: RefCounted) -> Dictionary:
	return _step_history(params, false)


## Steps the editor's undo history through the Scene menu's Undo and Redo
## items, the same path as Ctrl+Z. EditorUndoRedoManager exposes no undo()
## to scripts, and calling UndoRedo.undo() on one of its histories directly
## would leave the manager's own bookkeeping of which action is newest
## wrong, so the editor's Redo would stop matching what Claude undid.
func _step_history(params: Dictionary, is_undo: bool) -> Dictionary:
	var steps: int = clampi(int(params.get("steps", DEFAULT_STEPS)), 1, MAX_STEPS)
	var menu: PopupMenu = _scene_menu()
	var index: int = -1 if menu == null else _item_with_shortcut(menu, "Undo" if is_undo else "Redo")
	if index < 0:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Cannot find the editor's %s menu item" % ("Undo" if is_undo else "Redo"),
			"This editor build lays out its Scene menu differently from Godot 4.7; menus with an Undo item: [%s]. Use Ctrl+Z in the editor." % ", ".join(_menus_with_undo()))
	var actions: Array = []
	for _i: int in steps:
		var before: Dictionary = _histories()
		if not _any(before, "has_undo" if is_undo else "has_redo"):
			break
		# PopupMenu.activate_item is not exposed to scripts; id_pressed is what
		# the editor listens to for its menu items.
		menu.id_pressed.emit(menu.get_item_id(index))
		var changed: Dictionary = _changed_history(before, _histories(), is_undo)
		if changed.is_empty():
			break
		actions.append(changed)
	var after: Dictionary = _histories()
	return {
		"requested": steps,
		"performed": actions.size(),
		"actions": actions,
		"has_undo": _any(after, "has_undo"),
		"has_redo": _any(after, "has_redo"),
		"unsaved_scenes": Array(EditorInterface.get_unsaved_scenes()),
	}


## The histories Ctrl+Z can reach: the global one and the edited scene's.
func _histories() -> Dictionary:
	var manager: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	var out: Dictionary = {
		"global": _history_state(manager.get_history_undo_redo(EditorUndoRedoManager.GLOBAL_HISTORY)),
	}
	var scene_root: Node = EditedScene.root()
	if scene_root != null:
		var id: int = manager.get_object_history_id(scene_root)
		if id != EditorUndoRedoManager.INVALID_HISTORY and id != EditorUndoRedoManager.GLOBAL_HISTORY:
			out["scene"] = _history_state(manager.get_history_undo_redo(id))
	return out


func _history_state(ur: UndoRedo) -> Dictionary:
	var current: int = ur.get_current_action()
	var state: Dictionary = {
		"current": current,
		"has_undo": ur.has_undo(),
		"has_redo": ur.has_redo(),
		"undo_name": ur.get_current_action_name(),
		"redo_name": "",
	}
	if ur.has_redo() and current + 1 < ur.get_history_count():
		state["redo_name"] = ur.get_action_name(current + 1)
	return state


func _any(histories: Dictionary, key: String) -> bool:
	for name: String in histories:
		if bool(histories[name][key]):
			return true
	return false


## Which history moved, and the name of the action that was undone or
## redone: for undo the name the history showed before, for redo after.
func _changed_history(before: Dictionary, after: Dictionary, is_undo: bool) -> Dictionary:
	for name: String in after:
		if not before.has(name):
			continue
		var was: int = before[name]["current"]
		var now: int = after[name]["current"]
		if is_undo and now < was:
			return {"history": name, "action": before[name]["undo_name"]}
		if not is_undo and now > was:
			return {"history": name, "action": after[name]["undo_name"]}
	return {}


## The editor's Scene menu: the PopupMenu named "Scene" that holds the Undo
## shortcut item. Falls back to any menu that holds both Undo and Reload
## Saved Scene, which only the Scene menu does. Quit is not used as an
## anchor: on macOS with the native menu bar it sits in the app menu.
func _scene_menu() -> PopupMenu:
	var base: Control = EditorInterface.get_base_control()
	if base == null:
		return null
	for node: Node in base.find_children("Scene", "PopupMenu", true, false):
		var menu: PopupMenu = node
		if _item_with_shortcut(menu, "Undo") >= 0:
			return menu
	for node: Node in base.find_children("*", "PopupMenu", true, false):
		var menu: PopupMenu = node
		if _item_with_shortcut(menu, "Undo") >= 0 and _item_with_shortcut(menu, "Reload Saved Scene") >= 0:
			return menu
	return null


## Names of the menus that carry an Undo shortcut item, for the error hint
## when the Scene menu cannot be told apart from them.
func _menus_with_undo() -> PackedStringArray:
	var names: PackedStringArray = PackedStringArray()
	var base: Control = EditorInterface.get_base_control()
	if base == null:
		return names
	for node: Node in base.find_children("*", "PopupMenu", true, false):
		if _item_with_shortcut(node as PopupMenu, "Undo") >= 0:
			names.append(String(node.name))
	return names


## Index of the first item whose editor shortcut has this (untranslated)
## name, such as "Undo"; -1 if none.
func _item_with_shortcut(menu: PopupMenu, shortcut_name: String) -> int:
	for i: int in menu.item_count:
		var shortcut: Shortcut = menu.get_item_shortcut(i)
		if shortcut != null and shortcut.resource_name == shortcut_name:
			return i
	return -1


## Sets the editor's selection (Scene dock and inspector) so the user sees
## what Claude is pointing at. Without paths, reports the selection.
## Selection is editor state, not a project change, so no undo step.
func _select_nodes(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var scene_root: Node = EditedScene.root()
	if scene_root == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No scene is open in the editor", "Call godot_scene_open first.")
	var selection: EditorSelection = EditorInterface.get_selection()
	var missing: Array = []
	if params.has("paths"):
		var raw: Variant = params["paths"]
		if not (raw is Array):
			return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "paths must be an array of node paths")
		# The Scene dock listens to selection_changed and pushes the node, or a
		# MultiNodeEdit, to the inspector itself. EditorInterface.edit_node
		# would collapse the selection back to one node.
		selection.clear()
		for item: Variant in raw:
			var node: Node = EditedScene.find(str(item))
			if node == null:
				missing.append(str(item))
				continue
			selection.add_node(node)
	var selected: Array = []
	for node: Node in selection.get_selected_nodes():
		if node == scene_root or scene_root.is_ancestor_of(node):
			selected.append(String(scene_root.get_path_to(node)))
	return {"selected": selected, "missing": missing}


## Rescans changed sources, which is what the editor's own Play does first.
## The scan writes the UID cache a launched game reads, so files the
## bridge saved since the last scan resolve by uid (decision 028). A
## coroutine: waits for the scan up to wait_ms.
func _scan_sources(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var wait_ms: int = clampi(int(params.get("wait_ms", 5000)), 0, 60000)
	var fs: EditorFileSystem = EditorInterface.get_resource_filesystem()
	var tree: SceneTree = EditorInterface.get_base_control().get_tree()
	var t0: int = Time.get_ticks_msec()
	# A scan already in progress makes scan_sources queue this one for later,
	# while is_scanning can read false in between; the signal fires when the
	# scan that includes this request has finished.
	var done: Array[bool] = [false]
	var on_done: Callable = func(_exist: bool) -> void: done[0] = true
	fs.sources_changed.connect(on_done)
	fs.scan_sources()
	while not done[0] and Time.get_ticks_msec() - t0 < wait_ms:
		await tree.process_frame
	fs.sources_changed.disconnect(on_done)
	return {"scanned": done[0], "ms": Time.get_ticks_msec() - t0}
