import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ensureEditor, sandboxPath, type EditorHandle } from "../helpers/editor.js";
import { asArray, asRecord, callTool, startServer, type Json } from "../helpers/mcp.js";
import { decodePng } from "../helpers/png.js";

const EXPECTED_TOOLS = [
  "godot_ping",
  "godot_project_get_info",
  "godot_project_list_files",
  "godot_scene_list_open",
  "godot_scene_get_tree",
  "godot_scene_open",
  "godot_scene_save",
  "godot_scene_create",
  "godot_scene_instantiate",
  "godot_scene_close",
  "godot_node_get_properties",
  "godot_node_create",
  "godot_node_set_property",
  "godot_node_move",
  "godot_node_delete",
  "godot_node_list_signals",
  "godot_node_connect_signal",
  "godot_node_attach_script",
  "godot_script_read",
  "godot_script_search",
  "godot_script_get_errors",
  "godot_script_write",
  "godot_editor_get_log",
  "godot_editor_undo",
  "godot_editor_redo",
  "godot_editor_select_nodes",
  "godot_run_start",
  "godot_run_stop",
  "godot_run_status",
  "godot_run_get_output",
  "godot_game_get_tree",
  "godot_game_get_node",
  "godot_game_capture_screenshot",
  "godot_game_send_input",
  "godot_game_pause",
  "godot_game_step",
  "godot_game_set_property",
  "godot_game_call_method",
  "godot_project_get_setting",
  "godot_project_list_settings",
  "godot_project_set_setting",
  "godot_input_list_actions",
  "godot_input_set_action",
  "godot_input_remove_action",
  "godot_resource_read",
  "godot_resource_create",
  "godot_resource_set_property",
  "godot_resource_get_import_settings",
  "godot_script_get_class_info",
];

let editor: EditorHandle | null = null;
let client: Client;
let sceneOpen = false;

before(async () => {
  editor = await ensureEditor();
  if (editor === null) return;
  client = await startServer();
  const open = await callTool(client, "godot_scene_list_open");
  sceneOpen = open.body["current"] === "res://scenes/main.tscn";
  if (!sceneOpen) {
    // The suite opens the scene itself; the developer's editor may have another one in front.
    const opened = await callTool(client, "godot_scene_open", { path: "res://scenes/main.tscn" });
    sceneOpen = !opened.isError && opened.body["current"] === "res://scenes/main.tscn";
  }
});

after(async () => {
  await client?.close();
  await editor?.stop();
});

/** Skips the test when no Godot binary is available at all. */
function needsEditor(t: { skip(msg: string): void }): boolean {
  if (editor === null) {
    t.skip("no Godot editor available (set GODOT_BIN)");
    return false;
  }
  return true;
}

/** Skips when the editor is up but main.tscn is not the edited scene. */
function needsScene(t: { skip(msg: string): void }): boolean {
  if (!needsEditor(t)) return false;
  if (!sceneOpen) {
    t.skip("res://scenes/main.tscn is not the edited scene; open it in the editor");
    return false;
  }
  return true;
}

function expectOk(call: { isError: boolean; body: Json }, what: string): Json {
  assert.equal(call.isError, false, `${what} failed: ${JSON.stringify(call.body)}`);
  assert.equal(call.body["ok"], true);
  return call.body;
}

function expectError(call: { isError: boolean; body: Json }, code: string, what: string): Json {
  assert.equal(call.isError, true, `${what} should have failed: ${JSON.stringify(call.body)}`);
  assert.equal(call.body["ok"], false);
  assert.equal(call.body["code"], code, `${what}: ${JSON.stringify(call.body)}`);
  assert.equal(typeof call.body["message"], "string");
  return call.body;
}

describe("server", () => {
  test("exposes exactly the documented tools", async (t) => {
    if (!needsEditor(t)) return;
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((x) => x.name).sort(), [...EXPECTED_TOOLS].sort());
    for (const tool of tools.tools) {
      assert.ok(tool.description && tool.description.length > 40, `${tool.name} needs a real description`);
    }
  });
});

describe("godot_ping", () => {
  test("reports the editor", async (t) => {
    if (!needsEditor(t)) return;
    const body = expectOk(await callTool(client, "godot_ping"), "ping");
    const ed = asRecord(body["editor"], "editor");
    assert.equal(ed["editor"], true);
    assert.match(String(ed["godot_version"]), /^4\./);
    assert.equal(ed["project_name"], "Claude Bridge Sandbox");
    assert.equal(ed["project_path"], sandboxPath + "/");
    assert.ok(typeof ed["uptime_ms"] === "number" && ed["uptime_ms"] >= 0);
  });
});

describe("godot_project_get_info", () => {
  test("describes the sandbox project", async (t) => {
    if (!needsEditor(t)) return;
    const body = expectOk(await callTool(client, "godot_project_get_info"), "get_info");
    assert.equal(body["name"], "Claude Bridge Sandbox");
    assert.equal(body["main_scene"], "res://scenes/main.tscn");
    assert.equal(body["rendering_method"], "forward_plus");
    assert.deepEqual(body["viewport_size"], { width: 960, height: 540 });
    assert.ok(asArray(body["features"], "features").includes("Forward Plus"));
    assert.deepEqual(body["autoloads"], [
      { name: "ClaudeRuntime", path: "res://addons/claude_bridge/runtime/claude_runtime.gd", singleton: true },
    ]);
    assert.deepEqual(body["editor_plugins"], ["res://addons/claude_bridge/plugin.cfg"]);
  });
});

describe("godot_project_list_files", () => {
  test("lists files with editor types and hides sidecars", async (t) => {
    if (!needsEditor(t)) return;
    const body = expectOk(await callTool(client, "godot_project_list_files"), "list_files");
    assert.equal(body["path"], "res://");
    const files = asArray(body["files"], "files").map((f) => asRecord(f, "file"));
    const paths = files.map((f) => String(f["path"]));
    assert.ok(paths.includes("res://scripts/main.gd"));
    assert.ok(paths.includes("res://scenes/main.tscn"));
    assert.ok(paths.includes("res://project.godot"));
    assert.ok(paths.includes("res://addons/claude_bridge/plugin.gd"), "follows the addon symlink");
    assert.ok(!paths.some((p) => p.endsWith(".uid") || p.endsWith(".import")), "no sidecars");
    assert.ok(!paths.some((p) => p.startsWith("res://.godot/")), "no .godot");
    assert.deepEqual(paths, [...paths].sort(), "sorted");
    const byPath = new Map(files.map((f) => [String(f["path"]), f]));
    assert.equal(byPath.get("res://scripts/main.gd")?.["type"], "GDScript");
    assert.equal(byPath.get("res://scenes/main.tscn")?.["type"], "PackedScene");
    assert.equal(byPath.get("res://project.godot")?.["type"], undefined, "no type for non-resources");
    assert.equal(body["total"], files.length);
    assert.equal(body["truncated"], false);
  });

  test("glob, type, recursive, include_sidecars and limit", async (t) => {
    if (!needsEditor(t)) return;
    const scenes = expectOk(await callTool(client, "godot_project_list_files", { glob: "scenes/*" }), "glob");
    assert.deepEqual(scenes["files"], [{ path: "res://scenes/main.tscn", type: "PackedScene" }]);

    const scripts = expectOk(await callTool(client, "godot_project_list_files", { type: "GDScript" }), "type");
    for (const f of asArray(scripts["files"], "files")) assert.equal(asRecord(f, "file")["type"], "GDScript");
    assert.ok(asArray(scripts["files"], "files").length >= 2);

    const shallow = expectOk(await callTool(client, "godot_project_list_files", { recursive: false }), "shallow");
    const shallowPaths = asArray(shallow["files"], "files").map((f) => String(asRecord(f, "f")["path"]));
    assert.ok(shallowPaths.includes("res://project.godot"));
    assert.ok(!shallowPaths.includes("res://scripts/main.gd"));

    const side = expectOk(
      await callTool(client, "godot_project_list_files", { path: "scripts", include_sidecars: true }),
      "sidecars",
    );
    const sidePaths = asArray(side["files"], "files").map((f) => String(asRecord(f, "f")["path"]));
    assert.ok(sidePaths.includes("res://scripts/main.gd.uid"));

    const limited = expectOk(await callTool(client, "godot_project_list_files", { limit: 1 }), "limit");
    assert.equal(asArray(limited["files"], "files").length, 1);
    assert.equal(limited["truncated"], true);
    assert.ok(Number(limited["total"]) > 1);
  });

  test("refuses escapes and missing folders", async (t) => {
    if (!needsEditor(t)) return;
    expectError(await callTool(client, "godot_project_list_files", { path: "../" }), "INVALID_PATH", "escape");
    expectError(await callTool(client, "godot_project_list_files", { path: "/tmp" }), "INVALID_PATH", "absolute");
    expectError(await callTool(client, "godot_project_list_files", { path: "nope" }), "NOT_FOUND", "missing");
  });
});

describe("godot_scene_list_open", () => {
  test("reports open scenes", async (t) => {
    if (!needsScene(t)) return;
    const body = expectOk(await callTool(client, "godot_scene_list_open"), "list_open");
    assert.equal(body["current"], "res://scenes/main.tscn");
    assert.ok(asArray(body["scenes"], "scenes").includes("res://scenes/main.tscn"));
  });
});

describe("godot_scene_get_tree", () => {
  test("returns the sandbox tree with modified properties", async (t) => {
    if (!needsScene(t)) return;
    const body = expectOk(await callTool(client, "godot_scene_get_tree", { include_properties: true }), "tree");
    assert.equal(body["scene_file_path"], "res://scenes/main.tscn");
    const root = asRecord(body["root"], "root");
    assert.equal(root["name"], "Main");
    assert.equal(root["type"], "Node2D");
    assert.equal(root["path"], ".");
    assert.equal(root["script"], "res://scripts/main.gd");
    assert.equal(root["properties"], undefined, "root has nothing modified");
    const children = asArray(root["children"], "children").map((c) => asRecord(c, "child"));
    assert.deepEqual(
      children.map((c) => [c["name"], c["type"], c["path"]]),
      [
        ["Background", "ColorRect", "Background"],
        ["Player", "ColorRect", "Player"],
        ["Label", "Label", "Label"],
      ],
    );
    const player = asRecord(children[1]!["properties"], "player properties");
    assert.deepEqual(Object.keys(player).sort(), ["color", "position", "size"]);
    assert.deepEqual(player["position"], { $type: "Vector2", x: 448, y: 238 });
    assert.deepEqual(player["size"], { $type: "Vector2", x: 64, y: 64 });
    assert.equal(asRecord(player["color"], "color")["html"], "d9a166ff");
    const label = asRecord(children[2]!["properties"], "label properties");
    assert.equal(label["text"], "Sandbox. Arrow keys move the square.");
  });

  test("root and depth narrow the result", async (t) => {
    if (!needsScene(t)) return;
    const body = expectOk(await callTool(client, "godot_scene_get_tree", { root: "Player", depth: 0 }), "subtree");
    assert.deepEqual(body["root"], { name: "Player", type: "ColorRect", path: "Player" });

    const shallow = expectOk(await callTool(client, "godot_scene_get_tree", { depth: 0 }), "depth 0");
    const root = asRecord(shallow["root"], "root");
    assert.equal(root["children"], undefined);
    assert.equal(root["child_count"], 3);

    const plain = expectOk(await callTool(client, "godot_scene_get_tree"), "default");
    for (const c of asArray(asRecord(plain["root"], "root")["children"], "children")) {
      assert.equal(asRecord(c, "child")["properties"], undefined, "no properties unless asked");
    }
  });

  test("unknown root is NOT_FOUND with a hint", async (t) => {
    if (!needsScene(t)) return;
    const body = expectError(await callTool(client, "godot_scene_get_tree", { root: "DoesNotExist" }), "NOT_FOUND", "root");
    assert.match(String(body["hint"]), /relative to the scene root/);
  });
});

describe("godot_node_get_properties", () => {
  test("only_modified matches what the scene file stores", async (t) => {
    if (!needsScene(t)) return;
    const body = expectOk(
      await callTool(client, "godot_node_get_properties", { path: "Player", only_modified: true }),
      "player",
    );
    assert.equal(body["name"], "Player");
    assert.equal(body["type"], "ColorRect");
    assert.equal(body["script"], undefined);
    const props = asArray(body["properties"], "properties").map((p) => asRecord(p, "prop"));
    assert.deepEqual(props.map((p) => p["name"]).sort(), ["color", "position", "size"]);
    for (const p of props) {
      assert.equal(p["modified"], true);
      assert.equal(p["source"], "class");
      assert.ok("default" in p, `${String(p["name"])} should carry its default`);
    }
    const color = props.find((p) => p["name"] === "color")!;
    assert.equal(color["type"], "Color");
    assert.equal(color["category"], "ColorRect");
    assert.deepEqual(color["default"], { $type: "Color", r: 1, g: 1, b: 1, a: 1, html: "ffffffff" });
  });

  test("full listing has types, hints, categories and script variables", async (t) => {
    if (!needsScene(t)) return;
    const body = expectOk(await callTool(client, "godot_node_get_properties", { path: "." }), "root");
    assert.equal(body["script"], "res://scripts/main.gd");
    const props = asArray(body["properties"], "properties").map((p) => asRecord(p, "prop"));
    const byName = new Map(props.map((p) => [String(p["name"]), p]));

    const speed = byName.get("speed_scale");
    assert.ok(speed, "exported script variable listed");
    assert.equal(speed["source"], "script");
    assert.equal(speed["category"], "main.gd");
    assert.equal(speed["type"], "float");
    assert.equal(speed["value"], 1);
    assert.equal(speed["modified"], false);
    assert.equal(speed["default"], undefined, "default only when modified");

    const material = byName.get("material");
    assert.ok(material);
    assert.equal(material["type"], "Resource");
    assert.equal(material["hint"], "resource_type");
    assert.match(String(material["hint_string"]), /ShaderMaterial/);
    assert.equal(material["value"], null);

    const z = byName.get("z_index");
    assert.ok(z);
    assert.equal(z["hint"], "range");
    assert.equal(z["category"], "CanvasItem");

    for (const skipped of ["name", "owner", "script", "process_mode"]) {
      assert.ok(!byName.has(skipped), `${skipped} is bookkeeping, not listed`);
    }
    const modified = props.filter((p) => p["modified"] === true);
    assert.deepEqual(modified, [], "sandbox root has no modified properties");
  });

  test("bad path is NOT_FOUND", async (t) => {
    if (!needsScene(t)) return;
    expectError(await callTool(client, "godot_node_get_properties", { path: "Nope/Deeper" }), "NOT_FOUND", "path");
  });
});

