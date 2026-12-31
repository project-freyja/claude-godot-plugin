extends "res://tests/test_case.gd"
## project_paths.gd: the guard every file tool depends on.

const Paths := preload("res://addons/claude_bridge/project_paths.gd")


func test_normalizes_forms() -> void:
	eq(Paths.normalize(""), "res://", "empty is root")
	eq(Paths.normalize("."), "res://", "dot is root")
	eq(Paths.normalize("res://"), "res://", "root stays root")
	eq(Paths.normalize("scripts/main.gd"), "res://scripts/main.gd", "relative")
	eq(Paths.normalize("res://scripts/main.gd"), "res://scripts/main.gd", "already res://")
	eq(Paths.normalize("res://scripts//main.gd"), "res://scripts/main.gd", "double slash")
	eq(Paths.normalize("./scripts/./main.gd"), "res://scripts/main.gd", "dot segments")
	eq(Paths.normalize("  scripts/main.gd  "), "res://scripts/main.gd", "trimmed")
	eq(Paths.normalize("scripts/"), "res://scripts", "trailing slash dropped")


func test_rejects_escapes() -> void:
	eq(Paths.normalize("../x"), "", "parent at start")
	eq(Paths.normalize("a/../b"), "", "parent in middle")
	eq(Paths.normalize("res://../x"), "", "parent after res://")
	eq(Paths.normalize("/etc/hosts"), "", "absolute")
	eq(Paths.normalize("user://x"), "", "user://")
	eq(Paths.normalize("~/x"), "", "home")
	eq(Paths.normalize("http://example.com/x"), "", "other scheme")
	eq(Paths.normalize("\\\\server\\share"), "", "backslash")


func test_uid_resolution() -> void:
	eq(Paths.normalize("uid://c1sandbox0main"), "res://scenes/main.tscn", "known uid")
	eq(Paths.normalize("uid://nope"), "", "invalid uid")


func test_relative_and_sidecars() -> void:
	eq(Paths.relative("res://scripts/main.gd"), "scripts/main.gd", "relative")
	eq(Paths.relative("res://"), "", "root relative")
	ok(Paths.is_sidecar("res://a.gd.uid"), ".uid")
	ok(Paths.is_sidecar("res://a.png.import"), ".import")
	ok(not Paths.is_sidecar("res://a.gd"), ".gd is not a sidecar")


func test_walk() -> void:
	var files: PackedStringArray = Paths.walk("res://scripts")
	ok("res://scripts/main.gd" in files, "finds main.gd")
	ok(not ("res://scripts/main.gd.uid" in files), "hides sidecars by default")
	var with_sidecars: PackedStringArray = Paths.walk("res://scripts", true, true)
	ok("res://scripts/main.gd.uid" in with_sidecars, "include_sidecars lists .uid")
	var all: PackedStringArray = Paths.walk("res://")
	ok("res://scenes/main.tscn" in all, "root walk recurses")
	for f: String in all:
		ok(not f.begins_with("res://.godot/"), "never lists .godot: %s" % f)
	var shallow: PackedStringArray = Paths.walk("res://", false)
	ok("res://project.godot" in shallow, "non-recursive lists root files")
	ok(not ("res://scenes/main.tscn" in shallow), "non-recursive skips subfolders")
	var sorted: PackedStringArray = all.duplicate()
	sorted.sort()
	eq(all, sorted, "sorted")


func test_writable_text() -> void:
	ok(Paths.is_writable_text("res://scripts/a.gd"), ".gd")
	ok(Paths.is_writable_text("res://shaders/a.gdshader"), ".gdshader")
	ok(Paths.is_writable_text("res://data.JSON"), "case-insensitive extension")
	ok(not Paths.is_writable_text("res://scenes/main.tscn"), ".tscn is not")
	ok(not Paths.is_writable_text("res://thing.tres"), ".tres is not")
	ok(not Paths.is_writable_text("res://project.godot"), "project.godot is not")
	ok(not Paths.is_writable_text("res://icon.svg"), ".svg is not")
	ok(not Paths.is_writable_text("res://noext"), "no extension is not")


func test_addon_guard() -> void:
	ok(Paths.is_in_addon("res://addons/claude_bridge/plugin.gd"), "addon file")
	ok(not Paths.is_in_addon("res://addons/other/plugin.gd"), "other addon")
	ok(not Paths.is_in_addon("res://scripts/main.gd"), "project script")
