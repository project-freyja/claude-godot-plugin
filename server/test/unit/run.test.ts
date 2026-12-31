import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { OutputBuffer, parseGodotErrors, type OutputLine } from "../../src/run.js";

function lines(stream: "stdout" | "stderr", ...texts: string[]): OutputLine[] {
  return texts.map((text, i) => ({ seq: i + 1, stream, text, t_ms: i }));
}

describe("parseGodotErrors", () => {
  test("groups a script error with its at: line", () => {
    const errors = parseGodotErrors(
      lines(
        "stderr",
        "SCRIPT ERROR: Invalid call. Nonexistent function 'get_name' in base 'Nil'.",
        "          at: _ready (res://scripts/crash.gd:5)",
        "Godot Engine v4.7.stable.official",
      ),
    );
    assert.deepEqual(errors, [
      {
        seq: 1,
        kind: "script_error",
        message: "Invalid call. Nonexistent function 'get_name' in base 'Nil'.",
        at: { func: "_ready", file: "res://scripts/crash.gd", line: 5 },
        detail: [],
      },
    ]);
  });

  test("keeps backtrace lines as detail and separates consecutive errors", () => {
    const errors = parseGodotErrors(
      lines(
        "stderr",
        "ERROR: Condition \"!is_inside_tree()\" is true.",
        "   at: get_global_transform (scene/2d/node_2d.cpp:250)",
        "USER WARNING: slow frame",
        "   at: _process (res://a.gd:9)",
        "   GDScript backtrace (most recent call first):",
        "   [0] _process (res://a.gd:9)",
        "plain line",
      ),
    );
    assert.equal(errors.length, 2);
    assert.equal(errors[0]?.kind, "error");
    assert.equal(errors[0]?.at?.file, "scene/2d/node_2d.cpp");
    assert.equal(errors[1]?.kind, "user_warning");
    assert.deepEqual(errors[1]?.detail, ["GDScript backtrace (most recent call first):", "[0] _process (res://a.gd:9)"]);
  });

  test("ignores stdout even when it looks like an error", () => {
    assert.deepEqual(parseGodotErrors(lines("stdout", "ERROR: not really")), []);
  });
});

describe("OutputBuffer", () => {
  test("splits chunks into lines and holds a partial line until it completes", () => {
    const b = new OutputBuffer();
    b.push("stdout", "one\ntw", 1);
    assert.deepEqual(b.all().map((l) => l.text), ["one"]);
    b.push("stdout", "o\r\nthree", 2);
    assert.deepEqual(b.all().map((l) => l.text), ["one", "two"]);
    b.flush(3);
    assert.deepEqual(b.all().map((l) => [l.seq, l.text]), [[1, "one"], [2, "two"], [3, "three"]]);
    assert.equal(b.total, 3);
  });

  test("evicts the oldest lines past capacity and reports the oldest seq kept", () => {
    const b = new OutputBuffer(3);
    b.push("stderr", "a\nb\nc\nd\ne\n", 0);
    assert.deepEqual(b.all().map((l) => l.text), ["c", "d", "e"]);
    assert.equal(b.oldest, 3);
    assert.equal(b.total, 5);
    assert.deepEqual(b.after(4).map((l) => l.text), ["e"]);
    assert.deepEqual(b.tail(2).map((l) => l.text), ["d", "e"]);
  });
});
