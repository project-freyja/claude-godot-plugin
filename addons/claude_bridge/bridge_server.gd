@tool
extends Node
## Loopback TCP listener that upgrades connections to WebSocket and feeds
## JSON-RPC messages to the dispatcher. Polled from _process in the editor.

const Connection := preload("res://addons/claude_bridge/bridge_connection.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const SystemHandler := preload("res://addons/claude_bridge/handlers/system_handler.gd")
const ProjectHandler := preload("res://addons/claude_bridge/handlers/project_handler.gd")
const SceneHandler := preload("res://addons/claude_bridge/handlers/scene_handler.gd")
const NodeHandler := preload("res://addons/claude_bridge/handlers/node_handler.gd")
const ScriptHandler := preload("res://addons/claude_bridge/handlers/script_handler.gd")
const EditorHandler := preload("res://addons/claude_bridge/handlers/editor_handler.gd")
const SettingsHandler := preload("res://addons/claude_bridge/handlers/settings_handler.gd")
const ResourceHandler := preload("res://addons/claude_bridge/handlers/resource_handler.gd")
const ClassHandler := preload("res://addons/claude_bridge/handlers/class_handler.gd")
const RuntimeRelay := preload("res://addons/claude_bridge/handlers/runtime_relay.gd")

const BIND_ADDRESS: String = "127.0.0.1"
const TOKEN_PATH: String = "res://.godot/claude_bridge/token"
const HELLO_GRACE_MS: int = 5000

var _tcp: TCPServer = TCPServer.new()
var _connections: Array[RefCounted] = []
var _dispatcher: RefCounted = Dispatcher.new()
## Handler instances. Callables do not keep RefCounted targets alive, so the
## server must own them for as long as the dispatcher can call them.
var _handlers: Array[RefCounted] = []
var _relay: RefCounted = null
var _token: String = ""
var _started_at_ms: int = 0
var _port: int = 0


func start(port: int) -> Error:
	_port = port
	_started_at_ms = Time.get_ticks_msec()
	_token = _write_token()
	if _token.is_empty():
		return ERR_CANT_CREATE
	var err: Error = _tcp.listen(port, BIND_ADDRESS)
	if err != OK:
		return err
	_register_handlers()
	set_process(true)
	ClaudeBridgeLog.info("listening on ws://%s:%d" % [BIND_ADDRESS, port])
	return OK


func stop() -> void:
	set_process(false)
	_handlers.clear()
	_relay = null
	for conn: RefCounted in _connections:
		conn.close(1001, "editor shutting down")
	_connections.clear()
	if _tcp.is_listening():
		_tcp.stop()
	_remove_token()
	ClaudeBridgeLog.info("stopped")


func _register_handlers() -> void:
	var system: RefCounted = SystemHandler.new(_token, _started_at_ms)
	system.register(_dispatcher)
	_handlers.append(system)
	var scripts: RefCounted = ScriptHandler.new()
	for handler: RefCounted in [
		ProjectHandler.new(), SceneHandler.new(), NodeHandler.new(scripts), scripts, EditorHandler.new(), SettingsHandler.new(), ResourceHandler.new(), ClassHandler.new(),
	]:
		handler.register(_dispatcher)
		_handlers.append(handler)
	_relay = RuntimeRelay.new(self)
	_relay.register(_dispatcher)
	_handlers.append(_relay)


## The newest open connection a running game made with role "runtime", or
## null. A game the editor's Play button started never connects.
func runtime_connection() -> RefCounted:
	var i: int = _connections.size() - 1
	while i >= 0:
		var conn: RefCounted = _connections[i]
		if conn.authenticated and conn.role == "runtime" and conn.is_open():
			return conn
		i -= 1
	return null


func _process(_delta: float) -> void:
	_accept_pending()
	_poll_connections()


func _accept_pending() -> void:
	while _tcp.is_connection_available():
		var stream: StreamPeerTCP = _tcp.take_connection()
		_connections.append(Connection.new(stream))


func _poll_connections() -> void:
	var now: int = Time.get_ticks_msec()
	var i: int = _connections.size() - 1
	while i >= 0:
		var conn: RefCounted = _connections[i]
		conn.poll()
		match conn.state():
			WebSocketPeer.STATE_OPEN:
				if not conn.authenticated and now - conn.opened_at_ms > HELLO_GRACE_MS:
					conn.close(4001, "no hello")
				else:
					_drain(conn)
			WebSocketPeer.STATE_CLOSED:
				if conn.authenticated:
					ClaudeBridgeLog.info("client disconnected: %s" % conn.client_name)
				_connections.remove_at(i)
		i -= 1


func _drain(conn: RefCounted) -> void:
	while conn.has_packet():
		var raw: String = conn.read_text()
		if conn.role == "runtime" and _relay != null and _relay.take_response(raw):
			continue
		# A relayed request suspends here until the game answers; the next
		# _process tick keeps draining other packets meanwhile.
		var response: Dictionary = await _dispatcher.handle_text(raw, conn)
		if not response.is_empty():
			conn.send_json(response)


func _write_token() -> String:
	var dir_path: String = TOKEN_PATH.get_base_dir()
	var err: Error = DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir_path))
	if err != OK:
		ClaudeBridgeLog.error("cannot create %s: %s" % [dir_path, error_string(err)])
		return ""
	var bytes: PackedByteArray = Crypto.new().generate_random_bytes(24)
	var token: String = bytes.hex_encode()
	var f: FileAccess = FileAccess.open(TOKEN_PATH, FileAccess.WRITE)
	if f == null:
		ClaudeBridgeLog.error("cannot write %s: %s" % [TOKEN_PATH, error_string(FileAccess.get_open_error())])
		return ""
	f.store_string(token)
	f.close()
	return token


func _remove_token() -> void:
	var abs_path: String = ProjectSettings.globalize_path(TOKEN_PATH)
	if FileAccess.file_exists(abs_path):
		DirAccess.remove_absolute(abs_path)