describe("node mutations", () => {
  // Every test leaves the scene as it found it by undoing its own actions; after() sweeps
  // up leftovers from a failed run so the developer's editor is not left dirty.
  async function treeText(): Promise<string> {
    const call = await callTool(client, "godot_scene_get_tree", { include_properties: true });
    return JSON.stringify(call.body);
  }

  after(async () => {
    if (!client) return;
    for (const leftover of ["ClaudeTest", "ClaudeTest2", "Player/ClaudeTest"]) {
      const probe = await callTool(client, "godot_scene_get_tree", { root: leftover, depth: 0 });
      if (!probe.isError) await callTool(client, "godot_node_delete", { path: leftover, confirm: true });
    }
  });

  test("create, set_property, move and delete are undone back to the saved tree", async (t) => {
    if (!needsScene(t)) return;
    expectOk(await callTool(client, "godot_scene_save", {}), "start clean");
    const before = await treeText();

    const created = expectOk(
      await callTool(client, "godot_node_create", {
        type: "Sprite2D",
        name: "ClaudeTest",
        properties: { position: [100, 50], modulate: "ff0000" },
      }),
      "create",
    );
    assert.equal(created["path"], "ClaudeTest");
    assert.equal(created["type"], "Sprite2D");
    assert.equal(created["parent"], ".");
    assert.equal(created["renamed"], false);
    assert.deepEqual(created["properties_set"], ["position", "modulate"]);

    const child = expectOk(
      await callTool(client, "godot_node_create", { type: "Label", parent: "ClaudeTest", properties: { text: "hi" } }),
      "create child",
    );
    assert.equal(child["path"], "ClaudeTest/Label");

    const props = expectOk(await callTool(client, "godot_node_get_properties", { path: "ClaudeTest", only_modified: true }), "props");
    const byName = new Map(asArray(props["properties"], "props").map((p) => [asRecord(p, "p")["name"], asRecord(p, "p")["value"]]));
    assert.deepEqual(byName.get("position"), { $type: "Vector2", x: 100, y: 50 });
    assert.equal(asRecord(byName.get("modulate"), "modulate")["html"], "ff0000ff");

    const set = expectOk(
      await callTool(client, "godot_node_set_property", {
        path: "ClaudeTest",
        properties: { position: { $type: "Vector2", x: 1.5, y: 2 }, z_index: 3, visible: false },
      }),
      "set",
    );
    assert.deepEqual(set["set"], { position: { $type: "Vector2", x: 1.5, y: 2 }, z_index: 3, visible: false });
    assert.deepEqual(asRecord(set["previous"], "previous")["position"], { $type: "Vector2", x: 100, y: 50 });

    const renamed = expectOk(await callTool(client, "godot_node_set_property", { path: "ClaudeTest/Label", properties: { name: "Renamed" } }), "rename");
    assert.equal(renamed["path"], "ClaudeTest/Renamed");

    const moved = expectOk(await callTool(client, "godot_node_move", { path: "ClaudeTest", new_parent: "Player" }), "reparent");
    assert.equal(moved["path"], "Player/ClaudeTest");
    assert.equal(moved["previous_path"], "ClaudeTest");
    const back = expectOk(await callTool(client, "godot_node_move", { path: "Player/ClaudeTest", new_parent: ".", index: 0 }), "move back");
    assert.equal(back["path"], "ClaudeTest");
    assert.equal(back["index"], 0);
    const reordered = expectOk(await callTool(client, "godot_node_move", { path: "ClaudeTest", index: 2 }), "reorder");
    assert.equal(reordered["index"], 2);
    assert.equal(reordered["previous_index"], 0);

    const deleted = expectOk(await callTool(client, "godot_node_delete", { path: "ClaudeTest", confirm: true }), "delete");
    assert.equal(deleted["deleted"], true);
    assert.equal(deleted["descendants"], 1);
    expectError(await callTool(client, "godot_scene_get_tree", { root: "ClaudeTest" }), "NOT_FOUND", "gone");

    const undo = expectOk(await callTool(client, "godot_editor_undo", { steps: 8 }), "undo all");
    assert.equal(undo["performed"], 8);
    const names = asArray(undo["actions"], "actions").map((a) => asRecord(a, "a"));
    assert.ok(names.every((a) => a["history"] === "scene"), "node edits live in the scene history");
    assert.deepEqual(
      names.map((a) => a["action"]),
      [
        "Claude: delete ClaudeTest",
        "Claude: move ClaudeTest",
        "Claude: move ClaudeTest",
        "Claude: move ClaudeTest",
        "Claude: set name on Label",
        "Claude: set 3 properties on ClaudeTest",
        "Claude: create Label",
        "Claude: create ClaudeTest",
      ],
    );
    assert.equal(await treeText(), before, "undo restores the tree exactly");
    assert.deepEqual(undo["unsaved_scenes"], [], "undoing back to the saved version marks the scene clean");

    const redo = expectOk(await callTool(client, "godot_editor_redo", { steps: 8 }), "redo all");
    assert.equal(redo["performed"], 8);
    expectError(await callTool(client, "godot_scene_get_tree", { root: "ClaudeTest" }), "NOT_FOUND", "deleted again after redo");
    const undoAgain = expectOk(await callTool(client, "godot_editor_undo", { steps: 8 }), "undo again");
    assert.equal(undoAgain["performed"], 8);
    assert.equal(await treeText(), before);
  });

  test("create picks a unique name and reports it", async (t) => {
    if (!needsScene(t)) return;
    const body = expectOk(await callTool(client, "godot_node_create", { type: "Node2D", name: "Player" }), "dup name");
    assert.equal(body["renamed"], true);
    assert.notEqual(body["name"], "Player");
    assert.equal(body["path"], body["name"]);
    expectOk(await callTool(client, "godot_editor_undo", {}), "undo");
    expectError(await callTool(client, "godot_scene_get_tree", { root: String(body["name"]) }), "NOT_FOUND", "undone");
  });

  test("bad input changes nothing", async (t) => {
    if (!needsScene(t)) return;
    const before = await treeText();
    const unknown = expectError(await callTool(client, "godot_node_create", { type: "Nope" }), "GODOT_ERROR", "class");
    assert.match(String(unknown["message"]), /Unknown node class/);
    expectError(await callTool(client, "godot_node_create", { type: "Texture2D" }), "GODOT_ERROR", "not a node");
    expectError(await callTool(client, "godot_node_create", { type: "Node2D", parent: "Missing" }), "NOT_FOUND", "parent");
    const badProp = expectError(
      await callTool(client, "godot_node_create", { type: "Sprite2D", name: "ClaudeTest2", properties: { position: "nope" } }),
      "GODOT_ERROR",
      "bad property on create",
    );
    assert.match(String(badProp["message"]), /expects Vector2, got String/);
    expectError(await callTool(client, "godot_scene_get_tree", { root: "ClaudeTest2" }), "NOT_FOUND", "not created");

    const wrongType = expectError(
      await callTool(client, "godot_node_set_property", { path: "Player", properties: { color: "ff0000", offset_left: "x" } }),
      "GODOT_ERROR",
      "all-or-nothing",
    );
    assert.match(String(wrongType["message"]), /offset_left/);
    const script = expectError(await callTool(client, "godot_node_set_property", { path: "Player", properties: { script: null } }), "GODOT_ERROR", "script");
    assert.match(String(script["hint"]), /attach_script/);
    expectError(await callTool(client, "godot_node_set_property", { path: "Player", properties: { nonexistent: 1 } }), "GODOT_ERROR", "unknown");
    expectError(await callTool(client, "godot_node_set_property", { path: "Player", properties: {} }), "GODOT_ERROR", "empty");
    expectError(await callTool(client, "godot_node_set_property", { path: "Missing", properties: { visible: false } }), "NOT_FOUND", "missing node");

    expectError(await callTool(client, "godot_node_move", { path: ".", index: 0 }), "GODOT_ERROR", "root");
    expectError(await callTool(client, "godot_node_move", { path: "Player", new_parent: "Player" }), "GODOT_ERROR", "under itself");
    expectError(await callTool(client, "godot_node_move", { path: "Player" }), "GODOT_ERROR", "nothing to do");

    const noConfirm = expectError(await callTool(client, "godot_node_delete", { path: "Player" }), "DESTRUCTIVE_CONFIRM", "confirm");
    assert.match(String(noConfirm["hint"]), /confirm: true/);
    expectError(await callTool(client, "godot_node_delete", { path: ".", confirm: true }), "GODOT_ERROR", "root");
    expectError(await callTool(client, "godot_node_delete", { path: "Missing", confirm: true }), "NOT_FOUND", "missing");

    assert.equal(await treeText(), before, "no failed call changed the tree");
  });
});

describe("signals and scripts", () => {
  const scriptRes = "res://scripts/_claude_attach_test.gd";
  const scriptAbs = path.join(sandboxPath, "scripts", "_claude_attach_test.gd");

  async function treeText(): Promise<string> {
    const call = await callTool(client, "godot_scene_get_tree", { include_properties: true });
    return JSON.stringify(call.body);
  }

  after(async () => {
    if (client) {
      const probe = await callTool(client, "godot_scene_get_tree", { root: "ClaudeSig", depth: 0 });
      if (!probe.isError) await callTool(client, "godot_node_delete", { path: "ClaudeSig", confirm: true });
    }
    await rm(scriptAbs, { force: true });
    await rm(scriptAbs + ".uid", { force: true });
  });

  test("list_signals describes signals with their declaring class and no connections", async (t) => {
    if (!needsScene(t)) return;
    const body = expectOk(await callTool(client, "godot_node_list_signals", { path: "Player" }), "signals");
    assert.equal(body["type"], "ColorRect");
    const signals = asArray(body["signals"], "signals").map((s) => asRecord(s, "s"));
    const guiInput = signals.find((s) => s["name"] === "gui_input");
    assert.deepEqual(guiInput, { name: "gui_input", args: [{ name: "event", type: "InputEvent" }], declared_in: "Control" });
    assert.ok(signals.some((s) => s["name"] === "ready" && s["declared_in"] === "Node"), "ready comes from Node");
    assert.deepEqual(body["connections"], []);
    assert.deepEqual(body["incoming"], []);
    expectError(await callTool(client, "godot_node_list_signals", { path: "Missing" }), "NOT_FOUND", "missing");
  });

  test("attach new script, connect with a created stub, then undo everything", async (t) => {
    if (!needsScene(t)) return;
    expectOk(await callTool(client, "godot_scene_save", {}), "start clean");
    const before = await treeText();
    expectOk(await callTool(client, "godot_node_create", { type: "Node2D", name: "ClaudeSig" }), "create");

    const attached = expectOk(await callTool(client, "godot_node_attach_script", { path: "ClaudeSig", script: "scripts/_claude_attach_test.gd" }), "attach new");
    assert.equal(attached["created"], true);
    assert.equal(attached["script"], scriptRes);
    assert.equal(attached["previous_script"], null);
    assert.equal(attached["text"], undefined, "the text is not echoed back");
    assert.equal(asRecord(attached["diagnostics"], "d")["error_count"], 0);
    assert.equal(await readFile(scriptAbs, "utf8"), "extends Node2D\n\n\nfunc _ready() -> void:\n\tpass\n");
    const tree = expectOk(await callTool(client, "godot_scene_get_tree", { root: "ClaudeSig", depth: 0 }), "tree");
    assert.equal(asRecord(tree["root"], "root")["script"], scriptRes);

    const missing = expectError(
      await callTool(client, "godot_node_connect_signal", { path: "Player", signal: "visibility_changed", target: "ClaudeSig" }),
      "GODOT_ERROR",
      "no method",
    );
    assert.match(String(missing["hint"]), /create_method/);

    const connected = expectOk(
      await callTool(client, "godot_node_connect_signal", { path: "Player", signal: "visibility_changed", target: "ClaudeSig", create_method: true }),
      "connect",
    );
    assert.equal(connected["method"], "_on_player_visibility_changed");
    assert.equal(connected["method_created"], true);
    assert.equal(asRecord(connected["diagnostics"], "d")["error_count"], 0);

    const bound = expectOk(
      await callTool(client, "godot_node_connect_signal", {
        path: "Player",
        signal: "gui_input",
        target: "ClaudeSig",
        method: "_on_input",
        binds: [7, "x"],
        deferred: true,
        create_method: true,
      }),
      "connect with binds",
    );
    assert.deepEqual(bound["binds"], [7, "x"]);
    assert.equal(bound["deferred"], true);
    const text = await readFile(scriptAbs, "utf8");
    assert.ok(text.includes("func _on_player_visibility_changed() -> void:\n\tpass"), text);
    assert.ok(text.includes("func _on_input(event: InputEvent, bind_0: int, bind_1: String) -> void:"), text);

    expectError(
      await callTool(client, "godot_node_connect_signal", { path: "Player", signal: "visibility_changed", target: "ClaudeSig" }),
      "GODOT_ERROR",
      "already connected",
    );
    expectError(await callTool(client, "godot_node_connect_signal", { path: "Player", signal: "nope", target: "ClaudeSig" }), "NOT_FOUND", "no signal");

    const listed = expectOk(await callTool(client, "godot_node_list_signals", { path: "Player" }), "list");
    const conns = asArray(listed["connections"], "c").map((c) => asRecord(c, "c"));
    assert.deepEqual(
      conns.map((c) => [c["signal"], c["target"], c["method"], c["persistent"], c["deferred"]]),
      [["visibility_changed", "ClaudeSig", "_on_player_visibility_changed", true, false], ["gui_input", "ClaudeSig", "_on_input", true, true]],
    );
    const incoming = expectOk(await callTool(client, "godot_node_list_signals", { path: "ClaudeSig" }), "incoming");
    assert.equal(asArray(incoming["incoming"], "in").length, 2);

    const existing = expectOk(await callTool(client, "godot_node_attach_script", { path: "ClaudeSig", script: "scripts/main.gd" }), "attach existing");
    assert.equal(existing["created"], false);
    assert.equal(existing["changed"], true);
    assert.equal(existing["previous_script"], scriptRes);
    const same = expectOk(await callTool(client, "godot_node_attach_script", { path: "ClaudeSig", script: "scripts/main.gd" }), "same again");
    assert.equal(same["changed"], false);
    const detached = expectOk(await callTool(client, "godot_node_attach_script", { path: "ClaudeSig", detach: true }), "detach");
    assert.equal(detached["detached"], true);
    expectError(await callTool(client, "godot_node_attach_script", { path: "ClaudeSig", detach: true }), "GODOT_ERROR", "nothing to detach");
    expectError(await callTool(client, "godot_node_attach_script", { path: "ClaudeSig", script: "scenes/main.tscn" }), "INVALID_PATH", "not gd");
    expectError(await callTool(client, "godot_node_attach_script", { path: "ClaudeSig" }), "INVALID_PATH", "no script given");

    const undo = expectOk(await callTool(client, "godot_editor_undo", { steps: 6 }), "undo");
    assert.deepEqual(
      asArray(undo["actions"], "a").map((a) => asRecord(a, "a")["action"]),
      [
        "Claude: detach script from ClaudeSig",
        "Claude: attach main.gd to ClaudeSig",
        "Claude: connect gui_input to _on_input",
        "Claude: connect visibility_changed to _on_player_visibility_changed",
        "Claude: attach new _claude_attach_test.gd to ClaudeSig",
        "Claude: create ClaudeSig",
      ],
    );
    assert.equal(await treeText(), before, "tree restored");
    assert.equal(await readFile(scriptAbs, "utf8").then(() => true, () => false), false, "the created script is gone");
    assert.deepEqual(undo["unsaved_scenes"], []);

    expectOk(await callTool(client, "godot_editor_redo", { steps: 6 }), "redo");
    const redone = await readFile(scriptAbs, "utf8");
    assert.ok(redone.includes("_on_input"), "redo recreates the script with both stubs");
    expectOk(await callTool(client, "godot_editor_undo", { steps: 6 }), "undo again");
    assert.equal(await treeText(), before);
  });
});

