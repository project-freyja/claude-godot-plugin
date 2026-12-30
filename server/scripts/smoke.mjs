#!/usr/bin/env node
// Smoke test: spawn the built server over stdio as a real MCP client,
// list tools, call godot_ping. Needs the Godot editor open on the project.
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

const res = await client.callTool({ name: "godot_ping", arguments: {} });
console.log("godot_ping ->", res.content[0]?.text);

await client.close();
process.exit(res.isError ? 1 : 0);
