@tool
class_name ClaudeBridgeLog
extends RefCounted
## Shared logger. Prints to the editor Output panel with a fixed prefix and
## keeps a ring buffer so the server can ask for recent lines later.

const PREFIX: String = "[claude_bridge]"
const MAX_LINES: int = 500

static var _lines: PackedStringArray = PackedStringArray()


static func info(msg: String) -> void:
	_emit("info", msg)


static func warn(msg: String) -> void:
	_emit("warn", msg)
	push_warning("%s %s" % [PREFIX, msg])


static func error(msg: String) -> void:
	_emit("error", msg)
	push_error("%s %s" % [PREFIX, msg])


static func recent(count: int = 50) -> PackedStringArray:
	var n: int = mini(count, _lines.size())
	return _lines.slice(_lines.size() - n)


static func _emit(level: String, msg: String) -> void:
	var line: String = "%s %s: %s" % [PREFIX, level, msg]
	_lines.append(line)
	if _lines.size() > MAX_LINES:
		_lines = _lines.slice(_lines.size() - MAX_LINES)
	print(line)
