import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../../src/config.js";

test("defaults to cwd and port 6505", () => {
  const saved = process.env["GODOT_PROJECT_PATH"];
  const savedPort = process.env["GODOT_BRIDGE_PORT"];
  delete process.env["GODOT_PROJECT_PATH"];
  delete process.env["GODOT_BRIDGE_PORT"];
  try {
    const c = loadConfig([]);
    assert.equal(c.projectPath, process.cwd());
    assert.equal(c.bridgePort, 6505);
    assert.equal(c.tokenPath, path.join(process.cwd(), ".godot", "claude_bridge", "token"));
  } finally {
    if (saved !== undefined) process.env["GODOT_PROJECT_PATH"] = saved;
    if (savedPort !== undefined) process.env["GODOT_BRIDGE_PORT"] = savedPort;
  }
});

test("--project and --port win over env", () => {
  process.env["GODOT_PROJECT_PATH"] = "/env/project";
  process.env["GODOT_BRIDGE_PORT"] = "7000";
  try {
    const c = loadConfig(["--project", "/arg/project", "--port", "7001"]);
    assert.equal(c.projectPath, path.resolve("/arg/project"));
    assert.equal(c.bridgePort, 7001);
    const fromEnv = loadConfig([]);
    assert.equal(fromEnv.projectPath, path.resolve("/env/project"));
    assert.equal(fromEnv.bridgePort, 7000);
  } finally {
    delete process.env["GODOT_PROJECT_PATH"];
    delete process.env["GODOT_BRIDGE_PORT"];
  }
});

test("relative --project resolves against cwd", () => {
  const c = loadConfig(["--project", "sandbox"]);
  assert.equal(c.projectPath, path.resolve(process.cwd(), "sandbox"));
});

test("rejects a bad port", () => {
  assert.throws(() => loadConfig(["--port", "abc"]), /Invalid bridge port/);
  assert.throws(() => loadConfig(["--port", "70000"]), /Invalid bridge port/);
  assert.throws(() => loadConfig(["--port", "0"]), /Invalid bridge port/);
});
