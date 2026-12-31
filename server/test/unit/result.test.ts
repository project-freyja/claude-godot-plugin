import assert from "node:assert/strict";
import { test } from "node:test";
import { ERROR_CODES, fail, isErrorCode, ok, toMcp } from "../../src/result.js";

test("ok spreads the value under ok: true", () => {
  assert.deepEqual(ok({ a: 1 }), { ok: true, a: 1 });
});

test("fail omits hint when absent", () => {
  assert.deepEqual(fail("NOT_FOUND", "nope"), { ok: false, code: "NOT_FOUND", message: "nope" });
  assert.deepEqual(fail("NOT_FOUND", "nope", "try x"), {
    ok: false,
    code: "NOT_FOUND",
    message: "nope",
    hint: "try x",
  });
});

test("toMcp emits one JSON text block and flags errors", () => {
  const good = toMcp(ok({ n: 1 }));
  assert.equal(good.isError, undefined);
  assert.equal(good.content.length, 1);
  const goodText = good.content[0];
  assert.ok(goodText?.type === "text", "a text block");
  assert.deepEqual(JSON.parse(goodText.text), { ok: true, n: 1 });

  const bad = toMcp(fail("TIMEOUT", "slow"));
  assert.equal(bad.isError, true);
  const badText = bad.content[0];
  assert.ok(badText?.type === "text", "a text block");
  assert.deepEqual(JSON.parse(badText.text), { ok: false, code: "TIMEOUT", message: "slow" });
});

test("isErrorCode accepts every documented code and nothing else", () => {
  for (const code of ERROR_CODES) assert.ok(isErrorCode(code), code);
  assert.ok(!isErrorCode("NOPE"));
  assert.ok(!isErrorCode(42));
  assert.ok(!isErrorCode(undefined));
});
