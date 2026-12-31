# Status

Read this first. Update it at the end of every session.

**Last updated:** 2026-12-31 (session 2)

## Where we are

Phase 1, See the project, in progress. Four read-only tools work against
the sandbox: `godot_project_get_info`, `godot_scene_list_open`,
`godot_scene_get_tree` (with `root`, `depth`, `include_properties`) and
`godot_node_get_properties` (full inspector view of one node, with defaults
and hints). Property reading lives in one shared `property_reader.gd`;
`edited_scene.gd` resolves scene-relative paths. The `Codec` helper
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
- Tools: `godot_ping`, `godot_project_get_info`, `godot_scene_list_open`,
  `godot_scene_get_tree`, `godot_node_get_properties` (2026-12-31)

## In progress

Phase 1 read-only tools. Remaining from the plan: `godot_project_list_files`,
`godot_script_read`, `godot_script_search`, `godot_script_get_errors`,
`godot_editor_get_log`.

## Next up

1. Confirm the four new tools from a fresh Claude Code session (the
   current session's MCP server predates them)
2. `godot_script_read` and `godot_project_list_files`, which need the
   `INVALID_PATH` guard for paths outside `res://`
3. `godot_editor_get_log` from `ClaudeBridgeLog.recent()`, then forward log
   lines as JSON-RPC notifications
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
