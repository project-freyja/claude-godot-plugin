@tool
extends RefCounted
## editor.* methods: the editor itself rather than the project.

const DEFAULT_COUNT: int = 50
const MAX_COUNT: int = 500


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("editor.get_log", _get_log)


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
