extends "res://tests/test_case.gd"
## property_writer.gd: values from a tool call become what a property accepts,
## or a clear error, without touching the node.

const PropertyWriter := preload("res://addons/claude_bridge/property_writer.gd")
const PropertyReader := preload("res://addons/claude_bridge/property_reader.gd")


func _coerce(node: Object, name: String, raw: Variant) -> Dictionary:
	return PropertyWriter.coerce(node, name, raw)


func test_exact_types_pass() -> void:
	var node := Node2D.new()
	var r := _coerce(node, "position", {"$type": "Vector2", "x": 1.5, "y": -2})
	ok(r["ok"], "tagged Vector2")
	eq(r["value"], Vector2(1.5, -2), "decoded")
	r = _coerce(node, "visible", false)
	ok(r["ok"], "bool")
	eq(r["value"], false, "bool value")
	node.free()


func test_numbers_coerce_when_exact() -> void:
	var node := Node2D.new()
	var r := _coerce(node, "z_index", 3.0)
	ok(r["ok"], "JSON numbers arrive as float; integral floats fit int")
	eq(r["value"], 3, "int value")
	eq(typeof(r["value"]), TYPE_INT, "int type")
	r = _coerce(node, "z_index", 3.5)
	ok(not r["ok"], "fractional float refused for int")
	r = _coerce(node, "rotation", 2)
	ok(r["ok"], "int fits float")
	eq(typeof(r["value"]), TYPE_FLOAT, "float type")
	node.free()


func test_shorthands() -> void:
	var node := Sprite2D.new()
	var r := _coerce(node, "position", [10, 20])
	ok(r["ok"], "array as Vector2")
	eq(r["value"], Vector2(10, 20), "array decoded")
	r = _coerce(node, "modulate", "ff0000")
	ok(r["ok"], "html color")
	eq(r["value"], Color(1, 0, 0), "html decoded")
	r = _coerce(node, "modulate", [0.5, 0.25, 1])
	ok(r["ok"], "rgb array")
	eq(r["value"], Color(0.5, 0.25, 1, 1), "alpha defaults to 1")
	r = _coerce(node, "position", [1, 2, 3])
	ok(not r["ok"], "three numbers are not a Vector2")
	node.free()


func test_strings_become_names_and_paths() -> void:
	var label := Label.new()
	var r := _coerce(label, "text", "hello")
	ok(r["ok"], "string")
	var node := Node.new()
	r = _coerce(node, "name", "Renamed")
	ok(r["ok"], "name is a StringName property")
	eq(typeof(r["value"]), TYPE_STRING_NAME, "coerced to StringName")
	var anim := AnimationPlayer.new()
	r = _coerce(anim, "root_node", "../Player")
	ok(r["ok"], "NodePath from string")
	eq(r["value"], NodePath("../Player"), "path value")
	label.free()
	node.free()
	anim.free()


func test_refusals() -> void:
	var node := Node2D.new()
	var r := _coerce(node, "nonexistent", 1)
	ok(not r["ok"], "unknown property")
	has_key(r, "hint", "unknown property has a hint")
	r = _coerce(node, "script", null)
	ok(not r["ok"], "script is refused")
	ok(str(r["hint"]).contains("attach_script"), "points at the script tool")
	r = _coerce(node, "position", "nope")
	ok(not r["ok"], "wrong type")
	ok(str(r["error"]).contains("Vector2"), "error names the expected type: %s" % r["error"])
	r = _coerce(node, "Transform", 1)
	ok(not r["ok"], "a category header is not a property")
	node.free()


func test_object_properties_accept_null_and_resources() -> void:
	var sprite := Sprite2D.new()
	var r := _coerce(sprite, "texture", null)
	ok(r["ok"], "null clears a resource")
	eq(r["value"], null, "null value")
	r = _coerce(sprite, "texture", {"$type": "Resource", "path": "res://icon.svg"})
	ok(r["ok"], "resource by path")
	ok(r["value"] is Texture2D, "loaded as the texture")
	r = _coerce(sprite, "texture", 5)
	ok(not r["ok"], "number is not a resource")
	sprite.free()


func test_reader_and_writer_work_on_resources() -> void:
	var mat := StandardMaterial3D.new()
	var r: Dictionary = PropertyWriter.coerce(mat, "albedo_color", "ff0000")
	ok(r["ok"], "color shorthand on a resource")
	mat.albedo_color = r["value"]
	var described: Array = PropertyReader.describe(mat, true)
	var names: Array = described.map(func(e: Dictionary) -> String: return e["name"])
	ok(names.has("albedo_color"), "albedo_color is modified: %s" % [names])
	ok(not names.has("roughness"), "roughness is at its default")
	var nested: Dictionary = PropertyWriter.coerce(GradientTexture1D.new(), "gradient",
		{"$type": "Resource", "class": "Gradient"})
	ok(nested["ok"] and nested["value"] is Gradient, "inline resource accepted for a resource slot")
