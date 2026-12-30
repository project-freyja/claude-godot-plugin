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

var _methods: Dictionary = {}


func register(method: String, handler: Callable) -> void:
	_methods[method] = handler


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

	if not _methods.has(method):
		return _error_response(id, METHOD_NOT_FOUND, "Unknown method: %s" % method)

	var params: Variant = request.get("params", {})
	if not (params is Dictionary):
		return _error_response(id, INVALID_PARAMS, "params must be an object")

	var handler: Callable = _methods[method]
	if not handler.is_valid():
		return _error_response(id, INTERNAL_ERROR, "Handler for %s is no longer alive" % method)
	var result: Variant = handler.call(params, conn)
	if id == null:
		return {}
	if result is Dictionary and result.has("__error"):
		var e: Dictionary = result["__error"]
		return _error_response(id, int(e.get("code", INTERNAL_ERROR)), str(e.get("message", "error")))
	return {"jsonrpc": "2.0", "id": id, "result": result}


static func make_error(code: int, message: String) -> Dictionary:
	return {"__error": {"code": code, "message": message}}


func _error_response(id: Variant, code: int, message: String) -> Dictionary:
	return {"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}