describe("phase 2 exit test: build a scene from scratch and undo every step", () => {
  // The Phase 2 "done when" from docs/PROJECT_PLAN.md: Claude builds a new scene from a
  // description, attaches a script, and the user can Ctrl+Z each step.
  const sceneRes = "res://scenes/_claude_exit_test.tscn";
  const sceneAbs = path.join(sandboxPath, "scenes", "_claude_exit_test.tscn");
  const scriptRes = "res://scripts/_claude_exit_test.gd";
  const scriptAbs = path.join(sandboxPath, "scripts", "_claude_exit_test.gd");

  after(async () => {
    if (client) {
      const open = await callTool(client, "godot_scene_list_open");
      if (asArray(open.body["scenes"] ?? [], "scenes").includes(sceneRes)) {
        await callTool(client, "godot_scene_close", { path: sceneRes, discard_changes: true });
      }
      await callTool(client, "godot_scene_open", { path: "res://scenes/main.tscn" });
    }
    for (const f of [sceneAbs, scriptAbs, scriptAbs + ".uid"]) await rm(f, { force: true });
  });

  test("create, build, attach, connect, select, save, undo all, close", async (t) => {
    if (!needsEditor(t)) return;
    const created = expectOk(
      await callTool(client, "godot_scene_create", { path: "scenes/_claude_exit_test.tscn", root_type: "Node2D", root_name: "Arena" }),
      "create scene",
    );
    assert.equal(created["path"], sceneRes);
    assert.deepEqual(created["root"], { name: "Arena", type: "Node2D" });
    assert.equal(created["opened"], true);
    assert.equal(created["current"], sceneRes);
    const sceneText = await readFile(sceneAbs, "utf8");
    assert.match(sceneText, /\[node name="Arena" type="Node2D"/, sceneText);
    expectError(await callTool(client, "godot_scene_create", { path: "scenes/_claude_exit_test.tscn" }), "GODOT_ERROR", "exists");
    expectError(await callTool(client, "godot_scene_create", { path: "scenes/x.gd" }), "INVALID_PATH", "not a scene");
    expectError(await callTool(client, "godot_scene_create", { path: "scenes/_x.tscn", root_type: "Nope" }), "GODOT_ERROR", "class");

    const empty = JSON.stringify((await callTool(client, "godot_scene_get_tree", { include_properties: true })).body);

    // "An arena with a background, a player sprite at the center and a label; the main
    // sandbox scene embedded as a sub-scene; a script on the root that reacts to the label."
    expectOk(await callTool(client, "godot_node_create", { type: "ColorRect", name: "Background", properties: { color: "202830", size: [960, 540] } }), "bg");
    expectOk(await callTool(client, "godot_node_create", { type: "Sprite2D", name: "Player", properties: { position: [480, 270] } }), "player");
    expectOk(await callTool(client, "godot_node_create", { type: "Label", name: "Score", properties: { text: "0" } }), "label");
    const inst = expectOk(
      await callTool(client, "godot_scene_instantiate", { scene: "scenes/main.tscn", name: "Embedded", properties: { position: [10, 20] } }),
      "instantiate",
    );
    assert.equal(inst["path"], "Embedded");
    assert.equal(inst["instance"], "res://scenes/main.tscn");
    assert.equal(inst["type"], "Node2D");
    assert.equal(inst["children"], 3);
    const tree = expectOk(await callTool(client, "godot_scene_get_tree", { root: "Embedded", depth: 1 }), "instance tree");
    const root = asRecord(tree["root"], "root");
    assert.equal(root["instance"], "res://scenes/main.tscn");
    assert.equal(root["instanced_children"], 3, "nodes inside an instance are counted, not listed");
    expectError(await callTool(client, "godot_scene_instantiate", { scene: "scenes/_claude_exit_test.tscn" }), "GODOT_ERROR", "cyclic");
    expectError(await callTool(client, "godot_scene_instantiate", { scene: "scenes/missing.tscn" }), "NOT_FOUND", "missing");
    expectError(await callTool(client, "godot_scene_instantiate", { scene: "scripts/main.gd" }), "INVALID_PATH", "not a scene");

    const attached = expectOk(await callTool(client, "godot_node_attach_script", { path: ".", script: "scripts/_claude_exit_test.gd" }), "attach");
    assert.equal(attached["created"], true);
    const connected = expectOk(
      await callTool(client, "godot_node_connect_signal", { path: "Score", signal: "resized", target: ".", create_method: true }),
      "connect",
    );
    assert.equal(connected["method"], "_on_score_resized");
    assert.equal(asRecord(connected["diagnostics"], "d")["error_count"], 0);

    const selected = expectOk(await callTool(client, "godot_editor_select_nodes", { paths: ["Player", "Score", "Nope"] }), "select");
    assert.deepEqual(selected["selected"], ["Player", "Score"]);
    assert.deepEqual(selected["missing"], ["Nope"]);
    const read = expectOk(await callTool(client, "godot_editor_select_nodes", {}), "read selection");
    assert.deepEqual(read["selected"], ["Player", "Score"]);
    const cleared = expectOk(await callTool(client, "godot_editor_select_nodes", { paths: [] }), "clear");
    assert.deepEqual(cleared["selected"], []);

    const saved = expectOk(await callTool(client, "godot_scene_save", {}), "save");
    assert.equal(saved["path"], sceneRes);
    assert.equal(saved["was_unsaved"], true);
    const onDisk = await readFile(sceneAbs, "utf8");
    assert.ok(onDisk.includes('instance=ExtResource('), "the embedded scene is stored as an instance");
    assert.ok(onDisk.includes('[connection signal="resized" from="Score" to="." method="_on_score_resized"]'), onDisk);
    assert.ok(onDisk.includes("_claude_exit_test.gd"), "the script is referenced");

    // The user presses Ctrl+Z six times: connect, attach, instance, label, player, background.
    // Exactly six: earlier tests leave their own file writes in the global history, and the
    // scene's creation is a file, not a step, so a seventh undo would reach past this scene.
    const undo = expectOk(await callTool(client, "godot_editor_undo", { steps: 6 }), "undo all");
    assert.equal(undo["performed"], 6, JSON.stringify(undo["actions"]));
    assert.deepEqual(
      asArray(undo["actions"], "a").map((a) => asRecord(a, "a")["action"]),
      [
        "Claude: connect resized to _on_score_resized",
        "Claude: attach new _claude_exit_test.gd to Arena",
        "Claude: instance main.tscn",
        "Claude: create Score",
        "Claude: create Player",
        "Claude: create Background",
      ],
    );
    assert.ok(asArray(undo["actions"], "a").every((a) => asRecord(a, "a")["history"] === "scene"), "all six are scene steps");
    assert.equal(JSON.stringify((await callTool(client, "godot_scene_get_tree", { include_properties: true })).body), empty, "back to the bare root");
    assert.equal(await readFile(scriptAbs, "utf8").then(() => true, () => false), false, "the script file is gone again");
    assert.deepEqual(undo["unsaved_scenes"], [sceneRes], "undone past the save, so the scene is dirty");

    const refused = expectError(await callTool(client, "godot_scene_close", {}), "GODOT_ERROR", "unsaved close");
    assert.match(String(refused["hint"]), /godot_scene_save/);
    expectOk(await callTool(client, "godot_scene_save", {}), "save the bare scene");
    const closed = expectOk(await callTool(client, "godot_scene_close", {}), "close");
    assert.equal(closed["path"], sceneRes);
    assert.equal(closed["closed"], true);
    assert.equal(closed["discarded"], false);
    assert.ok(!asArray(closed["scenes"], "scenes").includes(sceneRes), "the tab is gone");
    expectError(await callTool(client, "godot_scene_close", { path: sceneRes }), "NOT_FOUND", "already closed");
  });
});

describe("run tools", () => {
  const sceneRes = "res://scenes/_claude_crash_test.tscn";
  const sceneAbs = path.join(sandboxPath, "scenes", "_claude_crash_test.tscn");
  const scriptAbs = path.join(sandboxPath, "scripts", "_claude_crash_test.gd");

  /** Polls godot_run_get_output until `done` accepts the body, or the game exits, or 15 s pass. */
  async function waitForOutput(done: (body: Json) => boolean): Promise<Json> {
    const deadline = Date.now() + 15_000;
    let body: Json = {};
    while (Date.now() < deadline) {
      body = expectOk(await callTool(client, "godot_run_get_output", { count: 200 }), "output");
      if (done(body) || body["running"] === false) return body;
      await new Promise((r) => setTimeout(r, 200));
    }
    return body;
  }

  after(async () => {
    if (client) {
      const status = await callTool(client, "godot_run_status");
      if (status.body["running"] === true) await callTool(client, "godot_run_stop", {});
      const open = await callTool(client, "godot_scene_list_open");
      if (asArray(open.body["scenes"] ?? [], "scenes").includes(sceneRes)) {
        await callTool(client, "godot_scene_close", { path: sceneRes, discard_changes: true });
      }
      await callTool(client, "godot_scene_open", { path: "res://scenes/main.tscn" });
    }
    for (const f of [sceneAbs, scriptAbs, scriptAbs + ".uid"]) await rm(f, { force: true });
  });

  test("status and stop with nothing running", async (t) => {
    if (!needsEditor(t)) return;
    const status = expectOk(await callTool(client, "godot_run_status"), "status");
    assert.equal(status["running"], false);
    expectError(await callTool(client, "godot_run_stop", {}), "NOT_FOUND", "nothing to stop");
  });

  test("start the main scene headless, read its output, follow with a cursor, stop", async (t) => {
    if (!needsEditor(t)) return;
    const started = expectOk(await callTool(client, "godot_run_start", { headless: true }), "start");
    assert.equal(started["running"], true, JSON.stringify(started));
    assert.equal(typeof started["pid"], "number");
    assert.equal(started["scene"], null);
    const command = asArray(started["command"], "command");
    assert.ok(command.includes("--headless"), "headless flag passed");
    assert.equal(command[command.length - 1], "--claude-bridge-port=6505");

    expectError(await callTool(client, "godot_run_start", { headless: true }), "GODOT_ERROR", "second start");

    const out = await waitForOutput((b) => asArray(b["lines"], "lines").some((l) => asRecord(l, "l")["text"] === "sandbox: ready"));
    const texts = asArray(out["lines"], "lines").map((l) => asRecord(l, "l"));
    assert.ok(texts.some((l) => l["text"] === "sandbox: ready" && l["stream"] === "stdout"), JSON.stringify(out));
    assert.deepEqual(out["errors"], []);
    assert.equal(out["running"], true);

    const next = Number(out["next"]);
    const follow = expectOk(await callTool(client, "godot_run_get_output", { after: next }), "follow");
    assert.deepEqual(follow["lines"], []);
    assert.equal(follow["next"], next);
    assert.equal(follow["more"], false);

    const status = expectOk(await callTool(client, "godot_run_status"), "status");
    assert.equal(status["running"], true);
    assert.equal(status["pid"], started["pid"]);
    assert.equal(typeof status["uptime_ms"], "number");

    const stopped = expectOk(await callTool(client, "godot_run_stop", {}), "stop");
    assert.equal(stopped["stopped"], true);
    assert.equal(stopped["signal"], "SIGTERM");
    const afterStop = expectOk(await callTool(client, "godot_run_status"), "status after");
    assert.equal(afterStop["running"], false);
    assert.equal(afterStop["signal"], "SIGTERM");
    assert.equal(afterStop["uptime_ms"], null);
    assert.equal(Number(afterStop["lines_total"]) >= 3, true);
  });

  test("a runtime error in a scene built through the tools comes back parsed", async (t) => {
    if (!needsEditor(t)) return;
    expectOk(await callTool(client, "godot_scene_create", { path: "scenes/_claude_crash_test.tscn", root_type: "Node2D", root_name: "Crash" }), "create");
    const text = 'extends Node2D\n\n\nfunc _ready() -> void:\n\tprint("crash: about to fail")\n\tvar n: Node = get_node_or_null("Nope")\n\tn.get_name()\n';
    const attached = expectOk(await callTool(client, "godot_node_attach_script", { path: ".", script: "scripts/_claude_crash_test.gd", text }), "attach");
    assert.equal(asRecord(attached["diagnostics"], "d")["error_count"], 0, "the crash is a runtime error, not a parse error");
    expectOk(await callTool(client, "godot_scene_save", {}), "save");

    const started = expectOk(await callTool(client, "godot_run_start", { scene: "scenes/_claude_crash_test.tscn", headless: true }), "start");
    assert.equal(started["scene"], sceneRes);
    // One waiting call instead of polling: returns as soon as an error block is complete.
    const out = expectOk(await callTool(client, "godot_run_get_output", { count: 200, wait_ms: 15_000, wait_for: "error" }), "wait for error");
    assert.equal(out["timed_out"], false, JSON.stringify(out));
    assert.equal(typeof out["waited_ms"], "number");
    const errors = asArray(out["errors"], "errors").map((e) => asRecord(e, "e"));
    assert.equal(errors.length, 1, JSON.stringify(out));
    const error = errors[0]!;
    assert.equal(error["kind"], "script_error");
    assert.match(String(error["message"]), /get_name/);
    assert.deepEqual(error["at"], { func: "_ready", file: "res://scripts/_claude_crash_test.gd", line: 7 });
    assert.ok(asArray(error["detail"], "detail").some((d) => String(d).includes("_ready (res://scripts/_claude_crash_test.gd:7)")), "backtrace kept");
    const printed = asArray(out["lines"], "lines").map((l) => asRecord(l, "l"));
    assert.ok(printed.some((l) => l["text"] === "crash: about to fail"), "print before the error is there");

    const stderrOnly = expectOk(await callTool(client, "godot_run_get_output", { stream: "stderr" }), "stderr only");
    assert.ok(asArray(stderrOnly["lines"], "lines").every((l) => asRecord(l, "l")["stream"] === "stderr"), "filtered");

    // Waiting for more output from a game that prints nothing more times out, with the cursor kept.
    const quiet = expectOk(await callTool(client, "godot_run_get_output", { after: Number(out["next"]), wait_ms: 700 }), "quiet wait");
    assert.equal(quiet["timed_out"], true);
    assert.deepEqual(quiet["lines"], []);
    assert.ok(Number(quiet["waited_ms"]) >= 650, `waited ${String(quiet["waited_ms"])} ms`);

    const stopping = callTool(client, "godot_run_get_output", { after: Number(out["next"]), wait_ms: 10_000, wait_for: "exit" });
    await new Promise((r) => setTimeout(r, 300));
    const stopped = expectOk(await callTool(client, "godot_run_stop", {}), "stop");
    assert.equal(stopped["errors_total"], 1);
    const exited = expectOk(await stopping, "wait for exit");
    assert.equal(exited["running"], false, "the waiting call returned once the game exited");
    assert.equal(exited["timed_out"], false);
    expectOk(await callTool(client, "godot_scene_close", {}), "close the crash scene");
  });

  test("start refuses bad scene paths", async (t) => {
    if (!needsEditor(t)) return;
    expectError(await callTool(client, "godot_run_start", { scene: "scenes/missing.tscn" }), "NOT_FOUND", "missing");
    expectError(await callTool(client, "godot_run_start", { scene: "scripts/main.gd" }), "INVALID_PATH", "not a scene");
    expectError(await callTool(client, "godot_run_start", { scene: "../project.godot" }), "INVALID_PATH", "outside");
    assert.equal(expectOk(await callTool(client, "godot_run_status"), "status")["running"], false);
  });
});

describe("game tools", () => {
  after(async () => {
    if (client) {
      const status = await callTool(client, "godot_run_status");
      if (status.body["running"] === true) await callTool(client, "godot_run_stop", {});
    }
  });

  test("the live tree and node properties come from the running game, and go away with it", async (t) => {
    if (!needsEditor(t)) return;
    expectError(await callTool(client, "godot_game_get_tree", {}), "RUNTIME_DISCONNECTED", "no game yet");

    const started = expectOk(await callTool(client, "godot_run_start", { headless: true }), "start");
    assert.equal(started["running"], true, JSON.stringify(started));
    assert.equal(started["runtime_connected"], true, "the autoload connected before start returned");
    assert.equal(expectOk(await callTool(client, "godot_run_status"), "status")["runtime_connected"], true);

    const tree = expectOk(await callTool(client, "godot_game_get_tree", {}), "tree");
    assert.equal(tree["scene_file_path"], "res://scenes/main.tscn");
    assert.equal(typeof tree["frame"], "number");
    const root = asRecord(tree["root"], "root");
    assert.equal(root["name"], "Main");
    assert.equal(root["script"], "res://scripts/main.gd");
    assert.deepEqual(
      asArray(root["children"], "children").map((c) => asRecord(c, "c")["name"]),
      ["Background", "Player", "Label"],
    );

    const player = expectOk(await callTool(client, "godot_game_get_tree", { root: "Player", depth: 0, include_properties: true }), "player");
    const props = asRecord(asRecord(player["root"], "root")["properties"], "properties");
    assert.deepEqual(props["size"], { $type: "Vector2", x: 64, y: 64 });

    const absolute = expectOk(await callTool(client, "godot_game_get_tree", { root: "/root", depth: 1 }), "absolute");
    const top = asArray(asRecord(absolute["root"], "root")["children"], "children").map((c) => asRecord(c, "c"));
    assert.ok(top.some((c) => c["name"] === "ClaudeRuntime" && c["path"] === "/root/ClaudeRuntime"), "the autoload is in the live tree");
    assert.ok(top.some((c) => c["name"] === "Main" && c["child_count"] === 3), "the scene is counted at depth 1");

    const label = expectOk(await callTool(client, "godot_game_get_node", { path: "Label", only_modified: true }), "label");
    assert.equal(label["type"], "Label");
    const modified = asArray(label["properties"], "properties").map((p) => asRecord(p, "p"));
    assert.ok(modified.length > 0, "the label has modified properties");
    assert.ok(modified.every((p) => p["modified"] === true), "only modified ones");
    assert.ok(modified.some((p) => p["name"] === "text"), "its text is set in the scene");

    expectError(await callTool(client, "godot_game_get_tree", { root: "Nope" }), "NOT_FOUND", "bad root");
    expectError(await callTool(client, "godot_game_get_node", { path: "Nope" }), "NOT_FOUND", "bad node");

    expectOk(await callTool(client, "godot_run_stop", {}), "stop");
    expectError(await callTool(client, "godot_game_get_tree", {}), "RUNTIME_DISCONNECTED", "gone with the game");
    assert.equal(expectOk(await callTool(client, "godot_run_status"), "status after")["runtime_connected"], false);
  });
});

describe("phase 3 exit test: crash, read the trace, fix, relaunch, screenshot", () => {
  // The Phase 3 "done when" from docs/PROJECT_PLAN.md: Claude launches the game, sees a
  // runtime error with a stack trace, fixes the script, relaunches, and confirms the fix
  // with a screenshot. Screenshots need a window, so this run is not headless.
  const sceneRes = "res://scenes/_claude_phase3.tscn";
  const sceneAbs = path.join(sandboxPath, "scenes", "_claude_phase3.tscn");
  const scriptRes = "res://scripts/_claude_phase3.gd";
  const scriptAbs = path.join(sandboxPath, "scripts", "_claude_phase3.gd");
  const hasDisplay =
    process.env["GODOT_MCP_NO_WINDOW"] !== "1" &&
    (process.platform === "darwin" || process.platform === "win32" || process.env["DISPLAY"] !== undefined);

  async function waitForOutput(done: (body: Json) => boolean): Promise<Json> {
    const deadline = Date.now() + 15_000;
    let body: Json = {};
    while (Date.now() < deadline) {
      body = expectOk(await callTool(client, "godot_run_get_output", { count: 200 }), "output");
      if (done(body) || body["running"] === false) return body;
      await new Promise((r) => setTimeout(r, 200));
    }
    return body;
  }

  after(async () => {
    if (client) {
      const status = await callTool(client, "godot_run_status");
      if (status.body["running"] === true) await callTool(client, "godot_run_stop", {});
      const open = await callTool(client, "godot_scene_list_open");
      if (asArray(open.body["scenes"] ?? [], "scenes").includes(sceneRes)) {
        await callTool(client, "godot_scene_close", { path: sceneRes, discard_changes: true });
      }
      await callTool(client, "godot_scene_open", { path: "res://scenes/main.tscn" });
    }
    for (const f of [sceneAbs, scriptAbs, scriptAbs + ".uid"]) await rm(f, { force: true });
  });

  test("launch, read the error, fix the script, relaunch, screenshot", async (t) => {
    if (!needsEditor(t)) return;
    if (!hasDisplay) {
      t.skip("a windowed game needs a display (GODOT_MCP_NO_WINDOW=1 or no DISPLAY)");
      return;
    }
    // A scene with something to see and a script that crashes in _ready.
    expectOk(await callTool(client, "godot_scene_create", { path: "scenes/_claude_phase3.tscn", root_type: "Node2D", root_name: "Arena" }), "create");
    expectOk(await callTool(client, "godot_node_create", { type: "ColorRect", name: "Box", properties: { color: "e0a060", position: [380, 170], size: [200, 200] } }), "box");
    const broken = 'extends Node2D\n\n\nfunc _ready() -> void:\n\tprint("arena: ready")\n\t$Box.modulate = Color(0.5, 1.0, 0.5)\n\t$Missing.visible = true\n';
    const attached = expectOk(await callTool(client, "godot_node_attach_script", { path: ".", script: "scripts/_claude_phase3.gd", text: broken }), "attach");
    assert.equal(asRecord(attached["diagnostics"], "d")["error_count"], 0, "a missing node is a runtime error, not a parse error");
    expectOk(await callTool(client, "godot_scene_save", {}), "save");

    // 1. Launch and read the error with its location and backtrace.
    const first = expectOk(await callTool(client, "godot_run_start", { scene: "scenes/_claude_phase3.tscn" }), "first launch");
    assert.equal(first["runtime_connected"], true, JSON.stringify(first));
    const crashed = await waitForOutput((b) => asArray(b["errors"], "errors").some((e) => asRecord(e, "e")["kind"] === "script_error"));
    const scriptErrors = asArray(crashed["errors"], "errors").map((e) => asRecord(e, "e")).filter((e) => e["kind"] === "script_error");
    assert.equal(scriptErrors.length, 1, JSON.stringify(crashed));
    const error = scriptErrors[0]!;
    assert.deepEqual(error["at"], { func: "_ready", file: scriptRes, line: 7 }, "the error names the script and line");
    assert.ok(asArray(error["detail"], "detail").some((d) => String(d).includes("_ready (" + scriptRes + ":7)")), "with a backtrace");
    assert.ok(asArray(crashed["lines"], "lines").some((l) => asRecord(l, "l")["text"] === "arena: ready"), "the print before the crash arrived");
    expectOk(await callTool(client, "godot_run_stop", {}), "stop the broken run");

    // 2. Fix the script, as one undo step with clean diagnostics.
    const fixed = broken.replace("\t$Missing.visible = true\n", "");
    const written = expectOk(await callTool(client, "godot_script_write", { path: "scripts/_claude_phase3.gd", text: fixed }), "fix");
    assert.equal(asRecord(written["diagnostics"], "d")["error_count"], 0);

    // 3. Relaunch and confirm: no errors, the box is in the live tree, and a screenshot.
    const second = expectOk(await callTool(client, "godot_run_start", { scene: "scenes/_claude_phase3.tscn" }), "second launch");
    assert.equal(second["runtime_connected"], true);
    const clean = await waitForOutput((b) => asArray(b["lines"], "lines").some((l) => asRecord(l, "l")["text"] === "arena: ready"));
    assert.deepEqual(clean["errors"], [], "no errors after the fix");
    assert.equal(clean["running"], true);
    const tree = expectOk(await callTool(client, "godot_game_get_tree", {}), "live tree");
    assert.deepEqual(asArray(asRecord(tree["root"], "root")["children"], "children").map((c) => asRecord(c, "c")["name"]), ["Box"]);
    const box = expectOk(await callTool(client, "godot_game_get_node", { path: "Box", only_modified: true }), "box live");
    assert.ok(asArray(box["properties"], "p").some((p) => asRecord(p, "p")["name"] === "modulate"), "the script's change to modulate is live");

    const shot = await callTool(client, "godot_game_capture_screenshot", { max_width: 320 });
    const meta = expectOk(shot, "screenshot");
    assert.equal(meta["width"], 320);
    assert.equal(meta["height"], 180);
    assert.deepEqual([meta["original_width"], meta["original_height"]], [960, 540]);
    assert.equal(shot.images.length, 1, "one image block");
    assert.equal(shot.images[0]?.mimeType, "image/png");
    const png = Buffer.from(shot.images[0]?.data ?? "", "base64");
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "PNG signature");
    assert.equal(png.readUInt32BE(16), 320, "IHDR width");
    assert.equal(png.readUInt32BE(20), 180, "IHDR height");
    assert.equal(meta["bytes"], png.length);
    expectOk(await callTool(client, "godot_run_stop", {}), "stop");

    // The fix is one editor undo step, like any other write.
    const undo = expectOk(await callTool(client, "godot_editor_undo", { steps: 1 }), "undo the fix");
    assert.deepEqual(asArray(undo["actions"], "a").map((a) => asRecord(a, "a")["action"]), ["Claude: write _claude_phase3.gd"]);
    assert.equal(await readFile(scriptAbs, "utf8"), broken);
    expectOk(await callTool(client, "godot_editor_redo", { steps: 1 }), "redo the fix");
    assert.equal(await readFile(scriptAbs, "utf8"), fixed);
    expectOk(await callTool(client, "godot_scene_close", {}), "close");
  });
});

