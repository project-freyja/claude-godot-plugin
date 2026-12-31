import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { BridgeClient, BridgeError } from "../../src/bridge.js";
import { FakeBridge } from "../helpers/fake_bridge.js";

const fake = new FakeBridge();
before(() => fake.start());
after(() => fake.stop());
beforeEach(() => {
  fake.received.length = 0;
  fake.setResponder(() => ({ result: {} }));
});

async function expectBridgeError(p: Promise<unknown>): Promise<BridgeError["toolError"]> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof BridgeError, `expected BridgeError, got ${String(err)}`);
    return err.toolError;
  }
  assert.fail("expected the call to reject");
}

test("connects with the token, then forwards calls and results", async () => {
  fake.setResponder((req) => ({ result: { echoed: req.params, method: req.method } }));
  const client = new BridgeClient(fake.config);
  try {
    const result = await client.call("scene.get_tree", { depth: 2 });
    assert.deepEqual(result, { echoed: { depth: 2 }, method: "scene.get_tree" });
    assert.equal(fake.received[0]?.method, "session.hello");
    assert.deepEqual(fake.received[0]?.params, {
      token: fake.token,
      role: "server",
      client: "claude-godot-mcp/0.1.0",
    });
    assert.equal(fake.received[1]?.method, "scene.get_tree");
    assert.ok(client.isConnected);
  } finally {
    client.close();
  }
});

test("maps error.data.code and hint to the tool error", async () => {
  fake.setResponder(() => ({
    error: { code: -32004, message: "No node at 'X'", data: { code: "NOT_FOUND", hint: "list first" } },
  }));
  const client = new BridgeClient(fake.config);
  try {
    const err = await expectBridgeError(client.call("scene.get_tree", { root: "X" }));
    assert.deepEqual(err, { ok: false, code: "NOT_FOUND", message: "No node at 'X'", hint: "list first" });
  } finally {
    client.close();
  }
});

test("an error without data.code becomes GODOT_ERROR", async () => {
  fake.setResponder(() => ({ error: { code: -32601, message: "Unknown method: nope" } }));
  const client = new BridgeClient(fake.config);
  try {
    const err = await expectBridgeError(client.call("nope"));
    assert.equal(err.code, "GODOT_ERROR");
    assert.equal(err.message, "Unknown method: nope");
    assert.equal(err.hint, undefined);
  } finally {
    client.close();
  }
});

test("an unknown data.code falls back to GODOT_ERROR", async () => {
  fake.setResponder(() => ({ error: { code: -32000, message: "x", data: { code: "MADE_UP" } } }));
  const client = new BridgeClient(fake.config);
  try {
    const err = await expectBridgeError(client.call("x"));
    assert.equal(err.code, "GODOT_ERROR");
  } finally {
    client.close();
  }
});

test("times out when the editor never answers", async () => {
  fake.setResponder(() => "ignore");
  const client = new BridgeClient(fake.config);
  try {
    const err = await expectBridgeError(client.call("slow", {}, 50));
    assert.equal(err.code, "TIMEOUT");
    assert.match(err.message, /slow did not answer within 50 ms/);
  } finally {
    client.close();
  }
});

test("delivers notifications to handlers", async () => {
  const client = new BridgeClient(fake.config);
  try {
    const seen: Array<[string, unknown]> = [];
    client.onNotification((method, params) => seen.push([method, params]));
    await client.call("system.ping");
    fake.notify("log.line", { level: "info", text: "hello" });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(seen, [["log.line", { level: "info", text: "hello" }]]);
  } finally {
    client.close();
  }
});

test("reconnects on the next call after the editor drops the socket", async () => {
  const client = new BridgeClient(fake.config);
  try {
    await client.call("system.ping");
    fake.dropClients();
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(!client.isConnected);
    await client.call("system.ping");
    assert.ok(client.isConnected);
    const hellos = fake.received.filter((r) => r.method === "session.hello");
    assert.equal(hellos.length, 2);
  } finally {
    client.close();
  }
});

test("pending calls are rejected when the socket closes", async () => {
  fake.setResponder(() => "ignore");
  const client = new BridgeClient(fake.config);
  try {
    const pending = client.call("slow", {}, 5_000);
    await new Promise((r) => setTimeout(r, 50));
    fake.dropClients();
    const err = await expectBridgeError(pending);
    assert.equal(err.code, "BRIDGE_DISCONNECTED");
  } finally {
    client.close();
  }
});

test("missing token file is BRIDGE_DISCONNECTED with a hint", async () => {
  const noToken = new FakeBridge();
  await noToken.start(false);
  const client = new BridgeClient(noToken.config);
  try {
    const err = await expectBridgeError(client.call("system.ping"));
    assert.equal(err.code, "BRIDGE_DISCONNECTED");
    assert.match(err.message, /No session token/);
    assert.ok(err.hint);
  } finally {
    client.close();
    await noToken.stop();
  }
});

test("nothing listening is BRIDGE_DISCONNECTED naming the url", async () => {
  const gone = new FakeBridge();
  await gone.start();
  const config = gone.config;
  await gone.stop();
  const client = new BridgeClient(config);
  try {
    const err = await expectBridgeError(client.call("system.ping"));
    assert.equal(err.code, "BRIDGE_DISCONNECTED");
    assert.match(err.message, new RegExp(`ws://127\\.0\\.0\\.1:${config.bridgePort}/`));
    assert.match(err.hint ?? "", /Godot editor open/);
  } finally {
    client.close();
  }
});

test("a wrong token is refused by the editor", async () => {
  const strict = new FakeBridge();
  await strict.start();
  const { writeFile } = await import("node:fs/promises");
  await writeFile(strict.config.tokenPath, "stale-token");
  const client = new BridgeClient(strict.config);
  try {
    const err = await expectBridgeError(client.call("system.ping"));
    assert.equal(err.code, "GODOT_ERROR");
    assert.match(err.message, /Invalid session token/);
  } finally {
    client.close();
    await strict.stop();
  }
});
