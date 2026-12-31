extends Node
## Runtime side of the bridge (decisions 004 and 021). Runs in the game as
## the ClaudeRuntime autoload. Inert unless an editor build launched the game
## with --claude-bridge-port=<port> after the "--" separator, which
## godot_run_start does; then it connects to the bridge, says hello with the
## project's session token, and answers game.* requests the editor relays.

const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const GameHandler := preload("res://addons/claude_bridge/runtime/game_handler.gd")

const TOKEN_PATH: String = "res://.godot/claude_bridge/token"
const ARG_PREFIX: String = "--claude-bridge-port="
const CLIENT_NAME: String = "claude-runtime/0.1.0"
const RETRY_MS: int = 2000
## A screenshot answer can be megabytes; the default 64 KiB would drop it.
const OUTBOUND_BUFFER_SIZE: int = 8 * 1024 * 1024


## Stands in for the bridge's connection object. Requests arrive over the
## socket the game itself opened to the token-checked bridge, so they are
## trusted as the bridge's.
class BridgeConn:
	extends RefCounted
	var authenticated: bool = true
	var role: String = "bridge"
	var client_name: String = "editor"


var _port: int = 0
var _token: String = ""
var _peer: WebSocketPeer = null
var _conn: RefCounted = BridgeConn.new()
var _dispatcher: RefCounted = Dispatcher.new()
var _handlers: Array[RefCounted] = []
var _was_open: bool = false
var _retry_at_ms: int = 0


func _ready() -> void:
	# Keep answering while the game is paused (godot_game_pause).
	process_mode = Node.PROCESS_MODE_ALWAYS
	_port = port_from_args(OS.get_cmdline_user_args())
	if _port == 0 or not OS.has_feature("editor"):
		set_process(false)
		return
	_token = _read_token()
	if _token.is_empty():
		push_warning("ClaudeRuntime: no bridge token at %s; not connecting" % TOKEN_PATH)
		set_process(false)
		return
	var game: RefCounted = GameHandler.new()
	game.register(_dispatcher)
	_handlers.append(game)
	_connect()


## The port named by --claude-bridge-port=<n> among the user arguments, or 0.
static func port_from_args(args: PackedStringArray) -> int:
	for arg: String in args:
		if arg.begins_with(ARG_PREFIX):
			var port: int = int(arg.trim_prefix(ARG_PREFIX))
			return port if port > 0 and port <= 65535 else 0
	return 0


func _connect() -> void:
	_peer = WebSocketPeer.new()
	_peer.outbound_buffer_size = OUTBOUND_BUFFER_SIZE
	_was_open = false
	var err: Error = _peer.connect_to_url("ws://127.0.0.1:%d" % _port)
	if err != OK:
		_peer = null
		_retry_at_ms = Time.get_ticks_msec() + RETRY_MS


func _process(_delta: float) -> void:
	if _peer == null:
		if Time.get_ticks_msec() >= _retry_at_ms:
			_connect()
		return
	_peer.poll()
	match _peer.get_ready_state():
		WebSocketPeer.STATE_OPEN:
			if not _was_open:
				_was_open = true
				_send({
					"jsonrpc": "2.0", "id": "hello", "method": "session.hello",
					"params": {"token": _token, "role": "runtime", "client": CLIENT_NAME},
				})
			while _peer.get_available_packet_count() > 0:
				_handle(_peer.get_packet().get_string_from_utf8())
		WebSocketPeer.STATE_CLOSED:
			_peer = null
			_retry_at_ms = Time.get_ticks_msec() + RETRY_MS


func _handle(raw: String) -> void:
	var msg: Variant = JSON.parse_string(raw)
	if msg is Dictionary and not (msg as Dictionary).has("method"):
		# The bridge's answer to our hello. An error means a stale token.
		if (msg as Dictionary).has("error"):
			push_warning("ClaudeRuntime: bridge refused hello: %s" % str(msg["error"]))
		return
	var response: Dictionary = await _dispatcher.handle_text(raw, _conn)
	if not response.is_empty():
		_send(response)


func _send(payload: Dictionary) -> void:
	if _peer != null and _peer.get_ready_state() == WebSocketPeer.STATE_OPEN:
		_peer.send_text(JSON.stringify(payload))


func _read_token() -> String:
	if not FileAccess.file_exists(TOKEN_PATH):
		return ""
	var f: FileAccess = FileAccess.open(TOKEN_PATH, FileAccess.READ)
	if f == null:
		return ""
	return f.get_as_text().strip_edges()
