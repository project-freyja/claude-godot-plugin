# Status

Read this first. Update it at the end of every session.

**Last updated:** 2026-12-31 (session 2)

## Where we are

Phase 1, See the project, nearly complete. Eight read-only tools work
against the sandbox: `godot_project_get_info`, `godot_project_list_files`,
`godot_scene_list_open`, `godot_scene_get_tree` (with `root`, `depth`,
`include_properties`), `godot_node_get_properties` (full inspector view of
one node, with defaults and hints), `godot_script_read` (any text file in
the project), `godot_script_search` (regex with context) and
`godot_editor_get_log` (reads the Output panel itself, falls back to the
bridge log). Shared helpers: `property_reader.gd` for properties,
`edited_scene.gd` for scene-relative paths, `project_paths.gd` for the
res:// path guard and file walk (decision 012).

Tests exist on three layers (decision 013, commands in
`docs/CONVENTIONS.md`): 19 server unit tests with an in-process fake editor,
18 GDScript tests for the codec and path guard, and 21 integration tests
that call every tool through the built server. All pass against Godot 4.7,
from the user's terminal as well.

Phase 1's exit test is met: from a live Claude Code session,
`godot_scene_get_tree` described the sandbox scene with nothing pasted
(2026-12-31). Only `godot_script_get_errors` is left from the Phase 1 list. The `Codec` helper
(`addons/claude_bridge/codec.gd`) tags non-JSON Variants and decodes them
back. Application error codes now reach Claude as the string
codes in `docs/TOOLS.md` instead of a generic `GODOT_ERROR`. All verified
with `server/scripts/smoke.mjs`, which now exercises every read tool and one
expected `NOT_FOUND`.

Phase 0 was closed earlier the same day: `godot_ping` round-trips from an
interactive Claude Code session; with the editor closed the tool returns a
structured `BRIDGE_DISCONNECTED` error with a hint.

Observed: after launching the editor the bridge takes roughly ten seconds to
start listening. A ping in that window returns `BRIDGE_DISCONNECTED`.

Note: Claude Code starts the `godot` MCP server once per session, so tools
added mid-session are not visible to the session's own `mcp__godot__*`
tools until the server restarts. In practice it picked the new tools up
after the integration suite rebuilt `dist/`; if it does not, test with the
integration suite and confirm from a fresh session.

## Done

- Repo, layout, docs
- `sandbox/`: minimal Godot 4.7 project, one scene, one script, addon symlink
- `server/`: TypeScript MCP server, `BridgeClient` with token handshake,
  reconnect and timeouts, `forward()` helper for read tools, smoke test
- `addons/claude_bridge/`: EditorPlugin, loopback WebSocket server, JSON-RPC
  dispatcher with application error codes, `session.hello`, `system.ping`,
  token file, ring-buffer log, `codec.gd`
- Tools: `godot_ping`, `godot_project_get_info`, `godot_project_list_files`,
  `godot_scene_list_open`, `godot_scene_get_tree`,
  `godot_node_get_properties`, `godot_script_read`, `godot_script_search`,
  `godot_editor_get_log` (2026-12-31)
- Tests: `server/test/unit`, `server/test/integration`, `sandbox/tests`
  (2026-12-31)

## In progress

Phase 1 read-only tools. Remaining from the plan: `godot_script_get_errors`.

## Next up

1. `godot_script_get_errors`: needs a way to read parse errors; check
   `ScriptEditor` and `EditorInterface.get_script_editor()` in 4.7
2. Phase 2 opener: `godot_scene_open`, which also lets the integration
   suite open `main.tscn` itself instead of relying on editor state
3. Forward `ClaudeBridgeLog` lines as JSON-RPC notifications
4. Consider a short connect retry in `BridgeClient` so a ping during editor
   startup waits instead of failing

## Open questions

- License (MIT suggested, none chosen)
- Game repo location: separate repo is the plan, sandbox stays throwaway
- Port and token configurable from the editor UI, or config only

## Environment notes

- Godot 4.7.stable at `/Applications/Godot.app`
- Node v23.9.0, npm 11.5.2
- Home directory is itself a git repo; this is a nested repo inside it
- Shell profile prints `[MC] Loading theme: default` on every command; ignore it
- No standalone `claude` CLI. Bundled binary path is in `docs/CONVENTIONS.md`
- Launch the editor from the repo root with the command in
  `docs/CONVENTIONS.md`; the bridge log line `[claude_bridge] info: listening`
  on stdout confirms the addon started
