extends RefCounted
## Base for GDScript tests. A test is a method named test_*. Assertions
## record failures instead of aborting, so one run reports everything.

var failures: PackedStringArray = PackedStringArray()
var checks: int = 0


func ok(condition: bool, message: String) -> void:
	checks += 1
	if not condition:
		failures.append(message)


func eq(actual: Variant, expected: Variant, message: String) -> void:
	checks += 1
	if typeof(actual) != typeof(expected) or actual != expected:
		failures.append("%s: expected %s, got %s" % [message, var_to_str(expected), var_to_str(actual)])


func has_key(dict: Variant, key: String, message: String) -> void:
	ok(dict is Dictionary and (dict as Dictionary).has(key), "%s: missing key %s" % [message, key])
