@tool
extends RefCounted
## Lookups into the scene currently edited in the editor. Shared by every
## handler that takes a NodePath relative to the scene root.


static func root() -> Node:
	return EditorInterface.get_edited_scene_root()


## Resolves a path relative to the edited scene root. "" and "." mean the
## root itself. Returns null when no scene is open or the path misses.
static func find(path: String) -> Node:
	var scene_root: Node = root()
	if scene_root == null:
		return null
	if path.is_empty() or path == ".":
		return scene_root
	return scene_root.get_node_or_null(NodePath(path))
