@tool
extends RefCounted
## JSON-RPC 2.0 request handling. Handlers register Callables by method name;
## each takes (params: Dictionary, conn) and returns a Dictionary result or
## raises an error by returning a Dictionary with an "__error" key.

const PARSE_ERROR: int = -32700
const INVALID_REQUEST: int = -32600
const METHOD_NOT_FOUND: int = -32601
const INVALID_PARAMS: int = -32602
const INTERNAL_ERROR: int = -32603
const UNAUTHORIZED: int = -32001
## Application codes. The server maps these to the error codes in
## docs/TOOLS.md through the "data.code" field of the JSON-RPC error.
const GODOT_ERROR: int = -32000
const NOT_FOUND: int = -32004
const INVALID_PATH: int = -32005
const TIMEOUT: int = -32006
const RUNTIME_DISCONNECTED: int = -32007

const CODE_NAMES: Dictionary = {
	GODOT_ERROR: "GODOT_ERROR",
	NOT_FOUND: "NOT_FOUND",
	INVALID_PATH: "INVALID_PATH",
	TIMEOUT: "TIMEOUT",
	RUNTIME_DISCONNECTED: "RUNTIME_DISCONNECTED",
}

var _methods: Dictionary = {}
## prefix -> Callable(method, params, conn), for a family of methods one
## handler answers by name, such as the relay for game.*.
var _prefixes: Dictionary = {}


func register(method: String, handler: Callable) -> void:
	_methods[method] = handler


func register_prefix(prefix: String, handler: Callable) -> void:
	_prefixes[prefix] = handler


## Returns a response Dictionary, or an empty Dictionary for notifications.
func handle_text(raw: String, conn: RefCounted) -> Dictionary:
	var json := JSON.new()
	if json.parse(raw) != OK:
		return _error_response(null, PARSE_ERROR, "Parse error: %s" % json.get_error_message())
	var msg: Variant = json.data
	if not (msg is Dictionary):
		return _error_response(null, INVALID_REQUEST, "Request must be an object")
	var request: Dictionary = msg
	var id: Variant = request.get("id", null)
	var method: Variant = request.get("method", "")
	if not (method is String) or method.is_empty():
		return _error_response(id, INVALID_REQUEST, "Missing method")

	if not conn.authenticated and method != "session.hello":
		return _error_response(id, UNAUTHORIZED, "Send session.hello with a valid token first")

	var prefix: String = _prefix_for(method)
	if not _methods.has(method) and prefix.is_empty():
		return _error_response(id, METHOD_NOT_FOUND, "Unknown method: %s" % method)

	var params: Variant = request.get("params", {})
	if not (params is Dictionary):
		return _error_response(id, INVALID_PARAMS, "params must be an object")

	var handler: Callable = _methods[method] if _methods.has(method) else _prefixes[prefix]
	if not handler.is_valid():
		return _error_response(id, INTERNAL_ERROR, "Handler for %s is no longer alive" % method)
	# Handlers may be coroutines (the relay waits for the game); await on a
	# plain value returns at once, so synchronous handlers cost nothing.
	var result: Variant
	if _methods.has(method):
		result = await handler.call(params, conn)
	else:
		result = await handler.call(method, params, conn)
	if id == null:
		return {}
	if result == null:
		# A GDScript runtime error makes the handler return null. Say so
		# instead of answering {} as if the call had succeeded.
		return _error_response(
			id, INTERNAL_ERROR, "Handler for %s failed with a script error" % method,
			"Call godot_editor_get_log for the error and its backtrace.")
	if result is Dictionary and result.has("__error"):
		var e: Dictionary = result["__error"]
		return _error_response(
			id, int(e.get("code", INTERNAL_ERROR)), str(e.get("message", "error")), str(e.get("hint", "")))
	return {"jsonrpc": "2.0", "id": id, "result": result}


func _prefix_for(method: String) -> String:
	for prefix: String in _prefixes:
		if method.begins_with(prefix):
			return prefix
	return ""


## Handlers return this to fail a request. The hint, if any, is passed to
## Claude verbatim, so word it as advice.
static func make_error(code: int, message: String, hint: String = "") -> Dictionary:
	return {"__error": {"code": code, "message": message, "hint": hint}}


func _error_response(id: Variant, code: int, message: String, hint: String = "") -> Dictionary:
	var error: Dictionary = {"code": code, "message": message}
	var data: Dictionary = {}
	if CODE_NAMES.has(code):
		data["code"] = CODE_NAMES[code]
	if not hint.is_empty():
		data["hint"] = hint
	if not data.is_empty():
		error["data"] = data
	return {"jsonrpc": "2.0", "id": id, "error": error}
