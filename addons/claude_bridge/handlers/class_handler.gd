## script.get_class_info: what ClassDB knows about an engine class, or what
## a script exposes, as compact JSON. Read-only.
extends RefCounted

const Codec := preload("res://addons/claude_bridge/codec.gd")
const Dispatcher := preload("res://addons/claude_bridge/rpc_dispatcher.gd")
const ProjectPaths := preload("res://addons/claude_bridge/project_paths.gd")

const STRUCTURAL: int = PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP
const API_NAMES: Dictionary = {0: "core", 1: "editor", 2: "extension", 3: "editor_extension"}


func register(dispatcher: RefCounted) -> void:
	dispatcher.register("script.get_class_info", _get_class_info)


func _get_class_info(params: Dictionary, _conn: RefCounted) -> Dictionary:
	var name: String = str(params.get("class", "")).strip_edges()
	var inherited: bool = bool(params.get("include_inherited", false))
	var filter: String = str(params.get("filter", "")).to_lower()
	if name.is_empty():
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "class is required")
	if ClassDB.class_exists(name):
		return engine_class(name, inherited, filter)
	var script_path: String = ""
	for entry: Dictionary in ProjectSettings.get_global_class_list():
		if str(entry.get("class", "")) == name:
			script_path = str(entry.get("path", ""))
			break
	if script_path.is_empty() and (name.begins_with("res://") or name.get_extension() == "gd"):
		script_path = ProjectPaths.normalize(name)
	if script_path.is_empty() or not ResourceLoader.exists(script_path):
		return Dispatcher.make_error(Dispatcher.NOT_FOUND, "No class or script '%s'" % name,
			"Engine classes are ClassDB names such as Node2D; scripts are global class_names or res:// paths.")
	var script: Script = ResourceLoader.load(script_path) as Script
	if script == null:
		return Dispatcher.make_error(Dispatcher.GODOT_ERROR, "%s is not a script" % script_path)
	return script_class(script, script_path, inherited, filter)


static func engine_class(name: String, inherited: bool, filter: String) -> Dictionary:
	var chain: Array = []
	var parent: String = ClassDB.get_parent_class(name)
	var cursor: String = parent
	while not cursor.is_empty():
		chain.append(cursor)
		cursor = ClassDB.get_parent_class(cursor)
	var own: bool = not inherited
	var enums: Dictionary = {}
	var in_enum: Dictionary = {}
	for enum_name: String in ClassDB.class_get_enum_list(name, own):
		var values: Dictionary = {}
		for const_name: String in ClassDB.class_get_enum_constants(name, enum_name, own):
			values[const_name] = ClassDB.class_get_integer_constant(name, const_name)
			in_enum[const_name] = true
		if _keep(enum_name, filter):
			enums[enum_name] = values
	var constants: Dictionary = {}
	for const_name: String in ClassDB.class_get_integer_constant_list(name, own):
		if not in_enum.has(const_name) and _keep(const_name, filter):
			constants[const_name] = ClassDB.class_get_integer_constant(name, const_name)
	var out: Dictionary = {
		"class": name,
		"kind": "engine",
		"api": API_NAMES.get(ClassDB.class_get_api_type(name), "core"),
		"parent": parent if not parent.is_empty() else null,
		"inherits": chain,
		"instantiable": ClassDB.can_instantiate(name),
		"is_node": ClassDB.is_parent_class(name, "Node"),
		"is_resource": ClassDB.is_parent_class(name, "Resource"),
		"include_inherited": inherited,
		"properties": _properties(ClassDB.class_get_property_list(name, own), filter),
		"methods": _methods(ClassDB.class_get_method_list(name, own), filter),
		"signals": _signals(ClassDB.class_get_signal_list(name, own), filter),
		"enums": enums,
		"constants": constants,
	}
	return out