describe("game input, pause and step", () => {
  after(async () => {
    if (client) {
      const status = await callTool(client, "godot_run_status");
      if (status.body["running"] === true) await callTool(client, "godot_run_stop", {});
    }
  });

  async function playerX(): Promise<number> {
    const node = expectOk(await callTool(client, "godot_game_get_node", { path: "Player", only_modified: true }), "player");
    const position = asArray(node["properties"], "p").map((p) => asRecord(p, "p")).find((p) => p["name"] === "position");
    return Number(asRecord(position?.["value"], "value")["x"]);
  }

  test("input moves the player, pause stops it, step runs it a fixed number of frames", async (t) => {
    if (!needsEditor(t)) return;
    expectError(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "ui_right" }] }), "RUNTIME_DISCONNECTED", "no game");
    const started = expectOk(await callTool(client, "godot_run_start", { headless: true }), "start");
    assert.equal(started["runtime_connected"], true);
    const x0 = await playerX();
    assert.equal(x0, 448, "the player starts where the scene puts it");

    // A held action moves the sandbox player (main.gd reads Input.get_vector in _process).
    const tapped = expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "ui_right", frames: 30 }] }), "tap");
    assert.equal(tapped["events"], 1);
    assert.equal(tapped["frames"], 31, "30 frames held plus one to flush");
    assert.equal(Number(tapped["frame_end"]) - Number(tapped["frame_start"]) >= 30, true);
    assert.equal(tapped["paused"], false);
    const x1 = await playerX();
    assert.ok(x1 > x0, `moved right: ${x0} -> ${x1}`);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(await playerX(), x1, "released: it stays put");

    // Keys map to actions through the Input Map; a hold spans several calls.
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "key", key: "Left", pressed: true }] }), "hold left");
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "wait", frames: 20 }] }), "wait");
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "key", key: "Left", pressed: false }] }), "release left");
    const x2 = await playerX();
    assert.ok(x2 < x1, `moved left: ${x1} -> ${x2}`);

    // Paused: the game's _process does not run, so input changes nothing.
    const paused = expectOk(await callTool(client, "godot_game_pause", {}), "pause");
    assert.deepEqual([paused["paused"], paused["was_paused"]], [true, false]);
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "ui_right", frames: 30 }] }), "tap while paused");
    assert.equal(await playerX(), x2, "no movement while paused");
    assert.equal(expectOk(await callTool(client, "godot_game_get_tree", { depth: 0 }), "tree while paused")["scene_file_path"], "res://scenes/main.tscn");

    // Step: hold the input, run exactly N frames, release.
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "ui_right", pressed: true }] }), "hold");
    const stepped = expectOk(await callTool(client, "godot_game_step", { frames: 20 }), "step");
    assert.deepEqual([stepped["frames"], stepped["was_paused"], stepped["paused"]], [20, true, true]);
    assert.equal(Number(stepped["frame_end"]) - Number(stepped["frame_start"]), 20);
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "ui_right", pressed: false }] }), "release");
    const x3 = await playerX();
    assert.ok(x3 > x2, `stepped right: ${x2} -> ${x3}`);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(await playerX(), x3, "still paused after the step");

    const resumed = expectOk(await callTool(client, "godot_game_pause", { paused: false }), "resume");
    assert.deepEqual([resumed["paused"], resumed["was_paused"]], [false, true]);

    const bad = expectError(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "ui_right" }, { type: "action", action: "fly" }] }), "GODOT_ERROR", "unknown action");
    assert.match(String(bad["message"]), /events\[1\].*fly/);
    expectError(await callTool(client, "godot_game_send_input", { events: [{ type: "key", key: "NotAKey" }] }), "GODOT_ERROR", "unknown key");
    const zodRejected = await client.callTool({ name: "godot_game_send_input", arguments: { events: [] } });
    assert.equal(zodRejected.isError, true, "an empty event list is rejected by the schema");
    expectOk(await callTool(client, "godot_run_stop", {}), "stop");
  });
});

