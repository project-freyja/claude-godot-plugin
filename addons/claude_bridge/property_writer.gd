@tool
extends RefCounted
## Turns values from a tool call (JSON, with tagged Variants) into values a
## node's property accepts, checking that the property exists and the type
## fits before anything is set. Static and editor-free so sandbox/tests can
## run it headless.

const Codec := preload("res://addons/claude_bridge/codec.gd")

## Properties with their own tools, or that are not settings at all.
const REFUSED: Dictionary = {
	"script": "Use godot_node_attach_script to change a node's script.",
	"owner": "The scene root owns every node the scene file stores; owner is not a setting.",
	"scene_file_path": "Instance scenes with godot_scene_instantiate instead.",
	"resource_path": "A resource's path is where it was saved; create it at another path instead.",
}

const STRUCTURAL_USAGE: int = PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP


## The property info for name, or {} when the object has no such property.
static func find(object: Object, name: String) -> Dictionary:
	for p: Dictionary in object.get_property_list():
		if p["name"] != name or (int(p["usage"]) & STRUCTURAL_USAGE) != 0:
			continue
		return p
	return {}


## Decodes raw into a value for object.name. Returns {"ok": true, "value": v}
## or {"ok": false, "error": message, "hint": advice}. Numbers coerce
## between int and float when exact, strings become StringName, NodePath or
## Color (html) where the property wants one, and short number arrays stand
## in for vectors and colors.
static func coerce(object: Object, name: String, raw: Variant) -> Dictionary:
	if REFUSED.has(name):
		return _err("'%s' cannot be set here" % name, str(REFUSED[name]))
	var info: Dictionary = find(object, name)
	if info.is_empty():
		return _err(
			"%s has no property '%s'" % [object.get_class(), name],
			"Call godot_node_get_properties to list the properties this node has.")
	var value: Variant = Codec.decode(raw)
	var want: int = int(info["type"])
	var got: int = typeof(value)
	if want == TYPE_NIL or want == got:
		return _ok(_typed_collection(value, info))
	match want:
		TYPE_FLOAT:
			if got == TYPE_INT:
				return _ok(float(value))
		TYPE_INT:
			if got == TYPE_FLOAT and is_equal_approx(value, roundf(value)):
				return _ok(int(roundf(value)))
		TYPE_STRING_NAME:
			if got == TYPE_STRING:
				return _ok(StringName(value))
		TYPE_STRING:
			if got == TYPE_STRING_NAME:
				return _ok(String(value))
		TYPE_NODE_PATH:
			if got == TYPE_STRING:
				return _ok(NodePath(value))
		TYPE_OBJECT:
			if got == TYPE_NIL:
				return _ok(null)
		TYPE_COLOR:
			if got == TYPE_STRING and Color.html_is_valid(value):
				return _ok(Color.html(value))
			if _numbers(value, 3, 4):
				return _ok(Color(value[0], value[1], value[2], value[3] if value.size() == 4 else 1.0))
		TYPE_VECTOR2:
			if _numbers(value, 2, 2):
				return _ok(Vector2(value[0], value[1]))
		TYPE_VECTOR2I:
			if _numbers(value, 2, 2):
				return _ok(Vector2i(int(value[0]), int(value[1])))
		TYPE_VECTOR3:
			if _numbers(value, 3, 3):
				return _ok(Vector3(value[0], value[1], value[2]))
		TYPE_VECTOR3I:
			if _numbers(value, 3, 3):
				return _ok(Vector3i(int(value[0]), int(value[1]), int(value[2])))
	return _err(
		"'%s' expects %s, got %s" % [name, type_string(want), type_string(got)],
		"Encode vectors and colors as tagged objects such as {\"$type\": \"Vector2\", \"x\": 1, \"y\": 2}, or as short number arrays.")


## Typed array properties reject an untyped Array, so wrap the elements in
## the array type the hint describes ("2:" for int, "24/17:Texture2D" for a
## resource class, a global script class by name).
static func _typed_collection(value: Variant, info: Dictionary) -> Variant:
	if not (value is Array) or int(info.get("hint", 0)) != PROPERTY_HINT_ARRAY_TYPE:
		return value
	var spec: String = str(info.get("hint_string", ""))
	if spec.is_empty():
		return value
	var head: String = spec.get_slice(":", 0)
	var elem_type: int = int(head.get_slice("/", 0))
	var cls: String = spec.get_slice(":", 1) if spec.contains(":") else ""
	if elem_type != TYPE_OBJECT or cls.is_empty():
		return Array(value, elem_type, &"", null)
	if ClassDB.class_exists(cls):
		return Array(value, TYPE_OBJECT, StringName(cls), null)
	for entry: Dictionary in ProjectSettings.get_global_class_list():
		if str(entry.get("class", "")) == cls:
			var script: Script = load(str(entry["path"]))
			if script != null:
				return Array(value, TYPE_OBJECT, StringName(entry.get("base", "Resource")), script)
	return value


static func _numbers(value: Variant, min_count: int, max_count: int) -> bool:
	if not (value is Array):
		return false
	var arr: Array = value
	if arr.size() < min_count or arr.size() > max_count:
		return false
	for item: Variant in arr:
		if not (item is float or item is int):
			return false
	return true


static func _ok(value: Variant) -> Dictionary:
	return {"ok": true, "value": value}


static func _err(message: String, hint: String) -> Dictionary:
	return {"ok": false, "error": message, "hint": hint}
