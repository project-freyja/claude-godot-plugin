# Conventions

These keep the codebase consistent across many short sessions. When a rule
here is wrong, change the rule, then the code.

## Repo

- One concern per commit. Subject line imperative, under 60 characters, no
  trailing period. Body says why, not what.
- Branch names: `feat/<thing>`, `fix/<thing>`, `docs/<thing>`. Small work can
  land on `main` directly while the project is solo.
- Docs live in `docs/`. No stray markdown elsewhere except `README.md` and
  `CLAUDE.md`.
- Every MCP tool is specified in `docs/TOOLS.md` before or alongside its
  implementation.

## GDScript (addon)

- Godot 4.7. Static typing on every variable, parameter and return.
- `snake_case` for variables, functions, signals, files. `PascalCase` for
  classes and node names. `SCREAMING_SNAKE` for constants.
- Private members prefixed `_`. No `class_name` unless another file needs the
  type.
- One class per file. File name matches the class in snake_case.
- `@tool` only on scripts that must run in the editor.
- Editor mutations go through `EditorUndoRedoManager` with a human-readable
  action name, so every change Claude makes is one undo step.
- Never `print()` in shipped addon code. Use the bridge logger
  (`ClaudeBridgeLog.info/warn/error`) so output is also returned to the MCP
  server.
- JSON over the wire uses the Godot `JSON` class. Variants that do not
  round-trip (Vector2, Color, NodePath, Object refs) are serialized by the
  bridge's `Codec` helper, never ad hoc.

## TypeScript (server)

- Node 22+, ESM, `strict: true`. No `any`; use `unknown` and narrow.
- Every tool input is a zod schema. The schema is the documentation; keep
  `.describe()` on every field.
- Tools are thin: validate, forward to the bridge, shape the response. Logic
  that touches the editor belongs in GDScript.
- Errors returned to Claude are structured: `{ ok: false, code, message,
  hint? }`. Codes are listed in `docs/TOOLS.md`.
- Format with Prettier defaults, lint with ESLint recommended. No style
  arguments.

## Tool naming

`godot_<area>_<verb>` where area is one of:
`project`, `scene`, `node`, `script`, `resource`, `run`, `game`, `editor`.

Verbs: `get`, `list`, `set`, `create`, `delete`, `move`, `start`, `stop`,
`send`, `capture`, `search`.

Examples: `godot_scene_get_tree`, `godot_node_set_property`,
`godot_run_start`, `godot_game_capture_screenshot`.

## Wire protocol

- MCP server to addon: JSON-RPC 2.0 over a local WebSocket, default port
  `6505`, loopback only.
- Method names mirror tool names without the `godot_` prefix
  (`scene.get_tree`).
- Runtime (the running game) connects to the same bridge on a second channel
  and identifies itself with `{"role":"runtime"}` on connect.
- Binary payloads (screenshots) are base64 PNG in the JSON result. Keep them
  small by default (max 1280 px on the long edge unless asked).

## Dev loop

All from the repo root.

```bash
# start the MCP server in dev mode (watches server/src)
npm --prefix server run dev
```

```bash
# open the sandbox project in the editor with the addon enabled
/Applications/Godot.app/Contents/MacOS/Godot --path sandbox --editor
```

```bash
# build the server (dist/ is what Claude Code runs)
npm --prefix server run build
```

```bash
# headless editor, for testing without a window
/Applications/Godot.app/Contents/MacOS/Godot --headless --editor --path sandbox
```

```bash
# smoke test: real MCP client over stdio, calls godot_ping (editor must be open)
node server/scripts/smoke.mjs sandbox
```

### Tests

Three layers, no test framework dependencies (decision 013).

```bash
# everything: unit, GDScript, then integration (builds first)
npm --prefix server test
```

```bash
# server unit tests: config, result shaping, BridgeClient against an in-process fake editor
npm --prefix server run test:unit
```

```bash
# GDScript tests for codec.gd and project_paths.gd, headless, no editor needed
npm --prefix server run test:godot
```

```bash
# integration: the built server over stdio against an editor on sandbox/
npm --prefix server run test:integration
```

The integration suite reuses an editor that is already serving the sandbox
(your open one); otherwise it launches a headless editor with
`res://scenes/main.tscn` open and stops it afterwards. Scene tests skip with
a message when the editor is up but another scene is current. Set
`GODOT_BIN` if Godot is not at `/Applications/Godot.app`.

The server itself takes `--godot <path>` or `GODOT_BIN` for the binary
`godot_run_start` launches; without either it uses the executable the
editor reports over the bridge.

`GODOT_MCP_DEBUG_LSP=1` makes the server log every language-server frame
to stderr and makes the integration helper show the server's stderr.
`GODOT_MCP_TRACE=1` makes the integration helper print each tool call as it
is made, which finds the call a hung run is stuck on. The Phase 3 exit
test opens a game window for a few seconds, since screenshots need
rendering; `GODOT_MCP_NO_WINDOW=1` skips it, as a Linux machine without
`DISPLAY` does on its own. `test/helpers/png.ts` decodes a screenshot's
PNG (8-bit, non-interlaced) so a test can read pixels without an image
dependency.

Give every `assert.ok` a message. Without one, Node re-reads the test
source to print the failed expression, and under `tsx` that lookup never
returns when the expression contains an `await`, so the run hangs instead
of failing. Prefer `assert.equal`, `assert.match` or `assert.deepEqual`,
which print both values.

Every tool gets integration tests for its happy path, each param, and each
documented error code. GDScript helpers that do not need the editor get a
test script in `sandbox/tests/`, listed in `sandbox/tests/run.gd`. Server
code with logic gets a unit test; the thin tool registrations do not.

Registration with Claude Code is the committed `.mcp.json` at the repo root
(project scope). Claude Code reads it when a session opens in this folder and
asks you to approve the `godot` server once. Paths in it are relative to the
repo root, which is the working directory Claude Code gives the server.

```bash
# see what Claude Code thinks of the registered server
"/Users/kevindavis/Library/Application Support/Claude/claude-code/2.1.358/2e91923ba1d1/claude.app/Contents/MacOS/claude" mcp list
```

There is no standalone `claude` CLI on this machine; the desktop app bundles
one at the path above (version folder changes with app updates). A headless
`claude -p` run started from inside a Code session cannot use the app's
sign-in, so test the round trip from an interactive session, not a script.

For the real game project later, copy `.mcp.json` into that repo and point
`--project` at `.` and `server/dist/index.js` at this repo by absolute path.

The addon is symlinked into `sandbox/addons/claude_bridge`, so edits to
`addons/claude_bridge/` are live in the sandbox. Restart the editor (or
disable and re-enable the plugin) to reload `@tool` scripts.