describe("game set_property and call_method", () => {
  after(async () => {
    if (client) {
      const status = await callTool(client, "godot_run_status");
      if (status.body["running"] === true) await callTool(client, "godot_run_stop", {});
    }
  });

  test("properties change live and methods run with decoded args and encoded results", async (t) => {
    if (!needsEditor(t)) return;
    expectOk(await callTool(client, "godot_run_start", { headless: true }), "start");

    const set = expectOk(await callTool(client, "godot_game_set_property", { path: "Label", properties: { text: "poked", position: [5, 6] } }), "set");
    assert.deepEqual(set["set"], { text: "poked", position: { $type: "Vector2", x: 5, y: 6 } });
    assert.equal(asRecord(set["previous"], "previous")["text"], "Sandbox. Arrow keys move the square.");
    const label = expectOk(await callTool(client, "godot_game_get_node", { path: "Label", only_modified: true }), "label");
    const text = asArray(label["properties"], "p").map((p) => asRecord(p, "p")).find((p) => p["name"] === "text");
    assert.equal(text?.["value"], "poked");

    const bad = expectError(await callTool(client, "godot_game_set_property", { path: "Label", properties: { text: "again", position: "nowhere" } }), "GODOT_ERROR", "bad value");
    assert.match(String(bad["message"]), /position/);
    const after = expectOk(await callTool(client, "godot_game_get_node", { path: "Label", only_modified: true }), "unchanged");
    assert.equal(asArray(after["properties"], "p").map((p) => asRecord(p, "p")).find((p) => p["name"] === "text")?.["value"], "poked", "all or nothing");
    expectError(await callTool(client, "godot_game_set_property", { path: "Label", properties: { script: null } }), "GODOT_ERROR", "script refused");
    expectError(await callTool(client, "godot_game_set_property", { path: "Nope", properties: { text: "x" } }), "NOT_FOUND", "missing node");

    const count = expectOk(await callTool(client, "godot_game_call_method", { path: ".", method: "get_child_count" }), "call");
    assert.deepEqual([count["result"], count["result_type"]], [3, "int"]);
    const setText = expectOk(await callTool(client, "godot_game_call_method", { path: "Label", method: "set_text", args: ["called"] }), "setter");
    assert.equal(setText["result_type"], "Nil");
    const rect = expectOk(await callTool(client, "godot_game_call_method", { path: "Player", method: "get_global_rect" }), "rect");
    assert.equal(asRecord(rect["result"], "result")["$type"], "Rect2");
    const viaMethod = expectOk(await callTool(client, "godot_game_call_method", { path: "Player", method: "set_position", args: [{ $type: "Vector2", x: 1, y: 2 }] }), "tagged arg");
    assert.equal(viaMethod["result_type"], "Nil");
    const pos = expectOk(await callTool(client, "godot_game_call_method", { path: "Player", method: "get_position" }), "get");
    assert.deepEqual(pos["result"], { $type: "Vector2", x: 1, y: 2 });
    const missing = expectError(await callTool(client, "godot_game_call_method", { path: "Label", method: "fly" }), "GODOT_ERROR", "no method");
    assert.match(String(missing["message"]), /fly/);
    expectOk(await callTool(client, "godot_run_stop", {}), "stop");
  });
});

describe("phase 4 exit test: move the player to the goal and judge it from screenshots", () => {
  // The Phase 4 "done when" from docs/PROJECT_PLAN.md: Claude can move the player, reach a
  // trigger, and report what happened from screenshots alone. The judging here reads pixels
  // of the screenshots; the live tree is consulted only as a cross-check afterwards.
  const sceneRes = "res://scenes/_claude_phase4.tscn";
  const sceneAbs = path.join(sandboxPath, "scenes", "_claude_phase4.tscn");
  const scriptAbs = path.join(sandboxPath, "scripts", "_claude_phase4.gd");
  const hasDisplay =
    process.env["GODOT_MCP_NO_WINDOW"] !== "1" &&
    (process.platform === "darwin" || process.platform === "win32" || process.env["DISPLAY"] !== undefined);

  after(async () => {
    if (client) {
      const status = await callTool(client, "godot_run_status");
      if (status.body["running"] === true) await callTool(client, "godot_run_stop", {});
      const open = await callTool(client, "godot_scene_list_open");
      if (asArray(open.body["scenes"] ?? [], "scenes").includes(sceneRes)) {
        await callTool(client, "godot_scene_close", { path: sceneRes, discard_changes: true });
      }
      await callTool(client, "godot_scene_open", { path: "res://scenes/main.tscn" });
    }
    for (const f of [sceneAbs, scriptAbs, scriptAbs + ".uid"]) await rm(f, { force: true });
  });

  async function screenshot(): Promise<ReturnType<typeof decodePng>> {
    const shot = await callTool(client, "godot_game_capture_screenshot", { max_width: 480 });
    expectOk(shot, "screenshot");
    return decodePng(Buffer.from(shot.images[0]?.data ?? "", "base64"));
  }

  test("a blue square crosses to a red goal that turns green", async (t) => {
    if (!needsEditor(t)) return;
    if (!hasDisplay) {
      t.skip("a windowed game needs a display (GODOT_MCP_NO_WINDOW=1 or no DISPLAY)");
      return;
    }
    expectOk(await callTool(client, "godot_scene_create", { path: "scenes/_claude_phase4.tscn", root_type: "Node2D", root_name: "Arena" }), "create");
    expectOk(await callTool(client, "godot_node_create", { type: "ColorRect", name: "Goal", properties: { color: "e74c3c", position: [760, 220], size: [120, 120] } }), "goal");
    expectOk(await callTool(client, "godot_node_create", { type: "ColorRect", name: "Player", properties: { color: "3498db", position: [80, 240], size: [80, 80] } }), "player");
    expectOk(await callTool(client, "godot_node_create", { type: "Label", name: "Status", properties: { text: "Find the goal", position: [16, 12] } }), "status");
    const script =
      "extends Node2D\n\n" +
      "const SPEED: float = 600.0\n\n" +
      "var reached: bool = false\n\n" +
      "@onready var _player: ColorRect = $Player\n" +
      "@onready var _goal: ColorRect = $Goal\n" +
      "@onready var _status: Label = $Status\n\n\n" +
      "func _process(delta: float) -> void:\n" +
      '\tvar dir: Vector2 = Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")\n' +
      "\t_player.position += dir * SPEED * delta\n" +
      "\tif not reached and _player.get_global_rect().intersects(_goal.get_global_rect()):\n" +
      "\t\treached = true\n" +
      '\t\t_goal.color = Color("2ecc71")\n' +
      '\t\t_status.text = "GOAL"\n' +
      '\t\tprint("arena: goal reached")\n';
    const attached = expectOk(await callTool(client, "godot_node_attach_script", { path: ".", script: "scripts/_claude_phase4.gd", text: script }), "attach");
    assert.equal(asRecord(attached["diagnostics"], "d")["error_count"], 0);
    expectOk(await callTool(client, "godot_scene_save", {}), "save");

    const started = expectOk(await callTool(client, "godot_run_start", { scene: "scenes/_claude_phase4.tscn" }), "launch");
    assert.equal(started["runtime_connected"], true);
    expectOk(await callTool(client, "godot_game_pause", {}), "pause for a stable first frame");

    // Screenshot 1: at half scale the player sits around (60, 140), the goal around (410, 140).
    const before = await screenshot();
    assert.deepEqual([before.width, before.height], [480, 270]);
    const playerStart = before.pixel(60, 140);
    const goalStart = before.pixel(410, 140);
    assert.ok(playerStart[2] > 150 && playerStart[0] < 100, `player is blue: ${String(playerStart)}`);
    assert.ok(goalStart[0] > 150 && goalStart[1] < 120, `goal is red: ${String(goalStart)}`);

    // Hold right and run 90 frames: at 600 px/s and 60 fps that is about 900 px, past the goal's edge at 680.
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "ui_right", pressed: true }] }), "hold right");
    const stepped = expectOk(await callTool(client, "godot_game_step", { frames: 90 }), "step");
    assert.equal(stepped["paused"], true);
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "ui_right", pressed: false }] }), "release");

    // Screenshot 2: the start spot is background again and the goal has turned green.
    const after = await screenshot();
    const playerSpot = after.pixel(60, 140);
    const goalAfter = after.pixel(410, 140);
    assert.ok(playerSpot[2] < 120, `the player left its start spot: ${String(playerSpot)}`);
    assert.ok(goalAfter[1] > 150 && goalAfter[0] < 120, `goal is green: ${String(goalAfter)}`);

    // Cross-check against the game, after the verdict from pixels.
    const out = expectOk(await callTool(client, "godot_run_get_output", { count: 50 }), "output");
    assert.ok(asArray(out["lines"], "l").some((l) => asRecord(l, "l")["text"] === "arena: goal reached"), "the script printed the trigger");
    const status = expectOk(await callTool(client, "godot_game_get_node", { path: "Status", only_modified: true }), "status");
    assert.equal(asArray(status["properties"], "p").map((p) => asRecord(p, "p")).find((p) => p["name"] === "text")?.["value"], "GOAL");
    expectOk(await callTool(client, "godot_run_stop", {}), "stop");
    expectOk(await callTool(client, "godot_scene_close", {}), "close");
  });
});

