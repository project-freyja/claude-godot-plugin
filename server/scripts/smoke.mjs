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

const calls = [
  ["godot_ping", {}],
  ["godot_project_get_info", {}],
  ["godot_scene_list_open", {}],
  ["godot_scene_get_tree", { include_properties: true }],
  ["godot_scene_get_tree", { root: "Player", depth: 0 }],
  ["godot_node_get_properties", { path: "Player", only_modified: true }],
  ["godot_node_get_properties", { path: "." }],
  ["godot_scene_get_tree", { root: "DoesNotExist" }],
];

let failed = false;
for (const [name, args] of calls) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content[0]?.text ?? "";
  console.log(`\n${name} ${JSON.stringify(args)} ->\n${text}`);
  // The last call is expected to fail with NOT_FOUND; everything else must pass.
  const expectError = args.root === "DoesNotExist";
  if (Boolean(res.isError) !== expectError) failed = true;
}

await client.close();
process.exit(failed ? 1 : 0);
