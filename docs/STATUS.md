# Status

Read this first. Update it at the end of every session.

**Last updated:** 2026-12-31 (session 2)

## Where we are

Phase 1, See the project, complete: all nine read-only tools work and are
tested. Phase 2, Change the project, has started with `godot_script_write`,
the first mutation, as one undo step (decision 015).

Script diagnostics (`godot_script_get_errors`, and the feedback from
`godot_script_write`) come from the editor's GDScript language server
through a small LSP client in the Node server (decision 014). Structured
line, column, severity and message; warnings included; a parse error hides
warnings until fixed.

Tests exist on three layers (decision 013, commands in
`docs/CONVENTIONS.md`): server unit tests with in-process fake editor and
fake language server, GDScript tests for the codec and path guard, and
integration tests that call every tool through the built server. All pass
against Godot 4.7, from the user's terminal as well.

Phase 1's exit test is met: from a live Claude Code session,
`godot_scene_get_tree` described the sandbox scene with nothing pasted
(2026-12-31).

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
  `godot_editor_get_log`, `godot_script_get_errors`, `godot_script_write`
  (2026-12-31)
- Tests: `server/test/unit`, `server/test/integration`, `sandbox/tests`
  (2026-12-31)

## In progress

Phase 2 mutations. Done: `godot_script_write`. Order planned: scene open and
save, then node create, set_property, move, delete, then attach_script and
connect_signal, then editor undo, redo and select_nodes.

## Next up

1. `godot_scene_open` and `godot_scene_save`; open also lets the
   integration suite open `main.tscn` itself instead of relying on editor
   state
2. `godot_editor_undo` / `redo` early, so every later mutation test can
   assert that undo restores the tree
3. Node mutations: create, set_property (decode side of the codec), move,
   delete (destructive, `confirm: true`)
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
