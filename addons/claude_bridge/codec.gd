@tool
extends RefCounted
## Converts Godot Variants to and from JSON-safe values. Types JSON cannot
## carry (vectors, colors, paths, objects) become tagged dictionaries such as
## {"$type": "Vector2", "x": 0.0, "y": 0.0}. Nothing else in the addon may
## serialize these ad hoc.

const TYPE_KEY: String = "$type"
const MAX_DEPTH: int = 16


## Godot Variant to JSON-safe Variant (null, bool, int, float, String,
## Array, Dictionary with String keys).
static func encode(value: Variant, depth: int = 0) -> Variant:
	if depth > MAX_DEPTH:
		return {TYPE_KEY: "Truncated", "reason": "max depth"}
	match typeof(value):
		TYPE_NIL, TYPE_BOOL, TYPE_INT, TYPE_STRING:
			return value
		TYPE_FLOAT:
			return value if is_finite(value) else null
		TYPE_STRING_NAME:
			return String(value)
		TYPE_NODE_PATH:
			return {TYPE_KEY: "NodePath", "path": String(value)}
		TYPE_VECTOR2:
			return {TYPE_KEY: "Vector2", "x": value.x, "y": value.y}
		TYPE_VECTOR2I:
			return {TYPE_KEY: "Vector2i", "x": value.x, "y": value.y}
		TYPE_VECTOR3:
			return {TYPE_KEY: "Vector3", "x": value.x, "y": value.y, "z": value.z}
		TYPE_VECTOR3I:
			return {TYPE_KEY: "Vector3i", "x": value.x, "y": value.y, "z": value.z}
		TYPE_VECTOR4:
			return {TYPE_KEY: "Vector4", "x": value.x, "y": value.y, "z": value.z, "w": value.w}
		TYPE_VECTOR4I:
			return {TYPE_KEY: "Vector4i", "x": value.x, "y": value.y, "z": value.z, "w": value.w}
		TYPE_RECT2:
			return {TYPE_KEY: "Rect2", "x": value.position.x, "y": value.position.y, "w": value.size.x, "h": value.size.y}
		TYPE_RECT2I:
			return {TYPE_KEY: "Rect2i", "x": value.position.x, "y": value.position.y, "w": value.size.x, "h": value.size.y}
		TYPE_COLOR:
			return {TYPE_KEY: "Color", "r": value.r, "g": value.g, "b": value.b, "a": value.a, "html": value.to_html(true)}
		TYPE_QUATERNION:
			return {TYPE_KEY: "Quaternion", "x": value.x, "y": value.y, "z": value.z, "w": value.w}
		TYPE_PLANE:
			return {TYPE_KEY: "Plane", "normal": _v3(value.normal), "d": value.d}
		TYPE_AABB:
			return {TYPE_KEY: "AABB", "position": _v3(value.position), "size": _v3(value.size)}
		TYPE_BASIS:
			return {TYPE_KEY: "Basis", "x": _v3(value.x), "y": _v3(value.y), "z": _v3(value.z)}
		TYPE_TRANSFORM2D:
			return {TYPE_KEY: "Transform2D", "x": _v2(value.x), "y": _v2(value.y), "origin": _v2(value.origin)}
		TYPE_TRANSFORM3D:
			return {
				TYPE_KEY: "Transform3D",
				"basis": {"x": _v3(value.basis.x), "y": _v3(value.basis.y), "z": _v3(value.basis.z)},
				"origin": _v3(value.origin),
			}
		TYPE_PROJECTION:
			return {TYPE_KEY: "Projection", "x": _v4(value.x), "y": _v4(value.y), "z": _v4(value.z), "w": _v4(value.w)}
		TYPE_RID:
			return {TYPE_KEY: "RID", "id": value.get_id()}
		TYPE_CALLABLE:
			return {TYPE_KEY: "Callable", "method": String(value.get_method())}
		TYPE_SIGNAL:
			return {TYPE_KEY: "Signal", "name": String(value.get_name())}
		TYPE_OBJECT:
			return _encode_object(value)
		TYPE_DICTIONARY:
			var out: Dictionary = {}
			for key: Variant in value.keys():
				out[str(key)] = encode(value[key], depth + 1)
			return out
		TYPE_ARRAY, TYPE_PACKED_BYTE_ARRAY, TYPE_PACKED_INT32_ARRAY, TYPE_PACKED_INT64_ARRAY, \
		TYPE_PACKED_FLOAT32_ARRAY, TYPE_PACKED_FLOAT64_ARRAY, TYPE_PACKED_STRING_ARRAY, \
		TYPE_PACKED_VECTOR2_ARRAY, TYPE_PACKED_VECTOR3_ARRAY, TYPE_PACKED_COLOR_ARRAY, \
		TYPE_PACKED_VECTOR4_ARRAY:
			var items: Array = []
			for item: Variant in value:
				items.append(encode(item, depth + 1))
			return items
	return str(value)


