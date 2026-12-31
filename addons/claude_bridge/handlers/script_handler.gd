@tool
extends RefCounted
## script.* methods: file text, regex search, and undoable writes over res://.
## Parse errors are not read here; the server asks the editor's language
## server for them (decision 014).

const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const ProjectPaths := preload("res://addons/claude_bridge/project_paths.gd")

const DEFAULT_MAX_BYTES: int = 256 * 1024
const MAX_MAX_BYTES: int = 4 * 1024 * 1024
const DEFAULT_MAX_RESULTS: int = 200
const MAX_MAX_RESULTS: int = 2000
const MAX_CONTEXT: int = 5
## Files larger than this are skipped by search; they are not source.
const SEARCH_MAX_FILE_BYTES: int = 2 * 1024 * 1024


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("script.read", _read)
	dispatcher.register("script.search", _search)
	dispatcher.register("script.write", _write)


func _read(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var raw: String = str(params.get("path", ""))
	var path: String = ProjectPaths.normalize(raw)
	if path.is_empty() or path == "res://":
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a file inside the project: %s" % raw,
			"Use a res:// path or one relative to the project root, such as scripts/main.gd.")
	if not FileAccess.file_exists(path):
		var hint: String = "Call godot_project_list_files to find it."
		if DirAccess.dir_exists_absolute(path):
			hint = "%s is a directory. Call godot_project_list_files with path to list it." % path
		return Dispatcher.make_error(Dispatcher.NOT_FOUND, "No file at %s" % path, hint)
	var f: FileAccess = FileAccess.open(path, FileAccess.READ)
	if f == null:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Cannot open %s: %s" % [path, error_string(FileAccess.get_open_error())])
	var size: int = f.get_length()
	var max_bytes: int = clampi(int(params.get("max_bytes", DEFAULT_MAX_BYTES)), 1, MAX_MAX_BYTES)
	var bytes: PackedByteArray = f.get_buffer(mini(size, max_bytes))
	f.close()
	if bytes.find(0) != -1:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "%s is not a text file" % path,
			"This tool reads text such as .gd, .tscn, .tres, .gdshader and .json.")
	var text: String = bytes.get_string_from_utf8()
	var out: Dictionary = {
		"path": path,
		"text": text,
		"size_bytes": size,
		"line_count": text.count("\n") + (0 if text.is_empty() or text.ends_with("\n") else 1),
		"truncated": size > bytes.size(),
	}
	var type: String = EditorInterface.get_resource_filesystem().get_file_type(path)
	if not type.is_empty():
		out["type"] = type
	return out


func _search(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var pattern: String = str(params.get("pattern", ""))
	if pattern.is_empty():
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "pattern is required")
	var case_sensitive: bool = bool(params.get("case_sensitive", true))
	var regex: RegEx = RegEx.new()
	var compiled: Error = regex.compile(pattern if case_sensitive else "(?i)" + pattern)
	if compiled != OK or not regex.is_valid():
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Invalid regular expression: %s" % pattern,
			"Godot uses PCRE2 syntax. Escape literal dots, parentheses and brackets.")
	var dir_path: String = ProjectPaths.normalize(str(params.get("path", "")))
	if dir_path.is_empty():
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Path is outside the project: %s" % str(params.get("path", "")),
			"Use a res:// path or one relative to the project root.")
	if not DirAccess.dir_exists_absolute(dir_path):
		return Dispatcher.make_error(Dispatcher.NOT_FOUND, "No directory at %s" % dir_path)
	var glob: String = str(params.get("glob", "*.gd"))
	var context: int = clampi(int(params.get("context", 0)), 0, MAX_CONTEXT)
	var max_results: int = clampi(int(params.get("max_results", DEFAULT_MAX_RESULTS)), 1, MAX_MAX_RESULTS)

	var matches: Array = []
	var total: int = 0
	var files_searched: int = 0
	for path: String in ProjectPaths.walk(dir_path, true, false):
		if not glob.is_empty() and not ProjectPaths.relative(path).match(glob):
			continue
		var lines: PackedStringArray = _read_lines_for_search(path)
		if lines.is_empty():
			continue
		files_searched += 1
		for i: int in lines.size():
			if regex.search(lines[i]) == null:
				continue
			total += 1
			if matches.size() >= max_results:
				continue
			var hit: Dictionary = {"path": path, "line": i + 1, "text": lines[i]}
			if context > 0:
				hit["before"] = lines.slice(maxi(0, i - context), i)
				hit["after"] = lines.slice(i + 1, mini(lines.size(), i + 1 + context))
			matches.append(hit)
	return {
		"matches": matches,
		"total": total,
		"truncated": total > matches.size(),
		"files_searched": files_searched,
	}


