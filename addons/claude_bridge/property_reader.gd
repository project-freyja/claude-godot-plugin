@tool
extends RefCounted
## Reads a node's editor-visible properties the way the inspector sees them,
## with defaults taken from the class or the attached script. Shared by
## scene.get_tree and node.get_properties so "modified" means one thing.

const Codec := preload("res://addons/claude_bridge/codec.gd")

## Bookkeeping properties reported elsewhere in a node entry or never useful.
const SKIPPED: PackedStringArray = [
	"resource_path",  # a resource's file is its path, reported alongside
	"name", "owner", "script", "scene_file_path", "unique_name_in_owner",
	"editor_description", "multiplayer", "process_mode", "process_priority",
	"process_physics_priority", "process_thread_group",
]

## PropertyHint values worth naming for Claude. Anything else is reported
## as "hint_<n>".
static var HINT_NAMES: Dictionary = {
	PROPERTY_HINT_RANGE: "range",
	PROPERTY_HINT_ENUM: "enum",
	PROPERTY_HINT_ENUM_SUGGESTION: "enum_suggestion",
	PROPERTY_HINT_FLAGS: "flags",
	PROPERTY_HINT_LAYERS_2D_RENDER: "layers_2d_render",
	PROPERTY_HINT_LAYERS_2D_PHYSICS: "layers_2d_physics",
	PROPERTY_HINT_LAYERS_3D_RENDER: "layers_3d_render",
	PROPERTY_HINT_LAYERS_3D_PHYSICS: "layers_3d_physics",
	PROPERTY_HINT_FILE: "file",
	PROPERTY_HINT_DIR: "dir",
	PROPERTY_HINT_RESOURCE_TYPE: "resource_type",
	PROPERTY_HINT_MULTILINE_TEXT: "multiline_text",
	PROPERTY_HINT_EXPRESSION: "expression",
	PROPERTY_HINT_PLACEHOLDER_TEXT: "placeholder_text",
	PROPERTY_HINT_COLOR_NO_ALPHA: "color_no_alpha",
	PROPERTY_HINT_NODE_PATH_VALID_TYPES: "node_path_valid_types",
	PROPERTY_HINT_NODE_TYPE: "node_type",
	PROPERTY_HINT_ARRAY_TYPE: "array_type",
	PROPERTY_HINT_DICTIONARY_TYPE: "dictionary_type",
	PROPERTY_HINT_LINK: "link",
	PROPERTY_HINT_EXP_EASING: "exp_easing",
}


## Name -> encoded value for every editor-visible property whose value
## differs from its default. This is what the scene file stores.
static func modified(node: Object) -> Dictionary:
	var out: Dictionary = {}
	for entry: Dictionary in describe(node, true):
		out[entry["name"]] = entry["value"]
	return out


## One entry per editor-visible property, in inspector order. Each has
## name, type, category, source ("class" or "script"), value, modified,
## and when applicable default (only if modified), hint and hint_string.
static func describe(node: Object, only_modified: bool = false) -> Array:
	var out: Array = []
	var script: Script = node.get_script() as Script
	var script_props: Dictionary = {}
	if script != null:
		for p: Dictionary in script.get_script_property_list():
			script_props[str(p.get("name", ""))] = true
	var category: String = node.get_class()
	for p: Dictionary in node.get_property_list():
		var usage: int = int(p.get("usage", 0))
		var pname: String = str(p.get("name", ""))
		if usage & PROPERTY_USAGE_CATEGORY:
			category = pname
			continue
		if usage & (PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP):
			continue
		if not (usage & PROPERTY_USAGE_EDITOR):
			continue
		if pname.is_empty() or pname in SKIPPED:
			continue
		var value: Variant = node.get(pname)
		var fallback: Variant = _default_value(node, script, script_props, pname)
		var is_modified: bool = not _same(value, fallback)
		if only_modified and not is_modified:
			continue
		var entry: Dictionary = {
			"name": pname,
			"type": _type_name(p),
			"category": category,
			"source": "script" if script_props.has(pname) else "class",
			"value": Codec.encode(value),
			"modified": is_modified,
		}
		if is_modified:
			entry["default"] = Codec.encode(fallback)
		var hint: int = int(p.get("hint", PROPERTY_HINT_NONE))
		if hint != PROPERTY_HINT_NONE:
			entry["hint"] = HINT_NAMES.get(hint, "hint_%d" % hint)
			var hint_string: String = str(p.get("hint_string", ""))
			if not hint_string.is_empty():
				entry["hint_string"] = hint_string
		out.append(entry)
	return out


## Resource properties carry their allowed classes in class_name as a
## comma list; that goes in hint_string, so the type here is the base.
static func _type_name(p: Dictionary) -> String:
	var type: int = int(p.get("type", TYPE_NIL))
	var cls: String = str(p.get("class_name", ""))
	if type == TYPE_OBJECT:
		if int(p.get("hint", PROPERTY_HINT_NONE)) == PROPERTY_HINT_RESOURCE_TYPE:
			return "Resource"
		if not cls.is_empty() and not cls.contains(","):
			return cls
		return "Object"
	return type_string(type)


static func _default_value(node: Object, script: Script, script_props: Dictionary, pname: String) -> Variant:
	if script != null and script_props.has(pname):
		return script.get_property_default_value(pname)
	return ClassDB.class_get_property_default_value(node.get_class(), pname)


static func _same(a: Variant, b: Variant) -> bool:
	if typeof(a) == TYPE_OBJECT or typeof(b) == TYPE_OBJECT:
		return a == b
	return is_same(a, b) or a == b
