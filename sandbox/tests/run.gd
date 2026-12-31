extends SceneTree
## Headless test runner. From the repo root:
##   /Applications/Godot.app/Contents/MacOS/Godot --headless --path sandbox --script res://tests/run.gd
## Exits 1 when any test fails. Add new test scripts to TESTS.

const TESTS: Array[String] = [
	"res://tests/test_codec.gd",
	"res://tests/test_project_paths.gd",
	"res://tests/test_property_writer.gd",
	"res://tests/test_game_handler.gd",
	"res://tests/test_input_event_codec.gd",
	"res://tests/test_class_handler.gd",
]

var _done: bool = false


func _process(_delta: float) -> bool:
	if _done:
		return true
	_done = true
	var code: int = _run_all()
	quit(code)
	return true


func _run_all() -> int:
	var passed: int = 0
	var failed: int = 0
	for path: String in TESTS:
		var script: GDScript = load(path)
		if script == null:
			print("FAIL cannot load %s" % path)
			failed += 1
			continue
		var case: RefCounted = script.new()
		for method: Dictionary in script.get_script_method_list():
			var method_name: String = str(method.get("name", ""))
			if not method_name.begins_with("test_"):
				continue
			case.failures.clear()
			case.call(method_name)
			var label: String = "%s.%s" % [path.get_file().get_basename(), method_name]
			if case.failures.is_empty():
				passed += 1
				print("  ok   %s" % label)
			else:
				failed += 1
				print("  FAIL %s" % label)
				for failure: String in case.failures:
					print("       %s" % failure)
	print("%d passed, %d failed" % [passed, failed])
	return 1 if failed > 0 else 0
