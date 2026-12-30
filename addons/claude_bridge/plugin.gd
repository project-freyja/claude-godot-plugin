@tool
extends EditorPlugin
## Entry point. Owns the bridge server for the lifetime of the plugin.

const BridgeServerScript := preload("res://addons/claude_bridge/bridge_server.gd")
const DEFAULT_PORT: int = 6505

var _bridge: Node = null


func _enter_tree() -> void:
	_bridge = BridgeServerScript.new()
	_bridge.name = "ClaudeBridgeServer"
	add_child(_bridge)
	var err: Error = _bridge.start(DEFAULT_PORT)
	if err != OK:
		ClaudeBridgeLog.error("failed to start on port %d: %s" % [DEFAULT_PORT, error_string(err)])


func _exit_tree() -> void:
	if _bridge != null:
		_bridge.stop()
		_bridge.queue_free()
		_bridge = null


func _get_plugin_name() -> String:
	return "Claude Bridge"
