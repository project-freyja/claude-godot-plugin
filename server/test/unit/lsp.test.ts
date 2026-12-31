import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { LspClient, LspError } from "../../src/lsp.js";
import { FakeLsp } from "../helpers/fake_lsp.js";

const fake = new FakeLsp();
before(() => fake.start());
after(() => fake.stop());
beforeEach(() => {
  fake.received.length = 0;
  fake.splitFrames = false;
  fake.setDiagnostics(() => []);
});

const rawError = {
  range: { start: { line: 2, character: 11 }, end: { line: 2, character: 12 } },
  severity: 1,
  message: 'Expected expression after "+" operator.',
  source: "gdscript",
  code: 0,
};
const rawWarning = {
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
  severity: 2,
  message: "(UNUSED_VARIABLE): x",
};

async function expectLspError(p: Promise<unknown>): Promise<LspError["toolError"]> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof LspError, `expected LspError, got ${String(err)}`);
    return err.toolError;
  }
  assert.fail("expected rejection");
}

test("initializes, opens the document with its text, maps diagnostics to 1-based positions, closes", async () => {
  fake.setDiagnostics((p, text) => (text.includes("+\n") ? [rawError, rawWarning] : []));
  const client = new LspClient(fake.config("/proj"));
  try {
    const diags = await client.diagnose("/proj/scripts/a.gd", "extends Node\nfunc f():\n\tvar x = 1 +\n");
    assert.deepEqual(diags, [
      { line: 3, column: 12, end_line: 3, end_column: 13, severity: "error", message: 'Expected expression after "+" operator.' },
      { line: 1, column: 1, end_line: 1, end_column: 6, severity: "warning", message: "(UNUSED_VARIABLE): x" },
    ]);
    await new Promise((r) => setTimeout(r, 20)); // didClose is sent after diagnose resolves
    const methods = fake.received.map((r) => r.method);
    assert.deepEqual(methods, ["initialize", "initialized", "textDocument/didOpen", "textDocument/didClose"]);
    const init = fake.received[0]!.params as { rootUri: string };
    assert.equal(init.rootUri, "file:///proj");
    const open = fake.received[2]!.params as { textDocument: { uri: string; languageId: string; text: string } };
    assert.equal(open.textDocument.uri, "file:///proj/scripts/a.gd");
    assert.equal(open.textDocument.languageId, "gdscript");
    assert.match(open.textDocument.text, /var x = 1 \+/);
  } finally {
    client.close();
  }
});

test("a clean file yields an empty list and reuses the connection", async () => {
  const client = new LspClient(fake.config("/proj"));
  try {
    assert.deepEqual(await client.diagnose("/proj/a.gd", "extends Node\n"), []);
    assert.deepEqual(await client.diagnose("/proj/b.gd", "extends Node\n"), []);
    assert.equal(fake.received.filter((r) => r.method === "initialize").length, 1);
  } finally {
    client.close();
  }
});

test("reassembles frames split across TCP writes", async () => {
  fake.splitFrames = true;
  fake.setDiagnostics(() => [rawError]);
  const client = new LspClient(fake.config("/proj"));
  try {
    const diags = await client.diagnose("/proj/a.gd", "x");
    assert.equal(diags.length, 1);
    assert.equal(diags[0]!.line, 3);
  } finally {
    client.close();
  }
});

test("times out when the server never publishes", async () => {
  fake.setDiagnostics(() => "silent");
  const client = new LspClient(fake.config("/proj"));
  try {
    const err = await expectLspError(client.diagnose("/proj/a.gd", "x", 60));
    assert.equal(err.code, "TIMEOUT");
    assert.match(err.message, /language server did not report/);
  } finally {
    client.close();
  }
});

test("nothing listening is LSP_DISCONNECTED with the settings hint", async () => {
  const gone = new FakeLsp();
  await gone.start();
  const config = gone.config();
  await gone.stop();
  const client = new LspClient(config);
  try {
    const err = await expectLspError(client.diagnose("/tmp/fake-project/a.gd", "x"));
    assert.equal(err.code, "LSP_DISCONNECTED");
    assert.match(err.message, new RegExp(`127\\.0\\.0\\.1:${config.lspPort}`));
    assert.match(err.hint ?? "", /Language Server/);
  } finally {
    client.close();
  }
});

test("a dropped connection rejects the pending request and reconnects next time", async () => {
  fake.setDiagnostics(() => "silent");
  const client = new LspClient(fake.config("/proj"));
  try {
    const pending = client.diagnose("/proj/a.gd", "x", 2_000);
    await new Promise((r) => setTimeout(r, 30));
    fake.dropClients();
    const err = await expectLspError(pending);
    assert.equal(err.code, "LSP_DISCONNECTED");
    fake.setDiagnostics(() => []);
    assert.deepEqual(await client.diagnose("/proj/a.gd", "x"), []);
    assert.equal(fake.received.filter((r) => r.method === "initialize").length, 2);
  } finally {
    client.close();
  }
});

test("ignores diagnostics for files it did not ask about", async () => {
  fake.setDiagnostics(() => [rawError]);
  const client = new LspClient(fake.config("/proj"));
  try {
    // The fake always publishes for the opened uri; the client keys by path, so a
    // second unrelated diagnose must not receive the first one's result.
    const first = await client.diagnose("/proj/a.gd", "x");
    fake.setDiagnostics(() => []);
    const second = await client.diagnose("/proj/b.gd", "y");
    assert.equal(first.length, 1);
    assert.equal(second.length, 0);
  } finally {
    client.close();
  }
});
