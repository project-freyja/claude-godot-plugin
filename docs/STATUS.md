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

Only `godot_script_get_errors` is left from the Phase 1 list. Next session
starts with a test suite for the tools so far. The `Codec` helper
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

Note for the next session: Claude Code starts the `godot` MCP server once
per session, so tools added since the session began are not visible to the
session's own `mcp__godot__*` tools until it restarts. Test new tools with
`smoke.mjs`, then confirm from a fresh session.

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

## In progress

Phase 1 read-only tools. Remaining from the plan: `godot_script_get_errors`.
Uncommitted in the working tree: list_files, script_read, script_search,
editor_get_log and the shared file walk.

## Next up

1. Tests: an automated suite that drives the built server against a
   headless editor on `sandbox/` and asserts on each tool's shape and
   error codes. `smoke.mjs` is the seed; it already calls every tool with
   expected successes and failures
2. Confirm the tools from a fresh Claude Code session (the current
   session's MCP server predates them)
3. `godot_script_get_errors`: needs a way to read parse errors; check
   `ScriptEditor` and `EditorInterface.get_script_editor()` in 4.7
4. Forward `ClaudeBridgeLog` lines as JSON-RPC notifications
5. Consider a short connect retry in `BridgeClient` so a ping during editor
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
