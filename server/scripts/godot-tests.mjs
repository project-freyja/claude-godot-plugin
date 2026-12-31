#!/usr/bin/env node
// Runs the GDScript tests in sandbox/tests with a headless Godot.
// Usage: node scripts/godot-tests.mjs   (GODOT_BIN overrides the binary)
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sandbox = path.resolve(here, "..", "..", "sandbox");
const godot = process.env.GODOT_BIN ?? "/Applications/Godot.app/Contents/MacOS/Godot";

if (!existsSync(godot)) {
  console.error(`Godot binary not found at ${godot}. Set GODOT_BIN.`);
  process.exit(2);
}

const result = spawnSync(godot, ["--headless", "--path", sandbox, "--script", "res://tests/run.gd"], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