static func script_class(script: Script, path: String, inherited: bool, filter: String) -> Dictionary:
	var base_script: Script = script.get_base_script()
	var global_name: String = script.get_global_name()
	var constants: Dictionary = {}
	for key: Variant in script.get_script_constant_map():
		if _keep(str(key), filter):
			constants[str(key)] = Codec.encode(script.get_script_constant_map()[key])
	var out: Dictionary = {
		"class": String(global_name) if not global_name.is_empty() else path.get_file(),
		"kind": "script",
		"path": path,
		"global_class": String(global_name) if not global_name.is_empty() else null,
		"extends": base_script.resource_path if base_script != null else String(script.get_instance_base_type()),
		"base_class": String(script.get_instance_base_type()),
		"is_tool": script.is_tool(),
		"include_inherited": inherited,
		"properties": _properties(script.get_script_property_list(), filter),
		"methods": _methods(script.get_script_method_list(), filter),
		"signals": _signals(script.get_script_signal_list(), filter),
		"constants": constants,
	}
	if inherited:
		# The engine base class's members, so a script's full surface is one call.
		var base: Dictionary = engine_class(script.get_instance_base_type(), true, filter)
		out["inherited_properties"] = base["properties"]
		out["inherited_methods"] = base["methods"]
		out["inherited_signals"] = base["signals"]
	return out


static func _keep(name: String, filter: String) -> bool:
	return filter.is_empty() or name.to_lower().contains(filter)


static func _type_of(p: Dictionary, for_return: bool = false) -> String:
	var type: int = int(p.get("type", TYPE_NIL))
	var cls: String = str(p.get("class_name", ""))
	if type == TYPE_OBJECT:
		return cls if not cls.is_empty() else "Object"
	if type == TYPE_NIL:
		if int(p.get("usage", 0)) & PROPERTY_USAGE_NIL_IS_VARIANT:
			return "Variant"
		return "void" if for_return else "Variant"
	if type == TYPE_INT and int(p.get("hint", 0)) == PROPERTY_HINT_ENUM and not cls.is_empty():
		return cls
	return type_string(type)


static func _properties(raw: Array, filter: String) -> Array:
	var out: Array = []
	for p: Dictionary in raw:
		var usage: int = int(p.get("usage", 0))
		var pname: String = str(p.get("name", ""))
		if pname.is_empty() or usage & STRUCTURAL or not (usage & PROPERTY_USAGE_EDITOR) or not _keep(pname, filter):
			continue
		var entry: Dictionary = {"name": pname, "type": _type_of(p)}
		var hint_string: String = str(p.get("hint_string", ""))
		if not hint_string.is_empty() and int(p.get("hint", 0)) != PROPERTY_HINT_NONE:
			entry["hint"] = hint_string
		out.append(entry)
	return out


static func _methods(raw: Array, filter: String) -> Array:
	var out: Array = []
	for m: Dictionary in raw:
		var mname: String = str(m.get("name", ""))
		if not _keep(mname, filter):
			continue
		var args: Array = []
		var arg_list: Array = m.get("args", [])
		var defaults: Array = m.get("default_args", [])
		for i: int in arg_list.size():
			var a: Dictionary = arg_list[i]
			var entry: Dictionary = {"name": str(a.get("name", "")), "type": _type_of(a)}
			var default_index: int = i - (arg_list.size() - defaults.size())
			if default_index >= 0:
				entry["default"] = Codec.encode(defaults[default_index])
			args.append(entry)
		var flags: int = int(m.get("flags", 0))
		var tags: Array = []
		if flags & METHOD_FLAG_STATIC:
			tags.append("static")
		if flags & METHOD_FLAG_VIRTUAL:
			tags.append("virtual")
		if flags & METHOD_FLAG_CONST:
			tags.append("const")
		if flags & METHOD_FLAG_VARARG:
			tags.append("vararg")
		var entry: Dictionary = {"name": mname, "args": args, "returns": _type_of(m.get("return", {}), true)}
		if not tags.is_empty():
			entry["flags"] = tags
		out.append(entry)
	return out


static func _signals(raw: Array, filter: String) -> Array:
	var out: Array = []
	for s: Dictionary in raw:
		var sname: String = str(s.get("name", ""))
		if not _keep(sname, filter):
			continue
		var args: Array = []
		for a: Dictionary in s.get("args", []):
			args.append({"name": str(a.get("name", "")), "type": _type_of(a)})
		out.append({"name": sname, "args": args})
	return out
