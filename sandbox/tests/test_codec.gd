extends "res://tests/test_case.gd"
## codec.gd: every tagged type round-trips, including through real JSON.

const Codec := preload("res://addons/claude_bridge/codec.gd")


func test_primitives_pass_through() -> void:
	eq(Codec.encode(5), 5, "int")
	eq(Codec.encode(2.5), 2.5, "float")
	eq(Codec.encode("x"), "x", "string")
	eq(Codec.encode(true), true, "bool")
	eq(Codec.encode(null), null, "null")
	eq(Codec.encode(&"sn"), "sn", "StringName becomes String")


func test_non_finite_floats_become_null() -> void:
	eq(Codec.encode(INF), null, "inf")
	eq(Codec.encode(-INF), null, "-inf")
	eq(Codec.encode(NAN), null, "nan")


func test_vector_types_round_trip() -> void:
	_round_trip(Vector2(1.5, -2), "Vector2")
	_round_trip(Vector2i(3, -4), "Vector2i")
	_round_trip(Vector3(1, 2, 3.25), "Vector3")
	_round_trip(Vector3i(1, 2, 3), "Vector3i")
	_round_trip(Vector4(1, 2, 3, 4), "Vector4")
	_round_trip(Vector4i(1, 2, 3, 4), "Vector4i")
	_round_trip(Rect2(1, 2, 30, 40), "Rect2")
	_round_trip(Rect2i(1, 2, 30, 40), "Rect2i")
	_round_trip(Quaternion(0, 0.5, 0, 0.5).normalized(), "Quaternion")


func test_color_round_trip_keeps_precision() -> void:
	var c := Color(0.85, 0.63, 0.4, 1)
	var e: Variant = Codec.encode(c)
	eq(e["$type"], "Color", "tag")
	eq(e["html"], "d9a166ff", "html form")
	eq(Codec.decode(e), c, "decode prefers exact components over html")
	eq(Codec.decode({"$type": "Color", "html": "ff0000"}), Color(1, 0, 0), "html alone decodes")
	eq(Codec.decode({"$type": "Color", "html": "nope"}), Color(), "bad html gives default")


func test_nodepath_round_trip() -> void:
	var e: Variant = Codec.encode(NodePath("UI/Panel"))
	eq(e, {"$type": "NodePath", "path": "UI/Panel"}, "encoded form")
	eq(Codec.decode(e), NodePath("UI/Panel"), "decoded")


func test_containers_recurse() -> void:
	var value := {"pos": Vector2(1, 2), "list": [Vector2i(1, 1), "s", 3], 7: "int key"}
	var e: Variant = Codec.encode(value)
	eq(e["pos"]["$type"], "Vector2", "nested vector tagged")
	eq(e["list"][0]["$type"], "Vector2i", "vector in array tagged")
	eq(e["7"], "int key", "non-string keys become strings")
	var d: Variant = Codec.decode(e)
	eq(d["pos"], Vector2(1, 2), "nested decode")
	eq(d["list"][0], Vector2i(1, 1), "array element decode")


func test_packed_arrays_become_arrays() -> void:
	eq(Codec.encode(PackedStringArray(["a", "b"])), ["a", "b"], "PackedStringArray")
	eq(Codec.encode(PackedInt32Array([1, 2])), [1, 2], "PackedInt32Array")
	var e: Variant = Codec.encode(PackedVector2Array([Vector2(1, 1)]))
	eq(e[0]["$type"], "Vector2", "PackedVector2Array elements tagged")


func test_survives_real_json() -> void:
	var value := {"v": Vector2(448, 238), "vi": Vector2i(2, 3), "r": Rect2(0, 0, 10, 20), "c": Color(0.5, 0.25, 1, 0.5)}
	var text: String = JSON.stringify(Codec.encode(value))
	var parsed: Variant = JSON.parse_string(text)
	ok(parsed is Dictionary, "JSON parses back")
	var d: Variant = Codec.decode(parsed)
	eq(d["v"], Vector2(448, 238), "Vector2 after JSON")
	eq(d["vi"], Vector2i(2, 3), "Vector2i after JSON (numbers come back as floats)")
	eq(d["r"], Rect2(0, 0, 10, 20), "Rect2 after JSON")
	eq(d["c"], Color(0.5, 0.25, 1, 0.5), "Color after JSON")


func test_node_reference_not_contents() -> void:
	var n := Node.new()
	n.name = "Foo"
	var e: Variant = Codec.encode(n)
	eq(e["$type"], "Node", "tag")
	eq(e["class"], "Node", "class")
	eq(e["path"], "Foo", "name when not in tree")
	n.free()


func test_resource_reference() -> void:
	var r := Resource.new()
	r.resource_name = "thing"
	var e: Variant = Codec.encode(r)
	eq(e["$type"], "Resource", "tag")
	eq(e["name"], "thing", "name")
	ok(not e.has("path"), "unsaved resource has no path")
	eq(Codec.decode({"$type": "Resource", "path": "res://does/not/exist.tres"}), null, "missing resource decodes to null")


func test_freed_object_is_null() -> void:
	var n := Node.new()
	n.free()
	eq(Codec.encode(n), null, "freed object")


func test_depth_cap() -> void:
	var root: Array = []
	var cursor: Array = root
	for i: int in 20:
		var inner: Array = []
		cursor.append(inner)
		cursor = inner
	var e: Variant = Codec.encode(root)
	var depth: int = 0
	while e is Array and not (e as Array).is_empty():
		e = e[0]
		depth += 1
	ok(e is Dictionary and e.get("$type") == "Truncated", "deep nesting ends in a Truncated marker")
	ok(depth <= Codec.MAX_DEPTH + 1, "truncated near MAX_DEPTH, got %d" % depth)


func test_unknown_tag_passes_through() -> void:
	var odd := {"$type": "Bogus", "x": 1}
	eq(Codec.decode(odd), odd, "unknown tag unchanged")


func _round_trip(value: Variant, label: String) -> void:
	var e: Variant = Codec.encode(value)
	ok(e is Dictionary and e.get("$type") == label, "%s tagged" % label)
	eq(Codec.decode(e), value, "%s round trip" % label)


func test_inline_resource_decodes_with_properties() -> void:
	var g: Variant = Codec.decode({"$type": "Resource", "class": "Gradient", "properties": {
		"offsets": [0.0, 1.0],
		"colors": [{"$type": "Color", "r": 1, "g": 0, "b": 0}, {"$type": "Color", "r": 0, "g": 0, "b": 1}],
	}})
	ok(g is Gradient, "a Gradient is made")
	eq((g as Gradient).get_point_count(), 2, "points set")
	eq((g as Gradient).get_color(1), Color(0, 0, 1), "colors set")
	eq(Codec.decode({"$type": "Resource", "class": "Node2D"}), null, "a Node is not a resource")
	eq(Codec.decode({"$type": "Resource", "class": "Nope"}), null, "unknown class")
	eq(Codec.decode({"$type": "Resource", "path": "res://nope.tres"}), null, "missing path")
