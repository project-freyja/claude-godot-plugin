@tool
extends RefCounted
## Normalizes and guards paths that tools receive. Every file-touching
## handler must pass its input through normalize() and refuse an empty
## result with INVALID_PATH. Only res:// is reachable; user://, absolute
## paths and ".." segments are rejected. uid:// references are resolved.

## Side files the editor generates next to assets; hidden from listings
## unless asked for.
const SIDECAR_EXTENSIONS: PackedStringArray = ["import", "uid"]
## Folders never walked: editor cache, VCS, legacy import cache.
const SKIPPED_DIRS: PackedStringArray = [".godot", ".git", ".import"]
## Text source files that script.write may create or replace. Scenes,
## resources and project.godot have their own tools.
const WRITABLE_EXTENSIONS: PackedStringArray = [
	"gd", "gdshader", "gdshaderinc", "txt", "md", "json", "cfg", "csv", "ini",
	"xml", "yaml", "yml", "toml", "glsl",
]
## The addon's own folder. Rewriting it from inside the running bridge
## would reload the code that is executing the request.
const ADDON_DIR: String = "res://addons/claude_bridge/"


## Returns a clean "res://..." path, "res://" for the project root, or ""
## when the input is not a path inside the project.
static func normalize(raw: String) -> String:
	var p: String = raw.strip_edges()
	if p.is_empty() or p == ".":
		return "res://"
	if p.begins_with("uid://"):
		var id: int = ResourceUID.text_to_id(p)
		if id == ResourceUID.INVALID_ID or not ResourceUID.has_id(id):
			return ""
		p = ResourceUID.get_id_path(id)
	if p.begins_with("res://"):
		p = p.trim_prefix("res://")
	elif p.contains("://") or p.begins_with("/") or p.begins_with("~") or p.begins_with("\\"):
		return ""
	var parts: PackedStringArray = PackedStringArray()
	for segment: String in p.split("/", false):
		if segment == "..":
			return ""
		if segment == ".":
			continue
		parts.append(segment)
	return "res://" + "/".join(parts)


## The path relative to the project root, with no leading slash.
static func relative(res_path: String) -> String:
	return res_path.trim_prefix("res://")


static func is_sidecar(res_path: String) -> bool:
	return res_path.get_extension() in SIDECAR_EXTENSIONS


static func is_writable_text(res_path: String) -> bool:
	return res_path.get_extension().to_lower() in WRITABLE_EXTENSIONS


static func is_in_addon(res_path: String) -> bool:
	return res_path.begins_with(ADDON_DIR)


## Every file under dir_path as res:// paths, sorted. Skips hidden entries,
## SKIPPED_DIRS, folders holding a .gdignore, and sidecars unless asked.
## Follows symlinked folders.
static func walk(dir_path: String, recursive: bool = true, include_sidecars: bool = false) -> PackedStringArray:
	var files: PackedStringArray = PackedStringArray()
	var pending: Array[String] = [dir_path]
	while not pending.is_empty():
		var current: String = pending.pop_front()
		var dir: DirAccess = DirAccess.open(current)
		if dir == null:
			continue
		dir.include_hidden = false
		dir.list_dir_begin()
		var entry: String = dir.get_next()
		while not entry.is_empty():
			var full: String = current.path_join(entry)
			if dir.current_is_dir():
				if recursive and entry not in SKIPPED_DIRS and not FileAccess.file_exists(full.path_join(".gdignore")):
					pending.append(full)
			elif include_sidecars or not is_sidecar(full):
				files.append(full)
			entry = dir.get_next()
		dir.list_dir_end()
	files.sort()
	return files
