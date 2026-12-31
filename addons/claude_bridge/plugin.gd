@tool
extends EditorPlugin
## Entry point. Owns the bridge server for the lifetime of the plugin.

const BridgeServerScript := preload("res://addons/claude_bridge/bridge_server.gd")
const DEFAULT_PORT: int = 6505
## The game-side half of the bridge (decision 004). Registered as an
## autoload so it exists in every run; it stays inert unless godot_run_start
## launched the game.
const AUTOLOAD_NAME: String = "ClaudeRuntime"
const AUTOLOAD_PATH: String = "res://addons/claude_bridge/runtime/claude_runtime.gd"

var _bridge: Node = null


func _enable_plugin() -> void:
	add_autoload_singleton(AUTOLOAD_NAME, AUTOLOAD_PATH)


func _disable_plugin() -> void:
	remove_autoload_singleton(AUTOLOAD_NAME)


func _enter_tree() -> void:
	# A project that enabled the plugin before the autoload existed gets it here.
	if not ProjectSettings.has_setting("autoload/" + AUTOLOAD_NAME):
		add_autoload_singleton(AUTOLOAD_NAME, AUTOLOAD_PATH)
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