describe("project settings", () => {
  const projectFile = path.join(sandboxPath, "project.godot");

  after(async () => {
    // A failed run must not leave the sandbox's project.godot changed.
    if (!client) return;
    const custom = await callTool(client, "godot_project_get_setting", { name: "claude_test/number" });
    if (!custom.isError) await callTool(client, "godot_project_set_setting", { name: "claude_test/number", value: null, confirm: true });
    const width = await callTool(client, "godot_project_get_setting", { name: "display/window/size/viewport_width" });
    if (width.body["value"] !== 960) await callTool(client, "godot_project_set_setting", { name: "display/window/size/viewport_width", value: 960, confirm: true });
  });

  test("get and list read defaults and overrides; set is an undo step that saves the file", async (t) => {
    if (!needsEditor(t)) return;
    const original = await readFile(projectFile, "utf8");
    const width = expectOk(await callTool(client, "godot_project_get_setting", { name: "display/window/size/viewport_width" }), "get");
    assert.deepEqual([width["value"], width["default"], width["modified"]], [960, 1152, true]);
    const name = expectOk(await callTool(client, "godot_project_get_setting", { name: "application/config/name" }), "name");
    assert.equal(name["value"], "Claude Bridge Sandbox");
    expectError(await callTool(client, "godot_project_get_setting", { name: "nope/nothing" }), "NOT_FOUND", "missing");

    const sizes = expectOk(await callTool(client, "godot_project_list_settings", { prefix: "display/window/size/" }), "list");
    const names = asArray(sizes["settings"], "s").map((x) => asRecord(x, "s")["name"]);
    assert.ok(names.includes("display/window/size/viewport_width") && names.includes("display/window/size/mode"), names.join(","));
    assert.equal(sizes["truncated"], false);
    const changed = expectOk(await callTool(client, "godot_project_list_settings", { prefix: "display/", modified_only: true }), "modified");
    assert.deepEqual(
      asArray(changed["settings"], "s").map((x) => asRecord(x, "s")["name"]).sort(),
      ["display/window/size/viewport_height", "display/window/size/viewport_width"],
    );

    const unconfirmed = expectError(await callTool(client, "godot_project_set_setting", { name: "claude_test/number", value: 42 }), "DESTRUCTIVE_CONFIRM", "no confirm");
    assert.match(String(unconfirmed["hint"]), /confirm: true/);
    assert.equal(await readFile(projectFile, "utf8"), original, "refused before anything changed");

    // A custom setting: created, saved, visible in the file, removed by undo.
    const set = expectOk(await callTool(client, "godot_project_set_setting", { name: "claude_test/number", value: 42, confirm: true }), "set custom");
    assert.deepEqual([set["created"], set["value"], set["previous"], set["saved"]], [true, 42, null, true]);
    assert.match(await readFile(projectFile, "utf8"), /\[claude_test\]\n\nnumber=42\n/, "saved as an int");
    const got = expectOk(await callTool(client, "godot_project_get_setting", { name: "claude_test/number" }), "get custom");
    assert.deepEqual([got["value"], got["modified"], "default" in got], [42, true, false]);

    // A built-in setting keeps its type: a string is refused, an integral float becomes the int.
    const bad = expectError(await callTool(client, "godot_project_set_setting", { name: "display/window/size/viewport_width", value: "wide", confirm: true }), "GODOT_ERROR", "wrong type");
    assert.match(String(bad["message"]), /int/);
    const widened = expectOk(await callTool(client, "godot_project_set_setting", { name: "display/window/size/viewport_width", value: 1000, confirm: true }), "set builtin");
    assert.deepEqual([widened["value"], widened["previous"], widened["created"]], [1000, 960, false]);
    assert.match(await readFile(projectFile, "utf8"), /viewport_width=1000/);

    const undo = expectOk(await callTool(client, "godot_editor_undo", { steps: 2 }), "undo both");
    assert.deepEqual(undo["actions"], [
      { history: "global", action: "Claude: set setting display/window/size/viewport_width" },
      { history: "global", action: "Claude: set setting claude_test/number" },
    ]);
    expectError(await callTool(client, "godot_project_get_setting", { name: "claude_test/number" }), "NOT_FOUND", "gone after undo");
    assert.equal(expectOk(await callTool(client, "godot_project_get_setting", { name: "display/window/size/viewport_width" }), "back")["value"], 960);
    assert.equal(await readFile(projectFile, "utf8"), original, "project.godot is byte-identical after undo");
    expectError(await callTool(client, "godot_project_set_setting", { name: "claude_test/number", value: null, confirm: true }), "NOT_FOUND", "nothing to remove");
    expectError(await callTool(client, "godot_project_set_setting", { name: "noslash", value: 1, confirm: true }), "GODOT_ERROR", "bad name");
  });
});

describe("input map", () => {
  const projectFile = path.join(sandboxPath, "project.godot");

  after(async () => {
    if (client) {
      const status = await callTool(client, "godot_run_status");
      if (status.body["running"] === true) await callTool(client, "godot_run_stop", {});
      const actions = await callTool(client, "godot_input_list_actions", {});
      if (asArray(actions.body["actions"] ?? [], "a").some((a) => asRecord(a, "a")["name"] === "_claude_jump")) {
        await callTool(client, "godot_input_remove_action", { name: "_claude_jump" });
      }
    }
  });

  test("an action is added, seen by a launched game, extended, removed, and every step undone", async (t) => {
    if (!needsEditor(t)) return;
    const original = await readFile(projectFile, "utf8");
    const before = expectOk(await callTool(client, "godot_input_list_actions", {}), "list");
    assert.equal(before["count"], 0, "the sandbox has no custom actions");
    const builtin = expectOk(await callTool(client, "godot_input_list_actions", { include_builtin: true }), "builtin");
    const accept = asArray(builtin["actions"], "a").map((a) => asRecord(a, "a")).find((a) => a["name"] === "ui_accept");
    assert.ok(accept !== undefined && accept["builtin"] === true && accept["modified"] === false, JSON.stringify(accept));
    assert.deepEqual(asArray(accept?.["events"], "e").map((e) => asRecord(e, "e")["key"]), ["Enter", "Kp Enter", "Space"]);

    const added = expectOk(await callTool(client, "godot_input_set_action", {
      name: "_claude_jump",
      events: [{ type: "key", key: "Space" }, { type: "joypad_button", button: "a" }],
      deadzone: 0.5,
    }), "add");
    assert.deepEqual([added["created"], added["deadzone"], added["modified"]], [true, 0.5, true]);
    assert.deepEqual(added["events"], [{ type: "key", key: "Space", physical: true }, { type: "joypad_button", button: "a" }]);
    assert.match(await readFile(projectFile, "utf8"), /\[input\]\n\n_claude_jump=\{/);

    // A game launched now has the action.
    expectOk(await callTool(client, "godot_run_start", { headless: true }), "start");
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "action", action: "_claude_jump" }] }), "the game knows the action");
    expectOk(await callTool(client, "godot_run_stop", {}), "stop");

    const extended = expectOk(await callTool(client, "godot_input_set_action", { name: "_claude_jump", events: [{ type: "mouse_button", button: "left" }], mode: "append" }), "append");
    assert.equal(asArray(extended["events"], "e").length, 3);
    assert.equal(extended["deadzone"], 0.5, "deadzone kept");
    const listed = expectOk(await callTool(client, "godot_input_list_actions", {}), "list again");
    assert.deepEqual(asArray(listed["actions"], "a").map((a) => asRecord(a, "a")["name"]), ["_claude_jump"]);

    const bad = expectError(await callTool(client, "godot_input_set_action", { name: "_claude_jump", events: [{ type: "key", key: "NotAKey" }] }), "GODOT_ERROR", "bad key");
    assert.match(String(bad["message"]), /events\[0\]/);
    expectError(await callTool(client, "godot_input_remove_action", { name: "ui_accept" }), "GODOT_ERROR", "builtin kept");
    expectError(await callTool(client, "godot_input_remove_action", { name: "_claude_missing" }), "NOT_FOUND", "missing");
    const removed = expectOk(await callTool(client, "godot_input_remove_action", { name: "_claude_jump" }), "remove");
    assert.equal(removed["removed"], true);
    assert.equal(expectOk(await callTool(client, "godot_input_list_actions", {}), "empty")["count"], 0);

    const undo = expectOk(await callTool(client, "godot_editor_undo", { steps: 3 }), "undo all three");
    assert.deepEqual(asArray(undo["actions"], "a").map((a) => asRecord(a, "a")["action"]), [
      "Claude: remove input action _claude_jump",
      "Claude: update input action _claude_jump",
      "Claude: add input action _claude_jump",
    ]);
    assert.equal(expectOk(await callTool(client, "godot_input_list_actions", {}), "after undo")["count"], 0);
    assert.equal(await readFile(projectFile, "utf8"), original, "project.godot is byte-identical after undo");
  });
});

