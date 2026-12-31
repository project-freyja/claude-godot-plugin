@tool
extends RefCounted
## One client connection: a WebSocketPeer plus handshake state.

var peer: WebSocketPeer
var authenticated: bool = false
var role: String = ""
var client_name: String = ""
var opened_at_ms: int = 0


## Screenshots relayed from the game run to megabytes; the default 64 KiB
## buffers would drop them. Set before the stream is accepted.
const BUFFER_SIZE: int = 8 * 1024 * 1024


func _init(incoming: StreamPeerTCP) -> void:
	peer = WebSocketPeer.new()
	peer.inbound_buffer_size = BUFFER_SIZE
	peer.outbound_buffer_size = BUFFER_SIZE
	peer.accept_stream(incoming)
	opened_at_ms = Time.get_ticks_msec()


func poll() -> void:
	peer.poll()


func state() -> WebSocketPeer.State:
	return peer.get_ready_state()


func is_open() -> bool:
	return state() == WebSocketPeer.STATE_OPEN


func has_packet() -> bool:
	return peer.get_available_packet_count() > 0


func read_text() -> String:
	return peer.get_packet().get_string_from_utf8()


func send_json(payload: Dictionary) -> void:
	if is_open():
		peer.send_text(JSON.stringify(payload))


func close(code: int = 1000, reason: String = "") -> void:
	peer.close(code, reason)