## Lines of a text file, or empty for binary, oversized or unreadable ones.
func _read_lines_for_search(path: String) -> PackedStringArray:
	var f: FileAccess = FileAccess.open(path, FileAccess.READ)
	if f == null or f.get_length() > SEARCH_MAX_FILE_BYTES:
		return PackedStringArray()
	var bytes: PackedByteArray = f.get_buffer(f.get_length())
	f.close()
	if bytes.is_empty() or bytes.find(0) != -1:
		return PackedStringArray()
	return bytes.get_string_from_utf8().split("\n")


## Result of the last _apply_write, since undo/redo callbacks cannot return.
var _last_write: Dictionary = {}


## Writes a text source file as one undo step. Ctrl+Z restores the previous
## content, or removes the file if it was new. A script that is loaded
## (attached to a node, open in the editor) is reloaded in place with its
## state kept, the way the editor reloads externally changed scripts.
func _write(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var raw: String = str(params.get("path", ""))
	var path: String = ProjectPaths.normalize(raw)
	if path.is_empty() or path == "res://":
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a file inside the project: %s" % raw,
			"Use a res:// path or one relative to the project root, such as scripts/player.gd.")
	if not ProjectPaths.is_writable_text(path):
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Not a writable text file: %s" % path,
			"This tool writes source files (.gd, .gdshader, .json, .md, ...). Scenes and resources have their own tools.")
	if ProjectPaths.is_in_addon(path):
		return Dispatcher.make_error(
			Dispatcher.INVALID_PATH, "Refusing to write inside %s" % ProjectPaths.ADDON_DIR,
			"The bridge cannot rewrite itself while it is running the request. Edit the addon from its repository.")
	if DirAccess.dir_exists_absolute(path):
		return Dispatcher.make_error(Dispatcher.INVALID_PATH, "%s is a directory" % path)
	var text_value: Variant = params.get("text", null)
	if not (text_value is String):
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "text is required and must be a string")
	var text: String = text_value
	var existed: bool = FileAccess.file_exists(path)
	if bool(params.get("check_only", false)):
		return {"path": path, "written": false, "exists": existed}

	var previous: String = FileAccess.get_file_as_string(path) if existed else ""
	var undo: EditorUndoRedoManager = EditorInterface.get_editor_undo_redo()
	undo.create_action("Claude: write %s" % path.get_file())
	undo.add_do_method(self, "_apply_write", path, text)
	if existed:
		undo.add_undo_method(self, "_apply_write", path, previous)
	else:
		undo.add_undo_method(self, "_remove_written", path)
	undo.commit_action()

	if _last_write.get("error", OK) != OK:
		return Dispatcher.make_error(
			Dispatcher.GODOT_ERROR, "Cannot write %s: %s" % [path, error_string(_last_write["error"])])
	var out: Dictionary = {
		"path": path,
		"written": true,
		"created": not existed,
		"bytes": text.to_utf8_buffer().size(),
		"reloaded": _last_write.get("reloaded", false),
	}
	if _last_write.has("reload_error"):
		out["reload_error"] = _last_write["reload_error"]
	return out


func _apply_write(path: String, text: String) -> void:
	_last_write = {"error": OK, "reloaded": false}
	var dir: String = path.get_base_dir()
	if not DirAccess.dir_exists_absolute(dir):
		var made: Error = DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir))
		if made != OK:
			_last_write["error"] = made
			return
	var f: FileAccess = FileAccess.open(path, FileAccess.WRITE)
	if f == null:
		_last_write["error"] = FileAccess.get_open_error()
		return
	f.store_string(text)
	f.close()
	EditorInterface.get_resource_filesystem().update_file(path)
	if ResourceLoader.has_cached(path):
		# Reload the cached resource from disk rather than setting its
		# source_code: the load path is what clears the editor's "edited"
		# flag on the resource. A script left flagged gets written back on
		# the next scene save, over whatever is on disk by then (decision
		# 015 addendum). CACHE_MODE_IGNORE makes the script cache re-read
		# the file into the same object, keeping state like reload(true).
		var res: Resource = ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
		if res is Script:
			var script: Script = res
			_last_write["reloaded"] = true
			var err: Error = script.reload(true)
			if err != OK:
				_last_write["reload_error"] = error_string(err)


func _remove_written(path: String) -> void:
	_last_write = {"error": OK, "reloaded": false}
	if FileAccess.file_exists(path):
		DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
	# The editor keeps a loaded script in its resource cache (the language
	# server loads every script it checks) and saving any scene flushes
	# edited cached resources back to disk, which would recreate the file.
	# Detaching the resource from its path takes it out of the cache.
	if ResourceLoader.has_cached(path):
		var cached: Resource = ResourceLoader.load(path)
		if cached != null:
			cached.resource_path = ""
	EditorInterface.get_resource_filesystem().update_file(path)