## JSON-safe Variant back to a Godot Variant. Tagged dictionaries become
## their Godot type; everything else passes through, recursing into
## Arrays and Dictionaries. Unknown tags are returned unchanged.
static func decode(value: Variant, depth: int = 0) -> Variant:
	if depth > MAX_DEPTH:
		return value
	if value is Array:
		var items: Array = []
		for item: Variant in value:
			items.append(decode(item, depth + 1))
		return items
	if not (value is Dictionary):
		return value
	var dict: Dictionary = value
	if not dict.has(TYPE_KEY):
		var out: Dictionary = {}
		for key: Variant in dict.keys():
			out[key] = decode(dict[key], depth + 1)
		return out
	match str(dict[TYPE_KEY]):
		"NodePath":
			return NodePath(str(dict.get("path", "")))
		"Vector2":
			return Vector2(_f(dict, "x"), _f(dict, "y"))
		"Vector2i":
			return Vector2i(_i(dict, "x"), _i(dict, "y"))
		"Vector3":
			return Vector3(_f(dict, "x"), _f(dict, "y"), _f(dict, "z"))
		"Vector3i":
			return Vector3i(_i(dict, "x"), _i(dict, "y"), _i(dict, "z"))
		"Vector4":
			return Vector4(_f(dict, "x"), _f(dict, "y"), _f(dict, "z"), _f(dict, "w"))
		"Vector4i":
			return Vector4i(_i(dict, "x"), _i(dict, "y"), _i(dict, "z"), _i(dict, "w"))
		"Rect2":
			return Rect2(_f(dict, "x"), _f(dict, "y"), _f(dict, "w"), _f(dict, "h"))
		"Rect2i":
			return Rect2i(_i(dict, "x"), _i(dict, "y"), _i(dict, "w"), _i(dict, "h"))
		"Color":
			if dict.has("r") and dict.has("g") and dict.has("b"):
				return Color(_f(dict, "r"), _f(dict, "g"), _f(dict, "b"), _f(dict, "a", 1.0))
			if dict.has("html") and Color.html_is_valid(str(dict["html"])):
				return Color.html(str(dict["html"]))
			return Color()
		"Quaternion":
			return Quaternion(_f(dict, "x"), _f(dict, "y"), _f(dict, "z"), _f(dict, "w", 1.0))
		"Resource":
			var path: String = str(dict.get("path", ""))
			if not path.is_empty():
				return load(path) if ResourceLoader.exists(path) else null
			# No path: a new resource of the class, with properties set in
			# place (tagged values; the shorthand arrays of property tools
			# are not understood here).
			var cls: String = str(dict.get("class", ""))
			if cls.is_empty() or not ClassDB.class_exists(cls) or not ClassDB.is_parent_class(cls, "Resource") \
					or not ClassDB.can_instantiate(cls):
				return null
			var res: Resource = ClassDB.instantiate(cls)
			var props: Variant = dict.get("properties", {})
			if props is Dictionary:
				for key: Variant in props:
					res.set(str(key), decode(props[key], depth + 1))
			return res
	return value


static func _encode_object(value: Variant) -> Variant:
	if value == null or not is_instance_valid(value):
		return null
	var obj: Object = value
	if obj is Node:
		var node: Node = obj
		var path: String = String(node.get_path()) if node.is_inside_tree() else String(node.name)
		return {TYPE_KEY: "Node", "class": node.get_class(), "path": path}
	if obj is Resource:
		var res: Resource = obj
		var out: Dictionary = {TYPE_KEY: "Resource", "class": res.get_class()}
		if not res.resource_path.is_empty():
			out["path"] = res.resource_path
		if not res.resource_name.is_empty():
			out["name"] = res.resource_name
		return out
	return {TYPE_KEY: "Object", "class": obj.get_class(), "id": obj.get_instance_id()}


static func _v2(v: Vector2) -> Array:
	return [v.x, v.y]


static func _v3(v: Vector3) -> Array:
	return [v.x, v.y, v.z]


static func _v4(v: Vector4) -> Array:
	return [v.x, v.y, v.z, v.w]


static func _f(dict: Dictionary, key: String, fallback: float = 0.0) -> float:
	var v: Variant = dict.get(key, fallback)
	return float(v) if (v is float or v is int) else fallback


static func _i(dict: Dictionary, key: String, fallback: int = 0) -> int:
	var v: Variant = dict.get(key, fallback)
	return int(v) if (v is float or v is int) else fallback
