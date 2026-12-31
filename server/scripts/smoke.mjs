#!/usr/bin/env node
// Smoke test: spawn the built server over stdio as a real MCP client,
// list tools, then call each read tool. Needs the Godot editor open on the
// project with a scene loaded.
// Usage: node scripts/smoke.mjs [projectPath]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.resolve(here, "..", "dist", "index.js");
const project = path.resolve(process.argv[2] ?? path.join(here, "..", "..", "sandbox"));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry, "--project", project],
  stderr: "inherit",
});
const client = new Client({ name: "smoke", version: "0.0.0" });
await client.connect(transport);

const tools = await client.listTools();
console.log("tools:", tools.tools.map((t) => t.name).join(", "));

// [tool, args, expectError]
const calls = [
  ["godot_ping", {}],
  ["godot_project_get_info", {}],
  ["godot_scene_open", { path: "scenes/main.tscn" }],
  ["godot_scene_list_open", {}],
  ["godot_scene_get_tree", { include_properties: true }],
  ["godot_scene_get_tree", { root: "Player", depth: 0 }],
  ["godot_node_get_properties", { path: "Player", only_modified: true }],
  ["godot_node_get_properties", { path: "." }],
  ["godot_project_list_files", {}],
  ["godot_project_list_files", { glob: "*.gd", type: "GDScript" }],
  ["godot_script_read", { path: "scripts/main.gd" }],
  ["godot_script_read", { path: "res://scenes/main.tscn", max_bytes: 64 }],
  ["godot_script_search", { pattern: "func _process\\(", context: 1 }],
  ["godot_script_search", { pattern: "color", glob: "*.tscn", case_sensitive: false }],
  ["godot_editor_get_log", { count: 5 }],
  ["godot_editor_get_log", { count: 3, source: "bridge" }],
  ["godot_script_search", { pattern: "(" }, true],
  ["godot_scene_get_tree", { root: "DoesNotExist" }, true],
  ["godot_script_read", { path: "../CLAUDE.md" }, true],
  ["godot_script_read", { path: "/etc/hosts" }, true],
  ["godot_script_read", { path: "scripts" }, true],
  ["godot_scene_open", { path: "scenes/missing.tscn" }, true],
  ["godot_scene_open", { path: "scripts/main.gd" }, true],
  ["godot_scene_save", { path: "scenes/missing.tscn" }, true],
  ["godot_node_create", { type: "NotAClass" }, true],
  ["godot_node_set_property", { path: "Player", properties: { color: 5 } }, true],
  ["godot_node_delete", { path: "Player" }, true],
  ["godot_node_list_signals", { path: "Player" }],
  ["godot_node_connect_signal", { path: "Player", signal: "nope", target: "." }, true],
  ["godot_node_attach_script", { path: "Player", script: "scenes/main.tscn" }, true],
  ["godot_editor_select_nodes", {}],
  ["godot_scene_create", { path: "scenes/main.tscn" }, true],
  ["godot_scene_instantiate", { scene: "scenes/main.tscn" }, true],
  ["godot_scene_close", { path: "scenes/missing.tscn" }, true],
  ["godot_run_status", {}],
  ["godot_run_stop", {}, true],
  ["godot_run_start", { scene: "scenes/missing.tscn" }, true],
  ["godot_game_get_tree", {}, true],
  ["godot_game_get_node", { path: "Player" }, true],
  ["godot_game_capture_screenshot", {}, true],
  ["godot_game_send_input", { events: [{ type: "action", action: "ui_right" }] }, true],
  ["godot_game_pause", {}, true],
  ["godot_game_step", { frames: 2 }, true],
  ["godot_game_set_property", { path: "Player", properties: { visible: false } }, true],
  ["godot_project_get_setting", { name: "nope/nothing" }, true],
  ["godot_project_set_setting", { name: "claude_test/x", value: 1 }, true],
  ["godot_project_set_setting", { name: "no-slash", value: 1, confirm: true }, true],
  ["godot_project_set_setting", { name: "display/window/size/viewport_width", value: "wide", confirm: true }, true],
  ["godot_input_set_action", { name: "_claude_smoke", events: [{ type: "key", key: "NotAKey" }] }, true],
  ["godot_input_remove_action", { name: "ui_accept" }, true],
  ["godot_input_remove_action", { name: "_claude_missing" }, true],
  ["godot_resource_read", { path: "res://nope.tres" }, true],
  ["godot_resource_create", { type: "Node2D", path: "res://x.tres" }, true],
  ["godot_resource_create", { type: "Gradient", path: "res://x.txt" }, true],
  ["godot_resource_create", { type: "Gradient", path: "../x.tres" }, true],
  ["godot_resource_set_property", { path: "res://scenes/main.tscn", properties: { x: 1 } }, true],
  ["godot_resource_get_import_settings", { path: "res://scripts/main.gd" }, true],
  ["godot_script_get_class_info", { class: "NotAClass" }, true],
  ["godot_game_call_method", { path: ".", method: "get_child_count" }, true],
];

let failed = false;
for (const [name, args, expectError = false] of calls) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content[0]?.text ?? "";
  console.log(`\n${name} ${JSON.stringify(args)} ->\n${text}`);
  if (Boolean(res.isError) !== expectError) {
    failed = true;
    console.log(`!! expected ${expectError ? "an error" : "success"}`);
  }
}

await client.close();
process.exit(failed ? 1 : 0);