describe("resource tools", () => {
  const dirAbs = path.join(sandboxPath, "resources");
  const files = ["_claude_mat.tres", "_claude_tiles.tres", "_claude_ramp.tres"];

  after(async () => {
    for (const f of files) await rm(path.join(dirAbs, f), { force: true });
    await rm(dirAbs, { recursive: true, force: true });
  });

  function prop(body: Json, name: string): Json | undefined {
    return asArray(body["properties"], "p").map((p) => asRecord(p, "p")).find((p) => p["name"] === name);
  }

  test("a material, a tileset and a texture with an inline gradient are created, changed, read and undone", async (t) => {
    if (!needsEditor(t)) return;
    const mat = expectOk(await callTool(client, "godot_resource_create", {
      type: "StandardMaterial3D",
      path: "resources/_claude_mat.tres",
      properties: { albedo_color: "ff0000", roughness: 0.3, metallic: 1 },
    }), "material");
    assert.deepEqual([mat["class"], mat["path"], mat["created"]], ["StandardMaterial3D", "res://resources/_claude_mat.tres", true]);
    assert.equal(asRecord(prop(mat, "albedo_color")?.["value"], "albedo")["html"], "ff0000ff");
    assert.equal(prop(mat, "metallic")?.["value"], 1);
    const matText = await readFile(path.join(dirAbs, "_claude_mat.tres"), "utf8");
    assert.match(matText, /^\[gd_resource type="StandardMaterial3D"/);
    assert.match(matText, /albedo_color = Color\(1, 0, 0, 1\)/);
    assert.match(matText, /roughness = 0\.3/);

    const tiles = expectOk(await callTool(client, "godot_resource_create", { type: "TileSet", path: "resources/_claude_tiles.tres", properties: { tile_size: [32, 32] } }), "tileset");
    assert.deepEqual(prop(tiles, "tile_size")?.["value"], { $type: "Vector2i", x: 32, y: 32 });

    const ramp = expectOk(await callTool(client, "godot_resource_create", {
      type: "GradientTexture1D",
      path: "resources/_claude_ramp.tres",
      properties: {
        width: 64,
        gradient: { $type: "Resource", class: "Gradient", properties: { offsets: [0, 1], colors: [{ $type: "Color", r: 1, g: 0, b: 0 }, { $type: "Color", r: 0, g: 0, b: 1 }] } },
      },
    }), "texture with inline gradient");
    assert.equal(asRecord(prop(ramp, "gradient")?.["value"], "gradient")["class"], "Gradient");
    const rampText = await readFile(path.join(dirAbs, "_claude_ramp.tres"), "utf8");
    assert.match(rampText, /\[sub_resource type="Gradient"/);
    assert.match(rampText, /width = 64/);

    // Read back: only the values that differ from the class defaults, with a uid.
    const read = expectOk(await callTool(client, "godot_resource_read", { path: "resources/_claude_mat.tres", only_modified: true }), "read");
    assert.deepEqual(asArray(read["properties"], "p").map((p) => asRecord(p, "p")["name"]).sort(), ["albedo_color", "metallic", "roughness"]);
    assert.match(String(read["uid"]), /^uid:\/\//);
    const full = expectOk(await callTool(client, "godot_resource_read", { path: "res://resources/_claude_mat.tres" }), "read all");
    assert.ok(asArray(full["properties"], "p").length > 20, "the whole property list");
    const icon = expectOk(await callTool(client, "godot_resource_read", { path: "icon.svg", only_modified: true }), "an imported asset loads too");
    assert.equal(icon["class"], "CompressedTexture2D");

    const set = expectOk(await callTool(client, "godot_resource_set_property", { path: "resources/_claude_mat.tres", properties: { roughness: 0.8, albedo_color: [0, 1, 0] } }), "set");
    assert.ok(Math.abs(Number(asRecord(set["previous"], "previous")["roughness"]) - 0.3) < 1e-6, "previous roughness, a float32");
    assert.match(await readFile(path.join(dirAbs, "_claude_mat.tres"), "utf8"), /roughness = 0\.8/);
    const bad = expectError(await callTool(client, "godot_resource_set_property", { path: "resources/_claude_mat.tres", properties: { roughness: 0.1, albedo_color: "nope" } }), "GODOT_ERROR", "bad value");
    assert.match(String(bad["message"]), /albedo_color/);
    assert.match(await readFile(path.join(dirAbs, "_claude_mat.tres"), "utf8"), /roughness = 0\.8/, "all or nothing");

    const imported = expectOk(await callTool(client, "godot_resource_get_import_settings", { path: "icon.svg" }), "import settings");
    assert.deepEqual([imported["importer"], imported["type"]], ["texture", "CompressedTexture2D"]);
    assert.equal(asRecord(imported["params"], "params")["compress/mode"], 0);
    expectError(await callTool(client, "godot_resource_get_import_settings", { path: "scripts/main.gd" }), "NOT_FOUND", "not imported");

    expectError(await callTool(client, "godot_resource_create", { type: "Gradient", path: "resources/_claude_mat.tres" }), "GODOT_ERROR", "exists");
    expectError(await callTool(client, "godot_resource_create", { type: "Node2D", path: "resources/_claude_x.tres" }), "GODOT_ERROR", "not a resource");
    expectError(await callTool(client, "godot_resource_create", { type: "Gradient", path: "resources/_claude_x.txt" }), "INVALID_PATH", "bad extension");
    expectError(await callTool(client, "godot_resource_create", { type: "Gradient", path: "addons/claude_bridge/_claude_x.tres" }), "INVALID_PATH", "inside the addon");
    expectError(await callTool(client, "godot_resource_create", { type: "Gradient", path: "resources/_claude_x.tres", properties: { nope: 1 } }), "GODOT_ERROR", "unknown property");
    assert.equal(existsSync(path.join(dirAbs, "_claude_x.tres")), false, "nothing saved on a bad property");
    expectError(await callTool(client, "godot_resource_read", { path: "resources/_claude_missing.tres" }), "NOT_FOUND", "missing");

    // Undo the set and the three creates: files gone, the editor's file list agrees.
    const undo = expectOk(await callTool(client, "godot_editor_undo", { steps: 4 }), "undo");
    assert.deepEqual(asArray(undo["actions"], "a").map((a) => asRecord(a, "a")["action"]), [
      "Claude: set 2 properties on _claude_mat.tres",
      "Claude: create _claude_ramp.tres",
      "Claude: create _claude_tiles.tres",
      "Claude: create _claude_mat.tres",
    ]);
    for (const f of files) assert.equal(existsSync(path.join(dirAbs, f)), false, `${f} removed by undo`);
    const listed = expectOk(await callTool(client, "godot_project_list_files", { path: "res://resources", glob: "*.tres" }), "list");
    assert.deepEqual(listed["files"], []);
    const redo = expectOk(await callTool(client, "godot_editor_redo", { steps: 1 }), "redo");
    assert.equal(asArray(redo["actions"], "a").length, 1);
    assert.match(await readFile(path.join(dirAbs, "_claude_mat.tres"), "utf8"), /roughness = 0\.3/, "redo recreates the material as first saved");
    expectOk(await callTool(client, "godot_editor_undo", { steps: 1 }), "undo again");
    assert.equal(existsSync(path.join(dirAbs, "_claude_mat.tres")), false);
  });
});

describe("phase 5 exit test: class info guides a material, a tileset and an input action into a level", () => {
  // The Phase 5 "done when" from docs/PROJECT_PLAN.md: Claude can create a material, a tileset
  // and an input action. Here they are made, wired into a scene found through class info, and
  // proven by a launched game that loads both files and reacts to the action.
  const sceneRes = "res://scenes/_claude_phase5.tscn";
  const sceneAbs = path.join(sandboxPath, "scenes", "_claude_phase5.tscn");
  const scriptAbs = path.join(sandboxPath, "scripts", "_claude_phase5.gd");
  const dirAbs = path.join(sandboxPath, "resources");

  after(async () => {
    if (client) {
      const status = await callTool(client, "godot_run_status");
      if (status.body["running"] === true) await callTool(client, "godot_run_stop", {});
      const open = await callTool(client, "godot_scene_list_open");
      if (asArray(open.body["scenes"] ?? [], "scenes").includes(sceneRes)) {
        await callTool(client, "godot_scene_close", { path: sceneRes, discard_changes: true });
      }
      await callTool(client, "godot_scene_open", { path: "res://scenes/main.tscn" });
      const actions = await callTool(client, "godot_input_list_actions", {});
      if (asArray(actions.body["actions"] ?? [], "a").some((a) => asRecord(a, "a")["name"] === "_claude_interact")) {
        await callTool(client, "godot_input_remove_action", { name: "_claude_interact" });
      }
    }
    for (const f of [sceneAbs, scriptAbs, scriptAbs + ".uid"]) await rm(f, { force: true });
    await rm(dirAbs, { recursive: true, force: true });
  });

  test("the level loads both resources and reacts to the new action", async (t) => {
    if (!needsEditor(t)) return;
    // Class info says where a tileset and a material go, and what a script can override.
    const layer = expectOk(await callTool(client, "godot_script_get_class_info", { class: "TileMapLayer", filter: "tile_set" }), "TileMapLayer");
    assert.deepEqual(asArray(layer["properties"], "p").map((p) => asRecord(p, "p")), [{ name: "tile_set", type: "TileSet", hint: "TileSet" }]);
    const mesh = expectOk(await callTool(client, "godot_script_get_class_info", { class: "MeshInstance3D", include_inherited: true, filter: "material_override" }), "MeshInstance3D");
    assert.ok(asArray(mesh["properties"], "p").some((p) => asRecord(p, "p")["name"] === "material_override"), "material_override is inherited from GeometryInstance3D");
    assert.deepEqual(mesh["inherits"], ["GeometryInstance3D", "VisualInstance3D", "Node3D", "Node", "Object"]);
    const material = expectOk(await callTool(client, "godot_script_get_class_info", { class: "StandardMaterial3D", include_inherited: true, filter: "albedo" }), "StandardMaterial3D");
    assert.ok(asArray(material["properties"], "p").some((p) => asRecord(p, "p")["name"] === "albedo_color"));
    const node = expectOk(await callTool(client, "godot_script_get_class_info", { class: "Node", filter: "_process" }), "Node");
    const process = asArray(node["methods"], "m").map((m) => asRecord(m, "m")).find((m) => m["name"] === "_process");
    assert.deepEqual(process, { name: "_process", args: [{ name: "delta", type: "float" }], returns: "void", flags: ["virtual"] });
    const own = expectOk(await callTool(client, "godot_script_get_class_info", { class: "scripts/main.gd" }), "script by path");
    assert.deepEqual([own["kind"], own["base_class"]], ["script", "Node2D"]);
    assert.ok(asArray(own["methods"], "m").some((m) => asRecord(m, "m")["name"] === "_process"));
    expectError(await callTool(client, "godot_script_get_class_info", { class: "NotAClass" }), "NOT_FOUND", "unknown");

    // The three things Phase 5 asks for.
    const mat = expectOk(await callTool(client, "godot_resource_create", { type: "StandardMaterial3D", path: "resources/_claude_exit_mat.tres", properties: { albedo_color: "2ecc71" } }), "material");
    const tiles = expectOk(await callTool(client, "godot_resource_create", { type: "TileSet", path: "resources/_claude_exit_tiles.tres", properties: { tile_size: [16, 16] } }), "tileset");
    const action = expectOk(await callTool(client, "godot_input_set_action", { name: "_claude_interact", events: [{ type: "key", key: "E" }] }), "action");
    assert.equal(action["created"], true);

    // Wire them into a scene.
    expectOk(await callTool(client, "godot_scene_create", { path: "scenes/_claude_phase5.tscn", root_type: "Node", root_name: "Level" }), "scene");
    expectOk(await callTool(client, "godot_node_create", { type: "TileMapLayer", name: "Ground", properties: { tile_set: { $type: "Resource", path: tiles["path"] } } }), "ground");
    expectOk(await callTool(client, "godot_node_create", {
      type: "MeshInstance3D",
      name: "Prop",
      properties: { mesh: { $type: "Resource", class: "BoxMesh" }, material_override: { $type: "Resource", path: mat["path"] } },
    }), "prop");
    const script =
      "extends Node\n\n\n" +
      "func _ready() -> void:\n" +
      '\tprint("level: tiles ", $Ground.tile_set.resource_path, " mat ", $Prop.material_override.resource_path)\n\n\n' +
      "func _process(_delta: float) -> void:\n" +
      '\tif Input.is_action_just_pressed("_claude_interact"):\n' +
      '\t\tprint("level: interact")\n';
    const attached = expectOk(await callTool(client, "godot_node_attach_script", { path: ".", script: "scripts/_claude_phase5.gd", text: script }), "attach");
    assert.equal(asRecord(attached["diagnostics"], "d")["error_count"], 0);
    expectOk(await callTool(client, "godot_scene_save", {}), "save");
    const sceneText = await readFile(sceneAbs, "utf8");
    assert.match(sceneText, /ext_resource type="TileSet"[^\n]*path="res:\/\/resources\/_claude_exit_tiles\.tres"/);
    assert.match(sceneText, /ext_resource type="Material"[^\n]*path="res:\/\/resources\/_claude_exit_mat\.tres"/, "typed by the slot it fills");
    assert.match(sceneText, /sub_resource type="BoxMesh"/);

    // The game loads both files and reacts to the action.
    expectOk(await callTool(client, "godot_run_start", { scene: "scenes/_claude_phase5.tscn", headless: true }), "launch");
    const ready = expectOk(await callTool(client, "godot_run_get_output", { wait_ms: 10_000 }), "ready line");
    const lines = (): Promise<string[]> =>
      callTool(client, "godot_run_get_output", { count: 50 }).then((r) => asArray(r.body["lines"], "l").map((l) => String(asRecord(l, "l")["text"])));
    assert.ok((await lines()).includes("level: tiles res://resources/_claude_exit_tiles.tres mat res://resources/_claude_exit_mat.tres"), JSON.stringify(ready["lines"]));
    expectOk(await callTool(client, "godot_game_send_input", { events: [{ type: "key", key: "E" }] }), "press E");
    const reacted = expectOk(await callTool(client, "godot_run_get_output", { after: Number(ready["next"]), wait_ms: 5000 }), "reaction");
    assert.equal(reacted["timed_out"], false);
    assert.ok((await lines()).includes("level: interact"), "the key reached the action");
    const stopped = expectOk(await callTool(client, "godot_run_stop", {}), "stop");
    assert.equal(stopped["errors_total"], 0, "no runtime errors");

    // Every step undone: the scene steps, the action and the two files.
    const undo = expectOk(await callTool(client, "godot_editor_undo", { steps: 6 }), "undo");
    assert.deepEqual(asArray(undo["actions"], "a").map((a) => asRecord(a, "a")["action"]), [
      "Claude: attach new _claude_phase5.gd to Level",
      "Claude: create Prop",
      "Claude: create Ground",
      "Claude: add input action _claude_interact",
      "Claude: create _claude_exit_tiles.tres",
      "Claude: create _claude_exit_mat.tres",
    ]);
    assert.equal(existsSync(path.join(dirAbs, "_claude_exit_mat.tres")), false);
    assert.equal(expectOk(await callTool(client, "godot_input_list_actions", {}), "actions")["count"], 0);
    assert.equal(asArray(expectOk(await callTool(client, "godot_scene_get_tree", {}), "tree")["children"] ?? [], "c").length, 0, "bare root again");
    expectOk(await callTool(client, "godot_scene_close", { discard_changes: true }), "close");
  });
});

describe("godot_script_read", () => {
  test("returns the exact file text and metadata", async (t) => {
    if (!needsEditor(t)) return;
    const onDisk = await readFile(path.join(sandboxPath, "scripts", "main.gd"), "utf8");
    const body = expectOk(await callTool(client, "godot_script_read", { path: "scripts/main.gd" }), "read");
    assert.equal(body["path"], "res://scripts/main.gd");
    assert.equal(body["text"], onDisk);
    assert.equal(body["size_bytes"], Buffer.byteLength(onDisk));
    assert.equal(body["line_count"], onDisk.split("\n").filter((_, i, a) => i < a.length - 1 || a[i] !== "").length);
    assert.equal(body["truncated"], false);
    assert.equal(body["type"], "GDScript");
  });

  test("accepts res:// and uid://, truncates on max_bytes", async (t) => {
    if (!needsEditor(t)) return;
    const viaRes = expectOk(await callTool(client, "godot_script_read", { path: "res://scenes/main.tscn", max_bytes: 64 }), "res");
    assert.equal(viaRes["truncated"], true);
    assert.ok(Buffer.byteLength(String(viaRes["text"])) <= 64);
    assert.equal(viaRes["type"], "PackedScene");
    const viaUid = expectOk(await callTool(client, "godot_script_read", { path: "uid://c1sandbox0main" }), "uid");
    assert.equal(viaUid["path"], "res://scenes/main.tscn");
    assert.equal(viaUid["truncated"], false);
  });

  test("refuses escapes, directories and binary files", async (t) => {
    if (!needsEditor(t)) return;
    expectError(await callTool(client, "godot_script_read", { path: "../CLAUDE.md" }), "INVALID_PATH", "parent");
    expectError(await callTool(client, "godot_script_read", { path: "/etc/hosts" }), "INVALID_PATH", "absolute");
    expectError(await callTool(client, "godot_script_read", { path: "user://x" }), "INVALID_PATH", "user");
    expectError(await callTool(client, "godot_script_read", { path: "" }), "INVALID_PATH", "empty");
    const dir = expectError(await callTool(client, "godot_script_read", { path: "scripts" }), "NOT_FOUND", "dir");
    assert.match(String(dir["hint"]), /is a directory/);
    expectError(await callTool(client, "godot_script_read", { path: "missing.gd" }), "NOT_FOUND", "missing");
    expectError(await callTool(client, "godot_script_read", { path: ".godot/uid_cache.bin" }), "GODOT_ERROR", "binary");
  });
});

describe("godot_script_search", () => {
  test("finds matches with 1-based lines and context", async (t) => {
    if (!needsEditor(t)) return;
    const onDisk = (await readFile(path.join(sandboxPath, "scripts", "main.gd"), "utf8")).split("\n");
    const expectedLine = onDisk.findIndex((l) => l.startsWith("func _process(")) + 1;
    assert.ok(expectedLine > 0);
    const body = expectOk(await callTool(client, "godot_script_search", { pattern: "^func _process\\(", context: 1 }), "search");
    const matches = asArray(body["matches"], "matches").map((m) => asRecord(m, "match"));
    const hit = matches.find((m) => m["path"] === "res://scripts/main.gd");
    assert.ok(hit, "main.gd matched");
    assert.equal(hit["line"], expectedLine);
    assert.equal(hit["text"], onDisk[expectedLine - 1]);
    assert.deepEqual(hit["before"], [onDisk[expectedLine - 2]]);
    assert.deepEqual(hit["after"], [onDisk[expectedLine]]);
    assert.equal(body["total"], matches.length);
    assert.equal(body["truncated"], false);
    assert.ok(Number(body["files_searched"]) >= 2, "addon scripts are searched too");
    for (const m of matches) assert.ok(String(m["path"]).endsWith(".gd"), "default glob is *.gd");
  });

  test("glob, case folding, max_results and path", async (t) => {
    if (!needsEditor(t)) return;
    const tscn = (await readFile(path.join(sandboxPath, "scenes", "main.tscn"), "utf8")).split("\n");
    const expected = tscn.filter((l) => /color/i.test(l)).length;
    const body = expectOk(
      await callTool(client, "godot_script_search", { pattern: "color", glob: "*.tscn", case_sensitive: false }),
      "tscn",
    );
    assert.equal(body["total"], expected);
    assert.equal(body["files_searched"], 1);
    const noContext = asRecord(asArray(body["matches"], "matches")[0], "match");
    assert.equal(noContext["before"], undefined);

    const sensitive = expectOk(
      await callTool(client, "godot_script_search", { pattern: "color", glob: "*.tscn" }),
      "sensitive",
    );
    assert.ok(Number(sensitive["total"]) < expected, "case-sensitive finds fewer");

    const capped = expectOk(await callTool(client, "godot_script_search", { pattern: "func ", max_results: 1 }), "cap");
    assert.equal(asArray(capped["matches"], "matches").length, 1);
    assert.equal(capped["truncated"], true);

    const scoped = expectOk(await callTool(client, "godot_script_search", { pattern: "func ", path: "scripts" }), "scoped");
    assert.equal(scoped["files_searched"], 1);
  });

  test("bad regex, empty pattern and bad paths are errors", async (t) => {
    if (!needsEditor(t)) return;
    const bad = expectError(await callTool(client, "godot_script_search", { pattern: "(" }), "GODOT_ERROR", "regex");
    assert.match(String(bad["hint"]), /PCRE2/);
    expectError(await callTool(client, "godot_script_search", { pattern: "" }), "GODOT_ERROR", "empty");
    expectError(await callTool(client, "godot_script_search", { pattern: "x", path: "../" }), "INVALID_PATH", "escape");
    expectError(await callTool(client, "godot_script_search", { pattern: "x", path: "nope" }), "NOT_FOUND", "missing");
  });
});

describe("godot_script_get_errors", () => {
  test("the sandbox and the addon compile clean", async (t) => {
    if (!needsEditor(t)) return;
    const body = expectOk(await callTool(client, "godot_script_get_errors"), "errors");
    assert.ok(Number(body["files_checked"]) >= 2, "checks project and addon scripts");
    assert.equal(body["files_truncated"], false);
    assert.equal(body["error_count"], 0, JSON.stringify(body["diagnostics"]));
    assert.equal(body["warning_count"], 0, JSON.stringify(body["diagnostics"]));
    assert.deepEqual(body["diagnostics"], []);
  });

  test("a single file, a directory, and max_files", async (t) => {
    if (!needsEditor(t)) return;
    const one = expectOk(await callTool(client, "godot_script_get_errors", { path: "scripts/main.gd" }), "one");
    assert.equal(one["files_checked"], 1);
    const dir = expectOk(await callTool(client, "godot_script_get_errors", { path: "scripts" }), "dir");
    assert.equal(dir["files_checked"], 1);
    const capped = expectOk(await callTool(client, "godot_script_get_errors", { max_files: 1 }), "capped");
    assert.equal(capped["files_checked"], 1);
    assert.equal(capped["files_truncated"], true);
    expectError(await callTool(client, "godot_script_get_errors", { path: "nope" }), "NOT_FOUND", "missing");
    expectError(await callTool(client, "godot_script_get_errors", { path: "../" }), "INVALID_PATH", "escape");
  });
});

describe("godot_script_write", () => {
  const tmpRes = "res://scripts/_claude_write_test.gd";
  const tmpAbs = path.join(sandboxPath, "scripts", "_claude_write_test.gd");
  // A parse error stops the analyzer, so broken yields one error and no warnings;
  // warned parses fine and yields one UNUSED_VARIABLE warning.
  const broken = "extends Node\n\nfunc f() -> int:\n\tvar unused := 1\n\treturn 1 +\n";
  const warned = "extends Node\n\nfunc f() -> int:\n\tvar unused := 1\n\treturn 1\n";
  const fixed = "extends Node\n\nfunc f() -> int:\n\treturn 1\n";

  after(async () => {
    await rm(tmpAbs, { force: true });
    await rm(tmpAbs + ".uid", { force: true });
  });

  test("check_only reports diagnostics without writing", async (t) => {
    if (!needsEditor(t)) return;
    const body = expectOk(await callTool(client, "godot_script_write", { path: tmpRes, text: broken, check_only: true }), "check");
    assert.equal(body["written"], false);
    assert.equal(body["exists"], false);
    const diag = asRecord(body["diagnostics"], "diagnostics");
    assert.equal(diag["available"], true);
    assert.equal(diag["error_count"], 1);
    assert.equal(diag["warning_count"], 0, "parse errors suppress warnings");
    const [error] = asArray(diag["diagnostics"], "list").map((d) => asRecord(d, "d"));
    assert.equal(error!["severity"], "error");
    assert.equal(error!["line"], 5);
    assert.equal(error!["column"], 11);
    assert.equal(error!["path"], tmpRes);
    assert.match(String(error!["message"]), /Expected expression/);

    const warn = expectOk(await callTool(client, "godot_script_write", { path: tmpRes, text: warned, check_only: true }), "warned");
    const wdiag = asRecord(warn["diagnostics"], "diagnostics");
    assert.equal(wdiag["error_count"], 0);
    assert.equal(wdiag["warning_count"], 1);
    const [warning] = asArray(wdiag["diagnostics"], "list").map((d) => asRecord(d, "d"));
    assert.equal(warning!["severity"], "warning");
    assert.equal(warning!["line"], 4);
    assert.match(String(warning!["message"]), /UNUSED_VARIABLE/);

    expectError(await callTool(client, "godot_script_read", { path: tmpRes }), "NOT_FOUND", "not written");
  });

  test("writes a new file, reports its errors, then the fix comes back clean", async (t) => {
    if (!needsEditor(t)) return;
    const first = expectOk(await callTool(client, "godot_script_write", { path: tmpRes, text: broken }), "write broken");
    assert.equal(first["path"], tmpRes);
    assert.equal(first["written"], true);
    assert.equal(first["created"], true);
    assert.equal(first["bytes"], Buffer.byteLength(broken));
    // The editor caches a script resource as soon as its filesystem sees the file,
    // so a reload can happen even for a brand-new script; a broken one fails to reload.
    assert.equal(typeof first["reloaded"], "boolean");
    if (first["reloaded"] === true) assert.match(String(first["reload_error"]), /Parse error/i);
    assert.equal(asRecord(first["diagnostics"], "d")["error_count"], 1);
    const onDisk = await readFile(tmpAbs, "utf8");
    assert.equal(onDisk, broken, "the file is written even with errors");

    const second = expectOk(await callTool(client, "godot_script_write", { path: tmpRes, text: fixed }), "write fixed");
    assert.equal(second["created"], false);
    // Whether the broken script is still cached depends on what else holds it (the GUI
    // editor's script panel does, a headless editor does not), so only the shape is fixed.
    assert.equal(typeof second["reloaded"], "boolean");
    assert.equal(second["reload_error"], undefined, "the fixed text reloads cleanly");
    assert.deepEqual(asRecord(second["diagnostics"], "d"), { available: true, error_count: 0, warning_count: 0, diagnostics: [] });
    assert.equal(await readFile(tmpAbs, "utf8"), fixed);

    const read = expectOk(await callTool(client, "godot_script_read", { path: tmpRes }), "read back");
    assert.equal(read["text"], fixed);
    const errors = expectOk(await callTool(client, "godot_script_get_errors", { path: tmpRes }), "errors");
    assert.equal(errors["error_count"], 0);
  });

  test("non-gd text files are written without analysis", async (t) => {
    if (!needsEditor(t)) return;
    const notes = "res://scripts/_claude_write_test.md";
    try {
      const body = expectOk(await callTool(client, "godot_script_write", { path: notes, text: "# notes\n" }), "md");
      assert.equal(body["written"], true);
      assert.equal(asRecord(body["diagnostics"], "d")["available"], false);
    } finally {
      await rm(path.join(sandboxPath, "scripts", "_claude_write_test.md"), { force: true });
    }
  });

  test("refuses scenes, the addon, escapes and directories", async (t) => {
    if (!needsEditor(t)) return;
    const scene = expectError(await callTool(client, "godot_script_write", { path: "scenes/x.tscn", text: "" }), "INVALID_PATH", "tscn");
    assert.match(String(scene["hint"]), /own tools/);
    expectError(await callTool(client, "godot_script_write", { path: "project.godot", text: "" }), "INVALID_PATH", "project.godot");
    const addon = expectError(
      await callTool(client, "godot_script_write", { path: "addons/claude_bridge/plugin.gd", text: "" }),
      "INVALID_PATH",
      "addon",
    );
    assert.match(String(addon["message"]), /Refusing/);
    expectError(await callTool(client, "godot_script_write", { path: "../x.gd", text: "" }), "INVALID_PATH", "escape");
    expectError(await callTool(client, "godot_script_write", { path: "scripts", text: "" }), "INVALID_PATH", "directory");
    assert.equal(await readFile(path.join(sandboxPath, "scripts", "main.gd"), "utf8").then((s) => s.startsWith("extends Node2D")), true, "main.gd untouched");
  });
});

describe("godot_scene_open", () => {
  test("opens the sandbox scene and makes it current", async (t) => {
    if (!needsEditor(t)) return;
    const body = expectOk(await callTool(client, "godot_scene_open", { path: "scenes/main.tscn" }), "open");
    assert.equal(body["path"], "res://scenes/main.tscn");
    assert.equal(body["current"], "res://scenes/main.tscn");
    assert.equal(typeof body["already_open"], "boolean");
    assert.deepEqual(body["root"], { name: "Main", type: "Node2D" });
    assert.ok(asArray(body["scenes"], "scenes").includes("res://scenes/main.tscn"));

    const listed = expectOk(await callTool(client, "godot_scene_list_open"), "list");
    assert.equal(listed["current"], "res://scenes/main.tscn");
  });

  test("refuses missing files, non-scenes and escapes", async (t) => {
    if (!needsEditor(t)) return;
    expectError(await callTool(client, "godot_scene_open", { path: "scenes/missing.tscn" }), "NOT_FOUND", "missing");
    const notScene = expectError(await callTool(client, "godot_scene_open", { path: "scripts/main.gd" }), "INVALID_PATH", "gd");
    assert.match(String(notScene["hint"]), /\.tscn/);
    expectError(await callTool(client, "godot_scene_open", { path: "../x.tscn" }), "INVALID_PATH", "escape");
    expectError(await callTool(client, "godot_scene_open", { path: "" }), "INVALID_PATH", "empty");
  });
});

describe("godot_scene_save", () => {
  const sceneAbs = path.join(sandboxPath, "scenes", "main.tscn");

  test("saves the current scene without changing a clean file", async (t) => {
    if (!needsScene(t)) return;
    const before = await readFile(sceneAbs, "utf8");
    const body = expectOk(await callTool(client, "godot_scene_save", {}), "save");
    assert.equal(body["path"], "res://scenes/main.tscn");
    assert.equal(body["saved"], true);
    assert.equal(body["current"], "res://scenes/main.tscn");
    assert.equal(typeof body["was_unsaved"], "boolean");
    assert.ok(!asArray(body["unsaved_scenes"], "unsaved").includes("res://scenes/main.tscn"));
    assert.equal(await readFile(sceneAbs, "utf8"), before, "the editor's save is stable on an editor-written file");
  });

  test("saves a named open scene and all scenes", async (t) => {
    if (!needsScene(t)) return;
    const named = expectOk(await callTool(client, "godot_scene_save", { path: "res://scenes/main.tscn" }), "named");
    assert.equal(named["saved"], true);
    assert.equal(named["path"], "res://scenes/main.tscn");

    const all = expectOk(await callTool(client, "godot_scene_save", { all: true }), "all");
    assert.equal(all["all"], true);
    assert.ok(Array.isArray(all["saved"]));
    assert.ok(Array.isArray(all["unsaved_scenes"]));
  });

  test("refuses scenes that are not open and bad paths", async (t) => {
    if (!needsEditor(t)) return;
    const closed = expectError(await callTool(client, "godot_scene_save", { path: "scenes/other.tscn" }), "NOT_FOUND", "not open");
    assert.match(String(closed["hint"]), /godot_scene_open/);
    expectError(await callTool(client, "godot_scene_save", { path: "../x.tscn" }), "INVALID_PATH", "escape");
  });
});

describe("godot_editor_undo and godot_editor_redo", () => {
  const tmpRes = "res://scripts/_claude_undo_test.gd";
  const tmpAbs = path.join(sandboxPath, "scripts", "_claude_undo_test.gd");
  const first = "extends Node\n";
  const second = "extends Node2D\n";

  after(async () => {
    await rm(tmpAbs, { force: true });
    await rm(tmpAbs + ".uid", { force: true });
  });

  async function exists(): Promise<boolean> {
    return readFile(tmpAbs, "utf8").then(() => true, () => false);
  }

  test("undo removes a written file, a scene save does not bring it back, redo restores it", async (t) => {
    if (!needsScene(t)) return;
    expectOk(await callTool(client, "godot_script_write", { path: tmpRes, text: first }), "write");
    assert.equal(await exists(), true);

    const undo = expectOk(await callTool(client, "godot_editor_undo", {}), "undo");
    assert.equal(undo["requested"], 1);
    assert.equal(undo["performed"], 1);
    assert.deepEqual(undo["actions"], [{ history: "global", action: "Claude: write _claude_undo_test.gd" }]);
    assert.equal(undo["has_redo"], true);
    assert.equal(typeof undo["has_undo"], "boolean");
    assert.equal(await exists(), false, "undo deletes the file it created");

    expectOk(await callTool(client, "godot_scene_save", {}), "save after undo");
    assert.equal(await exists(), false, "the editor's save must not flush the undone script back");

    const redo = expectOk(await callTool(client, "godot_editor_redo", {}), "redo");
    assert.equal(redo["performed"], 1);
    assert.deepEqual(redo["actions"], [{ history: "global", action: "Claude: write _claude_undo_test.gd" }]);
    assert.equal(redo["has_redo"], false);
    assert.equal(redo["has_undo"], true);
    assert.equal(await readFile(tmpAbs, "utf8"), first);
  });

  test("steps walk several actions and stop when the history runs out", async (t) => {
    if (!needsScene(t)) return;
    expectOk(await callTool(client, "godot_script_write", { path: tmpRes, text: second }), "overwrite");
    assert.equal(await readFile(tmpAbs, "utf8"), second);

    const back = expectOk(await callTool(client, "godot_editor_undo", { steps: 1 }), "undo overwrite");
    assert.equal(back["performed"], 1);
    assert.equal(await readFile(tmpAbs, "utf8"), first, "undo of an overwrite restores the previous text");

    const redoMany = expectOk(await callTool(client, "godot_editor_redo", { steps: 50 }), "redo many");
    assert.equal(redoMany["requested"], 50);
    assert.equal(redoMany["performed"], 1, "only one action was undone");
    assert.equal(await readFile(tmpAbs, "utf8"), second);

    const both = expectOk(await callTool(client, "godot_editor_undo", { steps: 2 }), "undo both");
    assert.equal(both["performed"], 2);
    assert.equal(asArray(both["actions"], "actions").length, 2);
    assert.equal(await exists(), false);
    assert.equal(both["has_redo"], true);
  });

  test("rejects steps outside 1..50", async (t) => {
    if (!needsEditor(t)) return;
    const res = await client.callTool({ name: "godot_editor_undo", arguments: { steps: 0 } });
    assert.equal(res.isError, true, "zod rejects steps 0");
  });
});

describe("godot_editor_get_log", () => {
  test("returns recent lines from the editor or the bridge", async (t) => {
    if (!needsEditor(t)) return;
    const body = expectOk(await callTool(client, "godot_editor_get_log", { count: 500 }), "log");
    const lines = asArray(body["lines"], "lines");
    assert.ok(["editor", "bridge"].includes(String(body["source"])));
    assert.ok(Number(body["total"]) >= lines.length);
    // The suite's own hello is logged; the startup line may be gone, since Play clears the panel.
    assert.ok(lines.some((l) => String(l).includes("[claude_bridge] info: client connected")), "the bridge's log reaches the Output panel");

    const one = expectOk(await callTool(client, "godot_editor_get_log", { count: 1 }), "one");
    assert.equal(asArray(one["lines"], "lines").length, 1);
    assert.equal(asArray(one["lines"], "lines")[0], lines[lines.length - 1], "count takes from the end");
  });

  test("source=bridge is only the addon's lines", async (t) => {
    if (!needsEditor(t)) return;
    const body = expectOk(await callTool(client, "godot_editor_get_log", { source: "bridge" }), "bridge");
    assert.equal(body["source"], "bridge");
    const lines = asArray(body["lines"], "lines");
    assert.ok(lines.length > 0);
    for (const l of lines) assert.match(String(l), /^\[claude_bridge\] /);
  });
});
