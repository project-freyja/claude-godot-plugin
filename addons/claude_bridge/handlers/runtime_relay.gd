@tool
extends RefCounted
## Relays game.* requests from the server to the running game, over the
## connection the game's ClaudeRuntime autoload opened to the bridge, and
## reports whether such a connection exists (decision 021).

const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const TIMEOUT_MS: int = 10000

var _server: Node
## Relay id -> Dictionary that receives "response" when the game answers.
var _pending: Dictionary = {}
var _next_id: int = 1


func _init(server: Node) -> void:
	_server = server


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("runtime.status", _status)
	dispatcher.register_prefix("game.", _relay)


func _status(_params: Dictionary, _conn: RefCounted) -> Dictionary:
	var runtime: RefCounted = _server.runtime_connection()
	if runtime == null:
		return {"connected": false}
	return {
		"connected": true,
		"client": runtime.client_name,
		"connected_ms": Time.get_ticks_msec() - runtime.opened_at_ms,
	}


## Called by the server for every message from a runtime connection. Takes a
## JSON-RPC response (no "method") and returns true; a request returns false
## so the dispatcher handles it.
func take_response(raw: String) -> bool:
	var msg: Variant = JSON.parse_string(raw)
	if not (msg is Dictionary) or (msg as Dictionary).has("method"):
		return false
	var id: Variant = (msg as Dictionary).get("id", null)
	if id != null and _pending.has(id):
		(_pending[id] as Dictionary)["response"] = msg
	return true


func _relay(method: String, params: Dictionary, _conn: RefCounted) -> Dictionary:
	var runtime: RefCounted = _server.runtime_connection()
	if runtime == null:
		return Dispatcher.make_error(
			Dispatcher.RUNTIME_DISCONNECTED, "No running game is connected",
			"Start the game with godot_run_start; its ClaudeRuntime autoload connects within a second. A game started from the editor's Play button does not connect.")
	var id: String = "relay-%d" % _next_id
	_next_id += 1
	var entry: Dictionary = {}
	_pending[id] = entry
	runtime.send_json({"jsonrpc": "2.0", "id": id, "method": method, "params": params})
	var deadline: int = Time.get_ticks_msec() + TIMEOUT_MS
	var tree: SceneTree = Engine.get_main_loop() as SceneTree
	while not entry.has("response"):
		if Time.get_ticks_msec() > deadline:
			_pending.erase(id)
			return Dispatcher.make_error(
				Dispatcher.TIMEOUT, "%s: the game did not answer within %d ms" % [method, TIMEOUT_MS],
				"The game may be frozen or paused. godot_run_get_output shows its output.")
		if not runtime.is_open():
			_pending.erase(id)
			return Dispatcher.make_error(
				Dispatcher.RUNTIME_DISCONNECTED, "The game disconnected while %s was pending" % method)
		await tree.process_frame
	_pending.erase(id)
	var response: Dictionary = entry["response"]
	if response.has("error"):
		var e: Dictionary = response["error"] if response["error"] is Dictionary else {}
		var data: Dictionary = e["data"] if e.get("data") is Dictionary else {}
		return Dispatcher.make_error(
			int(e.get("code", Dispatcher.INTERNAL_ERROR)), str(e.get("message", "error")), str(data.get("hint", "")))
	var result: Variant = response.get("result")
	return result if result is Dictionary else {"result": result}
