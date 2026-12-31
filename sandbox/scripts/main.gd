extends Node2D
## Sandbox root. Exists so the bridge has something real to read, edit and run.

const SPEED: float = 240.0

## Exported so the bridge has a script property with a default to report.
@export var speed_scale: float = 1.0

@onready var _player: ColorRect = $Player
@onready var _label: Label = $Label

var _moves: int = 0


func _ready() -> void:
	print("sandbox: ready")


func _process(delta: float) -> void:
	var dir: Vector2 = Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
	if dir == Vector2.ZERO:
		return
	_player.position += dir * SPEED * speed_scale * delta
	_moves += 1
	_label.text = "Player at %s" % [_player.position.round()]
