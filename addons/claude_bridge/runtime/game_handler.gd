extends RefCounted
## game.* methods, answered inside the running game: the live scene tree and
## a node's live properties. Unlike the editor's scene tools, these see every
## node, including those inside instanced scenes, and "/root/..." paths reach
## autoloads and the tree root.

const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")

const DEFAULT_DEPTH: int = 10
const MAX_DEPTH: int = 64
const DEFAULT_MAX_WIDTH: int = 800


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("game.ping", _ping)
	dispatcher.register("game.get_tree", _get_tree)
	dispatcher.register("game.get_node", _get_node)
	dispatcher.register("game.capture_screenshot", _capture_screenshot)


static func tree() -> SceneTree:
	return Engine.get_main_loop() as SceneTree


static func scene_root() -> Node:
	var t: SceneTree = tree()
	return t.current_scene if t != null else null


## "" and "." are the current scene; "/root/..." is absolute; anything else
## is relative to the current scene. Null when nothing matches.
static func find(path: String) -> Node:
	var t: SceneTree = tree()
	if t == null:
		return null
	if path.begins_with("/"):
		return t.root.get_node_or_null(NodePath(path))
	var root: Node = t.current_scene
	if root == null:
		return null
	if path.is_empty() or path == ".":
		return root
	return root.get_node_or_null(NodePath(path))


func _ping(_params: Dictionary, _conn: RefCounted) -> Dictionary:
	var root: Node = scene_root()
	return {
		"scene_file_path": root.scene_file_path if root != null else "",
		"frame": Engine.get_process_frames(),
		"uptime_ms": Time.get_ticks_msec(),
		"paused": tree().paused,
		"headless": DisplayServer.get_name() == "headless",
	}


func _get_tree(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var root: Node = scene_root()
	if root == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "The game has no current scene",
			"Ask for root \"/root\" to see the tree root and autoloads.")
	var depth: int = int(params.get("depth", DEFAULT_DEPTH))
	if depth < 0 or depth > MAX_DEPTH:
		depth = MAX_DEPTH
	var include_properties: bool = bool(params.get("include_properties", false))
	var root_path: String = str(params.get("root", ""))
	var start: Node = find(root_path)
	if start == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the running game" % root_path,
			"Paths are relative to the current scene; \"/root/...\" is absolute. Call godot_game_get_tree without root to list nodes.")
	return {
		"scene_file_path": root.scene_file_path,
		"frame": Engine.get_process_frames(),
		"root": node_to_dict(start, root, depth, include_properties),
	}


func _get_node(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var path: String = str(params.get("path", ""))
	var node: Node = find(path)
	if node == null:
		return Dispatcher.make_error(
			Dispatcher.NOT_FOUND, "No node at '%s' in the running game" % path,
			"Paths are relative to the current scene; \"/root/...\" is absolute. Call godot_game_get_tree to list nodes.")
	var only_modified: bool = bool(params.get("only_modified", false))
	var out: Dictionary = {
		"path": _path_of(node, scene_root()),
		"name": String(node.name),
		"type": node.get_class(),
		"frame": Engine.get_process_frames(),
		"properties": PropertyReader.describe(node, only_modified),
	}
	var script: Variant = node.get_script()
	if script is Script:
		var script_path: String = (script as Script).resource_path
		out["script"] = script_path if not script_path.is_empty() else "<built-in>"
	return out


## Relative to the scene root when the node is under it, else absolute.
static func _path_of(node: Node, root: Node) -> String:
	if root != null and (node == root or root.is_ancestor_of(node)):
		return String(root.get_path_to(node))
	return String(node.get_path()) if node.is_inside_tree() else String(node.name)


static func node_to_dict(node: Node, root: Node, depth: int, include_properties: bool) -> Dictionary:
	var out: Dictionary = {
		"name": String(node.name),
		"type": node.get_class(),
		"path": _path_of(node, root),
	}
	var script: Variant = node.get_script()
	if script is Script:
		var path: String = (script as Script).resource_path
		out["script"] = path if not path.is_empty() else "<built-in>"
	if node != root and not node.scene_file_path.is_empty():
		out["instance"] = node.scene_file_path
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
	if node.get_child_count() == 0:
		return out
	if depth <= 0:
		out["child_count"] = node.get_child_count()
		return out
	var children: Array = []
	for child: Node in node.get_children():
		children.append(node_to_dict(child, root, depth - 1, include_properties))
	out["children"] = children
	return out


## The root viewport as a PNG, downscaled to max_width. A coroutine: it
## waits for the next drawn frame so the image is what the player sees now.
func _capture_screenshot(params: Dictionary, _conn: RefCounted) -> Dictionary:
	if DisplayServer.get_name() == "headless":
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "A headless game renders nothing to capture",
			"Start the game without headless: true to take screenshots.")
	var max_width: int = int(params.get("max_width", DEFAULT_MAX_WIDTH))
	if max_width < 16:
		max_width = 16
	var t: SceneTree = tree()
	await RenderingServer.frame_post_draw
	var texture: ViewportTexture = t.root.get_texture()
	if texture == null:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "The root viewport has no texture")
	var image: Image = texture.get_image()
	if image == null or image.is_empty():
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "The root viewport image is empty")
	var original_width: int = image.get_width()
	var original_height: int = image.get_height()
	if original_width > max_width:
		var height: int = maxi(1, int(round(float(original_height) * float(max_width) / float(original_width))))
		image.resize(max_width, height, Image.INTERPOLATE_LANCZOS)
	var png: PackedByteArray = image.save_png_to_buffer()
	return {
		"format": "png",
		"width": image.get_width(),
		"height": image.get_height(),
		"original_width": original_width,
		"original_height": original_height,
		"bytes": png.size(),
		"frame": Engine.get_process_frames(),
		"png_base64": Marshalls.raw_to_base64(png),
	}
