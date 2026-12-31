@tool
extends RefCounted
## session.* and system.* methods: handshake and liveness.

const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const HELLO_GRACE_MS: int = 5000

var _token: String
var _started_at_ms: int


func _init(token: String, started_at_ms: int) -> void:
	_token = token
	_started_at_ms = started_at_ms


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("session.hello", _hello)
	dispatcher.register("system.ping", _ping)


func _hello(params: Dictionary, conn: RefCounted) -> Dictionary:
	var token: String = str(params.get("token", ""))
	if token.is_empty() or token != _token:
		return Dispatcher.make_error(Dispatcher.UNAUTHORIZED, "Invalid session token")
	conn.authenticated = true
	conn.role = str(params.get("role", "server"))
	conn.client_name = str(params.get("client", "unknown"))
	ClaudeBridgeLog.info("client connected: %s (%s)" % [conn.client_name, conn.role])
	return {
		"ok": true,
		"godot_version": Engine.get_version_info().get("string", "unknown"),
		"project_name": ProjectSettings.get_setting("application/config/name", ""),
	}


func _ping(_params: Dictionary, _conn: RefCounted) -> Dictionary:
	return {
		"godot_version": Engine.get_version_info().get("string", "unknown"),
		"project_name": ProjectSettings.get_setting("application/config/name", ""),
		"project_path": ProjectSettings.globalize_path("res://"),
		"editor": Engine.is_editor_hint(),
		"executable_path": OS.get_executable_path(),
		"uptime_ms": Time.get_ticks_msec() - _started_at_ms,
	}
